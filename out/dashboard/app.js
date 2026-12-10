// radar-8 dashboard. Renders the board from window.RADAR (data.js) and, on
// the Model tab, refits radar-8 and radar-7 in the browser from the priced
// set shipped in data.js, re-derives every board value, and compares the
// result with the board the entry wrote. The sandbox refits radar-8 under
// different caps and re-ranks the board live.

const D = window.RADAR;
const $ = (id) => document.getElementById(id);
const fmt$ = (x) => {
  if (x === null || x === undefined) return '—';
  if (Math.abs(x) >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
  if (Math.abs(x) >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
  if (Math.abs(x) >= 1e3) return '$' + (x / 1e3).toFixed(1) + 'k';
  return '$' + Math.round(x);
};
const fmtFull = (x) => '$' + Math.round(x).toLocaleString('en-US');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pct7 = (x) => x === null || x === undefined ? '—' : (x >= 0 ? '+' : '') + x.toFixed(1) + '%';
const ageTxt = (a) => a === null || a === undefined ? '—' : a + 'd';

$('asof').textContent = D.asOf;
const A = D.accounting;
$('acct').innerHTML =
  `<div><b>${A.ranked}</b>ranked</div><div><b>${A.watchlist}</b>watchlist</div>` +
  `<div><b>${A.live}</b>live (${A.priced} priced)</div><div><b>${A.setAside}</b>set aside</div>`;
$('liveCount').textContent = `(${A.live})`;
$('asideCount').textContent = `(${A.setAside})`;

// ---------------------------------------------------- first-screen evidence
const V = D.validation, M0 = D.metrics;
const verdictLabel = { farm: 'Farm now', marginal: 'Marginal', skip: 'Skip' };
$('evidenceStrip').innerHTML = [
  ['LOO Spearman', M0.r8.spearman.toFixed(3), `128 priced, refit per fold · TVL-only ${M0.tvlOnly.toFixed(3)} · radar-7 ${M0.r7.spearman.toFixed(3)}`],
  ['OOS median miss', '×' + V.oos.medianMiss.toFixed(2), `held-out value miss · within 2× ${(V.oos.within2x * 100).toFixed(0)}% · within 3× ${(V.oos.within3x * 100).toFixed(0)}%`],
  ['Band honesty', (M0.r8.coverage * 100).toFixed(1) + '%', `LOO p8-p92 coverage (target 84%) · median width ${M0.r8.medianWidth.toFixed(1)}×`],
  ['Walk-forward', (V.walkForward.coverage * 100).toFixed(1) + '%', `coverage by listing date · Spearman ${V.walkForward.spearman.toFixed(3)} · n=${V.walkForward.n}`],
  ['Token-record odds', 'Brier ' + V.odds.brier.toFixed(3), `AUC ${V.odds.auc.toFixed(3)} · 5-fold separation check, not a launch forecast`],
  ['Terms kept', V.keptCount + '/' + V.ablation.length, `placebo: category shuffle ${V.placebo[0].spearman.toFixed(3)} · age shuffle ${V.placebo[1].spearman.toFixed(3)}`],
].map(([lab, big, small]) => `<div class="ev"><span>${lab}</span><b>${big}</b><small>${small}</small></div>`).join('');
$('acctLine').innerHTML =
  `<b>${A.total} protocols accounted:</b> <b>${A.ranked} ranked</b> pre-token (${A.watchlist}/${A.watchlist} watchlist covered · ${A.adjacent} adjacent · ${A.early} early below the $50M floor) · ` +
  `<b>${A.live} live</b> already record a token (${A.priced} priced train the model) · <b>${A.setAside} set aside</b> (${V.setAsideReasons.map((r) => `${r.reason} ${r.n}`).join(' · ')}). ` +
  `Verdicts: <b>Farm now ${V.verdictCounts.farm}</b> · Marginal ${V.verdictCounts.marginal} · Skip ${V.verdictCounts.skip}.`;
$('ablationBox').innerHTML = `<div class="abl">${V.ablation.map((a) =>
  `<div class="r"><span>${esc(a.term)}</span><span><b>${a.delta >= 0 ? '+' : ''}${a.delta.toFixed(3)}</b> <span class="${a.kept ? 'kept' : 'notkept'}">${a.kept ? 'kept' : 'not kept'}</span></span></div>`).join('')}</div>` +
  `<div class="readbox" style="margin-top:4px">Δ = LOO Spearman lost when the group is dropped (kept if Δ &gt; 0.002). Category offsets alone do not earn their place — the macro families carry that signal; the page keeps both and says so.</div>`;
$('readBox').innerHTML =
  `<b>Verdict</b> = 55% value rank + 25% band tightness + 20% relative momentum (board percentiles): Farm now ≥ 0.70, Marginal ≥ 0.45. ` +
  `<b>Implied value</b> prices a token as if the record stayed as it is — not a launch prediction. ` +
  `<b>Farm outlay</b> is the plan's full cost (capital + gas + upkeep); click any row for its 8 steps. ` +
  `Odds separate live from pre-token (mean ${V.odds.meanLive.toFixed(2)} live vs ${V.odds.meanRanked.toFixed(2)} ranked).`;

// ---------------------------------------------------------------- tabs
function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  ['board', 'live', 'aside', 'model'].forEach((v) => $('view-' + v).classList.toggle('hidden', v !== name));
  if (name === 'model') renderModel();
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

// ---------------------------------------------------------------- board
const rows = D.rows;
const bandMin = Math.log(Math.min(...rows.map((r) => r.bandLow)));
const bandMax = Math.log(Math.max(...rows.map((r) => r.bandHigh)));
const bandPos = (v) => ((Math.log(v) - bandMin) / (bandMax - bandMin)) * 100;

const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
$('catFilter').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');

function boardFiltered() {
  const q = $('q').value.trim().toLowerCase();
  const cat = $('catFilter').value;
  const tier = $('tierFilter').value;
  const verdict = $('verdictFilter').value;
  const ethOnly = $('ethOnly').checked;
  const ageOnly = $('ageOnly').checked;
  let out = rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q)) &&
    (!cat || r.category === cat) &&
    (!tier || r.tier === tier) &&
    (!verdict || r.verdict === verdict) &&
    (!ethOnly || r.ethFirst > 0.5) &&
    (!ageOnly || r.w > 0.01 || r.wy > 0.01));
  const sort = $('sortBy').value;
  if (sort === 'tvl') out = [...out].sort((a, b) => b.tvl - a.tvl);
  else if (sort === 'age') out = [...out].sort((a, b) => (b.ageDays ?? -1) - (a.ageDays ?? -1));
  else if (sort === 'change') out = [...out].sort((a, b) => (b.change7d ?? -1e9) - (a.change7d ?? -1e9));
  else if (sort === 'band') out = [...out].sort((a, b) => (a.bandHigh / a.bandLow) - (b.bandHigh / b.bandLow));
  else out = [...out].sort((a, b) => a.rank - b.rank);
  return out;
}

const pinned = [];
const MAX_PINNED = 3;

function togglePin(slug) {
  const at = pinned.indexOf(slug);
  if (at >= 0) pinned.splice(at, 1);
  else if (pinned.length < MAX_PINNED) pinned.push(slug);
  renderBoard();
}

