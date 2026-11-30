// Token Radar dashboard (radar-2). Reads window.RADAR — written beside
// dashboard/ by main.ts from the same board.json — and renders the ranked
// board, filters, a per-protocol detail view and the live-token set-aside.
// No network: every byte shown is in data.js. The page recomputes each row's
// implied value from the snapshot figures (impliedOf) and checks it against
// the number board.json carries, so screenshots and code agree.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('board');
  var state = { q: '', category: 'all', chain: 'all', tier: 'all', watch: false, tab: 'pre-token', sort: 'implied', dir: -1, page: 0, selected: null };
  var PAGE = 25;

  var usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd.format(n);
  }
  function fmtPct(n) { if (n === null || n === undefined || !isFinite(n)) return 'n/a'; return (n > 0 ? '+' : '') + n.toFixed(2) + '%'; }
  function fmtAge(d) { if (d === null || d === undefined) return 'unknown'; if (d >= 365) return (d / 365).toFixed(1) + 'y'; return Math.max(0, Math.round(d)) + 'd'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }

  // impliedOf: the model in one function — TVL x base, growth, maturity, breadth.
  function impliedOf(r, m) {
    var g = Math.min(m.growth_cap, Math.max(m.growth_floor, r.change_7d === null ? 0 : r.change_7d));
    var gm = 1 + (g / 100) * m.growth_weight;
    var age = r.age_days === null ? m.unknown_age_days : r.age_days;
    var mat = m.maturity_floor + (Math.min(Math.max(age, 0), m.maturity_days) / m.maturity_days) * m.maturity_range;
    var br = 1 + m.breadth_per_chain * Math.min(Math.max((r.chains || []).length - 1, 0), m.breadth_max_extra);
    return Math.max(1, Math.round(r.tvl_usd * m.base_multiple * gm * mat * br));
  }
  function chainOf(p) { return p.chains && p.chains.length ? p.chains[0] : 'its main chain'; }
  function capitalFor(p) { if (p.tvl_usd >= 5e9) return 250; if (p.tvl_usd >= 1e9) return 150; if (p.tvl_usd >= 1e8) return 100; return 50; }
  function holdFor(age) { if (age === null) return 30; if (age < 180) return 60; if (age < 365) return 45; return 30; }
  function actionFor(p, cap, chain) {
    var c = (p.category || '').toLowerCase(), n = p.name;
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0 || c.indexOf('collateral') >= 0) return 'Supply $' + cap + ' of USDC to ' + n + ' on ' + chain + ' and keep the loan-to-value below 50%.';
    if (c.indexOf('dex') >= 0 || c.indexOf('leveraged farm') >= 0) return 'Provide $' + cap + ' of liquidity to ' + n + "'s deepest pool on " + chain + ' and keep the position open.';
    if (c.indexOf('yield aggregator') >= 0 || c.indexOf('yield') >= 0) return 'Deposit $' + cap + ' of USDC into ' + n + "'s highest-TVL vault on " + chain + ' and leave it compounding.';
    if (c.indexOf('risk curator') >= 0 || c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('onchain capital') >= 0) return 'Deposit $' + cap + ' into a ' + n + ' vault on ' + chain + ' and keep the vault shares.';
    if (c.indexOf('rwa') >= 0) return 'Mint $' + cap + " of the yield-bearing asset through " + n + ' on ' + chain + ' and hold it.';
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0) return 'Deposit $' + cap + ' of USDC as margin on ' + n + ' and open one small hedged position.';
    if (c.indexOf('prediction') >= 0) return 'Fund $' + cap + ' and place one small position in a liquid market on ' + n + '.';
    if (c.indexOf('stable') >= 0) return 'Mint or deposit $' + cap + ' of the stable asset through ' + n + ' on ' + chain + '.';
    if (c.indexOf('insurance') >= 0) return 'Buy $' + cap + ' of cover from ' + n + ' on ' + chain + ' and keep the policy active.';
    if (c.indexOf('staking') >= 0 || c.indexOf('restak') >= 0) return "Stake $" + cap + " of the chain's staking asset through " + n + ' and keep the receipt token.';
    if (c.indexOf('bridge') >= 0) return 'Bridge $' + cap + ' of USDC to ' + chain + ' through ' + n + " and use the bridged funds in its app.";
    if (c.indexOf('options') >= 0) return 'Deposit $' + cap + ' of USDC as collateral on ' + n + ' and write one small covered position.';
    return 'Deposit $' + cap + ' of USDC into ' + n + ' on ' + chain + ' and keep the position open.';
  }
  function weeklyFor(p) {
    var c = (p.category || '').toLowerCase();
    if (c.indexOf('lend') >= 0 || c.indexOf('cdp') >= 0) return 'Make one qualifying action each week, such as a supply, a borrow or a repayment.';
    if (c.indexOf('dex') >= 0 || c.indexOf('yield') >= 0) return 'Make one qualifying action each week, such as a swap, a deposit or a claim.';
    if (c.indexOf('derivative') >= 0 || c.indexOf('perpetual') >= 0 || c.indexOf('prediction') >= 0) return 'Make one qualifying action each week, such as a trade, a close or a settlement.';
    if (c.indexOf('curator') >= 0 || c.indexOf('allocator') >= 0 || c.indexOf('rwa') >= 0) return 'Make one qualifying action each week, such as a deposit, a rebalance or a vote.';
    return 'Make one qualifying action each week, such as a deposit, a swap or a vote.';
  }
  function farmSteps(p) {
    var chain = chainOf(p), cap = capitalFor(p), hold = holdFor(p.age_days);
    function s(text, cost, time) { var x = text + ' Cost: ' + cost + '. Time: ' + time + '.'; return x.length > 600 ? x.slice(0, 596) + '...' : x; }
    return [
      s('Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', 'under $3 of gas for the first transaction', '5 minutes'),
      s(actionFor(p, cap, chain), '$' + cap + ' of capital and about $' + (cap >= 150 ? 8 : 4) + ' of gas', '15 minutes to set up'),
      s(weeklyFor(p), 'about $2 of gas a week', '10 minutes a week'),
      s('Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', 'the $' + cap + ' stays in the position', hold + ' days'),
      s("Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.", 'no fee to check, and never pay to claim', '10 minutes'),
      s('When you exit, withdraw in two parts a week apart and write the wallet, the dates and every transaction in a farm log.', 'about $4 of gas to unwind', '10 minutes')
    ];
  }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') node.className = attrs[k];
      else if (k === 'text') node.textContent = attrs[k];
      else if (k === 'html') node.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
    });
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else node.appendChild(child);
    }
    return node;
  }

  function readHash() {
    var h = window.location.hash.replace(/^#/, '');
    if (!h) return;
    var p = new URLSearchParams(h);
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('tier')) state.tier = p.get('tier');
    if (p.get('watch') === '1') state.watch = true;
    if (p.get('p')) state.selected = p.get('p');
    if (p.get('tab')) state.tab = p.get('tab');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.tier !== 'all') p.set('tier', state.tier);
    if (state.watch) p.set('watch', '1');
    if (state.tab !== 'pre-token') p.set('tab', state.tab);
    if (state.selected) p.set('p', state.selected);
    var next = p.toString();
    window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.category !== 'all' && r.category !== state.category) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (state.tier !== 'all' && r.tier !== state.tier) return false;
      if (state.watch && !r.on_watchlist) return false;
      if (!q) return true;
      return [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  function sorted(list) {
    var key = state.sort;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else { av = a.implied_value_usd; bv = b.implied_value_usd; }
      if (av < bv) return -state.dir;
      if (av > bv) return state.dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
  }

  function header() {
    return el('header', { class: 'top' },
      el('div', { class: 'brand' },
        el('span', { class: 'rings', 'aria-hidden': 'true' }),
        el('div', null, el('b', { text: 'Token Radar' }), el('span', { text: 'Pre-token launch radar · DefiLlama snapshot' }))),
      el('div', { class: 'top-meta' },
        el('span', { class: 'pill', html: 'Snapshot <b>' + esc(DATA.as_of) + '</b>' }),
        el('span', { class: 'pill', html: 'Model <b>' + esc(DATA.model_version) + '</b>' }),
        el('span', { class: 'pill', html: 'Watchlist <b>' + DATA.watchlist_size + ' / ' + DATA.watchlist_size + '</b>' })));
  }

  function hero() {
    var top = DATA.rows[0];
    var grows = DATA.rows.map(function (r) { return r.change_7d; }).filter(function (g) { return g !== null; }).sort(function (a, b) { return a - b; });
    var med = grows.length ? grows[Math.floor(grows.length / 2)] : 0;
    var fresh = DATA.rows.filter(function (r) { return r.age_days !== null && r.age_days < 90; }).length;
    var surg = DATA.rows.filter(function (r) { return r.change_7d !== null && r.change_7d >= 20; }).length;
    return el('section', { class: 'hero' },
      el('div', null,
        el('h1', { text: DATA.watchlist_size + ' watchlist protocols, ranked by what a launch would be worth' }),
        el('p', { class: 'lede', html: 'The watchlist is the floor: every protocol with at least <b>$' + Math.round(DATA.floor_usd / 1e6) + 'M</b> of TVL and no token on record. The early radar adds <b>' + DATA.early_size + '</b> genuine pre-token protocols below that floor — wrapped, staked and bridged products are off the board. Implied value is a model, not a promise.' })),
      el('div', { class: 'stats' },
        el('div', { class: 'stat' }, el('b', { text: fmtUsd(DATA.total_implied_usd) }), el('span', { text: 'Total implied value · ' + DATA.board_size + ' rows' })),
        el('div', { class: 'stat' }, el('b', { text: fmtUsd(top ? top.implied_value_usd : 0) }), el('span', { text: 'Rank 1 · ' + (top ? top.name : '') })),
        el('div', { class: 'stat' }, el('b', { html: '<span class="' + (med >= 0 ? 'up' : 'down') + '">' + fmtPct(med) + '</span>' }), el('span', { text: 'Median 7-day TVL growth' })),
        el('div', { class: 'stat' }, el('b', { text: fresh + ' fresh · ' + surg + ' surging' }), el('span', { text: 'Listed < 90 days · growing 20%+ in 7 days' }))));
  }

  function podium() {
    return el('section', { class: 'podium', 'aria-label': 'Top five protocols' },
      DATA.rows.slice(0, 5).map(function (r) {
        return el('button', { type: 'button', class: 'pod' + (r.rank === 1 ? ' first' : ''), onclick: function () { openDetail(r.slug); } },
          el('span', { class: 'rk', text: 'Rank ' + r.rank + ' · Tier ' + r.tier }),
          el('b', { text: r.name }),
          el('span', { class: 'val', text: fmtUsd(r.implied_value_usd) }),
          el('span', { class: 'sub', text: fmtUsd(r.tvl_usd) + ' TVL · ' + fmtPct(r.change_7d) + ' in 7d' }));
      }));
  }

  function controls() {
    var cats = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(DATA.rows.reduce(function (a, r) { return a.concat(r.chains || []); }, []))).sort();
    function sel(id, label, opts, val, on) {
      var s = el('select', { id: id, 'aria-label': label },
        opts.map(function (o) { return el('option', { value: o[0], text: o[1], selected: o[0] === val ? 'selected' : null }); }));
      s.addEventListener('change', function () { on(s.value); state.page = 0; writeHash(); render(); });
      return el('div', { class: 'field' }, el('label', { for: id, text: label }), s);
    }
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; state.page = 0; writeHash(); render(); });
    var pre = el('button', { type: 'button', 'aria-pressed': state.tab === 'pre-token' ? 'true' : 'false', text: 'Pre-token', onclick: function () { state.tab = 'pre-token'; state.page = 0; writeHash(); render(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live token', onclick: function () { state.tab = 'live'; state.page = 0; writeHash(); render(); } });
    var watch = el('label', { class: 'check' },
      el('input', { type: 'checkbox', checked: state.watch ? 'checked' : null, onchange: function (e) { state.watch = e.target.checked; state.page = 0; writeHash(); render(); } }), 'Watchlist only');
    return el('div', { class: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      sel('category', 'Category', [['all', 'All categories']].concat(cats.map(function (c) { return [c, c]; })), state.category, function (v) { state.category = v; }),
      sel('chain', 'Chain', [['all', 'All chains']].concat(chains.map(function (c) { return [c, c]; })), state.chain, function (v) { state.chain = v; }),
      sel('tier', 'Tier', [['all', 'All tiers'], ['S', 'S — $250M+'], ['A', 'A — $100M+'], ['B', 'B — $25M+'], ['C', 'C — $5M+'], ['D', 'D — under $5M']], state.tier, function (v) { state.tier = v; }),
      el('div', { class: 'field' }, el('span', { class: 'sub', text: 'Token status' }), el('div', { class: 'tabs' }, pre, live)),
      watch,
      el('span', { class: 'count', html: state.tab === 'pre-token' ? '<b>' + filtered().length + '</b> of ' + DATA.board_size + ' rows' : '<b>' + DATA.live.length + '</b> live-token protocols' }));
  }

  function sortHeader(key, label) {
    return el('th', { scope: 'col' },
      el('button', { type: 'button', onclick: function () { if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = -1; } render(); } },
        label, state.sort === key ? el('span', { 'aria-hidden': 'true', text: state.dir < 0 ? ' ↓' : ' ↑' }) : null));
  }
  function sigEl(s) {
    var cls = s === 'Surging' || s === 'Fresh listing' ? 'sig hot' : s === 'Cooling' ? 'sig cold' : 'sig';
    return el('span', { class: cls, text: s });
  }

  function boardTable() {
    var list = sorted(filtered());
    var pages = Math.max(1, Math.ceil(list.length / PAGE));
    if (state.page >= pages) state.page = pages - 1;
    var page = list.slice(state.page * PAGE, state.page * PAGE + PAGE);
    if (list.length === 0) {
      return el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h2', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category, chain or tier to see the board again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: function () { state.q = ''; state.category = 'all'; state.chain = 'all'; state.tier = 'all'; state.watch = false; state.page = 0; writeHash(); render(); } })));
    }
    var max = DATA.rows[0].implied_value_usd || 1;
    var tbody = el('tbody');
    page.forEach(function (r) {
      var tr = el('tr', {
        'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0',
        onclick: function () { openDetail(r.slug); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } }
      },
        el('td', { class: 'num', text: String(r.rank) }),
        el('td', null, el('div', { class: 'name' },
          el('b', { html: esc(r.name) + (r.on_watchlist ? ' <span class="watch">● WATCHLIST</span>' : '') }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', null, el('div', { class: 'implied' },
          el('span', { class: 'tier ' + r.tier, text: r.tier }),
          el('div', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
          el('span', { class: 'num', text: fmtUsd(r.implied_value_usd) }))),
        el('td', null, (r.signals || []).map(sigEl)));
      tbody.appendChild(tr);
    });
    var prev = el('button', { type: 'button', text: '← Previous', disabled: state.page === 0 ? 'disabled' : null, onclick: function () { state.page--; render(); } });
    var next = el('button', { type: 'button', text: 'Next →', disabled: state.page >= pages - 1 ? 'disabled' : null, onclick: function () { state.page++; render(); } });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Pre-token protocols, strongest implied value first. Select a row for its model breakdown and farm plan.' }),
          el('thead', null, el('tr', null,
            sortHeader('implied', 'Rank'), sortHeader('name', 'Protocol'), sortHeader('tvl', 'TVL'),
            sortHeader('growth', '7d'), sortHeader('age', 'Age'), sortHeader('implied', 'Implied value'),
            el('th', { scope: 'col', text: 'Signals' }))),
          tbody)),
      el('div', { class: 'pager' }, prev, el('span', { text: 'Page ' + (state.page + 1) + ' of ' + pages + ' · ' + list.length + ' rows' }), next));
  }

  function liveTable() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'num', text: 'live' }),
        el('td', null, el('div', { class: 'name' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (r.chains && r.chains.length ? r.chains.slice(0, 2).join(', ') : 'an unnamed chain') }))),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d !== null && r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'sub', text: 'already trades' }))));
    });
    return el('div', { class: 'panel' },
      el('div', { class: 'table-wrap' },
        el('table', null,
          el('caption', { class: 'sub', text: 'Token live: these protocols already trade, so their market cap is a fact, not a model. Set aside from the pre-token ranking.' }),
          el('thead', null, el('tr', null, el('th', { scope: 'col', text: 'Status' }), el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: '7d' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'Token' }))),
          tbody)));
  }

  function chartPanel() {
    var byCat = {};
    DATA.rows.forEach(function (r) { var c = r.category || 'Other'; byCat[c] = (byCat[c] || 0) + r.implied_value_usd; });
    var top = Object.keys(byCat).map(function (c) { return [c, byCat[c]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 8);
    var max = top.length ? top[0][1] : 1;
    var m = DATA.model;
    return el('div', { class: 'chart' },
      el('section', { class: 'card' },
        el('h2', { text: 'Where the implied value sits' }),
        el('p', { class: 'sub', text: 'Summed implied value by category, across all ' + DATA.board_size + ' pre-token rows.' }),
        top.map(function (t) {
          return el('div', { class: 'crow' }, el('span', { text: t[0] }),
            el('div', { class: 'bar' }, el('i', { style: 'width:' + Math.max(2, Math.round((t[1] / max) * 100)) + '%' })),
            el('span', { class: 'num', text: fmtUsd(t[1]) }));
        })),
      el('section', { class: 'card' },
        el('h2', { text: 'How implied value is computed' }),
        el('p', { class: 'sub', text: 'One function of the snapshot figures scores every row. No protocol name is special-cased.' }),
        el('div', { class: 'formula', html:
          'implied = round( tvl_usd × <b>' + m.base_multiple + '</b><br>× (1 + clamp(change_7d, ' + m.growth_floor + ', ' + m.growth_cap + ') / 100 × <b>' + m.growth_weight + '</b>)<br>× (' + m.maturity_floor + ' + min(age_days, ' + m.maturity_days + ') / ' + m.maturity_days + ' × ' + m.maturity_range + ')<br>× (1 + 0.04 × min(chains − 1, 4)) )' }),
        el('div', { class: 'note', html: '<b>Read it honestly:</b> “records no token” means DefiLlama carries no token for the protocol — never proof it has none. A protocol on this board may still have a token its record does not carry. Implied value is the entry’s own claim, not a price and not a prediction of a launch.' })));
  }

  var dialog = el('dialog', { class: 'detail', id: 'detail', 'aria-labelledby': 'detail-title' });
  dialog.addEventListener('close', function () { state.selected = null; writeHash(); });

  function openDetail(slug) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    writeHash();
    dialog.textContent = '';
    var steps = farmSteps(row);
    var recomputed = impliedOf(row, DATA.model);
    var peers = DATA.rows.filter(function (r) { return r.category === row.category && r.slug !== row.slug; }).slice(0, 3);
    dialog.appendChild(el('div', { class: 'detail-head' },
      el('div', null,
        el('span', { class: 'watch', text: 'RANK ' + row.rank + ' OF ' + DATA.board_size + ' · TIER ' + row.tier + (row.on_watchlist ? ' · WATCHLIST' : '') }),
        el('h2', { id: 'detail-title', text: row.name }),
        el('p', { class: 'sub', text: (row.category || 'Other') + ' on ' + (row.chains && row.chains.length ? row.chains.join(', ') : 'an unnamed chain') + ' · listed ' + (row.listed_at || 'date unknown') })),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: 'Close', onclick: function () { dialog.close(); } })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Implied value' }),
      el('div', { class: 'big', text: fmtUsd(row.implied_value_usd) }),
      el('div', { class: 'chips' }, (row.signals || []).map(sigEl)),
      el('div', { class: 'equation', style: 'margin-top:12px' },
        el('div', null, el('span', { text: 'TVL × ' + DATA.model.base_multiple }), el('b', { class: 'num', text: fmtUsd(row.tvl_usd * DATA.model.base_multiple) })),
        el('div', null, el('span', { text: 'Seven-day growth ' + fmtPct(row.change_7d) }), el('b', { class: 'num', text: '× ' + row.growth_multiplier })),
        el('div', null, el('span', { text: 'Age with no token ' + fmtAge(row.age_days) }), el('b', { class: 'num', text: '× ' + row.maturity_multiplier })),
        el('div', null, el('span', { text: 'Chain breadth (' + (row.chains || []).length + ' chains)' }), el('b', { class: 'num', text: '× ' + row.breadth_multiplier })),
        el('div', null, el('span', { text: 'Recomputed by this page' }), el('b', { class: 'num', text: fmtUsd(recomputed) }))),
      el('p', { class: 'sub', text: (recomputed === row.implied_value_usd ? 'The page recomputes this row as the same number board.json carries.' : 'The page recomputes this row differently from the board: the data would be stale.') + ' This is an estimate, not a price.' })));
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('h3', { text: 'Farm plan — six steps, with cost and time' }),
      el('ol', { class: 'steps' }, steps.map(function (s) {
        var at = s.indexOf(' Cost: ');
        return el('li', null, el('b', { text: at >= 0 ? s.slice(0, at) : s }), el('span', { class: 'cost', text: at >= 0 ? s.slice(at + 1) : '' }));
      }))));
    if (peers.length) {
      dialog.appendChild(el('section', { class: 'detail-section' },
        el('h3', { text: 'Same category, ranked nearby' }),
        peers.map(function (p) {
          return el('p', { class: 'sub', html: '#' + p.rank + ' <b style="color:var(--ink)">' + esc(p.name) + '</b> — ' + fmtUsd(p.implied_value_usd) + ' implied · ' + fmtUsd(p.tvl_usd) + ' TVL' });
        })));
    }
    dialog.appendChild(el('section', { class: 'detail-section' },
      el('p', { class: 'sub', text: 'Risk note: a launch may never happen, and farming costs gas and time whether or not one does. Never pay to claim an airdrop, and never share a seed phrase. ' + row.name + ' records no token in the snapshot — that is not proof it has none.' })));
    if (typeof dialog.showModal === 'function') { if (!dialog.open) dialog.showModal(); }
    else dialog.setAttribute('open', '');
  }

  function render() {
    app.textContent = '';
    var shell = el('div', { class: 'shell' });
    shell.appendChild(header());
    shell.appendChild(hero());
    shell.appendChild(podium());
    shell.appendChild(controls());
    shell.appendChild(state.tab === 'pre-token' ? boardTable() : liveTable());
    if (state.tab === 'pre-token') shell.appendChild(chartPanel());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    if (!dialog.isConnected) app.appendChild(dialog);
    if (state.selected) openDetail(state.selected);
  }

  readHash();
  render();
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape' && dialog.open) dialog.close(); });
})();
