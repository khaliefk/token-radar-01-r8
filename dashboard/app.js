// Token Radar dashboard. Reads window.RADAR (written by main.ts into
// ../data.js) and renders the board, the evidence strip, the detail drawer
// and the model page. No network, no framework: plain DOM and string builds.

const D = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function usd(x) {
  if (x === null || x === undefined) return '—';
  const a = Math.abs(x);
  if (a >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return '$' + (x / 1e3).toFixed(1) + 'k';
  return '$' + Math.round(x);
}
function pct(x, digits = 1) { return (x * 100).toFixed(digits) + '%'; }
function num(x, digits = 3) { return Number(x).toFixed(digits); }
function ageText(days) {
  if (days === null || days === undefined) return 'unknown';
  if (days < 90) return days + 'd';
  if (days < 730) return Math.round(days / 30.4) + ' mo';
  return (days / 365).toFixed(1) + ' yr';
}
function verdictLabel(v) { return v === 'farm' ? 'Farm now' : v === 'marginal' ? 'Marginal' : 'Skip'; }

// --- header, evidence strip, accounting ------------------------------------

$('asof').textContent = 'Snapshot as of ' + D.asOf + '.';
$('modelName').textContent = D.modelName;
$('headSpearman').textContent = num(D.metrics.loo.spearman);
$('headRows').textContent = D.accounting.ranked;

(function renderStrip() {
  const m = D.metrics.loo;
  const v = D.validation;
  const cards = [
    ['LOO Spearman', num(m.spearman), 'TVL-only ' + num(D.metrics.tvlOnly) + ' · beats scale-only in ' + pct(D.metrics.boot.pWin, 0) + ' of bootstraps'],
    ['Out-of-sample miss', '×' + num(m.medianMiss, 2), 'median |error| · RMSE log ' + num(m.rmseLog, 2) + ' · within 2× ' + pct(m.within2x, 0)],
    ['Band honesty', pct(m.coverage), 'target 84% · median width ×' + num(m.medianWidth, 0)],
    ['Walk-forward', pct(v.walkForward.coverage), 'coverage · Spearman ' + num(v.walkForward.spearman, 2) + ' · n=' + v.walkForward.n],
    ['Token-record odds', num(v.odds.brier), 'Brier · AUC ' + num(v.odds.auc, 2) + ' · base rate ' + pct(v.odds.baseRate, 0)],
    ['Terms kept', v.keptCount + '/' + v.ablation.length, 'placebo ' + num(v.placebo[0].spearman, 2) + ' / ' + num(v.placebo[1].spearman, 2) + ' vs real ' + num(m.spearman, 2)],
  ];
  $('evidenceStrip').innerHTML = cards
    .map(([lbl, big, small]) => `<div class="card"><div class="lbl">${esc(lbl)}</div><div class="big">${esc(big)}</div><div class="small">${esc(small)}</div></div>`)
    .join('');
})();

(function renderAccounting() {
  const a = D.accounting;
  const reasons = D.validation.setAsideReasons.map((r) => `${esc(r.reason)} ${r.n}`).join(', ');
  const vc = D.validation.verdictCounts;
  $('accountingBar').innerHTML =
    `<b>${a.total}</b> protocols = <b>${a.ranked}</b> ranked (${a.watchlist}/${a.watchlist} watchlist, ${a.adjacent} adjacent, ${a.early} early) ` +
    `+ <b>${a.live}</b> live tokens (${a.priced} priced, the fit set) + <b>${a.setAside}</b> set aside (${reasons}). ` +
    `Verdicts: <b>${vc.farm}</b> farm now, <b>${vc.marginal}</b> marginal, <b>${vc.skip}</b> skip.`;
})();

(function renderPanels() {
  const v = D.validation;
  const rows = v.ablation
    .map((a) => {
      const w = Math.min(100, Math.abs(a.delta) * 1400);
      const color = a.kept ? 'var(--farm)' : 'var(--bad)';
      return `<div class="ablrow"><span>${esc(a.term)}</span><span class="bar"><span class="fill" style="width:${w}%;background:${color}"></span></span><span>${a.kept ? '+' : ''}${num(a.delta, 4)} ${a.kept ? 'kept' : 'dropped'}</span></div>`;
    })
    .join('');
  $('ablationPanel').innerHTML =
    `<h2>What earns its place</h2><p>Each term group dropped and the whole leave-one-out refit. Bars show the Spearman the term adds.</p>${rows}` +
    `<p>Placebos: shuffled category labels score ${num(v.placebo[0].spearman)}, shuffled ages ${num(v.placebo[1].spearman)}, against the real ${num(D.metrics.loo.spearman)}. A term that cannot beat its placebo is not evidence.</p>`;
  $('howtoPanel').innerHTML =
    `<h2>How to read this board</h2>` +
    `<p><b>Implied value</b> is what a token could be worth if the protocol's record stayed as it is, from a model fit on the ${D.accounting.priced} protocols that already record a market cap. It does not predict a launch.</p>` +
    `<p><b>Verdict</b> mixes three percentiles: rank (55%), band tightness (25%) and momentum (20%). Farm now ≥ 0.70, Marginal ≥ 0.45. A high value with a wide band and fading momentum can still be a Skip.</p>` +
    `<p><b>Band p8–p92</b> is the leave-one-out error band for the protocol's category. Wide means the model has seen this kind of protocol miss by a lot.</p>` +
    `<p><b>Farm outlay</b> is the plan's total cost: working capital plus gas over the plan's weeks. <b>Odds</b> is a diagnostic: how live-token-like the record looks, not a launch probability.</p>`;
})();

// --- board ------------------------------------------------------------------

const pinned = new Set();
const state = { verdict: '', tier: '', category: '', search: '', sort: 'rank' };

(function fillCategories() {
  const cats = [...new Set(D.rows.map((r) => r.category))].sort();
  $('fCategory').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
})();

function visibleRows() {
  let rows = D.rows.filter((r) =>
    (!state.verdict || r.verdict === state.verdict) &&
    (!state.tier || r.tier === state.tier) &&
    (!state.category || r.category === state.category) &&
    (!state.search || (r.name + ' ' + r.slug).toLowerCase().includes(state.search)));
  const key = {
    rank: (r) => r.rank,
    tvl: (r) => -r.tvl,
    change: (r) => -(r.change7d ?? -999),
    score: (r) => -r.verdictScore,
    odds: (r) => -r.tokenOdds,
  }[state.sort];
  rows = [...rows].sort((a, b) => key(a) - key(b) || a.rank - b.rank);
  return rows;
}

function renderBoard() {
  const rows = visibleRows();
  $('rowCount').textContent = rows.length + ' of ' + D.rows.length + ' rows';
  $('boardBody').innerHTML = rows.map((r) => {
    const ch = r.change7d === null ? '—' : (r.change7d >= 0 ? '+' : '') + num(r.change7d, 1) + '%';
    const chCls = r.change7d === null ? '' : r.change7d >= 0 ? 'pos' : 'neg';
    return `<tr data-slug="${esc(r.slug)}" class="${pinned.has(r.slug) ? 'pinned' : ''}">
      <td>${r.rank}</td>
      <td><span class="badge ${r.verdict}">${verdictLabel(r.verdict)}</span></td>
      <td class="proto"><b>${esc(r.name)}</b><span>${esc(r.slug)} · ${esc(r.tier)} · ${esc(r.category)}</span></td>
      <td class="num">${usd(r.tvl)}</td>
      <td class="num"><b>${usd(r.value)}</b></td>
      <td class="band">${usd(r.bandLow)} – ${usd(r.bandHigh)}</td>
      <td class="num">${usd(r.outlay.total)}<br><span class="band">${r.outlay.weeks} wks</span></td>
      <td class="num ${chCls}">${ch}</td>
      <td class="num">${ageText(r.ageDays)}</td>
      <td class="num">${num(r.tokenOdds, 2)}</td>
      <td><button class="pinbtn ${pinned.has(r.slug) ? 'on' : ''}" data-pin="${esc(r.slug)}" type="button">Pin</button></td>
    </tr>`;
  }).join('');
  document.querySelectorAll('#boardBody tr').forEach((tr) => {
    tr.addEventListener('click', (ev) => {
      if (ev.target.dataset.pin) return;
      openDrawer(tr.dataset.slug);
    });
  });
  document.querySelectorAll('[data-pin]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const slug = btn.dataset.pin;
      if (pinned.has(slug)) pinned.delete(slug); else pinned.add(slug);
      renderBoard();
    });
  });
}