function summaryLine(out) {
  if (!out.length) return 'No protocols match the current filters.';
  const values = out.map((r) => r.value).sort((a, b) => a - b);
  const mid = values[Math.floor(values.length / 2)];
  const watch = out.filter((r) => r.tier === 'watchlist').length;
  const aged = out.filter((r) => r.w > 0.01).length;
  const young = out.filter((r) => r.wy > 0.01).length;
  const eth = out.filter((r) => r.ethFirst > 0.5).length;
  return `<span>Median implied value <b>${fmt$(mid)}</b></span>` +
    `<span>Farm now <b>${out.filter((r) => r.verdict === 'farm').length}</b> · Marginal <b>${out.filter((r) => r.verdict === 'marginal').length}</b> · Skip <b>${out.filter((r) => r.verdict === 'skip').length}</b></span>` +
    `<span>Watchlist <b>${watch}</b> of ${out.length}</span>` +
    `<span>Age premium active <b>${aged}</b></span>` +
    `<span>Young discount active <b>${young}</b></span>` +
    `<span>Ethereum-first <b>${eth}</b></span>` +
    `<span class="kbdhint">Press <kbd>/</kbd> to search, <kbd>Esc</kbd> to close the detail drawer.</span>`;
}

function compBars(r) {
  const parts = [
    ['Scale', r.comp.scale], ['Category', r.comp.category], ['Macro', r.comp.macro],
    ['Band', r.comp.band], ['Ethereum', r.comp.eth], ['Growth', r.comp.growth], ['Age', r.comp.age],
  ];
  const span = Math.max(0.5, ...parts.map(([, v]) => Math.abs(v)));
  return parts.map(([lab, v]) => {
    const w = Math.min(100, Math.abs(v) / span * 100);
    const cls = v < 0 ? 'fill neg' : 'fill';
    const side = v < 0 ? `right:50%;width:${w / 2}%` : `left:50%;width:${w / 2}%`;
    return `<div class="cbar"><span class="lab">${lab}</span><span class="track"><span class="${cls}" style="${side}"></span></span><span class="num2">${v >= 0 ? '+' : ''}${v.toFixed(2)}</span></div>`;
  }).join('');
}

function renderCompare() {
  const bar = $('compareBar');
  if (!pinned.length) { bar.classList.add('hidden'); bar.innerHTML = ''; return; }
  bar.classList.remove('hidden');
  const cards = pinned.map((slug) => {
    const r = rows.find((x) => x.slug === slug);
    if (!r) return '';
    return `<div class="ccard"><button class="x" data-unpin="${esc(r.slug)}" aria-label="Remove from comparison">×</button>` +
      `<h4>#${r.rank} ${esc(r.name)}</h4><div class="cval">${fmtFull(r.value)}</div>` +
      `<div class="cband">band ${fmt$(r.bandLow)} – ${fmt$(r.bandHigh)} · ${r.tier} · TVL ${fmt$(r.tvl)} · age ${ageTxt(r.ageDays)} · 7d ${pct7(r.change7d)}</div>` +
      compBars(r) + `</div>`;
  }).join('');
  bar.innerHTML = `<h3>Comparison — build-up in log points (bars share one scale per card)</h3><div class="cards">${cards}</div>` +
    `<button class="clearall" id="clearPins" type="button">Clear comparison</button>`;
  bar.querySelectorAll('[data-unpin]').forEach((b) => b.addEventListener('click', () => togglePin(b.dataset.unpin)));
  $('clearPins').addEventListener('click', () => { pinned.length = 0; renderBoard(); });
}

function renderBoard() {
  const out = boardFiltered();
  $('boardCount').textContent = `showing ${out.length} of ${rows.length}`;
  $('summaryStrip').innerHTML = summaryLine(out);
  $('boardBody').innerHTML = out.map((r) => {
    const isPinned = pinned.includes(r.slug);
    return `
    <tr data-slug="${esc(r.slug)}">
      <td>${r.rank}</td>
      <td><span class="verdict ${r.verdict}">${verdictLabel[r.verdict]}</span></td>
      <td><span class="pname">${esc(r.name)}</span><br><span class="psub">${esc(r.slug)} · ${r.tier} · ${esc(r.category ?? '—')}</span></td>
      <td class="num">${fmt$(r.tvl)}</td>
      <td class="num"><b>${fmt$(r.value)}</b></td>
      <td class="bandcell"><div class="bandbar">
        <div class="bandfill" style="left:${bandPos(r.bandLow)}%;width:${Math.max(1, bandPos(r.bandHigh) - bandPos(r.bandLow))}%"></div>
        <div class="banddot" style="left:${bandPos(r.value)}%"></div></div>
        <div class="bandtxt">${fmt$(r.bandLow)} – ${fmt$(r.bandHigh)}</div></td>
      <td class="num">${fmtFull(r.outlay.total)}<br><span class="psub">${r.outlay.weeks} wks</span></td>
      <td class="num ${r.change7d === null ? '' : r.change7d >= 0 ? 'pos' : 'neg'}">${pct7(r.change7d)}</td>
      <td class="num">${ageTxt(r.ageDays)}</td>
      <td><button class="pinbtn${isPinned ? ' on' : ''}" data-pin="${esc(r.slug)}" type="button">${isPinned ? 'Pinned' : 'Pin'}</button></td>
    </tr>`;
  }).join('');
  document.querySelectorAll('#boardBody tr').forEach((tr) => tr.addEventListener('click', () => openDrawer(tr.dataset.slug)));
  document.querySelectorAll('[data-pin]').forEach((b) => b.addEventListener('click', (ev) => { ev.stopPropagation(); togglePin(b.dataset.pin); }));
  renderCompare();
}
['q', 'catFilter', 'tierFilter', 'verdictFilter', 'ethOnly', 'ageOnly', 'sortBy'].forEach((id) =>
  $(id).addEventListener('input', renderBoard));

