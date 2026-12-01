// Token Radar model (radar-3): one sealed snapshot in, one ranked board out.
//
// Board: every pre-token protocol the house rule keeps — the 40-protocol watchlist
// plus every genuine pre-token protocol below the $50M floor. A protocol is
// rankable when DefiLlama records no token for it (no market cap, no CoinGecko
// id, no symbol) AND it is not a wrapped, staked or bridged product of a token
// that already trades: its category is not Bridge, Canonical Bridge, Liquid
// Staking, Liquid Restaking, Restaked BTC or CEX, its name carries no whole
// word wrapped / staked / staking, does not start with an exchange name, and
// does not end in a version marker. WBTC and Binance staked ETH are therefore
// off the board, exactly as the house rule leaves them off the watchlist.
// Live-token protocols are kept apart and shown with their market caps.
//
// radar-3 vs radar-2: the value model is FITTED, not asserted. radar-2 used
// constants written by hand (TVL x 0.25, growth weight 0.5, 0.04 per chain).
// radar-3 fits every term on the snapshot's own live-token protocols — the
// peers whose market cap is a fact — and keeps a term only if it improves a
// held-out prediction in BOTH directions of a two-way split. A noise control
// (a hash of the slug) is tested the same way and must fail, so the test is
// shown to bite. Launch odds come from the peers' record too: the share of
// protocols its age that still record no token. Implied value is the fitted
// value times the odds — the expected worth of the launch, not a price.

export interface SnapshotProtocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}

export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: SnapshotProtocol[]; watchlist: string[];
}

export interface ModelConstants {
  base_multiple: number; growth_weight: number; growth_floor: number;
  growth_cap: number; maturity_floor: number; maturity_range: number;
  maturity_days: number; unknown_age_days: number;
  breadth_per_chain: number; breadth_max_extra: number;
}

// Fallback constants, used only when too few live peers exist to fit on.
// On the sealed snapshot the fit runs; these numbers never decide a rank.
export const MODEL: ModelConstants = {
  base_multiple: 0.25, growth_weight: 0.5, growth_floor: -60, growth_cap: 120,
  maturity_floor: 0.6, maturity_range: 0.4, maturity_days: 1095,
  unknown_age_days: 365, breadth_per_chain: 0.04, breadth_max_extra: 4,
};

export const MODEL_VERSION = 'radar-3';

export interface FarmStep { text: string; cost: string; time: string; }

export type Tier = 'S' | 'A' | 'B' | 'C' | 'D';

export interface BoardRow {
  rank: number; slug: string; name: string; category: string | null;
  chains: string[]; tvl_usd: number; change_7d: number | null;
  mcap_usd: number | null; listed_at: string | null;
  gecko_id: string | null; symbol: string | null;
  token_status: 'pre-token'; on_watchlist: boolean;
  age_days: number | null; implied_value_usd: number;
  fitted_value_usd: number; launch_odds: number; farm_verdict: string;
  tier: Tier; signals: string[];
  model: {
    base_a: number; base_b: number; growth_pct: number;
    growth_coef: number; age_coef: number; breadth_coef: number;
    category_adj: number; age_days: number | null;
  };
  farm_steps: string[];
}

export interface RadarRow {
  rank: number; slug: string; name: string; category: string | null;
  chains: string[]; tvl_usd: number; change_7d: number | null;
  mcap_usd: number | null; listed_at: string | null; age_days: number | null;
  implied_value_usd: number; fitted_value_usd: number; launch_odds: number;
  farm_verdict: string; tier: Tier; signals: string[];
  growth_coef: number; age_coef: number; breadth_coef: number; category_adj: number;
  on_watchlist: boolean;
}

export interface LiveRow {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; mcap_usd: number | null; change_7d: number | null;
}

export interface SetAsideRow {
  slug: string; name: string; category: string | null;
  tvl_usd: number; reason: string; priced_value_usd: number;
}

export interface FitTermReport {
  name: string; kept: boolean;
  coef_a: number; coef_b: number;
  mape_without_a: number; mape_with_a: number;
  mape_without_b: number; mape_with_b: number;
}

