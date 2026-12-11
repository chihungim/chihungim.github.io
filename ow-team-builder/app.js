/* OW 팀 조합 시뮬레이터 — 정적 프론트엔드 (픽창 + 스탯창 UI)
 * data/meta.json + data/tier-<t>.json + expert-counters.json 만 읽는다. */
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

  // cs = 켠 경기 상황 id 목록(태그, 비면 평균), ck = 켠 영웅 전용 조건(개별 특전·스킬) id 목록
  const state = { tier: 0, map: 'all', ally: Array(5).fill(null), enemy: Array(5).fill(null), ws: 1, we: 1, cs: [], ck: [], active: { side: 'ally', k: 0 } };
  let EXPERT = { pairs: [], conditions: [] }; // expert-counters.json (상황표 conditions 포함)
  let PAIR = new Map(); // "a>b" -> 상성 사전 원본 쌍
  let COND = new Map(); // 상황 id -> {id,name,kind,hero,desc,pairs}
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
    const idx = new Map(d.ids.map((id, k) => [id, k]));
    const T2 = { ...d, n, idx, S: mat(d.S, false), C: mat(d.C, true), Z1: mat(d.Z1, false), Z2: mat(d.Z2, true) };
    applyExpert(T2);
    return T2;
  }

  // 상성 사전의 한 쌍을 지금 고른 상황으로 본 값. 영웅 전용 조건(특전·스킬)이 켜져 있고 그 쌍에 값이 있으면 그것(여럿이면 평균),
  // 아니면 켠 경기 상황들 중 그 쌍에 값이 있는 것들의 평균, 둘 다 없으면 기본값(평균). 결과는 유리한 쪽이 a 가 되게 돌려준다.
  function effPair(e) {
    let pp = e.pp, hard = e.hard, src = e.src, cond = null;
    let hit = e.cond ? state.ck.filter((id) => e.cond[id]) : [];
    if (!hit.length && e.cond) hit = state.cs.filter((id) => e.cond[id]);
    if (hit.length) {
      pp = hit.reduce((s, id) => s + e.cond[id].pp, 0) / hit.length;
      hard = Math.abs(pp) >= 2.5 * 1.5; src = hit.map((id) => e.cond[id].src).join(' / '); cond = hit.map((id) => COND.get(id)?.name ?? id).join(', ');
    }
    return pp >= 0 ? { a: e.a, b: e.b, pp, hard, src, cond, base: e.pp } : { a: e.b, b: e.a, pp: -pp, hard, src, cond, base: -e.pp };
  }
  // 전문가 상성 사전 → 로짓 (pp/25), 반대칭. 상황을 바꾸면 다시 계산한다.
  function applyExpert(t) {
    const E = Array.from({ length: t.n }, () => new Float64Array(t.n));
    const Esrc = new Map();
    for (const e0 of EXPERT.pairs || []) {
      const i0 = t.idx.get(e0.a), j0 = t.idx.get(e0.b);
      if (i0 == null || j0 == null) continue;
      const e = effPair(e0);
      if (!(Math.abs(e.pp) > 0) && !e.cond) continue;
      const i = t.idx.get(e.a), j = t.idx.get(e.b);
      E[i][j] += e.pp / 25; E[j][i] -= e.pp / 25;
      Esrc.set(`${e.a}>${e.b}`, e);
    }
    t.E = E; t.Esrc = Esrc;
  }
  function setConditions() { for (const p of cache.values()) p.then(applyExpert); if (T) applyExpert(T); render(); }
  // 등급별 상호작용(시너지 S, 카운터 C) 수축: 상위 등급은 판 수가 적어 S·C가 잡음으로 3~4배 커진다
  // (그마 S 표준편차 0.12 vs 전체 0.04). 전체 등급 모델보다 더 퍼진 부분은 잡음으로 보고
  // S_t' = S_0 + λ(S_t − S_0), λ = min(1, (sd_0 / sd_t)²) 로 전체 등급 쪽으로 당긴다 (경험적 베이즈 근사).
  const sd = (a) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / (a.length || 1));
  function shrinkToward(d, base) {
    if (!base) return;
    // 등급 파일마다 ids 순서가 달라서 기준(전체 등급) 값을 d 의 순서로 옮겨 온다
    const n = d.ids.length, bi = new Map(base.ids.map((id, k) => [id, k])), bn = base.ids.length;
    const at = (f, i, j, anti) => { // base 상삼각 배열에서 (i,j) 값
      if (i === j || i == null || j == null) return null;
      const [x, y, s] = i < j ? [i, j, 1] : [j, i, anti ? -1 : 1];
      return s * f[x * bn - (x * (x + 1)) / 2 + (y - x - 1)];
    };
    d.shrink = {};
    for (const [k, anti] of [['S', false], ['C', true]]) {
      const ref = []; let q = 0;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) ref[q++] = at(base[k], bi.get(d.ids[i]), bi.get(d.ids[j]), anti);
      const both = d[k].map((v, i) => [v, ref[i]]).filter(([, r]) => r != null);
      const lam = Math.min(1, (sd(both.map((x) => x[1])) / (sd(both.map((x) => x[0])) || 1)) ** 2);
      d[k] = d[k].map((v, i) => (ref[i] == null ? lam * v : ref[i] + lam * (v - ref[i])));
      d.shrink[k] = lam;
    }
  }
  async function loadTier(t) {
    if (!cache.has(t)) cache.set(t, (async () => {
      const d = await getJSON(`data/tier-${t}.json`);
      if (t) shrinkToward(d, await getJSON('data/tier-0.json').catch(() => null));
      return decode(d);
    })());
    return cache.get(t);
  }

  // ---------- 모델 ----------
  const ix = (team) => team.map((id) => (id == null ? null : T.idx.get(id))).filter((k) => k != null);
  const cAB = (i, j) => T.C[i][j] + state.we * T.E[i][j]; // 데이터 상성 + 사전 상성 (로짓)
  const mapA = () => (state.map !== 'all' && T.maps[state.map]) || null;

  function predict(ally, enemy) {
    const A = ix(ally), B = ix(enemy), mp = mapA();
    let hero = 0, syn = 0, cnt = 0, map = 0;
    for (const i of A) { hero += state.ws * T.b[i]; if (mp) map += mp.a[i]; }
    for (const j of B) { hero -= state.ws * T.b[j]; if (mp) map -= mp.a[j]; }
    for (let x = 0; x < A.length; x++) for (let y = x + 1; y < A.length; y++) syn += T.S[A[x]][A[y]];
    for (let x = 0; x < B.length; x++) for (let y = x + 1; y < B.length; y++) syn -= T.S[B[x]][B[y]];
    for (const i of A) for (const j of B) cnt += cAB(i, j);
    const z = hero + syn + cnt + map, rate = sig(z) * 100;
    // 항목별 기여 = (승률 − 50) 을 로짓 크기 비율로 나눔 → 타일 합 = 승률 − 50 (포화 구간에서도 합이 맞음)
    const pp = (part) => (z ? (rate - 50) * (part / z) : 0);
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

  // 추천 근거: 바꿨을 때 변하는 항목들 (%p, 큰 순)
  function why(slot, id) {
    const cur = state.ally[slot], i = T.idx.get(id), c = cur != null ? T.idx.get(cur) : null;
    const parts = [[`영웅 강도`, state.ws * (T.b[i] - (c != null ? T.b[c] : 0))]];
    for (const e of state.enemy) { if (!e || !T.idx.has(e)) continue; const j = T.idx.get(e);
      parts.push([`vs ${heroById.get(e)?.name ?? e}`, cAB(i, j) - (c != null ? cAB(c, j) : 0)]); }
    state.ally.forEach((a, k) => { if (!a || k === slot || !T.idx.has(a)) return; const j = T.idx.get(a);
      parts.push([`+ ${heroById.get(a)?.name ?? a}`, T.S[i][j] - (c != null ? T.S[c][j] : 0)]); });
    return parts.filter(([, v]) => Math.abs(v * 25) >= 0.3).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, 5)
      .map(([k, v]) => `${k} ${sgn(v * 25)}%p`).join('\n') || '작은 차이들의 합';
  }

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
      let dz = -state.ws * T.b[h];
      for (const a of A) dz += cAB(a, h);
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

  // 이 영웅이 상대 팀의 하드 카운터(사전)에 걸리는지
  function hardThreats(side, id) {
    if (!id || !state.we) return [];
    const other = side === 'ally' ? state.enemy : state.ally;
    return other.filter(Boolean).map((o) => T.Esrc.get(`${o}>${id}`)).filter((e) => e && e.hard);
  }

  function matrixHTML() {
    const A = state.ally.map((id, k) => ({ id, k })).filter((x) => x.id && T.idx.has(x.id));
    const B = state.enemy.map((id, k) => ({ id, k })).filter((x) => x.id && T.idx.has(x.id));
    if (!A.length || !B.length) return '<p class="empty">양 팀에 영웅을 한 명 이상 넣으면 칸별 상성이 나옵니다.</p>';
    const nm = (id) => esc(heroById.get(id)?.name ?? id);
    const cell = (a, b) => {
      const i = T.idx.get(a), j = T.idx.get(b);
      const d = T.C[i][j] * 25, e = state.we * T.E[i][j] * 25, v = d + e;
      const src = T.Esrc.get(`${a}>${b}`) || T.Esrc.get(`${b}>${a}`);
      const tip = `데이터 ${sgn(d)}%p` + (src ? ` · 사전 ${sgn(e)}%p${src.cond ? ` [${src.cond}, 평균이면 ${sgn(state.we * (src.a === a ? src.base : -src.base))}%p]` : ''} (${src.src})` : '');
      const alpha = Math.min(Math.abs(v) / 6, 1) * 0.55;
      const bg = v > 0.3 ? `rgba(63,169,245,${alpha})` : v < -0.3 ? `rgba(229,72,77,${alpha})` : '';
      return `<td title="${esc(tip + ' · 클릭하면 피드백')}" data-a="${esc(heroById.get(a)?.name ?? a)}" data-b="${esc(heroById.get(b)?.name ?? b)}" data-cur="${sgn(v)}%p" style="cursor:pointer;${bg ? `background:${bg}` : ''}">${sgn(v)}${src && state.we ? `<sup>${src.cond ? '◆' : '★'}</sup>` : ''}</td>`;
    };
    return `<table class="mx"><tr><th></th>${B.map((b) => `<th>${nm(b.id)}</th>`).join('')}</tr>` +
      A.map((a) => `<tr><th class="mx__row">${nm(a.id)}</th>${B.map((b) => cell(a.id, b.id)).join('')}</tr>`).join('') +
      `</table><p class="mx__note">숫자는 우리 영웅이 그 상대에게 갖는 상성(%p). ★는 상성 사전이 반영된 칸, ◆는 고른 상황·특전의 값이 쓰인 칸입니다. 칸을 누르면 그 상성에 대한 피드백 양식이 열립니다.</p>`;
  }

  // ---------- UI ----------
  const ROLE_ICON = {
    tank: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 2 3.5v4C2 11 4.6 14 8 15c3.4-1 6-4 6-7.5v-4Z"/></svg>',
    damage: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 1h2v9H3zm4 0h2v9H7zm4 0h2v9h-2zM2 11h12v2H2zm0 3h12v1H2z"/></svg>',
    support: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 1h4v5h5v4h-5v5H6v-5H1V6h5z"/></svg>',
  };
  const img = (h, cls = '') => h?.img ? `<img class="${cls}" src="${esc(h.img)}" alt="" decoding="async" referrerpolicy="no-referrer">` : '';
  const sideKo = (s) => (s === 'ally' ? '우리 팀' : '상대 팀');

  function cardHTML(side, k) {
    const id = state[side][k], h = id && heroById.get(id);
    const i = id != null ? T.idx.get(id) : null;
    const active = state.active.side === side && state.active.k === k;
    const threats = hardThreats(side, id);
    const label = `${sideKo(side)} ${SLOT_LABEL[k]}: ${h ? h.name : '빈 슬롯'}`;
    const warn = threats.length
      ? `<div class="card__warn" title="${esc('하드 카운터: ' + threats.map((t) => `${heroById.get(t.a)?.name ?? t.a} (${t.src})`).join(' / '))}">⚠ ${threats.slice(0, 3).map((t) => `<span>${esc(heroById.get(t.a)?.name ?? t.a)}</span>`).join('')}${threats.length > 3 ? `<span>+${threats.length - 3}</span>` : ''}</div>` : '';
    return `<li class="card${h ? ' is-filled' : ''}${active ? ' is-active' : ''}" data-side="${side}" data-k="${k}" tabindex="0" role="button" aria-pressed="${active}" aria-label="${esc(label)}">
      <div class="card__inner">
        <div class="card__pic">${h ? img(h, 'card__img') : `<div class="card__empty">${ROLE_ICON[SLOT_ROLES[k]]}</div>`}</div>
        <div class="card__body">
          <div class="card__role">${ROLE_ICON[SLOT_ROLES[k]]}${SLOT_LABEL[k]}</div>
          <div class="card__name">${h ? esc(h.name) : (active ? '선택 중' : '빈 슬롯')}</div>
          ${h && i != null ? `<div class="card__meta">강도 ${(sig(T.b[i]) * 100).toFixed(1)}%</div>` : ''}
          ${warn}
        </div>
        ${h ? `<button class="card__x" data-x="1" aria-label="${esc(h.name)} 빼기">✕</button>` : ''}
      </div>
    </li>`;
  }

  function message(d, n) {
    if (!n) return '영웅을 배치하세요';
    if (Math.abs(d) < 1) return '팽팽한 조합입니다';
    if (d >= 5) return '확실한 우위입니다';
    if (d <= -5) return '크게 밀리고 있습니다';
    return d > 0 ? '우위를 점했습니다' : '조금 밀리고 있습니다';
  }

  // 로스터: 지금 활성 슬롯 역할의 영웅만 고를 수 있고, 각 타일에 Δ%p
  function renderRoster() {
    const { side, k } = state.active, role = SLOT_ROLES[k], team = state[side];
    const q = $('#search').value.trim();
    const base = predict(state.ally, state.enemy).rate;
    $('#pickingFor').innerHTML = `<em>${sideKo(side)} ${SLOT_LABEL[k]}</em> 고르는 중`;
    let best = null;
    const deltas = new Map();
    for (const h of candidates(role)) {
      if (team.includes(h.id) && team[k] !== h.id) continue;
      const t2 = team.slice(); t2[k] = h.id;
      const r = side === 'ally' ? predict(t2, state.enemy).rate : predict(state.ally, t2).rate;
      const d = side === 'ally' ? r - base : base - r; // 상대 슬롯은 "상대에게 좋은 정도"
      deltas.set(h.id, d);
      if (!best || d > best.d) best = { id: h.id, d };
    }
    $('#roster').innerHTML = ['tank', 'damage', 'support'].map((r) => {
      const hs = META.heroes.filter((h) => h.role === r && T.idx.has(h.id));
      return `<div class="rgroup rgroup--${r}"><div class="rgroup__head">${ROLE_ICON[r]}${ROLE_KO[r]}</div><div class="rgroup__tiles">${hs.map((h) => {
        const usable = r === role, taken = usable && !deltas.has(h.id), d = deltas.get(h.id);
        const hidden = q && !h.name.includes(q);
        return `<button class="tile${!usable || taken ? ' is-taken' : ''}${best && best.id === h.id ? ' is-best' : ''}" data-id="${esc(h.id)}" ${!usable || taken ? 'disabled' : ''} ${hidden ? 'hidden' : ''} title="${esc(h.name)}${usable && d != null ? ` ${sgn(d)}%p` : ''}" aria-label="${esc(h.name)}">
          ${h.img ? img(h) : `<span class="tile__name">${esc(h.name)}</span>`}
          ${usable && d != null ? `<span class="tile__d ${tone(d, 0.2)}">${sgn(d)}</span>` : ''}
        </button>`; }).join('')}</div></div>`;
    }).join('');
  }

  function render() {
    if (!T) return;
    $('#ally').innerHTML = [0, 1, 2, 3, 4].map((k) => cardHTML('ally', k)).join('');
    $('#enemy').innerHTML = [0, 1, 2, 3, 4].map((k) => cardHTML('enemy', k)).join('');

    const p = predict(state.ally, state.enemy), o = original(state.ally, state.enemy), d = p.rate - 50;
    $('#rate').textContent = p.n ? `${p.rate.toFixed(1)}%` : '—';
    $('#rate').className = 'score__rate ' + (p.n ? tone(d, 0.5) : '');
    $('#msg').textContent = message(d, p.n);
    $('#orig').textContent = p.n ? `${o.toFixed(1)}%` : '—';
    $('#gauge').style.width = `${p.n ? Math.min(Math.max(p.rate, 0), 100) : 50}%`;

    $('#factors').innerHTML = Object.entries(p.f).map(([k, v]) =>
      `<div class="stat ${p.n ? tone(v, 0.1) : ''}"><div class="stat__label">${k}</div><div class="stat__val">${p.n ? sgn(v) : '—'}<small>${p.n ? '%p' : ''}</small></div></div>`).join('');

    renderRoster();
    renderConds();

    const sw = p.n ? swapRecs() : [];
    $('#swaps').innerHTML = p.n ? sw.map(({ slot, cur, recs }) => `<div class="swap">
        <span class="swap__slot">${SLOT_LABEL[slot]} · ${cur ? esc(heroById.get(cur)?.name ?? cur) : '빈 슬롯'}</span>
        ${recs.length ? recs.map((r) => `<button class="chip" data-swap="${slot}" data-id="${esc(r.h.id)}" title="${esc(why(slot, r.h.id))}">${img(r.h)}${esc(r.h.name)} <b class="pos">${sgn(r.d)}</b></button>`).join('') : '<span class="empty">지금 영웅이 가장 좋습니다</span>'}
      </div>`).join('') : '<p class="empty">우리 팀 슬롯에 영웅을 넣으면 바꿀 만한 영웅을 찾아 줍니다.</p>';

    $('#matrix').innerHTML = matrixHTML();
    $('#wsVal').textContent = `${Math.round(state.ws * 100)}%`;
    $('#weVal').textContent = `${Math.round(state.we * 100)}%`;

    const bans = banRecs();
    $('#bans').innerHTML = bans.length ? bans.map((b) => { const h = heroById.get(b.id);
      return `<li>${img(h)}<b>${esc(h.name)}</b><small class="dim">${ROLE_KO[h.role]}</small><span>${sgn((sig(b.dz) - 0.5) * 100)}</span></li>`; }).join('')
      : '<p class="empty">우리 팀 슬롯에 영웅을 넣으면 밴할 영웅을 찾아 줍니다.</p>';

    writeHash();
  }

  // 다음 빈 슬롯으로 (같은 팀 우선, 없으면 상대 팀)
  function advance() {
    for (const side of [state.active.side, state.active.side === 'ally' ? 'enemy' : 'ally']) {
      const k = state[side].findIndex((x) => !x);
      if (k >= 0) { state.active = { side, k }; return; }
    }
  }

  // 상황 선택(태그). 줄 1 = 경기 상황, 줄 2 = 라인업 영웅의 특전·스킬.
  // 태그 옆 숫자 = 지금 라인업 맞대결(우리×상대) 중 그 상황 값이 있는 쌍 수. 0이면 켜도 이 조합엔 변화 없음.
  const MORE = 10; let condOpen = { cs: false, ck: false };
  function renderConds() {
    const inLineup = new Set([...state.ally, ...state.enemy].filter(Boolean));
    const n = (id) => { let k = 0;
      for (const a of state.ally) for (const b of state.enemy) { if (!a || !b) continue;
        const p = PAIR.get(`${a}>${b}`) || PAIR.get(`${b}>${a}`); if (p && p.cond && p.cond[id]) k++; }
      return k; };
    const chip = (c, key, on, k) => `<button type="button" class="chip chip--cond${on ? ' on' : ''}${k ? '' : ' is-zero'}" data-${key}="${esc(c.id)}" aria-pressed="${on}" title="${esc(c.desc)}\n지금 맞대결 중 ${k}쌍에 이 상황 값이 있습니다${k ? '' : ' (켜도 이 조합엔 변화 없음)'}">${esc(c.name)}<small>${k}</small></button>`;
    // 많아지면: 켠 것 + 숫자 큰 순으로 MORE개만, 나머지는 "더 보기"
    const row = (label, list, key, arr, lead = '') => {
      if (!list.length && !lead) return '';
      const items = list.map((c) => ({ c, k: n(c.id), on: arr.includes(c.id) })).sort((x, y) => (key === 'cs' ? 0 : (y.on - x.on) || (y.k - x.k)));
      const show = condOpen[key] ? items : items.slice(0, Math.max(MORE, items.filter((x) => x.on).length));
      const rest = items.length - show.length;
      return `<div class="conds__row"><span class="conds__label">${label}</span>${lead}${show.map((x) => chip(x.c, key, x.on, x.k)).join('')}` +
        (rest > 0 ? `<button type="button" class="chip chip--more" data-more="${key}">+${rest}개 더</button>` : condOpen[key] && items.length > MORE ? `<button type="button" class="chip chip--more" data-more="${key}">접기</button>` : '') + '</div>';
    };
    const any = state.cs.length || state.ck.length;
    const avg = `<button type="button" class="chip chip--cond${any ? '' : ' on'}" data-clear aria-pressed="${!any}" title="태그를 하나도 안 켜면 모든 판정의 평균을 씁니다. 누르면 켠 태그를 모두 끕니다">평균</button>`;
    const sits = EXPERT.conditions.filter((c) => c.kind === 'situation' && c.pairs);
    const hs = EXPERT.conditions.filter((c) => (c.kind === 'perk' || c.kind === 'skill') && c.pairs && inLineup.has(c.hero));
    $('#conds').innerHTML = row('상황', sits, 'cs', state.cs, avg) + row('특전·스킬', hs, 'ck', state.ck);
  }

  // ---------- URL 상태 ----------
  function writeHash() {
    const enc = (a) => a.map((x) => x ?? '').join(',');
    const h = `t=${state.tier}&m=${encodeURIComponent(state.map)}&a=${enc(state.ally)}&e=${enc(state.enemy)}&s=${Math.round(state.ws * 100)}&x=${Math.round(state.we * 100)}${state.cs.length ? `&c=${state.cs.map(encodeURIComponent).join(',')}` : ''}${state.ck.length ? `&k=${state.ck.map(encodeURIComponent).join(',')}` : ''}`;
    history.replaceState(null, '', '#' + h);
  }
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.has('t')) state.tier = Number(p.get('t')) || 0;
    if (p.has('m')) state.map = p.get('m') || 'all';
    const dec = (s) => { const a = (s || '').split(',').slice(0, 5).map((x) => x || null); while (a.length < 5) a.push(null); return a; };
    if (p.has('a')) state.ally = dec(p.get('a'));
    if (p.has('e')) state.enemy = dec(p.get('e'));
    const pct = (k, d, max) => { const v = Number(p.get(k)); return p.has(k) && Number.isFinite(v) ? Math.min(Math.max(v, 0), max) / 100 : d; };
    state.ws = pct('s', state.ws, 100); state.we = pct('x', state.we, 200);
    state.cs = (p.get('c') || '').split(',').filter(Boolean); state.ck = (p.get('k') || '').split(',').filter(Boolean);
  }

  // ---------- 이벤트 ----------
  function bind() {
    const lineup = document.querySelector('.lineup');
    const pickCard = (el, ev) => {
      const { side, k } = el.dataset;
      if (ev.target.closest('[data-x]')) { state[side][k] = null; state.active = { side, k: Number(k) }; render(); return; }
      state.active = { side, k: Number(k) }; render();
      $('#roster').scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    lineup.addEventListener('click', (e) => { const c = e.target.closest('.card'); if (c) pickCard(c, e); });
    lineup.addEventListener('keydown', (e) => {
      const c = e.target.closest('.card'); if (!c || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault(); pickCard(c, e);
    });
    $('#roster').addEventListener('click', (e) => {
      const t = e.target.closest('.tile'); if (!t || t.disabled) return;
      const { side, k } = state.active;
      state[side][k] = t.dataset.id;
      advance(); render();
    });
    $('#search').addEventListener('input', renderRoster);
    $('#matrix').addEventListener('click', (e) => {
      const td = e.target.closest('td[data-a]'); if (!td) return;
      const q = new URLSearchParams({ template: 'feedback.yml', title: `[피드백] ${td.dataset.a} vs ${td.dataset.b}`, context: `시뮬레이터 상성표: ${td.dataset.a} vs ${td.dataset.b} (지금 ${td.dataset.cur}) | ${location.href}` });
      window.open('https://github.com/chihungim/chihungim.github.io/issues/new?' + q, '_blank', 'noopener');
    });
    $('#swaps').addEventListener('click', (e) => {
      const c = e.target.closest('[data-swap]'); if (!c) return;
      state.ally[Number(c.dataset.swap)] = c.dataset.id; render();
    });
    $('#feedback').onclick = () => window.open('https://github.com/chihungim/chihungim.github.io/issues/new?' + new URLSearchParams({ template: 'feedback.yml', context: `시뮬레이터: ${location.href}` }), '_blank', 'noopener');
    $('#optimize').onclick = optimize;
    $('#reset').onclick = () => { state.ally = Array(5).fill(null); state.enemy = Array(5).fill(null); state.active = { side: 'ally', k: 0 }; render(); };
    $('#share').onclick = async () => {
      try { await navigator.clipboard.writeText(location.href); $('#share').textContent = '복사됨'; } catch { prompt('링크', location.href); }
      setTimeout(() => ($('#share').textContent = '링크 복사'), 1500);
    };
    $('#tier').onchange = async (e) => { state.tier = Number(e.target.value); T = await loadTier(state.tier); render(); };
    $('#map').onchange = (e) => { state.map = e.target.value; render(); };
    $('#conds').addEventListener('click', (e) => {
      const b = e.target.closest('[data-ck],[data-cs],[data-clear],[data-more]'); if (!b) return;
      if (b.dataset.more) { condOpen[b.dataset.more] = !condOpen[b.dataset.more]; return renderConds(); }
      const tog = (arr, id) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);
      if (b.dataset.ck) state.ck = tog(state.ck, b.dataset.ck);
      else if (b.dataset.cs) state.cs = tog(state.cs, b.dataset.cs);
      else { state.cs = []; state.ck = []; }
      setConditions();
    });
    $('#ws').oninput = (e) => { state.ws = Number(e.target.value) / 100; render(); };
    $('#we').oninput = (e) => { state.we = Number(e.target.value) / 100; render(); };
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
      $('#foot').innerHTML = `<span class="neg">데이터를 불러오지 못했습니다(${esc(e.message)}). 잠시 뒤 새로고침하세요.</span>`; return;
    }
    heroById = new Map(META.heroes.map((h) => [h.id, h]));
    EXPERT = await getJSON('expert-counters.json').catch(() => ({ pairs: [] }));
    EXPERT.conditions ||= [];
    COND = new Map(EXPERT.conditions.map((c) => [c.id, c]));
    PAIR = new Map((EXPERT.pairs || []).map((p) => [`${p.a}>${p.b}`, p]));
    state.cs = state.cs.filter((id) => COND.has(id));
    state.ck = state.ck.filter((id) => COND.has(id));
    $('#ws').value = Math.round(state.ws * 100); $('#we').value = Math.round(state.we * 100);
    $('#expertCount').textContent = `${(EXPERT.pairs || []).length}개 항목`;
    fillFilters();
    T = await loadTier(state.tier);
    for (const s of ['ally', 'enemy']) state[s] = state[s].map((id) => (id && heroById.has(id) ? id : null));
    state.active = { side: 'ally', k: 0 }; advance();
    bind();
    render();
    const when = new Date(META.generatedAt);
    const days = Math.floor((Date.now() - when) / 864e5);
    $('#foot').innerHTML = `데이터: 넥슨 Labs API, 강도 ${esc(META.season)}, 상호작용 ${esc(META.interactionSeason)}, ${esc(when.toLocaleString('ko-KR'))} 학습`
      + (days >= 7 ? `. <span class="neg">${days}일 전 데이터입니다.</span>` : '')
      + ` | <a href="update.html">데이터 갱신</a> | <a href="ow-teambuilder-embed.user.js">유저스크립트</a> | <a href="https://github.com/chihungim/chihungim.github.io/tree/master/ow-team-builder">소스</a>`
      + `<br>비공식 팬 프로젝트이며 넥슨·블리자드와 관계없습니다.`;
  }
  main();
})();