// ---------------------------------------------------------------- drawer
function smoothedTvl(r) {
  if (r.change7d === null || r.change7d === undefined) return r.tvl;
  const prev = r.tvl / (1 + Math.max(r.change7d, -95) / 100);
  return (r.tvl + prev) / 2;
}
function openDrawer(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  const c = r.comp;
  const compRows = [
    ['Scale (intercept + 0.51·ln TVL)', c.scale],
    ['Category offset', c.category],
    ['Macro-family offset', c.macro],
    ['Chain-band offset', c.band],
    ['Ethereum-first', c.eth],
    ['Growth (relative)', c.growth],
    ['Age terms (all)', c.age],
  ].map(([k, v]) => `<div class="row"><span>${k}</span><b>${v >= 0 ? '+' : ''}${v.toFixed(3)}</b></div>`).join('');
  const facts = [
    ['TVL', fmtFull(r.tvl)],
    ['Smoothed TVL (2wk avg)', fmt$(smoothedTvl(r))],
    ['7d change', pct7(r.change7d)],
    ['Relative growth', (r.gRel >= 0 ? '+' : '') + r.gRel.toFixed(3)],
    ['Age', ageTxt(r.ageDays)],
    ['Age weight w / young', `${r.w.toFixed(2)} / ${r.wy.toFixed(2)}`],
    ['Category', esc(r.category ?? '—')],
    ['Tier', r.tier],
    ['Chains', `${r.chains.length}: ${esc(r.chains.slice(0, 4).join(', '))}${r.chains.length > 4 ? '…' : ''}`],
  ].map(([k, v]) => `<div class="row"><span>${k}</span><b>${v}</b></div>`).join('');
  const o = r.outlay;
  $('drawerBody').innerHTML = `
    <h2>#${r.rank} ${esc(r.name)}</h2>
    <div class="dsub">${esc(r.slug)} · ${esc(r.category ?? 'no category')} · ${r.tier} · listed ${esc(r.listedAt ?? '—')}</div>
    <div class="dvalue"><span class="big">${fmtFull(r.value)}</span>
      <span class="band">implied value · <span class="verdict ${r.verdict}">${verdictLabel[r.verdict]}</span> (score ${r.verdictScore.toFixed(2)})<br>band p8-p92: ${fmt$(r.bandLow)} – ${fmt$(r.bandHigh)} (${(r.bandHigh / r.bandLow).toFixed(0)}× wide) · token-record odds ${r.tokenOdds.toFixed(2)}</span></div>
    <div class="pinrow"><button class="pinbtn${pinned.includes(r.slug) ? ' on' : ''}" id="drawerPin" type="button">${pinned.includes(r.slug) ? 'Pinned for comparison' : 'Pin for comparison'}</button></div>
    <h3>Value build-up (log points)</h3><div class="comp">${compRows}</div>
    <h3>Facts</h3><div class="facts">${facts}</div>
    <h3>Farm plan — 8 steps</h3>
    <ol class="steps">${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    <div class="outlay">Outlay: capital <b>${fmtFull(o.capital)}</b> + gas <b>${fmtFull(o.gas)}</b> + upkeep <b>${fmtFull(o.weekly)}/week × ${o.weeks} weeks</b> = <b>${fmtFull(o.total)}</b> total.</div>`;
  $('drawer').classList.remove('hidden');
  $('drawerPin').addEventListener('click', () => { togglePin(r.slug); openDrawer(r.slug); });
}
$('drawerClose').addEventListener('click', () => $('drawer').classList.add('hidden'));

// ---------------------------------------------------------------- CSV export + keys
function csvCell(v) {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function downloadCsv() {
  const out = boardFiltered();
  const head = ['rank', 'name', 'slug', 'tier', 'category', 'verdict', 'verdict_score', 'token_record_odds', 'farm_outlay_usd', 'farm_weeks', 'tvl_usd', 'implied_value_usd', 'band_low_usd', 'band_high_usd', 'age_days', 'change_7d_pct', 'relative_growth', 'age_weight', 'young_weight'];
  const lines = [head.join(',')];
  out.forEach((r) => {
    lines.push([
      r.rank, csvCell(r.name), r.slug, r.tier, csvCell(r.category ?? ''),
      r.verdict, r.verdictScore.toFixed(4), r.tokenOdds.toFixed(4), r.outlay.total, r.outlay.weeks,
      Math.round(r.tvl), Math.round(r.value), Math.round(r.bandLow), Math.round(r.bandHigh),
      r.ageDays ?? '', r.change7d === null ? '' : r.change7d.toFixed(2),
      r.gRel.toFixed(4), r.w.toFixed(3), r.wy.toFixed(3),
    ].join(','));
  });
  const blob = new Blob([lines.join('\n') + '\n'], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'token-radar-board.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}
$('csvBtn').addEventListener('click', downloadCsv);

document.addEventListener('keydown', (ev) => {
  const tag = document.activeElement?.tagName;
  if (ev.key === 'Escape') { $('drawer').classList.add('hidden'); return; }
  if (ev.key === '/' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') {
    ev.preventDefault();
    showTab('board');
    $('q').focus();
  }
  if ((ev.key === 'p' || ev.key === 'P') && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') {
    const open = rows.find((r) => !$('drawer').classList.contains('hidden') && $('drawerBody').innerHTML.includes(r.slug));
    if (open) { togglePin(open.slug); openDrawer(open.slug); }
  }
});

// ---------------------------------------------------------------- live / aside
function renderLive() {
  const q = $('liveQ').value.trim().toLowerCase();
  const pricedOnly = $('pricedOnly').checked;
  const out = D.live.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q)) && (!pricedOnly || r.priced));
  $('liveShowing').textContent = `showing ${out.length} of ${D.live.length}`;
  $('liveBody').innerHTML = out.map((r) => {
    const mult = r.priced && r.mcap && r.tvl > 0 ? (r.mcap / r.tvl).toFixed(2) + '×' : '—';
    return `<tr><td><span class="pname">${esc(r.name)}</span><br><span class="pslug">${esc(r.slug)}</span></td><td>${esc(r.category ?? '—')}</td><td class="num">${fmt$(r.tvl)}</td><td class="num">${r.mcap ? fmt$(r.mcap) : '—'}</td><td class="num">${mult}</td><td>${r.priced ? 'priced · trains model' : 'token recorded'}</td></tr>`;
  }).join('');
  const pricedShown = out.filter((r) => r.priced);
  if (pricedShown.length) {
    const medMult = median(pricedShown.map((r) => r.mcap / r.tvl));
    $('liveShowing').textContent += ` · median mcap/TVL among priced shown: ${medMult.toFixed(2)}×`;
  }
}
['liveQ', 'pricedOnly'].forEach((id) => $(id).addEventListener('input', renderLive));