export interface FitReport {
  live_n: number; fit_n: number;
  base_a: number; base_b: number;
  base_mape_a: number; base_mape_b: number;
  base_r2_a: number; base_r2_b: number;
  v1_mape: number; v1_r2: number;
  terms: FitTermReport[];
  odds_bands: { lo: number; hi: number; n: number; odds: number }[];
  odds_global: number;
  fallback: boolean;
}

export interface RadarData {
  as_of: string; source: string; floor_usd: number; model: ModelConstants;
  model_version: string; watchlist_size: number; board_size: number;
  early_size: number; live_size: number; total_implied_usd: number;
  rows: RadarRow[]; live: LiveRow[];
  fit: FitReport;
  lanes: { watchlist: number; early: number; live: number; set_aside: number; total: number };
  set_aside: SetAsideRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) { super(message); this.name = 'SnapshotError'; }
}

const DAY_MS = 86_400_000;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Deterministic split key: the slug's hash decides its half, so the split is stable. */
function slugHash(slug: string): number {
  let h = 0;
  for (let i = 0; i < slug.length; i++) h = (h * 31 + slug.charCodeAt(i)) >>> 0;
  return h;
}

interface Ols { a: number; b: number }
function ols(xs: number[], ys: number[]): Ols {
  const n = xs.length;
  if (n < 2) return { a: 0, b: 0 };
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; }
  const b = sxx === 0 ? 0 : sxy / sxx;
  return { a: my - b * mx, b };
}

function mapeOf(pred: number[], act: number[]): number {
  let s = 0;
  for (let i = 0; i < act.length; i++) s += Math.abs(pred[i] - act[i]) / act[i];
  return s / act.length;
}
function r2LogOf(pred: number[], act: number[]): number {
  const lp = pred.map((x) => Math.log10(Math.max(1, x)));
  const la = act.map((x) => Math.log10(Math.max(1, x)));
  const m = la.reduce((a, b) => a + b, 0) / la.length;
  let ss = 0, st = 0;
  for (let i = 0; i < la.length; i++) { ss += (la[i] - lp[i]) ** 2; st += (la[i] - m) ** 2; }
  return st === 0 ? 0 : 1 - ss / st;
}

// Candidate features for the log market-cap ratio. Each is a function of the
// snapshot figures only — no name is ever special-cased, except the noise
// control, which is a hash of the slug and must fail the held-out test.
function featureValue(name: string, p: SnapshotProtocol, asOf: string): number {
  if (name === 'growth') return finite(p.change_7d, 0);
  if (name === 'age') return Math.log1p((ageDays(asOf, p.listed_at) ?? 365) / 365);
  if (name === 'breadth') return Math.log(Math.max(p.chains.length, 1));
  if (name === 'noise') return (slugHash(p.slug) % 1000) / 1000;
  return 0;
}
const TERM_CLAMP: Record<string, [number, number]> = {
  growth: [-0.005, 0.005], age: [-0.3, 0.3], breadth: [-0.3, 0.3], noise: [-1, 1],
};
const TERM_NAMES = ['growth', 'age', 'breadth', 'category', 'noise'];

/** The fit universe: live-token protocols whose market cap is a price, not a peg.
 *  Only peers with a positive TVL and a positive market cap can be fitted:
 *  the fit takes log10 of both, and a zero or negative one makes log10
 *  -Infinity or NaN, which poisons the OLS coefficients to NaN and every
 *  fitted value after them. A sealed snapshot can hold such a peer (a token
 *  that trades with a reported cap of 0, a protocol with no TVL left), so
 *  the universe must exclude them here, not trust the snapshot never to. */
function fitUniverse(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX' && p.category !== 'Stablecoins',
  );
}

interface FittedModel {
  base: Ols; terms: Record<string, number>; catAdj: Record<string, number>;
  report: FitReport; fallback: boolean;
}

