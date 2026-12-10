// ==UserScript==
// @name         OW 팀 빌더 — 임베딩 승률 모델
// @namespace    ow-embed
// @version      1.0
// @description  overwatch.nexon.com 팀 조합 시뮬레이터의 예상 승률을 개인강도+임베딩 시너지/카운터 모델로 다시 계산해 패널로 표시
// @match        https://overwatch.nexon.com/hero/team-builder*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
/**
 * OW Team Builder — Embedding Win-Rate Model  (v1.0, 2026-12)
 * ==========================================================================
 * 대상: https://overwatch.nexon.com/hero/team-builder
 *
 * [역분석 결과] 넥슨 원식 (app-assets/hcbVQ783.js 의 ri())
 *   pairWR(i,j)  = h1Win / w × 100               (rel=1 같은 팀, rel=2 맞대결)
 *   Z(i,j)       = pairWR − 50, w<200 이면 (w·Z)/(w+200) 로 0 쪽 수축
 *   counter      = mean_{a∈A,b∈B} Z₂(a,b)
 *   synergy      = mean_{A쌍} Z₁ − mean_{B쌍} Z₁
 *   map          = Σ_A(전장WR−전체WR) − Σ_B(…)
 *   c            = 0.45 + 0.55 × (배치된 영웅 수 / 10)
 *   rate         = clamp(sigmoid((counter+synergy+map)/25 × c) × 100, 10, 90)
 *
 * [버그] Z(i,j) 는 "두 영웅의 개인 승률"을 그대로 포함한다.
 *   시즌5 실측: 쌍 승률 분산의 91%(같은 팀)·95%(맞대결)가 개인 강도로 설명됨.
 *   → 개인 승률이 낮은 영웅(캐서디 46.8%)은 시너지 54쌍 중 39쌍, 카운터 54쌍 중 39쌍이 음수.
 *     누구와 조합해도 승률이 내려가는 이유.
 *
 * [이 모델] 로짓 공간 Bradley-Terry + 저차원 임베딩 상호작용
 *   개인    logit P(i 승)            = b_i
 *   같은 팀 logit P(i,j 팀 승)        = b_i + b_j + u_i·u_j                 (대칭)
 *   맞대결  logit P(i가 j 상대로 승)   = b_i − b_j + p_i·q_j − p_j·q_i       (반대칭)
 *   - 시너지/카운터는 "개인 강도를 뺀 잔차"만 학습
 *   - 학습 후 픽률 가중 평균 0으로 중심화 → 강도는 b 에만 존재 (이중 반영 원천 차단)
 *   - b 는 현재 시즌, 상호작용은 표본이 큰 직전 시즌으로 학습 (현재 시즌 초반은 쌍 데이터가 노이즈 수준)
 *   팀:  z = Σ_A b − Σ_B b + Σ_A쌍 S − Σ_B쌍 S + Σ_{a,b} C(a,b) + 전장,   승률 = sigmoid(z)
 *   빈 슬롯 = 평균 영웅(기여 0). 임의 스케일·클램프 없음.
 *
 * [검증] 시즌5로 학습 → 시즌6 쌍 결과 예측 (게임당 로그손실, 개인강도만 쓴 모델 대비, 1e-4 nats)
 *   임베딩(중심화)  −1.09   임베딩(비중심) −1.53   넥슨식(지난시즌 쌍승률) +6.49   넥슨식+개인강도 +22.5
 *
 * 사용 (overwatch.nexon.com 페이지 콘솔):
 *   const m = await OWEmbed.load({ tier: 0, map: 'all' });
 *   m.predict(['reinhardt','cassidy','genji','ana','lucio'], ['winston','tracer','sojourn','kiriko','mercy'])
 */