const reasons = [...new Set(D.setAside.map((r) => r.reason))].sort();
$('asideReason').innerHTML = '<option value="">All reasons</option>' + reasons.map((c) => `<option>${esc(c)}</option>`).join('');
function renderAside() {
  const q = $('asideQ').value.trim().toLowerCase();
  const reason = $('asideReason').value;
  const out = D.setAside.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q)) && (!reason || r.reason === reason));
  $('asideShowing').textContent = `showing ${out.length} of ${D.setAside.length}`;
  $('asideBody').innerHTML = out.map((r) => `<tr><td><span class="pname">${esc(r.name)}</span><br><span class="pslug">${esc(r.slug)}</span></td><td>${esc(r.category ?? '—')}</td><td class="num">${fmt$(r.tvl)}</td><td>${esc(r.reason)}</td></tr>`).join('');
  if (!reason && !q) {
    const tally = {};
    D.setAside.forEach((r) => { tally[r.reason] = (tally[r.reason] ?? 0) + 1; });
    const parts = Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${v}`);
    $('asideShowing').textContent += ' · ' + parts.join(' · ');
  }
}
['asideQ', 'asideReason'].forEach((id) => $(id).addEventListener('input', renderAside));

// ---------------------------------------------------------------- JS model refit
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mean = (v) => v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0;
const median = (v) => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const popVar = (v) => { if (!v.length) return 0; const m = mean(v); return mean(v.map((x) => (x - m) ** 2)); };
const sampleVar = (v) => v.length < 2 ? 0 : v.reduce((s, x) => s + (x - mean(v)) ** 2, 0) / (v.length - 1);
const quantile = (sorted, q) => {
  if (!sorted.length) return 0;
  const pos = q * (sorted.length - 1); const lo = Math.floor(pos); const hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
};
function ranks(v) {
  const order = v.map((_, i) => i).sort((a, b) => v[a] - v[b]); const r = new Array(v.length).fill(0); let i = 0;
  while (i < order.length) { let j = i; while (j + 1 < order.length && v[order[j + 1]] === v[order[i]]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[order[k]] = avg; i = j + 1; }
  return r;
}
function pearson(x, y) {
  const mx = mean(x), my = mean(y); let num = 0, dx = 0, dy = 0;
  for (let i = 0; i < x.length; i++) { num += (x[i] - mx) * (y[i] - my); dx += (x[i] - mx) ** 2; dy += (y[i] - my) ** 2; }
  return dx > 0 && dy > 0 ? num / Math.sqrt(dx * dy) : 0;
}
const spearman = (x, y) => pearson(ranks(x), ranks(y));
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const LOG_REF = Math.log(32600000);
const MACRO_OF = {
  Lending: 'credit', CDP: 'credit', 'CDP Manager': 'credit', 'Uncollateralized Lending': 'credit', 'Collateral Management': 'credit', 'Collateral Markets': 'credit',
  Dexs: 'trade', Derivatives: 'trade', Options: 'trade', 'Options Vault': 'trade', Synthetics: 'trade', 'Basis Trading': 'trade', 'Prediction Market': 'trade', 'OTC Marketplace': 'trade', 'Interest Rate Derivatives': 'trade',
  'Liquid Staking': 'stake', 'Liquid Restaking': 'stake', Restaking: 'stake', 'Staking Pool': 'stake', 'Restaked BTC': 'stake', 'Anchor BTC': 'stake', 'Decentralized BTC': 'stake',
  Bridge: 'bridge', 'Canonical Bridge': 'bridge', 'Cross Chain Bridge': 'bridge',
  Yield: 'yield', 'Yield Aggregator': 'yield', Farm: 'yield', 'Leveraged Farming': 'yield', 'Liquidity Manager': 'yield', 'Risk Curators': 'yield', 'Onchain Capital Allocator': 'yield',
  CEX: 'cex', CeDeFi: 'cex', 'Crypto Card Issuer': 'cex', Payments: 'cex',
  RWA: 'rwa', Indexes: 'rwa', Privacy: 'rwa', Chain: 'rwa', 'NFT Marketplace': 'rwa', 'Token Locker': 'rwa', Launchpad: 'rwa', 'Governance Incentives': 'rwa', Insurance: 'rwa', 'AI Agents': 'rwa', 'Decentralized AI': 'rwa', DOR: 'rwa',
  'Dual-Token Stablecoin': 'stable', 'Algo-Stables': 'stable', 'Stablecoin Wrapper': 'stable', 'Stablecoin Issuer': 'stable', 'Reserve Currency': 'stable',
};
const macroOf = (c) => MACRO_OF[c] ?? 'other';
const trap = (age, win) => {
  if (age === null) return 0;
  const x = Math.log(age + 30); const [a0, a1, b1, b0] = win.map((d) => Math.log(d + 30));
  if (x <= a0 || x >= b0) return 0; if (x < a1) return (x - a0) / (a1 - a0); if (x <= b1) return 1; return (b0 - x) / (b0 - b1);
};
const bandOf = (n) => n <= 1 ? 0 : n === 2 ? 1 : n <= 5 ? 2 : n <= 15 ? 3 : 4;
function ageDaysOf(listedAt) {
  if (!listedAt) return null;
  return Math.round((Date.parse(D.asOf + 'T00:00:00Z') - Date.parse(listedAt + 'T00:00:00Z')) / 86400000);
}
function featsOf(e, cfg) {
  const age = ageDaysOf(e.listedAt); const category = e.category ?? '(none)';
  return {
    lnT: Math.log(e.tvl), g: e.change7d === null || e.change7d === undefined ? 0 : clamp(e.change7d, cfg.gLo, cfg.gHi) / 100,
    w: trap(age, cfg.ageWin), wy: trap(age, cfg.youngWin), ageDays: age, band: bandOf(e.chains.length),
    ethFirst: e.chains[0] === 'Ethereum' ? 1 : 0, category, macro: macroOf(category),
  };
}
const CFG8 = { alpha: 0.51, passes: 10, catCap: 0.14, catWins: 1.7, tauFloor: 0.02, bandCap: 0.12, ethCap: 0.32, ethK: 5, gLo: -60, gHi: 120, gShrink: 0.7, gCap: 0.4, ageWin: [90, 180, 300, 480], ageCap: 1.0, ageK: 0, interShrink: 1, interCap: 1.0, useMacro: true, macroCap: 0.15, useYoung: true, youngWin: [30, 60, 120, 210], youngCap: 0.6, youngK: 2, useBandAge: true, useGrel: true };
const CFG7 = { ...CFG8, catCap: 0.2, interCap: 0.9, useMacro: false, useYoung: false, useBandAge: false, useGrel: false };

function groupOffsets(resid, gid, nG, cap, wins, shrinkMode, tauFloor) {
  const r = resid.map((x) => clamp(x, -wins, wins));
  const sums = new Array(nG).fill(0), cnt = new Array(nG).fill(0);
  r.forEach((v, i) => { sums[gid[i]] += v; cnt[gid[i]]++; });
  const means = sums.map((s, i) => cnt[i] > 0 ? s / cnt[i] : 0);
  let num = 0, den = 0;
  r.forEach((v, i) => { num += (v - means[gid[i]]) ** 2; });
  cnt.forEach((c) => { den += Math.max(0, c - 1); });
  const s2w = den > 0 ? num / den : 1;
  const present = cnt.map((c, i) => c > 0 ? i : -1).filter((i) => i >= 0);
  const tau2 = Math.max(tauFloor, sampleVar(present.map((i) => means[i])) - s2w * mean(present.map((i) => 1 / cnt[i])));
  const s2r = popVar(r);
  return means.map((m, i) => cnt[i] === 0 ? 0 : clamp(m * (tau2 / (tau2 + (shrinkMode === 'resid' ? s2r : s2w) / cnt[i])), -cap, cap));
}
function scalarCoef(resid, x, shrink, cap) {
  const mx = mean(x), mr = mean(resid); let den = 0, num = 0;
  x.forEach((v, i) => { den += (v - mx) ** 2; num += (v - mx) * (resid[i] - mr); });
  return den === 0 ? 0 : clamp((num / den) * shrink, -cap, cap);
}
function binaryCoef(resid, x, k, cap, wins) {
  const r = resid.map((v) => clamp(v, -wins, wins));
  const a = r.filter((_, i) => x[i] > 0.5), b = r.filter((_, i) => x[i] <= 0.5);
  if (!a.length || !b.length) return 0;
  return clamp((median(a) - median(b)) * (a.length / (a.length + k)), -cap, cap);
}
function fitJS(train, cfg) {
  const cats = [...new Set(train.map((r) => r.f.category))].sort();
  const catIdx = new Map(cats.map((c, i) => [c, i]));
  const gid = train.map((r) => catIdx.get(r.f.category));
  const macros = [...new Set(train.map((r) => r.f.macro))].sort();
  const macIdx = new Map(macros.map((c, i) => [c, i]));
  const mgid = train.map((r) => macIdx.get(r.f.macro));
  const ethMean = mean(train.map((r) => r.f.ethFirst));
  const catMedianG = {};
  cats.forEach((c) => { catMedianG[c] = median(train.filter((r) => r.f.category === c).map((r) => r.f.g)); });
  const fit = {
    cfg, intercept: median(train.map((r) => r.y - cfg.alpha * r.f.lnT)),
    catOff: {}, macroOff: {}, bandOff: [0, 0, 0, 0, 0], ethCoef: 0, ethMean,
    gCoef: 0, catMedianG, ageCoef: 0, youngCoef: 0, ageSizeCoef: 0, ageMomCoef: 0,
    catAge: {}, bandAge: [0, 0, 0, 0, 0],
  };
  cats.forEach((c) => { fit.catOff[c] = 0; fit.catAge[c] = 0; });
  macros.forEach((c) => { fit.macroOff[c] = 0; });
  const gRel = (f) => cfg.useGrel ? f.g - (fit.catMedianG[f.category] ?? 0) : f.g;
  const predict = (f) => fit.intercept + cfg.alpha * f.lnT + (fit.catOff[f.category] ?? 0)
    + (cfg.useMacro ? (fit.macroOff[f.macro] ?? 0) : 0) + fit.bandOff[f.band]
    + fit.ethCoef * (f.ethFirst - ethMean) + fit.gCoef * gRel(f)
    + fit.ageCoef * f.w + fit.youngCoef * f.wy + fit.ageSizeCoef * f.w * (f.lnT - LOG_REF)
    + (fit.catAge[f.category] ?? 0) * f.w + fit.bandAge[f.band] * f.w + fit.ageMomCoef * gRel(f) * f.w;
  const partial = (drop) => train.map((r) => r.y - (predict(r.f) - drop(r.f)));
  for (let pass = 0; pass < cfg.passes; pass++) {
    fit.intercept += median(train.map((r) => r.y - predict(r.f)));
    { const off = groupOffsets(partial((f) => fit.catOff[f.category] ?? 0), gid, cats.length, cfg.catCap, cfg.catWins, 'within', cfg.tauFloor); cats.forEach((c, i) => { fit.catOff[c] = off[i]; }); }
    if (cfg.useMacro) { const off = groupOffsets(partial((f) => fit.macroOff[f.macro] ?? 0), mgid, macros.length, cfg.macroCap, cfg.catWins, 'within', cfg.tauFloor); macros.forEach((c, i) => { fit.macroOff[c] = off[i]; }); }
    fit.bandOff = groupOffsets(partial((f) => fit.bandOff[f.band]), train.map((r) => r.f.band), 5, cfg.bandCap, cfg.catWins, 'within', cfg.tauFloor);
    fit.ethCoef = binaryCoef(partial((f) => fit.ethCoef * (f.ethFirst - ethMean)), train.map((r) => r.f.ethFirst), cfg.ethK, cfg.ethCap, cfg.catWins);
    fit.gCoef = scalarCoef(partial((f) => fit.gCoef * gRel(f)), train.map((r) => gRel(r.f)), cfg.gShrink, cfg.gCap);
    { const resid = partial((f) => fit.ageCoef * f.w); const inside = resid.filter((_, i) => train[i].f.w >= 0.999); if (inside.length) fit.ageCoef = clamp(median(inside) * (inside.length / (inside.length + cfg.ageK)), -cfg.ageCap, cfg.ageCap); }
    fit.ageSizeCoef = scalarCoef(partial((f) => fit.ageSizeCoef * f.w * (f.lnT - LOG_REF)), train.map((r) => r.f.w * (r.f.lnT - LOG_REF)), cfg.interShrink, cfg.interCap);
    fit.ageMomCoef = scalarCoef(partial((f) => fit.ageMomCoef * gRel(f) * f.w), train.map((r) => gRel(r.f) * r.f.w), cfg.interShrink, cfg.interCap);
    { const resid = partial((f) => (fit.catAge[f.category] ?? 0) * f.w);
      cats.forEach((c) => { const sel = train.map((r, i) => r.f.category === c ? i : -1).filter((i) => i >= 0); fit.catAge[c] = sel.length >= 4 ? scalarCoef(sel.map((i) => resid[i]), sel.map((i) => train[i].f.w), cfg.interShrink, cfg.interCap) : 0; }); }
    if (cfg.useYoung) { const resid = partial((f) => fit.youngCoef * f.wy); const inside = resid.filter((_, i) => train[i].f.wy >= 0.999); fit.youngCoef = inside.length ? clamp(median(inside) * (inside.length / (inside.length + cfg.youngK)), -cfg.youngCap, cfg.youngCap) : scalarCoef(resid, train.map((r) => r.f.wy), cfg.interShrink, cfg.youngCap); }
    if (cfg.useBandAge) { const resid = partial((f) => fit.bandAge[f.band] * f.w);
      for (let b = 0; b < 5; b++) { const sel = train.map((r, i) => r.f.band === b ? i : -1).filter((i) => i >= 0); fit.bandAge[b] = sel.length >= 4 ? scalarCoef(sel.map((i) => resid[i]), sel.map((i) => train[i].f.w), cfg.interShrink, cfg.interCap) : 0; } }
  }
  fit.predict = predict;
  return fit;
}
function looJS(cfg) {
  const train = D.pricedSet.map((e) => ({ f: featsOf(e, cfg), y: Math.log(e.mcap) }));
  const preds = train.map((row, k) => fitJS(train.filter((_, i) => i !== k), cfg).predict(row.f));
  return { preds, y: train.map((r) => r.y), spear: spearman(preds, train.map((r) => r.y)) };
}

// ---------------------------------------------------------------- model tab
let modelRendered = false;
function ageCurveSVG() {
  const P = D.params;
  const W = 560, H = 150, padL = 34, padB = 20, padT = 8;
  const xOf = (age) => padL + ((Math.log(age + 30) - Math.log(40)) / (Math.log(2030) - Math.log(40))) * (W - padL - 8);
  const yMax = 1.6, yMin = -0.6;
  const yOf = (v) => padT + ((yMax - v) / (yMax - yMin)) * (H - padT - padB);
  const prem = (age) => P.ageCoef * trap(age, P.ageWin) + P.youngCoef * trap(age, P.youngWin);
  let d = '';
  for (let age = 10; age <= 2000; age += 10) d += (age === 10 ? 'M' : 'L') + xOf(age).toFixed(1) + ',' + yOf(prem(age)).toFixed(1) + ' ';
  const rug = D.pricedSet.map((e) => ageDaysOf(e.listedAt)).filter((a) => a !== null)
    .map((a) => `<line x1="${xOf(a).toFixed(1)}" y1="${H - padB}" x2="${xOf(a).toFixed(1)}" y2="${H - padB - 6}" stroke="#8aa3b8" stroke-width="1"/>`).join('');
  const ticks = [30, 90, 180, 300, 480, 900, 1800].map((a) => `<text x="${xOf(a).toFixed(1)}" y="${H - 6}" font-size="9" fill="#5b6b7d" text-anchor="middle">${a}d</text>`).join('');
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Age premium curve">
    <line x1="${padL}" y1="${yOf(0)}" x2="${W - 8}" y2="${yOf(0)}" stroke="#d9e2ec"/>
    <path d="${d}" fill="none" stroke="#0e7c7b" stroke-width="2.2"/>
    ${rug}${ticks}
    <text x="4" y="${yOf(1)}" font-size="9" fill="#5b6b7d">+1.0</text>
    <text x="4" y="${yOf(0)}" font-size="9" fill="#5b6b7d">0</text>
    <text x="${xOf(240)}" y="${yOf(prem(240)) - 6}" font-size="10" fill="#0a5e5d" text-anchor="middle">age premium (log pts)</text>
    <text x="${xOf(85)}" y="${yOf(prem(85)) - 6}" font-size="10" fill="#0a5e5d" text-anchor="middle">young</text>
  </svg>`;
}
function renderModel() {
  if (modelRendered) return;
  modelRendered = true;
  const M = D.metrics, P = D.params;
  // recompute-check in the browser: refit both models from the shipped
  // priced set and compare against the board this entry wrote. The 0.05%
  // tolerance covers float ordering only; the values come from the same fit.
  const loo8 = looJS(CFG8), loo7 = looJS(CFG7);
  const fit8 = fitJS(D.pricedSet.map((e) => ({ f: featsOf(e, CFG8), y: Math.log(e.mcap) })), CFG8);
  let maxDev = 0;
  rows.forEach((r) => {
    const v = Math.exp(fit8.predict(featsOf({ category: r.category, chains: r.chains, tvl: r.tvl, change7d: r.change7d, listedAt: r.listedAt }, CFG8)));
    maxDev = Math.max(maxDev, Math.abs(v - r.value) / r.value * 100);
  });
  const rand = rng(20261208); let wins = 0; const diffs = [];
  for (let t = 0; t < 2000; t++) {
    const idx = Array.from({ length: loo8.y.length }, () => Math.floor(rand() * loo8.y.length));
    const ys = idx.map((i) => loo8.y[i]);
    const dd = spearman(idx.map((i) => loo8.preds[i]), ys) - spearman(idx.map((i) => loo7.preds[i]), ys);
    diffs.push(dd); if (dd > 0) wins++;
  }
  diffs.sort((a, b) => a - b);
  const pWin = wins / 2000;
  const mrow = (label, a, b, f = (x) => x.toFixed(4)) => `<tr><td>${label}</td><td><b>${f(a)}</b></td><td>${f(b)}</td></tr>`;
  const residuals = D.pricedSet.map((e, i) => ({
    name: e.name, slug: e.slug, category: e.category ?? '—',
    actual: e.mcap, predicted: Math.exp(loo8.preds[i]),
    resid: Math.log(e.mcap) - loo8.preds[i],
  })).sort((a, b) => Math.abs(b.resid) - Math.abs(a.resid)).slice(0, 10);
  const byCat = {};
  D.pricedSet.forEach((e) => {
    const c = e.category ?? '(none)';
    (byCat[c] = byCat[c] ?? []).push(e.mcap / e.tvl);
  });
  const multiples = Object.entries(byCat)
    .map(([category, v]) => ({ category, n: v.length, med: median(v) }))
    .sort((a, b) => b.med - a.med);
  const lead = rows[0];
  const residRows = residuals.map((r) => `<tr><td>${esc(r.name)}</td><td>${esc(r.category)}</td><td>${fmt$(r.actual)}</td><td>${fmt$(r.predicted)}</td><td>${r.resid >= 0 ? '+' : ''}${r.resid.toFixed(2)}</td></tr>`).join('');
  const multRows = multiples.map((m) => `<tr><td>${esc(m.category)}</td><td>${m.n}</td><td>${m.med.toFixed(2)}×</td></tr>`).join('');
  const scenarios = [
    ['Shipped radar-8', {}],
    ['Age premium capped at 0.5', { ageCap: 0.5 }],
    ['Age premium capped at 1.4', { ageCap: 1.4 }],
    ['Category offsets capped at 0.05', { catCap: 0.05 }],
    ['Macro-family offsets off', { macroCap: 0 }],
    ['Young discount off', { youngCap: 0 }],
    ['Growth term off', { gCap: 0 }],
  ].map(([label, over]) => {
    const cfg = { ...CFG8, ...over };
    const fit = fitJS(D.pricedSet.map((e) => ({ f: featsOf(e, cfg), y: Math.log(e.mcap) })), cfg);
    const scored = rows.map((r) => ({
      r, v: Math.exp(fit.predict(featsOf({ category: r.category, chains: r.chains, tvl: r.tvl, change7d: r.change7d, listedAt: r.listedAt }, cfg))),
    })).sort((a, b) => b.v - a.v);
    const leadAt = scored.findIndex((s) => s.r.slug === lead.slug);
    return { label, leadValue: scored[leadAt].v, leadRank: leadAt + 1, top: scored.slice(0, 3).map((s) => s.r.name).join(', ') };
  });
  const scenRows = scenarios.map((s) => `<tr><td>${esc(s.label)}</td><td>${fmt$(s.leadValue)}</td><td>#${s.leadRank}</td><td style="text-align:left">${esc(s.top)}</td></tr>`).join('');
  $('modelBody').innerHTML = `
  <div class="modelgrid">
    <div class="card"><h3>Validation: ablation + placebo (LOO Spearman, full model ${M.r8.spearman.toFixed(4)})</h3>
      <table class="mtable"><tr><th>Term group dropped</th><th>Spearman</th><th>Δ vs full</th><th>Kept?</th></tr>
      ${V.ablation.map((a) => `<tr><td>${esc(a.term)}</td><td>${a.spearman.toFixed(4)}</td><td>${a.delta >= 0 ? '+' : ''}${a.delta.toFixed(4)}</td><td class="${a.kept ? 'kept' : 'notkept'}">${a.kept ? 'kept' : 'not kept'}</td></tr>`).join('')}
      ${V.placebo.map((p) => `<tr><td>Placebo: ${esc(p.name)}</td><td>${p.spearman.toFixed(4)}</td><td>${(M.r8.spearman - p.spearman) >= 0 ? '+' : ''}${(M.r8.spearman - p.spearman).toFixed(4)}</td><td>rejected</td></tr>`).join('')}
      </table>
      <p class="honest">Each ablation refits all 128 leave-one-out folds with one term group removed; kept means the drop costs more than 0.002 Spearman. Category offsets fail that test on their own — the macro families carry the category signal — and both placebos score below the real labels, so the terms are not fitting noise labels.</p>
    </div>
    <div class="card"><h3>Validation: out-of-sample, walk-forward, separation</h3>
      <table class="mtable"><tr><th>Check</th><th>Result</th></tr>
      <tr><td>OOS median miss (LOO)</td><td>×${V.oos.medianMiss.toFixed(2)}</td></tr>
      <tr><td>OOS within 2× / 3×</td><td>${(V.oos.within2x * 100).toFixed(1)}% / ${(V.oos.within3x * 100).toFixed(1)}%</td></tr>
      <tr><td>LOO band coverage p8-p92</td><td>${(M.r8.coverage * 100).toFixed(1)}% (target 84%)</td></tr>
      <tr><td>Walk-forward coverage</td><td>${(V.walkForward.coverage * 100).toFixed(1)}% · Spearman ${V.walkForward.spearman.toFixed(3)} · n=${V.walkForward.n}</td></tr>
      <tr><td>Token-record odds (5-fold)</td><td>Brier ${V.odds.brier.toFixed(3)} · AUC ${V.odds.auc.toFixed(3)}</td></tr>
      <tr><td>Mean odds live vs ranked</td><td>${V.odds.meanLive.toFixed(2)} vs ${V.odds.meanRanked.toFixed(2)}</td></tr>
      </table>
      <p class="honest">Walk-forward trains only on earlier-listed priced protocols and predicts later ones, so it is the harshest check here and the ranking weakens under it; the band also covers less than its 84% target. The odds model only checks that live and pre-token protocols separate (base rate ${(V.odds.baseRate * 100).toFixed(1)}%); it never forecasts a launch. Verdicts: Farm now ${V.verdictCounts.farm}, Marginal ${V.verdictCounts.marginal}, Skip ${V.verdictCounts.skip} (55% rank + 25% band tightness + 20% momentum).</p>
    </div>
  </div>
  <div class="modelgrid">
    <div class="card"><h3>Leave-one-out metrics (n=128 priced, refit per fold)</h3>
      <table class="mtable"><tr><th>Metric</th><th>radar-8</th><th>radar-7</th></tr>
      ${mrow('Spearman', M.r8.spearman, M.r7.spearman)}
      ${mrow('Kendall tau', M.r8.kendall, M.r7.kendall)}
      ${mrow('Median APE', M.r8.medianApe, M.r7.medianApe)}
      ${mrow('Mean |log error|', M.r8.meanAbsLog, M.r7.meanAbsLog)}
      ${mrow('Band coverage (p8-p92)', M.r8.coverage, M.r7.coverage)}
      ${mrow('Band median width', M.r8.medianWidth, M.r7.medianWidth, (x) => x.toFixed(1) + '×')}
      </table>
      <p class="honest">Paired bootstrap vs radar-7 (2,000 resamples): <b>P(radar-8 better) ${(M.boot.pWin * 100).toFixed(1)}%</b>, median Spearman difference ${M.boot.medianDiff >= 0 ? '+' : ''}${M.boot.medianDiff.toFixed(4)}, 90% interval [${M.boot.lo90.toFixed(4)}, ${M.boot.hi90.toFixed(4)}]. Ranking by TVL alone scores ${M.tvlOnly.toFixed(4)}. Median APE is slightly worse than radar-7 while Spearman, Kendall and mean log error improve; the trade is stated, not hidden.</p>
      <p class="honest">Recompute-check (this page refits both models from the shipped priced set): radar-8 LOO Spearman ${loo8.spear.toFixed(4)}, radar-7 ${loo7.spear.toFixed(4)}, bootstrap P ${(pWin * 100).toFixed(1)}%; largest board-value deviation <span class="checkok">${maxDev.toFixed(3)}%</span> (tolerance 0.05%).</p>
    </div>
    <div class="card"><h3>The model</h3>
      <div class="formula">log value = intercept + 0.51·ln(TVL)
  + category offset (EB, cap ±0.14)
  + macro-family offset (EB, cap ±0.15)
  + chain-band offset (EB, cap ±0.12)
  + Ethereum-first (median diff, cap ±0.32)
  + growth coef · (g − category median g)
  + age premium · trapezoid(age; 90,180,300,480)
  + young term · trapezoid(age; 30,60,120,210)
  + age-size · w·(ln TVL − ln $32.6M)
  + age-momentum · g_rel·w
  + category age slope · w   (per category)
  + band age slope · w       (per chain band)</div>
      <p class="honest">Fitted on the full priced set: base multiple ${P.baseMultiple.toFixed(4)} at $32.6M TVL, Ethereum-first ×${Math.exp(P.ethCoef).toFixed(2)} (n=${P.ethN}), growth coef ${P.gCoef.toFixed(2)}, age premium ×${Math.exp(P.ageCoef).toFixed(2)}, young term ×${Math.exp(P.youngCoef).toFixed(2)} (a discount), age-size ${P.ageSizeCoef.toFixed(2)}, age-momentum ${P.ageMomCoef.toFixed(2)}. Category offsets at the ±0.14 cap: ${P.catAtCap} of ${P.catCount}.</p>
    </div>
  </div>
  <div class="modelgrid">
    <div class="card"><h3>Age premium curve + priced ages (rug)</h3>${ageCurveSVG()}
      <p class="honest">Premium full at 180-300 days; young discount at 60-120 days. Priced protocols in the windows: ${P.fullWindowN} and ${P.youngFullN}. Both terms are capped; the LOO metrics price the fragility in.</p>
    </div>
    <div class="card"><h3>Honesty notes</h3>
      <ul class="honest">
        <li>The age premium rests on ${P.fullWindowN} priced protocols, the young term on ${P.youngFullN}; both are capped medians, refit per fold. Four of five band age slopes sit at their ±1.0 cap.</li>
        <li>Relative growth subtracts the category median 7-day change, so a market-wide week is not momentum. Categories with no priced protocol use zero.</li>
        <li>The band is wide by construction: the residual spread is large and the p8-p92 band says so.</li>
        <li>33 of 128 priced protocols have no listed date; they get no age premium rather than an invented one.</li>
        <li>Implied value prices a token as if the record stayed as it is. It says nothing about whether a token will launch.</li>
      </ul>
    </div>
  </div>
  <div class="modelgrid">
    <div class="card"><h3>Largest leave-one-out misses (priced set)</h3>
      <p class="honest">Each row holds one priced protocol out and refits on the other 127. Residual +1.00 means it trades about 2.7× above the model's expectation.</p>
      <table class="mtable"><tr><th>Protocol</th><th>Category</th><th>Actual</th><th>Predicted</th><th>Residual</th></tr>
      ${residRows}
      </table>
      <p class="honest">These ten are the model's worst misses, shown rather than trimmed.</p>
    </div>
    <div class="card"><h3>What the priced set pays per TVL dollar</h3>
      <p class="honest">Median mcap/TVL by category — the raw material the offsets are fitted from, before shrinkage and caps.</p>
      <table class="mtable"><tr><th>Category</th><th>n</th><th>Median mcap/TVL</th></tr>
      ${multRows}
      </table>
      <p class="honest">Single-protocol categories show that protocol's own multiple; fitted offsets are capped at ±0.14 instead of trusting it.</p>
    </div>
  </div>
  <div class="card"><h3>How to read the band, with the current leader</h3>
    <p class="honest">The board value is a point estimate; the band runs from the 8th to the 92nd percentile of leave-one-out residuals, blended toward the protocol's category where it has enough priced protocols.</p>
    <p class="honest">For ${esc(lead.name)} (#1): ${fmtFull(lead.value)}, band ${fmt$(lead.bandLow)} to ${fmt$(lead.bandHigh)} (${(lead.bandHigh / lead.bandLow).toFixed(0)}×). Protocols with records like this have traded anywhere in that range; TVL, age, category and growth cannot honestly narrow it further.</p>
    <p class="honest">Sort by band width to find the tightest claims — usually large, old, Ethereum-first protocols with many priced neighbours.</p>
  </div>
  <div class="card"><h3>What would have to change to move the leader</h3>
    <p class="honest">Each row refits radar-8 with one cap changed and re-ranks the board, tracking ${esc(lead.name)} (#1 as shipped). A row that barely moves it is not what the ranking rests on; a row that drops it shows the dependence plainly.</p>
    <table class="mtable"><tr><th>Scenario</th><th>Leader value</th><th>Leader rank</th><th>Top 3 under the scenario</th></tr>
    ${scenRows}
    </table>
    <p class="honest">The age rows matter most: the leader sits in the full age window, so halving the age cap roughly halves its premium. That is the model's largest bet, fitted from six priced protocols and priced into the LOO metrics.</p>
  </div>
  <div class="modelgrid">
    <div class="card"><h3>Glossary, in plain words</h3>
      <ul class="honest">
        <li><b>Implied value:</b> what a token would be worth today if the record (TVL, age, category, growth) stayed as the snapshot shows it.</li>
        <li><b>Priced set:</b> the 128 live protocols with a market cap — the model's only evidence.</li>
        <li><b>Leave-one-out:</b> hide one priced protocol, refit on 127, predict the hidden one; repeat 128 times. Metrics come from held-out predictions only.</li>
        <li><b>Shrinkage (EB):</b> offsets pulled toward zero by group size, so thin categories get small offsets.</li>
        <li><b>Tiers:</b> watchlist / adjacent / early steer farm capital only, never the value.</li>
        <li><b>Relative growth:</b> 7-day change minus the category median, so a market-wide week is not momentum.</li>
        <li><b>Age premium:</b> extra value at 180-300 days listed, fading by 480; the young term discounts 60-120 days.</li>
      </ul>
    </div>
    <div class="card"><h3>What would change this ranking</h3>
      <ul class="honest">
        <li>A new snapshot: everything is computed from 2026-11-14; a protocol whose TVL doubled since is ranked on its old record.</li>
        <li>More priced protocols in the age windows: six carry the age premium, two the young discount. More evidence would confirm or shrink both, and the board top would move.</li>
        <li>Points-program evidence: the snapshot cannot show a confirmed no-token stance, which should remove a protocol from any launch radar.</li>
        <li>Fees and revenue: equal-TVL protocols with different fee income are priced alike; the snapshot has no fee field.</li>
        <li>A token launching: the protocol leaves this board, joins the priced set, and every offset refits.</li>
      </ul>
      <p class="honest">The sandbox refits under other caps so any reader can watch the top five change.</p>
    </div>
  </div>
  <div class="modelgrid">
    <div class="card"><h3>Category offsets + age slopes</h3>
      <table class="mtable"><tr><th>Category</th><th>n</th><th>Offset</th><th>Age slope</th><th>Median g</th></tr>
      ${D.catOffsets.map((c) => `<tr><td>${esc(c.category)}</td><td>${c.n}</td><td>${c.offset >= 0 ? '+' : ''}${c.offset.toFixed(3)}</td><td>${c.ageSlope >= 0 ? '+' : ''}${c.ageSlope.toFixed(2)}</td><td>${c.medianG >= 0 ? '+' : ''}${c.medianG.toFixed(3)}</td></tr>`).join('')}
      </table></div>
    <div>
      <div class="card"><h3>Macro-family offsets</h3>
        <table class="mtable"><tr><th>Family</th><th>n</th><th>Offset</th></tr>
        ${D.macroOffsets.map((c) => `<tr><td>${esc(c.macro)}</td><td>${c.n}</td><td>${c.offset >= 0 ? '+' : ''}${c.offset.toFixed(3)}</td></tr>`).join('')}
        </table></div>
      <div class="card"><h3>Chain bands: offset + age slope</h3>
        <table class="mtable"><tr><th>Band</th><th>Offset</th><th>Age slope</th></tr>
        ${P.bandLabels.map((b, i) => `<tr><td>${esc(b)}</td><td>${P.bandOff[i] >= 0 ? '+' : ''}${P.bandOff[i].toFixed(3)}</td><td>${P.bandAge[i] >= 0 ? '+' : ''}${P.bandAge[i].toFixed(2)}</td></tr>`).join('')}
        </table></div>
      <div class="card"><h3>Sandbox: refit radar-8 under other caps</h3>
        <div class="sliders">
          <label>alpha <output id="sbAlphaO">0.51</output><input type="range" id="sbAlpha" min="0.35" max="0.65" step="0.01" value="0.51"></label>
          <label>category cap <output id="sbCatO">0.14</output><input type="range" id="sbCat" min="0.05" max="0.30" step="0.01" value="0.14"></label>
          <label>macro cap <output id="sbMacroO">0.15</output><input type="range" id="sbMacro" min="0" max="0.30" step="0.01" value="0.15"></label>
          <label>growth cap <output id="sbGO">0.40</output><input type="range" id="sbG" min="0" max="0.80" step="0.05" value="0.40"></label>
          <label>age cap <output id="sbAgeO">1.00</output><input type="range" id="sbAge" min="0.20" max="1.40" step="0.05" value="1.00"></label>
          <label>interaction cap <output id="sbInterO">1.00</output><input type="range" id="sbInter" min="0.30" max="1.50" step="0.05" value="1.00"></label>
        </div>
        <div class="sandboxout" id="sandboxOut"></div>
      </div>
    </div>
  </div>`;
  const runSandbox = () => {
    const cfg = { ...CFG8, alpha: parseFloat($('sbAlpha').value), catCap: parseFloat($('sbCat').value), macroCap: parseFloat($('sbMacro').value), gCap: parseFloat($('sbG').value), ageCap: parseFloat($('sbAge').value), interCap: parseFloat($('sbInter').value) };
    $('sbAlphaO').textContent = cfg.alpha.toFixed(2); $('sbCatO').textContent = cfg.catCap.toFixed(2);
    $('sbMacroO').textContent = cfg.macroCap.toFixed(2); $('sbGO').textContent = cfg.gCap.toFixed(2);
    $('sbAgeO').textContent = cfg.ageCap.toFixed(2); $('sbInterO').textContent = cfg.interCap.toFixed(2);
    const loo = looJS(cfg);
    const fit = fitJS(D.pricedSet.map((e) => ({ f: featsOf(e, cfg), y: Math.log(e.mcap) })), cfg);
    const reranked = rows.map((r) => ({ r, v: Math.exp(fit.predict(featsOf({ category: r.category, chains: r.chains, tvl: r.tvl, change7d: r.change7d, listedAt: r.listedAt }, cfg))) }))
      .sort((a, b) => b.v - a.v).slice(0, 5);
    $('sandboxOut').innerHTML = `LOO Spearman under these caps: <b>${loo.spear.toFixed(4)}</b> (shipped radar-8: ${M.r8.spearman.toFixed(4)}). New top 5:<ol>${reranked.map(({ r, v }) => `<li>${esc(r.name)} — ${fmt$(v)} (board #${r.rank})</li>`).join('')}</ol>`;
  };
  ['sbAlpha', 'sbCat', 'sbMacro', 'sbG', 'sbAge', 'sbInter'].forEach((id) => $(id).addEventListener('input', runSandbox));
  runSandbox();
}

// ---------------------------------------------------------------- init + shot states
renderBoard();
renderLive();
renderAside();
const shot = new URLSearchParams(location.search).get('shot');
if (shot === 'detail') openDrawer(rows[0].slug);
else if (shot === 'compare') { pinned.push(rows[0].slug, rows[3].slug); renderBoard(); }
else if (shot === 'filtered') { $('tierFilter').value = 'watchlist'; $('ageOnly').checked = true; renderBoard(); }
else if (shot === 'model') showTab('model');
else if (shot === 'live') showTab('live');
