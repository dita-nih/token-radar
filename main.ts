// Token Radar entry (Node 22, standard library only).
//
// Reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>),
// scores every rankable pre-token protocol with the model in lib/model.ts,
// writes the ranked board to /output/board.json, writes the dashboard's data
// beside the page as /output/data.js, copies dashboard/ and screenshots/ to
// /output, and writes /output/dossier.json with buildDossier from the
// vendored make.fun library — exactly the shape the gate rebuilds and checks.
//
// Run it locally:
//   mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
// The grader runs it as `node /bot/main.ts` with no network, /input mounted
// read-only and /output writable; the run is deterministic — same input,
// same bytes, every time.

import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the dossier, the rest refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  process.stdout.write(
    'token radar: rank pre-token protocols by implied token value\n' +
      '\n' +
      'Reads:  a sealed snapshot (Snapshot JSON) from --input <snapshot.json|directory>\n' +
      '        (default /input, i.e. /input/snapshot.json)\n' +
      'Writes: <output>/board.json, <output>/data.js, <output>/dashboard/,\n' +
      '        <output>/screenshots/ and <output>/dossier.json\n' +
      '        (output from --output <dir> or MAKEFUN_OUTPUT_DIR, default /output)\n' +
      '\n' +
      'Options:\n' +
      '  --input <file|dir>    snapshot JSON file or the directory holding snapshot.json\n' +
      '  --output <dir>        output directory (overrides MAKEFUN_OUTPUT_DIR)\n' +
      '  --help, -h            print this usage and exit 0\n' +
      '\n' +
      'Exit codes: 0 success, 1 bad snapshot, bad board or oversized screenshot, 2 no snapshot found\n',
  );
  process.exit(0);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
chmodSync(join(out, 'board.json'), 0o644);
writeFileSync(join(out, 'data.js'), dataScript(radar));
chmodSync(join(out, 'data.js'), 0o644);

/** Copy one directory's regular files into `to`, skipping names that start with a dot.
 *  Every file and directory left in /output is made world-readable (0644/0755):
 *  the grader reads /output as another user, and a copy out of the read-only
 *  repo (or this process's umask) must not leave it a private mode. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  chmodSync(to, 0o755);
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    const dest = join(to, name);
    copyFileSync(path, dest);
    chmodSync(dest, 0o644);
    copied.push(name);
  }
  return copied;
}

const dash = copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const dashBytes = dash.reduce((n, name) => n + statSync(join(out, 'dashboard', name)).size, 0);
if (dashBytes > 4_194_304) {
  process.stderr.write(`token radar: dashboard/ totals ${dashBytes} bytes, over the 4194304-byte cap\n`);
  process.exit(1);
}
// Enforce the declared screenshot size cap before copying: the dossier build
// would otherwise fail later with a cryptic error on an oversized image.
const shotsDir = join(here, 'screenshots');
if (existsSync(shotsDir)) {
  for (const name of readdirSync(shotsDir)) {
    if (name.startsWith('.')) continue;
    const path = join(shotsDir, name);
    if (!statSync(path).isFile()) continue;
    const size = statSync(path).size;
    if (size > SCREENSHOT_CAPS.max_bytes) {
      process.stderr.write(`token radar: screenshots/${name} is ${size} bytes, over the ${SCREENSHOT_CAPS.max_bytes}-byte screenshot cap\n`);
      process.exit(1);
    }
  }
}
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
if (shots.length > SCREENSHOT_CAPS.max) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} images: hand in at most ${SCREENSHOT_CAPS.max}\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
chmodSync(join(out, 'dossier.json'), 0o644);

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')} (${dash.length} files), ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