(function (root) {
  'use strict';
  const API = 'https://overwatch-api.nexon.com/Labs/';
  const sig = (x) => 1 / (1 + Math.exp(-x));
  const logit = (p) => Math.log(p / (1 - p));
  const clampP = (p) => Math.min(Math.max(p, 1e-4), 1 - 1e-4);
  const hexNorm = (h) => '0x' + String(h).slice(2).toUpperCase();
  const dot = (a, b) => { let s = 0; for (let d = 0; d < a.length; d++) s += a[d] * b[d]; return s; };

  const DEFAULTS = { dim: 16, lamE: 1e-6, lamB: 1e-7, epochs: 800, lr: 0.03, init: 0.1, seed: 7, shrinkK: 1500 };

  function rng(seed) {
    let s = seed >>> 0 || 1;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  }

  /** 관측치. kind 0=개인, 1=같은 팀, 2=맞대결 (h1 관점) */
  function buildObs(heroes, pairs) {
    const idx = new Map(heroes.map((h, k) => [hexNorm(h.heroHex), k]));
    const obs = [];
    heroes.forEach((h, k) => { if (h.wrW > 0) obs.push({ kind: 0, i: k, j: -1, n: h.wrW, k: h.wrWin }); });
    for (const p of pairs) {
      const i = idx.get(hexNorm(p.h1Hex)), j = idx.get(hexNorm(p.h2Hex));
      if (i == null || j == null || i === j || !(p.w > 0)) continue;
      obs.push({ kind: p.rel === 2 ? 2 : 1, i, j, n: p.w, k: p.h1Win });
    }
    return obs;
  }

  function obsLogit(P, o) {
    if (o.kind === 0) return P.b[o.i];
    if (o.kind === 1) return P.b[o.i] + P.b[o.j] + dot(P.u[o.i], P.u[o.j]);
    return P.b[o.i] - P.b[o.j] + dot(P.p[o.i], P.q[o.j]) - dot(P.p[o.j], P.q[o.i]);
  }

  /** 가중 이항 로그손실 (게임당) */
  function logLoss(P, obs) {
    let L = 0, N = 0;
    for (const o of obs) {
      const pr = clampP(sig(obsLogit(P, o)));
      L -= o.k * Math.log(pr) + (o.n - o.k) * Math.log(1 - pr);
      N += o.n;
    }
    return L / N;
  }

  /** Adam full-batch 학습 */
  function train(H, obs, opt = {}) {
    const o_ = { ...DEFAULTS, ...opt };
    const { dim: D, epochs, lr, lamB, lamE, init } = o_;
    const r = rng(o_.seed);
    const mat = () => Array.from({ length: H }, () => Float64Array.from({ length: D }, () => (r() - 0.5) * 2 * init));
    const zeros = () => Array.from({ length: H }, () => new Float64Array(D));
    const P = { H, D, b: new Float64Array(H), u: mat(), p: mat(), q: mat() };
    const N = obs.reduce((s, o) => s + o.n, 0);
    const K = ['u', 'p', 'q'];
    const m = { b: new Float64Array(H), u: zeros(), p: zeros(), q: zeros() };
    const v = { b: new Float64Array(H), u: zeros(), p: zeros(), q: zeros() };
    const b1 = 0.9, b2 = 0.999, eps = 1e-8;

    for (let t = 1; t <= epochs; t++) {
      const g = { b: new Float64Array(H), u: zeros(), p: zeros(), q: zeros() };
      for (const o of obs) {
        const rr = (o.n * sig(obsLogit(P, o)) - o.k) / N;
        const { i, j } = o;
        if (o.kind === 0) { g.b[i] += rr; continue; }
        if (o.kind === 1) {
          g.b[i] += rr; g.b[j] += rr;
          for (let d = 0; d < D; d++) { g.u[i][d] += rr * P.u[j][d]; g.u[j][d] += rr * P.u[i][d]; }
        } else {
          g.b[i] += rr; g.b[j] -= rr;
          for (let d = 0; d < D; d++) {
            g.p[i][d] += rr * P.q[j][d]; g.q[j][d] += rr * P.p[i][d];
            g.p[j][d] -= rr * P.q[i][d]; g.q[i][d] -= rr * P.p[j][d];
          }
        }
      }
      const c1 = 1 - Math.pow(b1, t), c2 = 1 - Math.pow(b2, t);
      for (let h = 0; h < H; h++) {
        const gb = g.b[h] + 2 * lamB * P.b[h];
        m.b[h] = b1 * m.b[h] + (1 - b1) * gb; v.b[h] = b2 * v.b[h] + (1 - b2) * gb * gb;
        P.b[h] -= lr * (m.b[h] / c1) / (Math.sqrt(v.b[h] / c2) + eps);
        for (const k of K) for (let d = 0; d < D; d++) {
          const gg = g[k][h][d] + 2 * lamE * P[k][h][d];
          m[k][h][d] = b1 * m[k][h][d] + (1 - b1) * gg; v[k][h][d] = b2 * v[k][h][d] + (1 - b2) * gg * gg;
          P[k][h][d] -= lr * (m[k][h][d] / c1) / (Math.sqrt(v[k][h][d] / c2) + eps);
        }
      }
    }
    return P;
  }

  /**
   * 최종 파라미터 조립.
   *  cur: 현재 시즌 heroes (강도 b 의 원천, 픽률 가중치)
   *  prev: 직전 시즌 heroes (b 수축 사전값), Pint: 상호작용 학습 결과 + 그 영웅 목록(intHeroes)
   */
  function assemble(cur, prev, Pint, intHeroes, opt = {}) {
    const K0 = opt.shrinkK ?? DEFAULTS.shrinkK;
    const n = cur.length;
    const prevB = new Map((prev || []).filter((h) => h.wrW > 0).map((h) => [hexNorm(h.heroHex), logit(clampP(h.wrWin / h.wrW))]));
    const intIdx = new Map(intHeroes.map((h, k) => [hexNorm(h.heroHex), k]));

    // b: 현재 시즌 로짓을 직전 시즌 쪽으로 표본 수축
    const b = new Float64Array(n);
    cur.forEach((h, k) => {
      const nCur = h.wrW > 0 ? h.wrW : 0;
      const zCur = nCur ? logit(clampP(h.wrWin / h.wrW)) : 0;
      const z0 = prevB.get(hexNorm(h.heroHex)) ?? 0;
      b[k] = (nCur * zCur + K0 * z0) / (nCur + K0);
    });

    // 원시 상호작용 행렬
    const S = Array.from({ length: n }, () => new Float64Array(n));
    const C = Array.from({ length: n }, () => new Float64Array(n));
    const map = cur.map((h) => intIdx.get(hexNorm(h.heroHex)));
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a = map[i], c = map[j];
      if (i === j || a == null || c == null) continue;
      S[i][j] = dot(Pint.u[a], Pint.u[c]);
      C[i][j] = dot(Pint.p[a], Pint.q[c]) - dot(Pint.p[c], Pint.q[a]);
    }

    // 픽률 가중 중심화
    const wRaw = cur.map((h) => Math.max(h.pickRate || 0, 0));
    const W = wRaw.reduce((s, x) => s + x, 0) || 1;
    const w = wRaw.map((x) => x / W);
    const mC = C.map((r) => r.reduce((s, x, j) => s + w[j] * x, 0));
    const aS = S.map((r) => r.reduce((s, x, j) => s + w[j] * x, 0));
    const aBar = aS.reduce((s, x, i) => s + w[i] * x, 0);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i === j) continue;
      C[i][j] = C[i][j] - mC[i] + mC[j];
      S[i][j] = S[i][j] - aS[i] - aS[j] + aBar;
    }
    return { b, S, C };
  }

  /** 전장 보정 (로짓 차, 표본 수축) */
  function mapAdjust(allHeroes, mapHeroes, k0 = 200) {
    const all = new Map(allHeroes.map((h) => [h.heroId, h]));
    const out = new Map();
    for (const h of mapHeroes || []) {
      const a = all.get(h.heroId);
      if (!a || !(h.wrW > 0) || !(a.wrW > 0)) continue;
      const d = logit(clampP(h.wrWin / h.wrW)) - logit(clampP(a.wrWin / a.wrW));
      out.set(h.heroId, (d * h.wrW) / (h.wrW + k0));
    }
    return out;
  }

  function makeModel(heroes, params, extra = {}) {
    const { b, S, C } = params;
    const byId = new Map(heroes.map((h, k) => [h.heroId, k]));
    const mapAdj = extra.mapAdj || new Map();
    const ix = (arr) => arr.filter(Boolean).map((id) => byId.get(id)).filter((k) => k != null);

    function predict(ally, enemy) {
      const A = ix(ally), B = ix(enemy);
      let hero = 0, synergy = 0, counter = 0, map = 0;
      for (const i of A) { hero += b[i]; map += mapAdj.get(heroes[i].heroId) || 0; }
      for (const j of B) { hero -= b[j]; map -= mapAdj.get(heroes[j].heroId) || 0; }
      for (let x = 0; x < A.length; x++) for (let y = x + 1; y < A.length; y++) synergy += S[A[x]][A[y]];
      for (let x = 0; x < B.length; x++) for (let y = x + 1; y < B.length; y++) synergy -= S[B[x]][B[y]];
      for (const i of A) for (const j of B) counter += C[i][j];
      const z = hero + synergy + counter + map;
      const rate = sig(z) * 100;
      // 각 요인을 %p 로: 해당 요인을 뺐을 때 대비 승률 변화
      const pp = (part) => rate - sig(z - part) * 100;
      return { rate, z, hero, synergy, counter, map, pp: { hero: pp(hero), synergy: pp(synergy), counter: pp(counter), map: pp(map) } };
    }

    return {
      heroes, params, predict,
      strength: (id) => sig(b[byId.get(id)]) * 100,
      /** 시너지/카운터를 50% 근처 %p 로 */
      synergy: (a, c) => S[byId.get(a)][byId.get(c)],
      counter: (a, c) => C[byId.get(a)][byId.get(c)],
      recommend(ally, enemy, slot, candidates) {
        const base = predict(ally, enemy).rate;
        return candidates.filter((c) => !ally.includes(c) || ally[slot] === c)
          .map((c) => { const a2 = ally.slice(); a2[slot] = c; return { heroId: c, delta: predict(a2, enemy).rate - base }; })
          .sort((x, y) => y.delta - x.delta);
      },
    };
  }

  /** 넥슨 원식 재구현 (비교용) */
  function nexonOriginal(heroes, pairs, mapHeroes) {
    const hx = new Map(heroes.map((h) => [h.heroId, hexNorm(h.heroHex)]));
    const key = (rel, a, b) => rel + ':' + [a, b].sort().join(':');
    const pm = new Map(pairs.map((p) => [key(p.rel, hexNorm(p.h1Hex), hexNorm(p.h2Hex)), p]));
    const pw = (e, t) => (e.rel === 2 && hexNorm(e.h2Hex) === t ? e.w - e.h1Win : e.h1Win) / e.w * 100;
    const Z = (rel, a, b) => {
      const e = pm.get(key(rel, a, b)); if (!e) return 0;
      const v = pw(e, a) - 50; return e.w >= 200 ? v : (e.w * v) / (e.w + 200);
    };
    const all = new Map(heroes.map((h) => [h.heroId, h]));
    const mh = new Map((mapHeroes || []).map((h) => [h.heroId, h]));
    const mapTerm = (id) => {
      const h = mh.get(id), a = all.get(id);
      if (!h || !a || h.nEff < 30 || !(h.wrW > 0) || !(a.wrW > 0)) return 0;
      return (h.wrWin / h.wrW - a.wrWin / a.wrW) * 100;
    };
    const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
    const pairsIn = (T) => T.flatMap((a, k) => T.slice(k + 1).map((b) => Z(1, a, b)));
    return (ally, enemy) => {
      const Ai = ally.filter(Boolean), Bi = enemy.filter(Boolean);
      const A = Ai.map((i) => hx.get(i)).filter(Boolean), B = Bi.map((i) => hx.get(i)).filter(Boolean);
      const counter = mean(A.flatMap((a) => B.map((b) => Z(2, a, b)))) ?? 0;
      const synergy = (mean(pairsIn(A)) ?? 0) - (mean(pairsIn(B)) ?? 0);
      const map = Ai.reduce((s, i) => s + mapTerm(i), 0) - Bi.reduce((s, i) => s + mapTerm(i), 0);
      const c = 0.45 + 0.55 * ((A.length + B.length) / 10);
      const rate = sig(((counter + synergy + map) / 25) * c) * 100;
      return { counter, synergy, map, rate: Math.min(Math.max(rate, 10), 90) };
    };
  }

  // ---------------- 데이터 로딩 ----------------
  async function getJSON(path) {
    const r = await fetch(API + path, { credentials: 'include' });
    if (!r.ok) throw new Error(`${path} → HTTP ${r.status}`);
    const j = await r.json();
    return j.data;
  }
  const q = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

  const paramCache = new Map();

  /**
   * opt: { tier=0, map='all'(또는 전장 hex), season(현재 시즌 hex, 생략 시 자동), ...학습 옵션 }
   */
  async function load(opt = {}) {
    const tier = opt.tier ?? 0, map = opt.map ?? 'all';
    const seasons = (await getJSON('seasons'))?.list ?? [];
    const curS = opt.season ? seasons.find((s) => s.seasonHex === opt.season) : seasons.find((s) => s.isCurrent);
    const prevS = seasons.filter((s) => s.hasLabsStats && s !== curS && (!curS || s.startAt < curS.startAt))
      .sort((a, b) => (a.startAt < b.startAt ? 1 : -1))[0];
    const sq = (s) => (s && !s.isCurrent ? s.seasonHex : null);

    const [cur, curPairs, prev, prevPairs, mapHeroes] = await Promise.all([
      getJSON('heroes?' + q({ queueType: 2, tier, map: 'all', season: sq(curS) })).then((d) => d?.list ?? []),
      getJSON('pairs?' + q({ queueType: 2, tier, map: 'all', season: sq(curS) })).then((d) => d?.list ?? []),
      prevS ? getJSON('heroes?' + q({ queueType: 2, tier, map: 'all', season: prevS.seasonHex })).then((d) => d?.list ?? []) : [],
      prevS ? getJSON('pairs?' + q({ queueType: 2, tier, map: 'all', season: prevS.seasonHex })).then((d) => d?.list ?? []) : [],
      map !== 'all' ? getJSON('heroes?' + q({ queueType: 2, tier, map, season: sq(curS) })).then((d) => d?.list ?? []) : [],
    ]);

    // 상호작용: 직전 시즌(표본 큼) 우선, 없으면 현재 시즌을 더 강하게 정규화해 사용
    const useIntPrev = prevPairs.length > 0;
    const intHeroes = useIntPrev ? prev : cur, intPairs = useIntPrev ? prevPairs : curPairs;
    const ck = `${prevS?.seasonHex}|${curS?.seasonHex}|${tier}|${useIntPrev}`;
    let Pint = paramCache.get(ck);
    if (!Pint) {
      Pint = train(intHeroes.length, buildObs(intHeroes, intPairs), useIntPrev ? opt : { lamE: 3e-5, ...opt });
      paramCache.set(ck, Pint);
    }
    const params = assemble(cur, prev, Pint, intHeroes, opt);
    const model = makeModel(cur, params, { mapAdj: map !== 'all' ? mapAdjust(cur, mapHeroes) : null });
    model.original = nexonOriginal(cur, curPairs, mapHeroes);
    model.meta = { tier, map, season: curS?.seasonName, interactionSeason: useIntPrev ? prevS.seasonName : curS?.seasonName };
    return model;
  }

  root.OWEmbed = { load, train, buildObs, assemble, makeModel, nexonOriginal, mapAdjust, logLoss, sig, logit, DEFAULTS };
})(typeof window !== 'undefined' ? window : globalThis);