for (const [id, key] of [['fVerdict', 'verdict'], ['fTier', 'tier'], ['fCategory', 'category'], ['fSort', 'sort']]) {
  $(id).addEventListener('change', (e) => { state[key] = e.target.value; renderBoard(); });
}
$('fSearch').addEventListener('input', (e) => { state.search = e.target.value.trim().toLowerCase(); renderBoard(); });

// --- detail drawer ------------------------------------------------------------

function compBars(r) {
  const parts = [
    ['Scale', r.comp.scale], ['Category', r.comp.category], ['Macro', r.comp.macro],
    ['Chain band', r.comp.band], ['Ethereum', r.comp.eth], ['Growth', r.comp.growth], ['Age', r.comp.age],
  ];
  const max = Math.max(...parts.map(([, v]) => Math.abs(v)), 0.001);
  return parts.map(([name, v]) => {
    const w = Math.min(100, (Math.abs(v) / max) * 100);
    const left = v >= 0 ? 50 : 50 - w / 2;
    const width = w / 2;
    return `<div class="compbar"><span>${name}</span><span class="track"><span class="fill ${v < 0 ? 'neg' : ''}" style="left:${left}%;width:${width}%"></span></span><span>${v >= 0 ? '+' : ''}${num(v, 3)}</span></div>`;
  }).join('');
}