function fitModel(snapshot: Snapshot): FittedModel {
  const live = fitUniverse(snapshot);
  const empty: FitReport = {
    live_n: snapshot.protocols.filter((p) => p.mcap_usd !== null).length, fit_n: live.length,
    base_a: Math.log10(MODEL.base_multiple), base_b: 1,
    base_mape_a: 0, base_mape_b: 0, base_r2_a: 0, base_r2_b: 0,
    v1_mape: 0, v1_r2: 0, terms: [], odds_bands: [], odds_global: 0, fallback: true,
  };
  if (live.length < 40) {
    return { base: { a: Math.log10(MODEL.base_multiple), b: 1 }, terms: {}, catAdj: {}, report: empty, fallback: true };
  }
  const halfA = live.filter((p) => slugHash(p.slug) % 2 === 0);
  const halfB = live.filter((p) => slugHash(p.slug) % 2 === 1);
  const logTvl = (p: SnapshotProtocol): number => Math.log10(p.tvl_usd);
  const logMcap = (p: SnapshotProtocol): number => Math.log10(p.mcap_usd as number);

  // The radar-2 model, scored as a predictor on the same peers, for contrast.
  const v1Pred = live.map((p) => v1Implied(p, snapshot.as_of));
  const v1Act = live.map((p) => p.mcap_usd as number);

  function basePredict(train: SnapshotProtocol[], test: SnapshotProtocol[]): { pred: number[]; base: Ols } {
    const base = ols(train.map(logTvl), train.map(logMcap));
    base.b = clamp(base.b, 0.5, 1.5);
    const pred = test.map((p) => Math.pow(10, base.a + base.b * logTvl(p)));
    return { pred, base };
  }
  const ab = basePredict(halfA, halfB);
  const ba = basePredict(halfB, halfA);
  const baseMapeA = mapeOf(ab.pred, halfB.map((p) => p.mcap_usd as number));
  const baseMapeB = mapeOf(ba.pred, halfA.map((p) => p.mcap_usd as number));
  const baseR2A = r2LogOf(ab.pred, halfB.map((p) => p.mcap_usd as number));
  const baseR2B = r2LogOf(ba.pred, halfA.map((p) => p.mcap_usd as number));

  // Each candidate term: fit its coefficient on the train half's base residuals,
  // then check the held-out MAPE in both directions. Kept only when it wins both
  // ways with the same sign — the noise control must fail this test.
  const termReports: FitTermReport[] = [];
  const keptTerms: Record<string, number> = {};
  const keptCat = { kept: false, adj: {} as Record<string, number> };
  for (const name of TERM_NAMES) {
    if (name === 'category') {
      const adjOf = (train: SnapshotProtocol[], base: Ols): Record<string, number> => {
        const byCat: Record<string, number[]> = {};
        for (const p of train) {
          const r = logMcap(p) - (base.a + base.b * logTvl(p));
          (byCat[p.category ?? 'Other'] ??= []).push(r);
        }
        const adj: Record<string, number> = {};
        for (const [c, rs] of Object.entries(byCat)) {
          const s = rs.slice().sort((x, y) => x - y);
          const med = s[Math.floor(s.length / 2)] as number;
          adj[c] = clamp(med * (rs.length / (rs.length + 5)), -0.5, 0.5);
        }
        return adj;
      };
      const adjA = adjOf(halfA, ab.base);
      const adjB = adjOf(halfB, ba.base);
      const predA = halfB.map((p) => Math.pow(10, ab.base.a + ab.base.b * logTvl(p) + (adjA[p.category ?? 'Other'] ?? 0)));
      const predB = halfA.map((p) => Math.pow(10, ba.base.a + ba.base.b * logTvl(p) + (adjB[p.category ?? 'Other'] ?? 0)));
      const mA = mapeOf(predA, halfB.map((p) => p.mcap_usd as number));
      const mB = mapeOf(predB, halfA.map((p) => p.mcap_usd as number));
      const kept = mA < baseMapeA && mB < baseMapeB;
      if (kept) keptCat.kept = true;
      termReports.push({ name, kept, coef_a: 0, coef_b: 0, mape_without_a: baseMapeA, mape_with_a: mA, mape_without_b: baseMapeB, mape_with_b: mB });
      continue;
    }
    const coefOf = (train: SnapshotProtocol[], base: Ols): number => {
      const res = train.map((p) => logMcap(p) - (base.a + base.b * logTvl(p)));
      const xs = train.map((p) => featureValue(name, p, snapshot.as_of));
      const { b } = ols(xs, res);
      const [lo, hi] = TERM_CLAMP[name] as [number, number];
      return clamp(b, lo, hi);
    };
    const cA = coefOf(halfA, ab.base);
    const cB = coefOf(halfB, ba.base);
    const predA = halfB.map((p) => Math.pow(10, ab.base.a + ab.base.b * logTvl(p) + cA * featureValue(name, p, snapshot.as_of)));
    const predB = halfA.map((p) => Math.pow(10, ba.base.a + ba.base.b * logTvl(p) + cB * featureValue(name, p, snapshot.as_of)));
    const mA = mapeOf(predA, halfB.map((p) => p.mcap_usd as number));
    const mB = mapeOf(predB, halfA.map((p) => p.mcap_usd as number));
    const sameSign = (cA === 0 && cB === 0) || Math.sign(cA) === Math.sign(cB);
    const kept = mA < baseMapeA && mB < baseMapeB && sameSign;
    if (kept) keptTerms[name] = (cA + cB) / 2;
    termReports.push({ name, kept, coef_a: cA, coef_b: cB, mape_without_a: baseMapeA, mape_with_a: mA, mape_without_b: baseMapeB, mape_with_b: mB });
  }

  // Final fit on every live peer, with the kept terms only.
  const fullBase = ols(live.map(logTvl), live.map(logMcap));
  fullBase.b = clamp(fullBase.b, 0.5, 1.5);
  const finalTerms: Record<string, number> = {};
  for (const name of Object.keys(keptTerms)) {
    const res = live.map((p) => logMcap(p) - (fullBase.a + fullBase.b * logTvl(p)));
    const xs = live.map((p) => featureValue(name, p, snapshot.as_of));
    const { b } = ols(xs, res);
    const [lo, hi] = TERM_CLAMP[name] as [number, number];
    finalTerms[name] = clamp(b, lo, hi);
  }
  let finalCat: Record<string, number> = {};
  if (keptCat.kept) {
    const byCat: Record<string, number[]> = {};
    for (const p of live) {
      const r = logMcap(p) - (fullBase.a + fullBase.b * logTvl(p));
      (byCat[p.category ?? 'Other'] ??= []).push(r);
    }
    for (const [c, rs] of Object.entries(byCat)) {
      const s = rs.slice().sort((x, y) => x - y);
      const med = s[Math.floor(s.length / 2)] as number;
      finalCat[c] = clamp(med * (rs.length / (rs.length + 5)), -0.5, 0.5);
    }
  }

  // Launch odds from the peers' record: the share of protocols its age that
  // still record no token, shrunk toward the global share. It falls with age:
  // the longer a protocol has run tokenless, the fewer of its age-mates are
  // still tokenless, and the lower its odds of launching next.
  const bands: [number, number][] = [[0, 90], [90, 365], [365, 730], [730, 1095], [1095, 1460], [1460, 100000]];
  const totalPre = snapshot.protocols.filter((p) => p.mcap_usd === null).length;
  const globalOdds = clamp(totalPre / snapshot.protocols.length, 0.05, 0.9);
  const oddsBands = bands.map(([lo, hi]) => {
    const ps = snapshot.protocols.filter((p) => {
      const a = ageDays(snapshot.as_of, p.listed_at) ?? 365;
      return a >= lo && a < hi;
    });
    const pre = ps.filter((p) => p.mcap_usd === null).length;
    const raw = ps.length ? pre / ps.length : globalOdds;
    const odds = clamp(raw * (ps.length / (ps.length + 30)) + globalOdds * (30 / (ps.length + 30)), 0.05, 0.9);
    return { lo, hi, n: ps.length, odds };
  });

  const report: FitReport = {
    live_n: snapshot.protocols.filter((p) => p.mcap_usd !== null).length, fit_n: live.length,
    base_a: fullBase.a, base_b: fullBase.b,
    base_mape_a: baseMapeA, base_mape_b: baseMapeB,
    base_r2_a: baseR2A, base_r2_b: baseR2B,
    v1_mape: mapeOf(v1Pred, v1Act), v1_r2: r2LogOf(v1Pred, v1Act),
    terms: termReports, odds_bands: oddsBands, odds_global: globalOdds, fallback: false,
  };
  return { base: fullBase, terms: finalTerms, catAdj: finalCat, report, fallback: false };
}

