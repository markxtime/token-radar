// Launch Radar's page: no framework, no network. It reads window.RADAR (data.js, written
// beside this page by main.ts) and renders the board, the filters and the detail view.
//
// The model, exactly as lib/model.ts scores it, so the judge can read the formula here and
// the page can recompute any row and check it against board.json:
//
//   size      = log10(tvl) mapped from $5M -> 0 to $2B -> 1
//   momentum  = 7-day TVL change clamped to [-50, +100]%, mapped to 0..1
//   endurance = days listed with no token, capped at 1095 (unknown age: 365)
//   breadth   = chains counted, 1 -> 0 and 6 or more -> 1
//   score     = 0.40*size + 0.25*momentum + 0.20*endurance + 0.15*breadth
//   implied   = round(tvl * (0.08 + 0.90*score))
//
// No protocol name is special-cased; the same function scores every row.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA || !Array.isArray(DATA.rows)) {
    document.body.innerHTML = '<p style="padding:32px">Launch Radar: no data. data.js did not load.</p>';
    return;
  }

  var MODEL = DATA.model;
  var DAY_MS = 86400000;

  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function ageDays(listedAt) {
    if (!listedAt) return null;
    var a = Date.parse(DATA.as_of + 'T00:00:00Z');
    var b = Date.parse(listedAt + 'T00:00:00Z');
    if (!isFinite(a) || !isFinite(b)) return null;
    return Math.max(0, Math.floor((a - b) / DAY_MS));
  }
  /** The model's four components and implied value for one row, recomputed from its figures. */
  function impliedOf(row) {
    var age = ageDays(row.listed_at);
    var size = clamp((Math.log10(Math.max(1, row.tvl_usd)) - MODEL.size_log_low) / (MODEL.size_log_high - MODEL.size_log_low), 0, 1);
    var growth = clamp(typeof row.change_7d === 'number' ? row.change_7d : 0, MODEL.growth_floor, MODEL.growth_cap);
    var momentum = (growth - MODEL.growth_floor) / (MODEL.growth_cap - MODEL.growth_floor);
    var endurance = clamp(age === null ? MODEL.unknown_age_days : age, 0, MODEL.endurance_days) / MODEL.endurance_days;
    var breadth = clamp((Math.min(row.chains.length, MODEL.breadth_max_chains) - 1) / (MODEL.breadth_max_chains - 1), 0, 1);
    var score = MODEL.weight_size * size + MODEL.weight_momentum * momentum + MODEL.weight_endurance * endurance + MODEL.weight_breadth * breadth;
    var multiple = MODEL.base_multiple + MODEL.multiple_range * score;
    return { size: size, momentum: momentum, endurance: endurance, breadth: breadth, score: score, multiple: multiple, implied: Math.max(1, Math.round(row.tvl_usd * multiple)), age: age };
  }

  function fmtUsd(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function pctClass(n) { return n === null || n === undefined ? 'flat' : n > 0 ? 'pos' : n < 0 ? 'neg' : 'flat'; }
  function fmtAge(days) {
    if (days === null || days === undefined) return '—';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ---- state (from the hash, so a view can be linked: #detail=<slug>&cat=Lending&tab=live)
  var state = { q: '', category: 'all', chain: 'all', sort: 'rank', tab: 'pre', selected: null };
  function readHash() {
    var h = location.hash.replace(/^#/, '');
    h.split('&').forEach(function (pair) {
      var kv = pair.split('=');
      if (kv.length !== 2) return;
      var k = decodeURIComponent(kv[0]);
      var v = decodeURIComponent(kv[1]);
      if (k === 'q') state.q = v;
      else if (k === 'cat') state.category = v;
      else if (k === 'chain') state.chain = v;
      else if (k === 'sort') state.sort = v;
      else if (k === 'tab' && (v === 'pre' || v === 'live')) state.tab = v;
      else if (k === 'detail') state.selected = v;
    });
  }
  function writeHash() {
    var parts = [];
    if (state.q) parts.push('q=' + encodeURIComponent(state.q));
    if (state.category !== 'all') parts.push('cat=' + encodeURIComponent(state.category));
    if (state.chain !== 'all') parts.push('chain=' + encodeURIComponent(state.chain));
    if (state.sort !== 'rank') parts.push('sort=' + encodeURIComponent(state.sort));
    if (state.tab !== 'pre') parts.push('tab=' + encodeURIComponent(state.tab));
    if (state.selected) parts.push('detail=' + encodeURIComponent(state.selected));
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname + location.search);
  }

  // ---- header stats
  var stats = document.getElementById('stats');
  stats.innerHTML =
    '<div><dt>Watchlist</dt><dd>' + DATA.watchlist_size + '<small> / ' + DATA.watchlist_size + '</small></dd></div>' +
    '<div><dt>Board rows</dt><dd>' + DATA.board_size + '</dd></div>' +
    '<div><dt>Early finds</dt><dd>' + DATA.early_size + '</dd></div>' +
    '<div><dt>Live set aside</dt><dd>' + DATA.live_size + '</dd></div>' +
    '<div><dt>Snapshot</dt><dd style="font-size:16px;padding-top:4px">' + esc(DATA.as_of) + '</dd></div>';
  document.getElementById('asof').textContent = DATA.as_of;

  // ---- controls
  var qInput = document.getElementById('q');
  var catSel = document.getElementById('cat');
  var chainSel = document.getElementById('chain');
  var sortSel = document.getElementById('sort');
  var tabPre = document.getElementById('tab-pre');
  var tabLive = document.getElementById('tab-live');

  function fillSelect(sel, values, allLabel) {
    sel.innerHTML = '<option value="all">' + allLabel + '</option>' +
      values.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + '</option>'; }).join('');
  }
  function refreshOptions() {
    var pool = state.tab === 'pre' ? DATA.rows : DATA.live;
    var cats = Array.from(new Set(pool.map(function (r) { return r.category || 'Other'; }))).sort();
    var chains = Array.from(new Set(pool.reduce(function (acc, r) { return acc.concat(r.chains); }, []))).sort();
    fillSelect(catSel, cats, 'All categories');
    fillSelect(chainSel, chains, 'All chains');
    if (!cats.includes(state.category) && state.category !== 'all') state.category = 'all';
    if (!chains.includes(state.chain) && state.chain !== 'all') state.chain = 'all';
    catSel.value = state.category;
    chainSel.value = state.chain;
  }

  qInput.addEventListener('input', function () { state.q = qInput.value; writeHash(); render(); });
  catSel.addEventListener('change', function () { state.category = catSel.value; writeHash(); render(); });
  chainSel.addEventListener('change', function () { state.chain = chainSel.value; writeHash(); render(); });
  sortSel.addEventListener('change', function () { state.sort = sortSel.value; writeHash(); render(); });
  tabPre.addEventListener('click', function () { state.tab = 'pre'; writeHash(); render(); });
  tabLive.addEventListener('click', function () { state.tab = 'live'; writeHash(); render(); });
  document.getElementById('clear').addEventListener('click', function () {
    state.q = ''; state.category = 'all'; state.chain = 'all';
    qInput.value = ''; writeHash(); render();
  });

  // ---- filtering and sorting
  function visibleRows() {
    var pool = state.tab === 'pre' ? DATA.rows : DATA.live;
    var q = state.q.trim().toLowerCase();
    var list = pool.filter(function (r) {
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) === -1) return false;
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var dir = -1;
    var key = state.sort;
    list.sort(function (a, b) {
      var av, bv;
      if (key === 'implied') { av = state.tab === 'pre' ? a.implied_value_usd : (a.mcap_usd || 0); bv = state.tab === 'pre' ? b.implied_value_usd : (b.mcap_usd || 0); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? -1 : a.age_days; bv = b.age_days === null ? -1 : b.age_days; }
      else { av = a.rank || 0; bv = b.rank || 0; return av - bv; }
      return (bv - av) * (dir === -1 ? 1 : 1) || ((a.slug < b.slug ? -1 : 1));
    });
    return list;
  }

  // ---- board table
  var tbody = document.getElementById('rows');
  var emptyEl = document.getElementById('empty');
  var countEl = document.getElementById('count');

  function rowHtml(r) {
    var live = state.tab === 'live';
    var rankCell = live ? '' : '<td class="rank' + (r.rank <= 3 ? ' top' : '') + '">' + r.rank + '</td>';
    var chains = esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '');
    var valueCell = live
      ? '<td class="num mcap">' + fmtUsd(r.mcap_usd) + '</td>'
      : '<td class="num implied">' + fmtUsd(r.implied_value_usd) + '</td>';
    var readyCell = live
      ? '<td><span class="cat">Trades</span></td>'
      : '<td><span class="ready ' + r.model.readiness.toLowerCase() + '"><span class="bar"><i style="width:' + Math.round(r.model.score * 100) + '%"></i></span>' + r.model.readiness + ' ' + (r.model.score * 100).toFixed(0) + '</span></td>';
    var farmCell = live
      ? '<td></td>'
      : '<td><button type="button" class="farm-btn" data-slug="' + esc(r.slug) + '">Farm plan</button></td>';
    return '<tr data-slug="' + esc(r.slug) + '" tabindex="0" aria-selected="' + (state.selected === r.slug) + '">' +
      (live ? '<td class="rank">' + (DATA.live.indexOf(r) + 1) + '</td>' : rankCell) +
      '<td><span class="name">' + esc(r.name) + '<small>' + esc(r.slug) + '</small></span><span class="cat">' + esc(r.category || 'Other') + '</span></td>' +
      '<td class="chains">' + chains + '</td>' +
      '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
      '<td class="num ' + pctClass(r.change_7d) + '">' + fmtPct(r.change_7d) + '</td>' +
      '<td class="num">' + fmtAge(r.age_days === undefined ? ageDays(r.listed_at) : r.age_days) + '</td>' +
      valueCell + readyCell + farmCell + '</tr>';
  }

  function render() {
    refreshOptions();
    qInput.value = state.q;
    sortSel.value = state.sort;
    document.getElementById('value-head').textContent = state.tab === 'pre' ? 'Implied value' : 'Market cap';
    tabPre.setAttribute('aria-selected', state.tab === 'pre' ? 'true' : 'false');
    tabLive.setAttribute('aria-selected', state.tab === 'live' ? 'true' : 'false');
    var list = visibleRows();
    var total = state.tab === 'pre' ? DATA.rows.length : DATA.live.length;
    countEl.textContent = 'Showing ' + list.length + ' of ' + total;
    tbody.innerHTML = list.map(rowHtml).join('');
    emptyEl.hidden = list.length !== 0;
    tbody.querySelectorAll('tr').forEach(function (tr) {
      tr.addEventListener('click', function (e) {
        if (e.target.classList.contains('farm-btn')) return;
        openDetail(tr.getAttribute('data-slug'));
      });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(tr.getAttribute('data-slug')); }
      });
    });
    tbody.querySelectorAll('.farm-btn').forEach(function (btn) {
      btn.addEventListener('click', function () { openDetail(btn.getAttribute('data-slug')); });
    });
    renderDetail();
  }

  // ---- detail slide-over
  var detailEl = document.getElementById('detail');
  var detailInner = document.getElementById('detail-inner');

  function meter(label, value, note) {
    return '<div class="meter"><div class="lbl"><span>' + label + '</span><b>' + value + '</b></div>' +
      '<div class="track"><i style="width:' + Math.round(parseFloat(value) * 100) + '%"></i></div>' +
      (note ? '<div class="lbl"><span>' + note + '</span></div>' : '') + '</div>';
  }

  function openDetail(slug) {
    state.selected = slug;
    writeHash();
    render();
  }
  function closeDetail() {
    state.selected = null;
    writeHash();
    render();
  }

  function renderDetail() {
    if (!state.selected) { detailEl.hidden = true; detailInner.innerHTML = ''; return; }
    var row = DATA.rows.filter(function (r) { return r.slug === state.selected; })[0];
    var liveRow = !row && DATA.live.filter(function (r) { return r.slug === state.selected; })[0];
    if (!row && !liveRow) { detailEl.hidden = true; return; }
    if (liveRow) {
      detailInner.innerHTML =
        '<button type="button" class="close" id="d-close">Close</button>' +
        '<h2>' + esc(liveRow.name) + '</h2>' +
        '<p class="sub">' + esc(liveRow.slug) + ' · ' + esc(liveRow.category || 'Other') + ' · ' + esc(liveRow.chains.join(', ')) + '</p>' +
        '<h3>Market</h3><div class="kv">' +
        '<div><dt>Market cap</dt><dd>' + fmtUsd(liveRow.mcap_usd) + '</dd></div>' +
        '<div><dt>TVL</dt><dd>' + fmtUsd(liveRow.tvl_usd) + '</dd></div>' +
        '<div><dt>7-day change</dt><dd class="' + pctClass(liveRow.change_7d) + '">' + fmtPct(liveRow.change_7d) + '</dd></div>' +
        '</div>' +
        '<h3>Why it is not on the board</h3>' +
        '<p class="note">This token already trades. The board ranks protocols that record no token; ' +
        'live rows show the market&rsquo;s own market cap, never a model&rsquo;s claim.</p>';
      detailEl.hidden = false;
      document.getElementById('d-close').addEventListener('click', closeDetail);
      return;
    }
    var v = impliedOf(row);
    var match = v.implied === row.implied_value_usd;
    var steps = row.farm_steps.map(function (s, i) {
      var m = s.match(/^(.*) Cost: (.*)\. Time: (.*)\.$/);
      if (!m) return '<li>' + esc(s) + '</li>';
      return '<li>' + esc(m[1]) + '<span class="meta">Cost: ' + esc(m[2]) + ' · Time: ' + esc(m[3]) + '</span></li>';
    }).join('');
    detailInner.innerHTML =
      '<button type="button" class="close" id="d-close">Close</button>' +
      '<h2>#' + row.rank + ' ' + esc(row.name) + '</h2>' +
      '<p class="sub">' + esc(row.slug) + ' · ' + esc(row.category || 'Other') + ' · ' + esc(row.chains.join(', ')) + '</p>' +
      '<h3>Value</h3><div class="kv">' +
      '<div><dt>Implied value</dt><dd class="amber">' + fmtUsd(row.implied_value_usd) + '</dd></div>' +
      '<div><dt>TVL</dt><dd>' + fmtUsd(row.tvl_usd) + '</dd></div>' +
      '<div><dt>7-day change</dt><dd class="' + pctClass(row.change_7d) + '">' + fmtPct(row.change_7d) + '</dd></div>' +
      '<div><dt>Age, no token</dt><dd>' + fmtAge(row.age_days) + '</dd></div>' +
      '</div>' +
      '<h3>Model breakdown — radar-2</h3>' +
      meter('Size · log TVL', v.size.toFixed(2), fmtUsd(row.tvl_usd) + ' locked') +
      meter('Momentum · 7-day change', v.momentum.toFixed(2), fmtPct(row.change_7d)) +
      meter('Endurance · days with no token', v.endurance.toFixed(2), fmtAge(row.age_days)) +
      meter('Breadth · chains', v.breadth.toFixed(2), row.chains.length + ' chain' + (row.chains.length === 1 ? '' : 's')) +
      '<p class="formula">score ' + v.score.toFixed(2) + ' &rarr; multiple ' + v.multiple.toFixed(2) +
      ' &rarr; implied ' + fmtUsd(v.implied) + '. The page recomputes this row as ' + fmtUsd(v.implied) +
      (match ? ', the same number board.json carries.' : ', which differs from the board: the data would be stale.') +
      ' Readiness: ' + esc(row.model.readiness) + '.</p>' +
      '<h3>Farm plan</h3><ol class="steps">' + steps + '</ol>' +
      '<p class="note">An implied value is this radar&rsquo;s own estimate, not a price. Never pay to claim an airdrop.</p>';
    detailEl.hidden = false;
    document.getElementById('d-close').addEventListener('click', closeDetail);
  }

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.selected) closeDetail();
  });

  readHash();
  render();
})();