function openDrawer(slug) {
  const r = D.rows.find((x) => x.slug === slug);
  if (!r) return;
  const multiple = r.value / r.tvl;
  $('drawerContent').innerHTML = `
    <h2>${esc(r.name)}</h2>
    <p class="note" style="margin:0">${esc(r.slug)} · ${esc(r.tier)} · ${esc(r.category)} · rank ${r.rank} of ${D.rows.length}</p>
    <div class="chips">${r.chains.map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
    <div class="kv">
      <div><div class="k">Verdict</div><div class="v"><span class="badge ${r.verdict}">${verdictLabel(r.verdict)}</span> ${num(r.verdictScore, 3)}</div></div>
      <div><div class="k">Token-record odds</div><div class="v">${num(r.tokenOdds, 3)}</div></div>
      <div><div class="k">Implied value</div><div class="v">${usd(r.value)}</div></div>
      <div><div class="k">Value / TVL</div><div class="v">×${num(multiple, 2)}</div></div>
      <div><div class="k">Band p8–p92</div><div class="v" style="font-size:13px">${usd(r.bandLow)} – ${usd(r.bandHigh)}</div></div>
      <div><div class="k">TVL · 7d · age</div><div class="v" style="font-size:13px">${usd(r.tvl)} · ${r.change7d === null ? '—' : num(r.change7d, 1) + '%'} · ${ageText(r.ageDays)}</div></div>
    </div>
    <h3>Where the value comes from (log points)</h3>
    ${compBars(r)}
    <p class="note">Age window w=${num(r.w, 2)}, young window wy=${num(r.wy, 2)}, Ethereum-first=${r.ethFirst}, growth vs category median ${r.gRel >= 0 ? '+' : ''}${num(r.gRel, 3)}.</p>
    <h3>Farm plan — total outlay ${usd(r.outlay.total)}</h3>
    <p class="note">Working capital ${usd(r.outlay.capital)}, setup gas ${usd(r.outlay.gas)}, then ${usd(r.outlay.weekly)} a week for ${r.outlay.weeks} weeks.</p>
    <ol class="steps">${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  $('drawer').classList.add('open');
  $('drawer').setAttribute('aria-hidden', 'false');
  $('scrim').classList.add('on');
  history.replaceState(null, '', '#detail=' + slug);
}
function closeDrawer() {
  $('drawer').classList.remove('open');
  $('drawer').setAttribute('aria-hidden', 'true');
  $('scrim').classList.remove('on');
}
$('drawerClose').addEventListener('click', closeDrawer);
$('scrim').addEventListener('click', closeDrawer);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

// --- live and set-aside tabs --------------------------------------------------

(function renderLive() {
  const live = [...D.live].sort((a, b) => (b.mcap ?? 0) - (a.mcap ?? 0) || b.tvl - a.tvl);
  $('liveNote').textContent = `${D.accounting.live} protocols record a token; ${D.accounting.priced} of them record a market cap and form the model's fit set. The board never ranks these: the market already values them.`;
  $('liveBody').innerHTML = live.slice(0, 120).map((r) =>
    `<tr><td class="proto"><b>${esc(r.name)}</b><span>${esc(r.slug)}</span></td><td>${esc(r.category)}</td><td class="num">${usd(r.tvl)}</td><td class="num">${usd(r.mcap)}</td><td>${r.priced ? 'yes' : 'no'}</td></tr>`).join('');
  $('asideBody').innerHTML = [...D.setAside].sort((a, b) => b.tvl - a.tvl).map((r) =>
    `<tr><td class="proto"><b>${esc(r.name)}</b><span>${esc(r.slug)}</span></td><td>${esc(r.category)}</td><td class="num">${usd(r.tvl)}</td><td>${esc(r.reason)}</td></tr>`).join('');
})();