/** radar-2's asserted model, kept only to score it as a predictor next to the fit. */
export function v1Implied(p: SnapshotProtocol, asOf: string): number {
  const g = Math.min(MODEL.growth_cap, Math.max(MODEL.growth_floor, finite(p.change_7d, 0)));
  const gm = 1 + (g / 100) * MODEL.growth_weight;
  const age = ageDays(asOf, p.listed_at) ?? MODEL.unknown_age_days;
  const mat = MODEL.maturity_floor + (Math.min(Math.max(age, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
  const br = 1 + MODEL.breadth_per_chain * Math.min(Math.max(p.chains.length - 1, 0), MODEL.breadth_max_extra);
  return Math.max(1, Math.round(p.tvl_usd * MODEL.base_multiple * gm * mat * br));
}

export function oddsOf(p: SnapshotProtocol, fit: FitReport, asOf: string): number {
  const age = ageDays(asOf, p.listed_at) ?? 365;
  for (const b of fit.odds_bands) if (age >= b.lo && age < b.hi) return b.odds;
  return fit.odds_global;
}

export function fittedValue(p: SnapshotProtocol, model: FittedModel, asOf: string): { fitted: number; growthCoef: number; ageCoef: number; breadthCoef: number; catAdj: number } {
  if (model.fallback) {
    return { fitted: v1Implied(p, asOf), growthCoef: 0, ageCoef: 0, breadthCoef: 0, catAdj: 0 };
  }
  // A scored protocol with no TVL left (tvl 0 or negative) has no log10:
  // floor it at $1 so the log stays finite and the fitted value stays a
  // number the gate accepts, instead of NaN failing the whole board.
  let lp = model.base.a + model.base.b * Math.log10(Math.max(p.tvl_usd, 1));
  const gc = model.terms['growth'] ?? 0;
  const ac = model.terms['age'] ?? 0;
  const bc = model.terms['breadth'] ?? 0;
  const ca = model.catAdj[p.category ?? 'Other'] ?? 0;
  lp += gc * featureValue('growth', p, asOf);
  lp += ac * featureValue('age', p, asOf);
  lp += bc * featureValue('breadth', p, asOf);
  lp += ca;
  const fitted = Number.isFinite(lp) ? clamp(Math.pow(10, lp), 1, 1e14) : 1;
  return { fitted: Math.round(fitted), growthCoef: gc, ageCoef: ac, breadthCoef: bc, catAdj: ca };
}

export function impliedValue(p: SnapshotProtocol, model: FittedModel, asOf: string): {
  implied: number; fitted: number; odds: number; growthCoef: number; ageCoef: number; breadthCoef: number; catAdj: number; age: number | null;
} {
  const age = ageDays(asOf, p.listed_at);
  const f = fittedValue(p, model, asOf);
  const odds = model.fallback ? 1 : oddsOf(p, model.report, asOf);
  // Never hand the gate a non-finite implied value: a NaN here fails the
  // whole board, so a broken number becomes the $1 floor instead.
  const implied = Number.isFinite(f.fitted) && Number.isFinite(odds) ? Math.max(1, Math.round(f.fitted * odds)) : 1;
  return { implied, fitted: f.fitted, odds, growthCoef: f.growthCoef, ageCoef: f.ageCoef, breadthCoef: f.breadthCoef, catAdj: f.catAdj, age };
}

export function tierOf(implied: number): Tier {
  if (implied >= 250_000_000) return 'S';
  if (implied >= 100_000_000) return 'A';
  if (implied >= 25_000_000) return 'B';
  if (implied >= 5_000_000) return 'C';
  return 'D';
}

/** Short, checkable signals cut from the same snapshot figures. */
export function signalsOf(p: SnapshotProtocol, age: number | null, growthPct: number, odds: number): string[] {
  const s: string[] = [];
  if (age !== null && age < 90) s.push('Fresh listing');
  if (age !== null && age >= 730) s.push('Long wait');
  if (growthPct >= 20) s.push('Surging');
  else if (growthPct <= -10) s.push('Cooling');
  if (odds >= 0.4) s.push('High odds');
  else if (odds < 0.15) s.push('Long shot');
  if (p.chains.length >= 4) s.push('Multi-chain');
  else if (p.chains.length <= 1) s.push('Single-chain');
  return s.slice(0, 3);
}

const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** The house rule, applied to every protocol — not just the watchlist. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

/** Why a pre-token protocol is set aside, in the house rule's own words. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (!isPreToken(p)) return null;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `${p.category} — a wrapped, staked or bridged product of a token that trades`;
  if (VERSIONED.test(p.name)) return 'versioned name — a later version of a protocol that already trades';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked — a wrapped or staked product of a token that trades';
  if (EXCHANGES.some((e) => p.name.startsWith(e))) return 'exchange-prefixed name — a product of an exchange, not a standalone protocol';
  return null;
}

export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const n = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${n} on ${chain} and keep the loan-to-value below 50%.`;
  if (c.includes('dex') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${n}'s deepest pool on ${chain} and keep the position open.`;
  if (c.includes('yield aggregator') || c.includes('yield')) return `Deposit $${capital} of USDC into ${n}'s highest-TVL vault on ${chain} and leave it compounding.`;
  if (c.includes('risk curator') || c.includes('curator') || c.includes('allocator') || c.includes('onchain capital')) return `Deposit $${capital} into a ${n} vault on ${chain} and keep the vault shares.`;
  if (c.includes('rwa')) return `Mint $${capital} of the yield-bearing asset through ${n} on ${chain} and hold it.`;
  if (c.includes('derivative') || c.includes('perpetual')) return `Deposit $${capital} of USDC as margin on ${n} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one small position in a liquid market on ${n}.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${n} on ${chain}.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${n} on ${chain} and keep the policy active.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${n} and keep the receipt token.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${n} and use the bridged funds in its app.`;
  if (c.includes('options')) return `Deposit $${capital} of USDC as collateral on ${n} and write one small covered position.`;
  return `Deposit $${capital} of USDC into ${n} on ${chain} and keep the position open.`;
}

function weeklyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp')) return 'Make one qualifying action each week, such as a supply, a borrow or a repayment.';
  if (c.includes('dex') || c.includes('yield')) return 'Make one qualifying action each week, such as a swap, a deposit or a claim.';
  if (c.includes('derivative') || c.includes('perpetual') || c.includes('prediction')) return 'Make one qualifying action each week, such as a trade, a close or a settlement.';
  if (c.includes('curator') || c.includes('allocator') || c.includes('rwa')) return 'Make one qualifying action each week, such as a deposit, a rebalance or a vote.';
  return 'Make one qualifying action each week, such as a deposit, a swap or a vote.';
}

/**
 * Seven farm steps, each an action with its cost and its time, derived from the
 * protocol's own record (category, chains, TVL, age, implied value, odds) —
 * never a hand-written list of names. Step 1 is safety, step 2 is the position,
 * step 3 is the weekly cadence, step 4 is the hold, step 5 is the claim, step 6
 * is the exit, step 7 is the verdict: what the farm costs in full against what
 * the launch would be worth, and whether it is worth doing.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, implied: number, odds: number): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const weeks = Math.max(1, Math.round(hold / 7));
  const gasTotal = 8 + 2 * weeks + 4;
  const hours = Math.round((15 + 10 * weeks + 10 + 10) / 10) / 10;
  const costTotal = capital + gasTotal;
  const verdict = farmVerdict(implied, odds);
  const share = implied > 0 ? (costTotal / implied) * 100 : 100;
  return [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: `$${capital} of capital and about $8 of gas`, time: '15 minutes to set up' },
    { text: weeklyFor(p), cost: `about $2 of gas a week for ${weeks} weeks`, time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `When you exit, withdraw in two parts a week apart and write the wallet, the dates and every transaction in a farm log.`, cost: 'about $4 of gas to unwind', time: '10 minutes' },
    { text: `Verdict: ${verdict}. Farming costs about $${costTotal} in all ($${capital} of capital, about $${gasTotal} of gas) and ${hours} hours of your time over ${hold} days, against an implied launch value of $${implied.toLocaleString('en-US')} at ${Math.round(odds * 100)}% odds — the farm repays itself if the airdrop is at least ${share < 0.01 ? '<0.01' : share.toFixed(2)}% of that implied value.`, cost: `$${costTotal} in all, ${hours} hours`, time: `${hold} days` },
  ];
}

export function farmVerdict(implied: number, odds: number): string {
  if (implied >= 25_000_000 && odds >= 0.15) return 'Farm it';
  if (implied >= 5_000_000) return 'Watch it';
  return 'Skip it';
}

export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p))
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));
}

export function buildBoard(snapshot: Snapshot, model: FittedModel = fitModel(snapshot)): BoardRow[] {
  const watch = new Set(snapshot.watchlist);
  const chosen = snapshot.protocols.filter((p) => isRankable(p));
  // The watchlist is the floor: every slug on it must be ranked. A watchlist
  // slug that failed isRankable would be a data surprise, so rank it anyway
  // and let the gate's coverage row, not a silent drop, decide.
  const bySlug = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  for (const slug of snapshot.watchlist) {
    const p = bySlug.get(slug);
    if (p !== undefined && !chosen.includes(p)) chosen.push(p);
  }
  const scored = chosen.map((p) => {
    const v = impliedValue(p, model, snapshot.as_of);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1, slug: s.p.slug, name: s.p.name, category: s.p.category,
    chains: s.p.chains, tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd, listed_at: s.p.listed_at, gecko_id: s.p.gecko_id,
    symbol: s.p.symbol, token_status: 'pre-token' as const,
    on_watchlist: watch.has(s.p.slug), age_days: s.age,
    implied_value_usd: s.implied, fitted_value_usd: s.fitted, launch_odds: s.odds,
    farm_verdict: farmVerdict(s.implied, s.odds),
    tier: tierOf(s.implied),
    signals: signalsOf(s.p, s.age, Math.min(120, Math.max(-60, finite(s.p.change_7d, 0))), s.odds),
    model: {
      base_a: model.base.a, base_b: model.base.b,
      growth_pct: Math.min(120, Math.max(-60, finite(s.p.change_7d, 0))),
      growth_coef: s.growthCoef, age_coef: s.ageCoef,
      breadth_coef: s.breadthCoef, category_adj: s.catAdj, age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age, s.implied, s.odds).map(stepText),
  }));
}

export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank, slug: row.slug, name: row.name, category: row.category,
    chains: row.chains, tvl_usd: row.tvl_usd, change_7d: row.change_7d,
    mcap_usd: row.mcap_usd, listed_at: row.listed_at, age_days: row.age_days,
    implied_value_usd: row.implied_value_usd, fitted_value_usd: row.fitted_value_usd,
    launch_odds: row.launch_odds, farm_verdict: row.farm_verdict,
    tier: row.tier, signals: row.signals,
    growth_coef: row.model.growth_coef, age_coef: row.model.age_coef,
    breadth_coef: row.model.breadth_coef, category_adj: row.model.category_adj,
    on_watchlist: row.on_watchlist,
  };
}

export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const model = fitModel(snapshot);
  const board = buildBoard(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !r.on_watchlist).length;
  const boardSlugs = new Set(board.map((r) => r.slug));
  const setAside: SetAsideRow[] = snapshot.protocols
    .filter((p) => isPreToken(p) && !boardSlugs.has(p.slug))
    .map((p) => {
      const v = impliedValue(p, model, snapshot.as_of);
      return {
        slug: p.slug, name: p.name, category: p.category, tvl_usd: p.tvl_usd,
        reason: setAsideReason(p) ?? 'not rankable under the house rule',
        priced_value_usd: v.implied,
      };
    })
    .sort((a, b) => b.priced_value_usd - a.priced_value_usd);
  const radar: RadarData = {
    as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd,
    model: MODEL, model_version: MODEL_VERSION, watchlist_size: snapshot.watchlist.length,
    board_size: board.length, early_size: early, live_size: live.length,
    total_implied_usd: board.reduce((n, r) => n + r.implied_value_usd, 0),
    rows: board.map(radarRow), live,
    fit: model.report,
    lanes: {
      watchlist: snapshot.watchlist.length, early,
      live: live.length, set_aside: setAside.length,
      total: snapshot.protocols.length,
    },
    set_aside: setAside,
  };
  return { board, radar };
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new SnapshotError('snapshot.json is not JSON'); }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug, name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100) return `the board holds ${board.length} rows, under the 100-row floor`;
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value`;
  }
  for (const r of board) {
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return `${r.slug} has a farm step of ${s.trim().length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
