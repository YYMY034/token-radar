// Launch Radar dashboard. Renders window.RADAR (written beside this page by
// main.ts) with no network: a sortable, filterable board of every pre-token
// protocol ranked by implied launch value, and a detail view per protocol
// with the value model's working and the farming plan.
//
// Routes (hash-based, so the page works from disk):
//   #/                          the board
//   #/board?cat=Dexs&watch=1    the board, filtered (state lives in the hash)
//   #/p/<slug>                  one protocol's detail

'use strict';

const R = window.RADAR;
const main = document.getElementById('board');

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

function money(x) {
  if (x >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
  if (x >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
  if (x >= 1e3) return '$' + (x / 1e3).toFixed(0) + 'K';
  return '$' + x;
}

function pct(x) {
  if (x === null || x === undefined) return '—';
  return (x > 0 ? '+' : '') + x.toFixed(1) + '%';
}

function parseHash() {
  const h = location.hash.replace(/^#/, '') || '/';
  const q = h.indexOf('?');
  const path = q === -1 ? h : h.slice(0, q);
  const params = new URLSearchParams(q === -1 ? '' : h.slice(q + 1));
  return { path, params };
}

function boardHash(state) {
  const p = new URLSearchParams();
  if (state.q) p.set('q', state.q);
  if (state.cat) p.set('cat', state.cat);
  if (state.watch) p.set('watch', '1');
  if (state.sort && state.sort !== 'implied') p.set('sort', state.sort);
  const s = p.toString();
  return '#/board' + (s ? '?' + s : '');
}

// ---------------------------------------------------------------- board view

const SORTS = {
  implied: (a, b) => b.implied - a.implied,
  tvl: (a, b) => b.tvl - a.tvl,
  growth: (a, b) => (b.ch7 ?? -Infinity) - (a.ch7 ?? -Infinity),
  age: (a, b) => (b.days ?? -1) - (a.days ?? -1),
  mult: (a, b) => b.mult - a.mult,
};

function renderBoard(params) {
  const state = {
    q: params.get('q') || '',
    cat: params.get('cat') || '',
    watch: params.get('watch') === '1',
    sort: SORTS[params.get('sort')] ? params.get('sort') : 'implied',
  };
  main.replaceChildren();
  main.setAttribute('aria-busy', 'false');

  // masthead
  const head = el('div', 'masthead');
  head.append(el('p', 'eyebrow', 'Token Launch Radar'));
  head.append(el('h1', null, 'Every pre-token protocol, ranked by what its launch is worth'));
  const lede = el('p', 'lede');
  lede.append(document.createTextNode('The snapshot holds '));
  const b1 = el('strong', null, String(R.meta.scanned));
  lede.append(b1, document.createTextNode(' protocols. '));
  lede.append(el('strong', null, String(R.meta.pretoken)));
  lede.append(document.createTextNode(' of them record no token yet; they are all on this board, ranked by an implied launch value derived from the snapshot itself — not from anyone\u2019s list of favourites. '));
  lede.append(el('strong', null, String(R.meta.watchlist)));
  lede.append(document.createTextNode(' sit on the watchlist: at least ' + money(R.meta.floor) + ' in TVL, no token, and not a wrapped, staked or bridged product.'));
  head.append(lede);

  const stats = el('div', 'stats');
  const stat = (k, v, em) => {
    const s = el('div', 'stat');
    s.append(el('div', 'k', k));
    const val = el('div', 'v');
    if (em) { const e = el('em', null, em); val.append(e); }
    val.append(document.createTextNode(v));
    s.append(val);
    return s;
  };
  stats.append(stat('Pre-token ranked', '', String(R.meta.pretoken)));
  stats.append(stat('Watchlist', '', String(R.meta.watchlist)));
  stats.append(stat('Top implied value', '', money(R.rows[0].implied)));
  stats.append(stat('Median peer multiple', '', R.meta.global_multiple.toFixed(2) + '\u00D7'));
  stats.append(stat('Snapshot', '', R.meta.as_of));
  head.append(stats);
  main.append(head);

  const note = el('p', 'model-note');
  note.append(el('strong', null, 'How the value is built. '));
  note.append(document.createTextNode('implied value = TVL \u00D7 '));
  note.append(el('code', null, 'category multiple'));
  note.append(document.createTextNode(' \u00D7 growth \u00D7 age \u00D7 breadth. The category multiple is the median market-cap/TVL of the snapshot\u2019s already-tokenized protocols in the same category (shrunk toward the global median when peers are few): a protocol is priced the way the market prices its launched competitors. Growth adjusts for the 7-day TVL change, age for time tracked without a token, breadth for the number of chains. Open any row to see its working and its farming plan.'));
  main.append(note);

  // controls
  const controls = el('div', 'controls');
  const search = document.createElement('input');
  search.type = 'search';
  search.placeholder = 'Search name or slug\u2026';
  search.value = state.q;
  search.setAttribute('aria-label', 'Search protocols');
  search.addEventListener('input', () => {
    state.q = search.value;
    location.hash = boardHash(state);
    applyRows();
  });
  controls.append(search);

  const cats = [...new Set(R.rows.map((r) => r.cat))].sort();
  const sel = document.createElement('select');
  sel.setAttribute('aria-label', 'Category');
  const anyOpt = document.createElement('option');
  anyOpt.value = '';
  anyOpt.textContent = 'All categories';
  sel.append(anyOpt);
  for (const c of cats) {
    const o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    sel.append(o);
  }
  sel.value = state.cat;
  sel.addEventListener('change', () => {
    state.cat = sel.value;
    location.hash = boardHash(state);
    applyRows();
  });
  controls.append(sel);

  const toggle = el('label', 'toggle');
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = state.watch;
  box.addEventListener('change', () => {
    state.watch = box.checked;
    location.hash = boardHash(state);
    applyRows();
  });
  toggle.append(box, document.createTextNode('Watchlist only'));
  controls.append(toggle);

  const sortSel = document.createElement('select');
  sortSel.setAttribute('aria-label', 'Sort by');
  for (const [key, label] of [['implied', 'Sort: implied value'], ['tvl', 'Sort: TVL'], ['growth', 'Sort: 7d growth'], ['age', 'Sort: time without a token'], ['mult', 'Sort: implied \u00D7TVL']]) {
    const o = document.createElement('option');
    o.value = key;
    o.textContent = label;
    sortSel.append(o);
  }
  sortSel.value = state.sort;
  sortSel.addEventListener('change', () => {
    state.sort = sortSel.value;
    location.hash = boardHash(state);
    applyRows();
  });
  controls.append(sortSel);

  const count = el('span', 'count-line');
  controls.append(count);
  main.append(controls);

  const wrap = el('div');
  main.append(wrap);

  const foot = el('footer');
  foot.append(document.createTextNode('One snapshot, '));
  const fm = el('span', 'mono', R.meta.as_of);
  foot.append(fm, document.createTextNode('. Implied values are a model\u2019s estimate of a launch valuation, built only from the snapshot\u2019s TVL, growth, age and category figures; they are not prices and not investment advice. Click a row for the full working and the farming plan.'));
  main.append(foot);

  function applyRows() {
    const q = state.q.trim().toLowerCase();
    let rows = R.rows.filter((r) =>
      (!state.cat || r.cat === state.cat) &&
      (!state.watch || r.watch) &&
      (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)),
    );
    rows = [...rows].sort(SORTS[state.sort]);
    count.textContent = rows.length + ' of ' + R.rows.length + ' shown';
    wrap.replaceChildren(buildTable(rows));
  }

  applyRows();
}

function buildTable(rows) {
  if (rows.length === 0) {
    const d = el('div', 'empty', 'No protocol matches those filters.');
    return d;
  }
  const table = document.createElement('table');
  const thead = document.createElement('thead');
  const tr = document.createElement('tr');
  const heads = [
    ['#', 'l'], ['Protocol', 'l'], ['Category', 'l hideS'], ['Chains', 'l hideS'],
    ['TVL', ''], ['7d', ''], ['Implied value', ''], ['\u00D7TVL', 'hideS'], ['Tracked', 'hideS'],
  ];
  for (const [label, cls] of heads) {
    const th = document.createElement('th');
    if (cls) th.className = cls;
    th.textContent = label;
    tr.append(th);
  }
  thead.append(tr);
  table.append(thead);
  const tbody = document.createElement('tbody');
  for (const r of rows) {
    const row = document.createElement('tr');
    row.addEventListener('click', () => { location.hash = '#/p/' + encodeURIComponent(r.slug); });
    row.append(el('td', 'rank', String(r.rank)));
    const name = el('td', 'name l');
    name.append(document.createTextNode(r.name));
    if (r.watch) name.append(el('span', 'badge', 'WATCHLIST'));
    name.append(el('span', 'slug', r.slug));
    row.append(name);
    row.append(el('td', 'cat l hideS', r.cat));
    const chains = el('td', 'chains l hideS', r.chains.length > 2 ? r.chains[0] + ' +' + (r.chains.length - 1) : r.chains.join(', '));
    row.append(chains);
    row.append(el('td', 'num', money(r.tvl)));
    const ch = el('td', 'num', pct(r.ch7));
    if (r.ch7 !== null && r.ch7 !== undefined) ch.firstChild && ch.classList.add(r.ch7 >= 0 ? 'up' : 'down');
    if (r.ch7 !== null && r.ch7 !== undefined) {
      const span = el('span', r.ch7 >= 0 ? 'up' : 'down', pct(r.ch7));
      ch.replaceChildren(span);
    }
    row.append(ch);
    row.append(el('td', 'implied', money(r.implied)));
    row.append(el('td', 'num hideS', r.mult.toFixed(2) + '\u00D7'));
    row.append(el('td', 'num hideS', r.days === null ? '—' : r.days + 'd'));
    tbody.append(row);
  }
  table.append(tbody);
  return table;
}

// ---------------------------------------------------------------- detail view

function renderDetail(slug) {
  const r = R.rows.find((x) => x.slug === slug);
  main.replaceChildren();
  main.setAttribute('aria-busy', 'false');
  if (!r) {
    main.append(el('p', null, 'No protocol with that slug is on the board.'));
    const back0 = el('a', 'back', '\u2190 Back to the board');
    back0.href = '#/';
    main.append(back0);
    return;
  }
  const back = el('a', 'back', '\u2190 Back to the board');
  back.href = '#/';
  main.append(back);

  const head = el('div', 'detail-head');
  head.append(el('h2', null, r.name));
  if (r.watch) head.append(el('span', 'badge', 'WATCHLIST'));
  head.append(el('span', 'rankline', 'rank #' + r.rank + ' of ' + R.rows.length + ' \u00B7 ' + r.slug));
  main.append(head);
  main.append(el('p', 'detail-sub', r.cat + ' \u00B7 live on ' + r.chains.join(', ') + ' \u00B7 tracked since ' + r.listed + (r.days === null ? ' (no listing date in the snapshot; the age factor is neutral for this row)' : ' (' + r.days + ' days without a token)')));

  const grid = el('div', 'grid');
  const g = (k, v) => {
    const s = el('div', 'stat');
    s.append(el('div', 'k', k), el('div', 'v', v));
    return s;
  };
  grid.append(g('Implied launch value', money(r.implied)));
  grid.append(g('TVL', money(r.tvl)));
  grid.append(g('Implied \u00D7TVL', r.mult.toFixed(2) + '\u00D7'));
  grid.append(g('7d TVL change', pct(r.ch7)));
  grid.append(g('Time without a token', r.days === null ? 'not recorded' : r.days + ' days'));
  main.append(grid);

  main.append(el('h3', 'section', 'How this value is built'));
  const bt = document.createElement('table');
  bt.className = 'breakdown';
  const bbody = document.createElement('tbody');
  const line = (label, val, total) => {
    const tr = document.createElement('tr');
    if (total) tr.className = 'total';
    tr.append(el('td', null, label), el('td', 'num', val));
    return tr;
  };
  bbody.append(line('TVL in the snapshot', money(r.tvl)));
  bbody.append(line('Category multiple (' + r.cat + ', median of ' + r.peers + ' tokenized peers)', '\u00D7 ' + r.catmult.toFixed(3)));
  bbody.append(line('Base value at the category multiple', money(r.base)));
  bbody.append(line('Growth factor (7d TVL ' + pct(r.ch7) + ')', '\u00D7 ' + r.gf.toFixed(3)));
  bbody.append(line(r.days === null ? 'Age factor (no listing date recorded \u2014 neutral)' : 'Age factor (' + r.days + ' days tracked, no token)', '\u00D7 ' + r.af.toFixed(3)));
  bbody.append(line('Breadth factor (' + r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains') + ')', '\u00D7 ' + r.bf.toFixed(3)));
  bbody.append(line('Implied launch value', money(r.implied), true));
  bt.append(bbody);
  main.append(bt);

  main.append(el('h3', 'section', 'The farming plan'));
  const ol = document.createElement('ol');
  ol.className = 'plan';
  for (const s of r.steps) ol.append(el('li', null, s));
  main.append(ol);

  const foot = el('footer');
  foot.append(document.createTextNode('Costs in the plan are the real costs of the actions themselves — fees, gas, time and stated risks — at the snapshot date '));
  foot.append(el('span', 'mono', R.meta.as_of));
  foot.append(document.createTextNode('. Nothing here is a promise that a token will exist; the radar ranks likelihood-weighted value, and the plan is written to be worth following even if the wait is long.'));
  main.append(foot);
}

// ---------------------------------------------------------------- router

function render() {
  const { path, params } = parseHash();
  if (path.startsWith('/p/')) renderDetail(decodeURIComponent(path.slice(3)));
  else renderBoard(params);
  window.scrollTo(0, 0);
}

window.addEventListener('hashchange', render);
render();