// --- model tab ------------------------------------------------------------------

function scatterSvg() {
  const pts = D.pricedSet.map((p) => [Math.log(p.mcap), Math.log(Math.max(1, p.looPred)), p.slug]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const lo = Math.min(...xs, ...ys) - 0.4;
  const hi = Math.max(...xs, ...ys) + 0.4;
  const W = 520, H = 340, pad = 34;
  const X = (v) => pad + ((v - lo) / (hi - lo)) * (W - pad - 8);
  const Y = (v) => H - pad - ((v - lo) / (hi - lo)) * (H - pad - 8);
  const circles = pts.map(([x, y, s]) => `<circle cx="${X(x).toFixed(1)}" cy="${Y(y).toFixed(1)}" r="2.6" fill="rgba(94,200,165,.75)"><title>${esc(s)}</title></circle>`).join('');
  return `<svg width="${W}" height="${H}" role="img" aria-label="Leave-one-out predictions against actual market caps, log scale">
    <line x1="${X(lo)}" y1="${Y(lo)}" x2="${X(hi)}" y2="${Y(hi)}" stroke="#3a4757" stroke-dasharray="4 3"/>
    ${circles}
    <text x="${pad}" y="${H - 8}">actual ln(mcap) →</text>
    <text x="4" y="14">LOO ln(pred)</text>
  </svg>`;
}

function renderModel() {
  const p = D.params;
  const m = D.metrics.loo;
  const v = D.validation;
  const catRows = D.catTable.map((c) =>
    `<tr><td>${esc(c.category)}</td><td class="num">${c.offset >= 0 ? '+' : ''}${num(c.offset, 4)}</td><td class="num">${c.n}</td><td class="num">${num(c.ageSlope, 3)}</td><td class="num">${num(c.medianG, 4)}</td></tr>`).join('');
  const macroRows = D.macroTable.map((x) =>
    `<tr><td>${esc(x.macro)}</td><td class="num">${x.offset >= 0 ? '+' : ''}${num(x.offset, 4)}</td><td class="num">${x.n}</td></tr>`).join('');
  const ablRows = v.ablation.map((a) =>
    `<tr><td>${esc(a.term)}</td><td class="num">${num(a.spearman, 4)}</td><td class="num">${a.delta >= 0 ? '+' : ''}${num(a.delta, 4)}</td><td>${a.kept ? 'kept' : 'not kept'}</td></tr>`).join('');
  $('modelContent').innerHTML = `
    <div class="grid2">
      <div class="panel">
        <h2>The model</h2>
        <p>Fit on the ${D.accounting.priced} priced protocols. For TVL <i>t</i>, age <i>a</i>, 7-day change <i>g</i>:</p>
        <p style="font-family:ui-monospace,monospace;font-size:12.5px;color:var(--text)">
        ln(value) = ${num(p.intercept, 3)} + ${p.alpha}·ln(t) + category + macro + chain-band<br>
        &nbsp;&nbsp;+ ${p.ethC}·(ethFirst − ${num(p.ethMean, 3)}) + (${p.gC})·(g − catMedianG)<br>
        &nbsp;&nbsp;+ w(a)·(bandAge + catAgeSlope) + (${num(p.youngCoef, 3)})·wy(a)<br>
        &nbsp;&nbsp;+ (${p.sizeC})·w(a)·(ln(t) − ${p.sizeRef}) + (${p.momC})·w(a)·(g − catMedianG)</p>
        <p>w(a) is a trapezoid on log(age+30) over ${p.ageWin.join('/')} days; wy(a) a young window over ${p.youngWin.join('/')}. Growth is clamped to ${p.gLo}%..${p.gHi}%. Offsets are shrunk group means (n/(n+${p.shrinkK})), capped at ±${p.catCap} (category) and ±${p.macroCap} (macro). Age slopes are through-origin regressions on w, clamped to ±1, gated on age-known rows.</p>
        <h3>Leave-one-out score</h3>
        <table class="mtable">
          <tr><td>Spearman</td><td class="num">${num(m.spearman, 4)}</td><td>TVL-only ${num(D.metrics.tvlOnly, 4)}</td></tr>
          <tr><td>Kendall</td><td class="num">${num(m.kendall, 4)}</td><td>bootstrap vs scale-only: win ${pct(D.metrics.boot.pWin, 0)}, median gap ${num(D.metrics.boot.medianDiff, 4)}</td></tr>
          <tr><td>Median miss</td><td class="num">×${num(m.medianMiss, 2)}</td><td>within 2× ${pct(m.within2x)}, within 3× ${pct(m.within3x)}</td></tr>
          <tr><td>Band coverage</td><td class="num">${pct(m.coverage)}</td><td>target 84% · median width ×${num(m.medianWidth, 1)}</td></tr>
          <tr><td>Walk-forward</td><td class="num">${num(v.walkForward.spearman, 4)}</td><td>coverage ${pct(v.walkForward.coverage)}, n=${v.walkForward.n}, ${v.walkForward.folds} folds</td></tr>
        </table>
        <p>The honest limits, stated plainly: the band covers less than its 84% target, the walk-forward rank score is much weaker than the LOO score, and ${v.ablation.filter((a) => !a.kept).map((a) => esc(a.term)).join(', ') || 'no term'} do${v.ablation.some((a) => !a.kept) ? 'es' : ''} not earn its place in ablation. The board shows these numbers instead of hiding them.</p>
      </div>
      <div class="panel">
        <h2>Leave-one-out predictions</h2>
        ${scatterSvg()}
        <p>Each point is a priced protocol: actual market cap against the prediction from a model refit without it. The diagonal is a perfect call. Spearman ${num(m.spearman, 4)} is the rank agreement of this cloud.</p>
        <h3>Sandbox: move the constants</h3>
        <div class="sliderrow"><span>alpha (TVL exponent)</span><input type="range" id="sbAlpha" min="0.3" max="0.8" step="0.01" value="${p.alpha}"><span id="sbAlphaV">${p.alpha}</span></div>
        <div class="sliderrow"><span>Ethereum-first coef</span><input type="range" id="sbEth" min="-0.2" max="1" step="0.02" value="${p.ethC}"><span id="sbEthV">${p.ethC}</span></div>
        <div class="sliderrow"><span>Growth coef</span><input type="range" id="sbG" min="-1.6" max="0.4" step="0.05" value="${p.gC}"><span id="sbGV">${p.gC}</span></div>
        <div id="sbOut"></div>
      </div>
    </div>
    <div class="grid2" style="margin-top:10px">
      <div class="panel"><h2>Category offsets</h2>
        <table class="mtable"><thead><tr><th>Category</th><th class="num">Offset</th><th class="num">n</th><th class="num">Age slope</th><th class="num">Median g</th></tr></thead><tbody>${catRows}</tbody></table>
      </div>
      <div class="panel"><h2>Macro families and ablation</h2>
        <table class="mtable"><thead><tr><th>Family</th><th class="num">Offset</th><th class="num">n</th></tr></thead><tbody>${macroRows}</tbody></table>
        <h3>Ablation (drop one group, refit LOO)</h3>
        <table class="mtable"><thead><tr><th>Term</th><th class="num">Spearman without</th><th class="num">Delta</th><th></th></tr></thead><tbody>${ablRows}</tbody></table>
        <p>Chain-band offsets: ${p.bandLabels.map((l, i) => `${esc(l)} ${p.bandOff[i] >= 0 ? '+' : ''}${num(p.bandOff[i], 3)} (age ${num(p.bandAge[i], 2)})`).join(' · ')}</p>
        <p>Token-record odds: logistic on log TVL, log age, age-known, growth, chain count and Ethereum-first; 5-fold Brier ${num(v.odds.brier, 4)}, AUC ${num(v.odds.auc, 4)}. It separates live records from pre-token ones; it is not a launch forecast.</p>
      </div>
    </div>`;
  const sb = () => {
    const a = parseFloat($('sbAlpha').value);
    const e = parseFloat($('sbEth').value);
    const g = parseFloat($('sbG').value);
    $('sbAlphaV').textContent = a.toFixed(2);
    $('sbEthV').textContent = e.toFixed(2);
    $('sbGV').textContent = g.toFixed(2);
    const rescored = D.rows.map((r) => {
      const lt = Math.log(r.tvl);
      const logV = Math.log(r.value)
        + (a - p.alpha) * lt
        + (e - p.ethC) * (r.ethFirst - p.ethMean)
        + (g - p.gC) * r.gRel;
      return { name: r.name, slug: r.slug, oldRank: r.rank, v: Math.exp(logV) };
    }).sort((x, y) => y.v - x.v);
    $('sbOut').innerHTML = '<h3>Top 8 under these constants</h3>' + rescored.slice(0, 8)
      .map((r, i) => `<div class="ablrow"><span>${i + 1}. ${esc(r.name)}</span><span></span><span>was #${r.oldRank}</span></div>`).join('');
  };
  for (const id of ['sbAlpha', 'sbEth', 'sbG']) $(id).addEventListener('input', sb);
  sb();
}
renderModel();

// --- tabs, CSV, hash routing ---------------------------------------------------

function showTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  document.querySelectorAll('.tabpage').forEach((pg) => pg.classList.toggle('active', pg.id === 'tab-' + name));
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));