/* ---------------- 페이지 오버레이 ---------------- */
(function () {
  'use strict';
  if (window.__owEmbedOverlay) return;
  window.__owEmbedOverlay = true;

  const ROLE_KO = { tank: '돌격', damage: '공격', support: '지원' };
  const SLOT_ROLES = ['tank', 'damage', 'damage', 'support', 'support'];
  const TIERS = [[1, /브론즈/], [2, /실버/], [3, /골드/], [4, /플래티넘/], [5, /에메랄드/], [6, /다이아/], [8, /그랜드마스터|챔피언/], [7, /마스터/]];

  const nuxtData = () => { try { return window.useNuxtApp?.().payload?.data ?? {}; } catch { return {}; } };
  const roleById = () => new Map((nuxtData()['hero-rate-heroes'] || []).map((h) => [h.id, h.role]));

  function readFilters() {
    const badges = [...document.querySelectorAll('.team-builder-simulator .section-header__badges .badge')].map((b) => b.innerText.trim());
    let tier = 0;
    for (const t of badges) { const hit = TIERS.find(([, re]) => re.test(t)); if (hit) { tier = hit[0]; break; } }
    const maps = nuxtData()['hero-rate-filters']?.data?.maps || [];
    const m = maps.find((x) => x.hexValue && x.value !== 'all' && badges.includes(x.name));
    return { tier, map: m ? m.hexValue : 'all' };
  }

  function readTeams(nameToId) {
    const side = (cls) => [...document.querySelectorAll(`.team.${cls} .hero-slot`)].map((s) => {
      const btn = s.querySelector('.hero-slot__image[aria-label]');
      if (!btn) return null;
      const name = btn.getAttribute('aria-label').replace(/\s*변경$/, '').trim();
      return nameToId.get(name) ?? null;
    });
    return { ally: side('is-ally'), enemy: side('is-enemy') };
  }

  // ---- UI ----
  const box = document.createElement('div');
  box.id = 'ow-embed-panel';
  box.innerHTML = `
    <style>
      #ow-embed-panel{position:fixed;right:16px;bottom:16px;z-index:99999;width:300px;background:#15171c;color:#e8eaed;
        font:13px/1.45 system-ui,'Noto Sans KR',sans-serif;border:1px solid #2c3038;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.4)}
      #ow-embed-panel header{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid #2c3038;cursor:pointer}
      #ow-embed-panel header b{font-size:13px}
      #ow-embed-panel .body{padding:10px 12px}
      #ow-embed-panel .rate{font-size:28px;font-weight:700;letter-spacing:-.5px}
      #ow-embed-panel .sub{color:#9aa0a6;font-size:12px}
      #ow-embed-panel .row{display:flex;justify-content:space-between;padding:2px 0}
      #ow-embed-panel .pos{color:#4f95ff}#ow-embed-panel .neg{color:#f87575}
      #ow-embed-panel h4{margin:10px 0 4px;font-size:12px;color:#9aa0a6;font-weight:600}
      #ow-embed-panel .sw{font-size:12px;padding:1px 0}
      #ow-embed-panel.min .body{display:none}
    </style>
    <header><b>임베딩 모델 예상 승률</b><span class="sub" id="owe-toggle">접기</span></header>
    <div class="body"><div class="sub">모델 학습 중…</div></div>`;
  document.body.appendChild(box);
  box.querySelector('header').onclick = () => {
    box.classList.toggle('min');
    box.querySelector('#owe-toggle').textContent = box.classList.contains('min') ? '펼치기' : '접기';
  };
  const body = box.querySelector('.body');

  const sgn = (x, d = 1) => (x > 0 ? '+' : '') + x.toFixed(d);
  const cls = (x) => (x > 0.05 ? 'pos' : x < -0.05 ? 'neg' : '');

  let model = null, filtersKey = '', nameToId = new Map(), idToName = new Map(), roles = new Map(), loading = null;

  async function ensureModel() {
    const f = readFilters();
    const key = `${f.tier}|${f.map}`;
    if (model && key === filtersKey) return model;
    if (loading && loading.key === key) return loading.p;
    filtersKey = key;
    body.innerHTML = '<div class="sub">모델 학습 중… (최초 1~2초)</div>';
    const p = OWEmbed.load(f).then((m) => {
      model = m;
      nameToId = new Map(m.heroes.map((h) => [h.heroName, h.heroId]));
      idToName = new Map(m.heroes.map((h) => [h.heroId, h.heroName]));
      roles = roleById();
      return m;
    });
    loading = { key, p };
    return p;
  }

  async function render() {
    let m;
    try { m = await ensureModel(); } catch (e) { body.innerHTML = `<div class="neg">로드 실패: ${e.message}</div>`; return; }
    const { ally, enemy } = readTeams(nameToId);
    const n = ally.filter(Boolean).length + enemy.filter(Boolean).length;
    if (!n) { body.innerHTML = `<div class="sub">영웅을 배치하면 계산합니다.<br>강도: ${m.meta.season} · 상호작용: ${m.meta.interactionSeason}</div>`; return; }

    const r = m.predict(ally, enemy), o = m.original(ally, enemy);
    const swaps = ally.map((cur, slot) => {
      const role = SLOT_ROLES[slot];
      const cands = m.heroes.map((h) => h.heroId).filter((id) => roles.get(id) === role && (id === cur || !ally.includes(id)));
      const rec = m.recommend(ally, enemy, slot, cands).filter((x) => x.heroId !== cur && x.delta > 0.05).slice(0, 3);
      const label = `${ROLE_KO[role]} ${slot === 0 ? 1 : slot === 1 || slot === 3 ? 1 : 2}`;
      return `<div class="sw"><span class="sub">${label}</span> ${cur ? idToName.get(cur) : '빈 슬롯'} → ` +
        (rec.length ? rec.map((x) => `${idToName.get(x.heroId)} <span class="pos">${sgn(x.delta)}</span>`).join(', ') : '<span class="sub">유지</span>') + '</div>';
    }).join('');

    body.innerHTML = `
      <div class="rate ${cls(r.rate - 50)}">${r.rate.toFixed(1)}%</div>
      <div class="sub">기존 사이트 공식: ${o.rate.toFixed(1)}%</div>
      <h4>요인 (승률 기여 %p)</h4>
      <div class="row"><span>영웅 강도</span><span class="${cls(r.pp.hero)}">${sgn(r.pp.hero)}</span></div>
      <div class="row"><span>카운터</span><span class="${cls(r.pp.counter)}">${sgn(r.pp.counter)}</span></div>
      <div class="row"><span>시너지</span><span class="${cls(r.pp.synergy)}">${sgn(r.pp.synergy)}</span></div>
      <div class="row"><span>전장</span><span class="${cls(r.pp.map)}">${sgn(r.pp.map)}</span></div>
      <h4>교체 추천 (우리 팀)</h4>${swaps}
      <div class="sub" style="margin-top:8px">강도: ${m.meta.season} · 상호작용: ${m.meta.interactionSeason}</div>`;
  }

  let t = null;
  const schedule = () => { clearTimeout(t); t = setTimeout(render, 150); };
  new MutationObserver((muts) => { if (muts.some((x) => !box.contains(x.target))) schedule(); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label'] });
  schedule();
})();
