/* OW 팀 조합 시뮬레이터 — 정적 프론트엔드
 * data/meta.json + data/tier-<t>.json (GitHub Actions 가 매일 학습해 생성) 만 읽는다. */
(() => {
  'use strict';
  const ROLE_KO = { tank: '돌격', damage: '공격', support: '지원' };
  const SLOT_ROLES = ['tank', 'damage', 'damage', 'support', 'support'];
  const SLOT_LABEL = ['돌격', '공격 1', '공격 2', '지원 1', '지원 2'];
  const $ = (s) => document.querySelector(s);
  const sig = (x) => 1 / (1 + Math.exp(-x));
  const sgn = (x, d = 1) => (x > 0 ? '+' : '') + x.toFixed(d);
  const tone = (x, eps = 0.05) => (x > eps ? 'pos' : x < -eps ? 'neg' : '');
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const state = { tier: 0, map: 'all', ally: Array(5).fill(null), enemy: Array(5).fill(null) };
  let META = null, T = null; // 현재 등급 데이터 (디코드됨)
  const cache = new Map();
  let heroById = new Map();

  // ---------- 데이터 ----------
  async function getJSON(url) { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`); return r.json(); }

  function decode(d) {
    const n = d.ids.length;
    const mat = (flat, anti) => {
      const M = Array.from({ length: n }, () => new Float64Array(n)); let k = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const v = flat[k++]; M[i][j] = v; M[j][i] = anti ? -v : v; }
      return M;
    };
    return { ...d, n, idx: new Map(d.ids.map((id, k) => [id, k])), S: mat(d.S, false), C: mat(d.C, true), Z1: mat(d.Z1, false), Z2: mat(d.Z2, true) };
  }
  async function loadTier(t) {
    if (!cache.has(t)) cache.set(t, getJSON(`data/tier-${t}.json`).then(decode));
    return cache.get(t);
  }

  // ---------- 모델 ----------
  const ix = (team) => team.map((id) => (id == null ? null : T.idx.get(id))).filter((k) => k != null);
  const mapA = () => (state.map !== 'all' && T.maps[state.map]) || null;

  function predict(ally, enemy) {
    const A = ix(ally), B = ix(enemy), mp = mapA();
    let hero = 0, syn = 0, cnt = 0, map = 0;
    for (const i of A) { hero += T.b[i]; if (mp) map += mp.a[i]; }
    for (const j of B) { hero -= T.b[j]; if (mp) map -= mp.a[j]; }
    for (let x = 0; x < A.length; x++) for (let y = x + 1; y < A.length; y++) syn += T.S[A[x]][A[y]];
    for (let x = 0; x < B.length; x++) for (let y = x + 1; y < B.length; y++) syn -= T.S[B[x]][B[y]];
    for (const i of A) for (const j of B) cnt += T.C[i][j];
    const z = hero + syn + cnt + map, rate = sig(z) * 100;
    const pp = (part) => rate - sig(z - part) * 100;
    return { rate, n: A.length + B.length, f: { '영웅 강도': pp(hero), '카운터': pp(cnt), '시너지': pp(syn), '전장': pp(map) } };
  }

  // 넥슨 원식 (hcbVQ783.js ri()) 재현
  function original(ally, enemy) {
    const A = ix(ally), B = ix(enemy), mp = mapA();
    const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
    const pairs = (X) => X.flatMap((a, k) => X.slice(k + 1).map((b) => T.Z1[a][b]));
    const counter = mean(A.flatMap((a) => B.map((b) => T.Z2[a][b])));
    const synergy = mean(pairs(A)) - mean(pairs(B));
    const map = mp ? A.reduce((s, i) => s + mp.o[i], 0) - B.reduce((s, i) => s + mp.o[i], 0) : 0;
    const c = 0.45 + 0.55 * ((A.length + B.length) / 10);
    return Math.min(Math.max(sig(((counter + synergy + map) / 25) * c) * 100, 10), 90);
  }

  const candidates = (role) => META.heroes.filter((h) => h.role === role && T.idx.has(h.id));

  function swapRecs() {
    const base = predict(state.ally, state.enemy).rate;
    return state.ally.map((cur, slot) => {
      const recs = candidates(SLOT_ROLES[slot]).filter((h) => h.id !== cur && !state.ally.includes(h.id))
        .map((h) => { const a = state.ally.slice(); a[slot] = h.id; return { h, d: predict(a, state.enemy).rate - base }; })
        .filter((x) => x.d > 0.05).sort((x, y) => y.d - x.d).slice(0, 3);
      return { slot, cur, recs };
    });
  }

  // 상대가 영웅 h 를 꺼냈을 때 우리 로짓 변화 × 픽 가능성
  function banRecs() {
    const A = ix(state.ally), B = ix(state.enemy);
    if (!A.length) return [];
    const used = new Set([...state.ally, ...state.enemy].filter(Boolean));
    const totalPick = T.pick.reduce((s, x) => s + x, 0) || 1;
    return T.ids.map((id, h) => {
      if (used.has(id) || !heroById.get(id)) return null;
      let dz = -T.b[h];
      for (const a of A) dz += T.C[a][h];
      for (const e of B) dz -= T.S[h][e];
      return { id, dz, score: Math.max(0, -dz) * (T.pick[h] / totalPick) };
    }).filter((x) => x && x.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
  }

  function optimize() {
    const empty = state.ally.map((v, k) => (v ? -1 : k)).filter((k) => k >= 0);
    const slots = empty.length ? empty : [0, 1, 2, 3, 4];
    for (let iter = 0; iter < 12; iter++) {
      let best = null;
      const base = predict(state.ally, state.enemy).rate;
      for (const slot of slots) for (const h of candidates(SLOT_ROLES[slot])) {
        if (state.ally.includes(h.id)) continue;
        const a = state.ally.slice(); a[slot] = h.id;
        const d = predict(a, state.enemy).rate - base + (state.ally[slot] ? 0 : 1000); // 빈 슬롯 먼저 채움
        if (!best || d > best.d) best = { slot, id: h.id, d };
      }
      if (!best || best.d <= 0.01) break;
      state.ally[best.slot] = best.id;
    }
    render();
  }

  // ---------- UI ----------
  const img = (h, cls = '') => h?.img ? `<img class="${cls}" src="${esc(h.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="${cls}">?</span>`;

  function slotHTML(side, k) {
    const id = state[side][k], h = id && heroById.get(id);
    const i = id != null ? T.idx.get(id) : null;
    const meta = h && i != null ? `강도 ${(sig(T.b[i]) * 100).toFixed(1)}% · 픽 ${T.pick[i]}%` : '클릭해서 영웅 선택';
    return `<li class="slot" data-side="${side}" data-k="${k}">
      ${h ? img(h, 'slot__img') : `<span class="slot__img">${ROLE_KO[SLOT_ROLES[k]]}</span>`}
      <div class="slot__body"><div class="slot__role">${SLOT_LABEL[k]}</div>
        <div class="slot__name">${h ? esc(h.name) : '빈 슬롯'}</div><div class="slot__meta">${meta}</div></div>
      ${h ? `<button class="slot__x" data-x="1" aria-label="${esc(h.name)} 제거">✕</button>` : ''}
    </li>`;
  }

  function message(d, n) {
    if (!n) return '영웅을 배치하세요';
    if (Math.abs(d) < 1) return '팽팽한 조합입니다';
    if (d >= 5) return '확실한 우위입니다';
    if (d <= -5) return '크게 밀리고 있습니다';
    return d > 0 ? '우위를 점했습니다' : '조금 밀리고 있습니다';
  }

  function render() {
    if (!T) return;
    $('#ally').innerHTML = [0, 1, 2, 3, 4].map((k) => slotHTML('ally', k)).join('');
    $('#enemy').innerHTML = [0, 1, 2, 3, 4].map((k) => slotHTML('enemy', k)).join('');

    const p = predict(state.ally, state.enemy), o = original(state.ally, state.enemy), d = p.rate - 50;
    $('#rate').textContent = p.n ? `${p.rate.toFixed(1)}%` : '—';
    $('#rate').className = 'predict__rate ' + (p.n ? tone(d, 0.5) : '');
    $('#msg').textContent = message(d, p.n);
    $('#orig').textContent = p.n ? `${o.toFixed(1)}%` : '—';
    const g = $('#gauge');
    g.style.width = `${p.n ? Math.min(Math.max(p.rate, 0), 100) : 50}%`;
    g.style.background = !p.n || Math.abs(d) < 0.5 ? 'var(--muted)' : d > 0 ? 'var(--win)' : 'var(--lose)';
    $('#factors').innerHTML = Object.entries(p.f).map(([k, v]) =>
      `<div class="row"><span>${k}</span><b class="${tone(v)}">${p.n ? sgn(v) + '%p' : '—'}</b></div>`).join('');

    const sw = p.n ? swapRecs() : [];
    $('#swaps').innerHTML = p.n ? sw.map(({ slot, cur, recs }) => `<div class="swap">
        <span class="swap__slot">${SLOT_LABEL[slot]} · ${cur ? esc(heroById.get(cur)?.name ?? cur) : '빈 슬롯'}</span>
        ${recs.length ? recs.map((r) => `<button class="chip" data-swap="${slot}" data-id="${esc(r.h.id)}">${img(r.h)}${esc(r.h.name)} <b class="pos">${sgn(r.d)}</b></button>`).join('') : '<span class="muted">현재가 최선</span>'}
      </div>`).join('') : '<p class="muted">영웅을 배치하면 추천합니다.</p>';

    const bans = banRecs();
    $('#bans').innerHTML = bans.length ? bans.map((b) => { const h = heroById.get(b.id);
      return `<li>${esc(h.name)} <span class="muted">${ROLE_KO[h.role]} · 상대 픽 시 ${sgn((sig(b.dz) - 0.5) * 100)}%p</span></li>`; }).join('')
      : '<p class="muted">우리 팀 영웅을 배치하면 추천합니다.</p>';

    writeHash();
  }

  // ---------- 피커 ----------
  let pickCtx = null;
  function openPicker(side, k) {
    pickCtx = { side, k };
    $('#pickerTitle').textContent = `${side === 'ally' ? '우리 팀' : '상대 팀'} · ${SLOT_LABEL[k]}`;
    $('#pickerSearch').value = '';
    fillPicker();
    $('#picker').showModal();
    $('#pickerSearch').focus();
  }
  function fillPicker() {
    const { side, k } = pickCtx, q = $('#pickerSearch').value.trim();
    const team = state[side], base = predict(state.ally, state.enemy).rate;
    const list = candidates(SLOT_ROLES[k]).filter((h) => !q || h.name.includes(q)).map((h) => {
      const t2 = team.slice(); t2[k] = h.id;
      const r = side === 'ally' ? predict(t2, state.enemy).rate : predict(state.ally, t2).rate;
      return { h, d: r - base, taken: team.includes(h.id) && team[k] !== h.id };
    }).sort((a, b) => (side === 'ally' ? b.d - a.d : a.d - b.d));
    $('#pickerGrid').innerHTML = list.map(({ h, d, taken }) =>
      `<li><button type="button" class="pick" data-id="${esc(h.id)}" ${taken ? 'disabled' : ''}>${img(h)}<span>${esc(h.name)}</span>
        <span class="pick__d ${tone(d)}">${sgn(d)}%p</span></button></li>`).join('');
  }

  // ---------- URL 상태 ----------
  function writeHash() {
    const enc = (a) => a.map((x) => x ?? '').join(',');
    const h = `t=${state.tier}&m=${encodeURIComponent(state.map)}&a=${enc(state.ally)}&e=${enc(state.enemy)}`;
    history.replaceState(null, '', '#' + h);
  }
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.has('t')) state.tier = Number(p.get('t')) || 0;
    if (p.has('m')) state.map = p.get('m') || 'all';
    const dec = (s) => { const a = (s || '').split(',').slice(0, 5).map((x) => x || null); while (a.length < 5) a.push(null); return a; };
    if (p.has('a')) state.ally = dec(p.get('a'));
    if (p.has('e')) state.enemy = dec(p.get('e'));
  }

  // ---------- 이벤트 ----------
  function bind() {
    document.querySelector('.teams').addEventListener('click', (e) => {
      const li = e.target.closest('.slot'); if (!li) return;
      const { side, k } = li.dataset;
      if (e.target.closest('[data-x]')) { state[side][k] = null; render(); return; }
      openPicker(side, Number(k));
    });
    $('#pickerGrid').addEventListener('click', (e) => {
      const b = e.target.closest('.pick'); if (!b || b.disabled) return;
      state[pickCtx.side][pickCtx.k] = b.dataset.id;
      $('#picker').close(); render();
    });
    $('#pickerSearch').addEventListener('input', fillPicker);
    $('#swaps').addEventListener('click', (e) => {
      const c = e.target.closest('[data-swap]'); if (!c) return;
      state.ally[Number(c.dataset.swap)] = c.dataset.id; render();
    });
    $('#optimize').onclick = optimize;
    $('#reset').onclick = () => { state.ally = Array(5).fill(null); state.enemy = Array(5).fill(null); render(); };
    $('#share').onclick = async () => {
      try { await navigator.clipboard.writeText(location.href); $('#share').textContent = '복사됨'; } catch { prompt('링크', location.href); }
      setTimeout(() => ($('#share').textContent = '링크 복사'), 1500);
    };
    $('#tier').onchange = async (e) => { state.tier = Number(e.target.value); T = await loadTier(state.tier); render(); };
    $('#map').onchange = (e) => { state.map = e.target.value; render(); };
  }

  function fillFilters() {
    $('#tier').innerHTML = META.tiers.map((t) => `<option value="${t.tier}">${esc(t.name)}</option>`).join('');
    const groups = {};
    for (const m of META.maps) (groups[m.groupName || '기타'] ||= []).push(m);
    $('#map').innerHTML = '<option value="all">모든 전장</option>' + Object.entries(groups).map(([g, ms]) =>
      `<optgroup label="${esc(g)}">${ms.map((m) => `<option value="${esc(m.hex)}">${esc(m.name)}</option>`).join('')}</optgroup>`).join('');
    if (!META.tiers.some((t) => t.tier === state.tier)) state.tier = META.tiers[0]?.tier ?? 0;
    if (state.map !== 'all' && !META.maps.some((m) => m.hex === state.map)) state.map = 'all';
    $('#tier').value = state.tier; $('#map').value = state.map;
  }

  async function main() {
    readHash();
    try {
      META = await getJSON('data/meta.json');
    } catch (e) {
      $('#foot').innerHTML = `<span class="neg">데이터를 불러오지 못했습니다: ${esc(e.message)}</span>`; return;
    }
    heroById = new Map(META.heroes.map((h) => [h.id, h]));
    fillFilters();
    T = await loadTier(state.tier);
    // 알 수 없는 영웅 id 정리
    for (const s of ['ally', 'enemy']) state[s] = state[s].map((id) => (id && heroById.has(id) ? id : null));
    bind();
    render();
    const st = await getJSON('data/status.json').catch(() => null);
    const when = new Date(META.generatedAt).toLocaleString('ko-KR');
    $('#foot').innerHTML = `데이터: 넥슨 Labs API · 강도 ${esc(META.season)} · 상호작용 ${esc(META.interactionSeason)} · 학습 ${esc(when)}`
      + (st && !st.ok ? ` · <span class="neg">최근 자동 갱신 실패 (이전 데이터 사용 중)</span>` : '')
      + ` · <a href="ow-teambuilder-embed.user.js">유저스크립트</a> · <a href="https://github.com/chihungim/chihungim.github.io/tree/master/ow-team-builder">소스</a>`
      + `<br>비공식 팬 프로젝트이며 넥슨·블리자드와 관계없습니다.`;
  }
  main();
})();