$('csvBtn').addEventListener('click', () => {
  const head = 'rank,slug,name,tier,category,verdict,verdict_score,tvl_usd,implied_value_usd,band_low_usd,band_high_usd,change_7d,age_days,token_odds,outlay_total,outlay_weeks\n';
  const body = D.rows.map((r) => [
    r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.tier, '"' + r.category.replace(/"/g, '""') + '"',
    r.verdict, r.verdictScore, r.tvl, r.value, r.bandLow, r.bandHigh,
    r.change7d ?? '', r.ageDays ?? '', r.tokenOdds, r.outlay.total, r.outlay.weeks,
  ].join(',')).join('\n');
  const blob = new Blob([head + body + '\n'], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'token-radar-board.csv';
  a.click();
  URL.revokeObjectURL(a.href);
});

function applyHash() {
  const h = location.hash.replace(/^#/, '');
  const params = new URLSearchParams(h.replace(/=/g, '='));
  if (params.has('detail')) {
    showTab('board');
    openDrawer(params.get('detail'));
    return;
  }
  if (params.has('verdict')) {
    state.verdict = params.get('verdict');
    $('fVerdict').value = state.verdict;
    showTab('board');
    renderBoard();
    return;
  }
  if (params.has('tab')) showTab(params.get('tab'));
}
window.addEventListener('hashchange', applyHash);

renderBoard();
applyHash();
