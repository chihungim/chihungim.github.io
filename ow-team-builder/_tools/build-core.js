/**
 * 데이터 빌드 코어 (브라우저/Node 공용). 전역 OWEmbed(model.js) 필요.
 *   OWBuild.build({ tiers, withMaps, log, fetchInit }) → { meta, tiers: { [t]: tierJSON } }
 * 넥슨 API는 해외 IP(GitHub Actions 등)를 403으로 막는다. 한국 IP의 PC나 overwatch.nexon.com 탭에서 실행할 것.
 */
(function (root) {
  'use strict';
  const BASE = 'https://overwatch-api.nexon.com';
  const TIER_NAMES = ['모든 등급', '브론즈', '실버', '골드', '플래티넘', '에메랄드', '다이아몬드', '마스터', '그랜드마스터·챔피언'];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const qs = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const r2 = (x) => Math.round(x * 100) / 100;
  const hexNorm = (h) => '0x' + String(h).slice(2).toUpperCase();
  const upper = (n, f) => { const a = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) a.push(f(i, j)); return a; };

  async function pool(items, n, fn) {
    const out = new Array(items.length); let i = 0;
    await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
    return out;
  }

  /** 넥슨 원식의 쌍 값 Z (%p, 200게임 수축, prior 쪽으로) — hcbVQ783.js Xr/Yr */
  function nexonZ(heroes, pairs, prior) {
    const idx = new Map(heroes.map((h, k) => [hexNorm(h.heroHex), k]));
    const n = heroes.length;
    const mk = () => Array.from({ length: n }, () => new Float64Array(n));
    const Z1 = mk(), Z2 = mk(), W1 = mk(), W2 = mk();
    for (const p of pairs) {
      const i = idx.get(hexNorm(p.h1Hex)), j = idx.get(hexNorm(p.h2Hex));
      if (i == null || j == null || !(p.w > 0)) continue;
      const v = (p.h1Win / p.w) * 100 - 50;
      if (p.rel === 2) { Z2[i][j] = v; Z2[j][i] = -v; W2[i][j] = W2[j][i] = p.w; }
      else { Z1[i][j] = Z1[j][i] = v; W1[i][j] = W1[j][i] = p.w; }
    }
    const shrink = (v, w, pr) => (w <= 0 ? pr : w >= 200 ? v : (w * v + 200 * pr) / (w + 200));
    const id = heroes.map((h) => h.heroId);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      Z1[i][j] = shrink(Z1[i][j], W1[i][j], prior ? prior('Z1', id[i], id[j]) : 0);
      Z2[i][j] = shrink(Z2[i][j], W2[i][j], prior ? prior('Z2', id[i], id[j]) : 0);
    }
    const byId = new Map(id.map((x, k) => [x, k]));
    return { Z1, Z2, get: (Z, a, b) => { const i = byId.get(a), j = byId.get(b); return i == null || j == null ? 0 : (Z === 'Z1' ? Z1 : Z2)[i][j]; } };
  }

  async function build({ tiers = [0, 1, 2, 3, 4, 5, 6, 7, 8], withMaps = true, log = console.log, fetchInit = {} } = {}) {
    const M = root.OWEmbed;
    if (!M) throw new Error('model.js (OWEmbed) 가 먼저 로드되어야 합니다');
    async function getJSON(p, tries = 3) {
      let err;
      for (let k = 0; k < tries; k++) {
        try {
          const r = await fetch(BASE + p, fetchInit);
          if (!r.ok) throw new Error(`HTTP ${r.status} ${p}`);
          const j = await r.json();
          if (j.status !== 'success') throw new Error(`API ${j.status} ${p}`);
          return j.data;
        } catch (e) { err = e; if (String(e.message).includes('HTTP 403')) break; await sleep(800 * (k + 1)); }
      }
      throw err;
    }

    const [meta, filters, seasonsD] = await Promise.all([getJSON('/Hero/meta'), getJSON('/HeroRate/filters'), getJSON('/Labs/seasons')]);
    const seasons = seasonsD.list;
    const cur = seasons.find((s) => s.isCurrent) ?? seasons[0];
    const prev = seasons.filter((s) => s.hasLabsStats && s.startAt < cur.startAt).sort((a, b) => (a.startAt < b.startAt ? 1 : -1))[0];
    const maps = (filters.maps || []).filter((m) => m.hexValue && m.value !== 'all').map((m) => ({ hex: m.hexValue, name: m.name, group: m.parentValue }));
    const groups = Object.fromEntries((filters.maps || []).filter((m) => !m.hexValue).map((m) => [m.value, m.name]));
    log(`season: ${cur.seasonName}  prev: ${prev?.seasonName}  maps: ${maps.length}`);

    const labs = (kind, o) => getJSON(`/Labs/${kind}?` + qs({ queueType: 2, map: 'all', ...o })).then((d) => d?.list ?? []);
    const metaById = new Map(meta.map((h) => [h.id, h]));
    const seen = new Map();
    const out = {};
    let tier0Z = null;

    for (const tier of tiers) {
      const t0 = Date.now();
      const [cH, cP, pH, pP] = await Promise.all([
        labs('heroes', { tier }), labs('pairs', { tier }),
        prev ? labs('heroes', { tier, season: prev.seasonHex }) : [], prev ? labs('pairs', { tier, season: prev.seasonHex }) : [],
      ]);
      const heroes = cH.filter((h) => metaById.get(h.heroId)?.role);
      if (!heroes.length) { log(`tier ${tier}: no data, skip`); continue; }
      const useP = pP.length > 0;
      const intH = useP ? pH : cH, intP = useP ? pP : cP;
      const P = M.train(intH.length, M.buildObs(intH, intP), useP ? {} : { lamE: 3e-5 });
      const { b, S, C } = M.assemble(heroes, pH, P, intH);
      const Zt = nexonZ(heroes, cP, tier === 0 || !tier0Z ? null : (Z, a, c) => tier0Z.get(Z, a, c));
      if (tier === 0) tier0Z = Zt;

      const mapData = {};
      if (withMaps) {
        const mh = await pool(maps, 6, (m) => labs('heroes', { tier, map: m.hex }).catch(() => []));
        maps.forEach((m, k) => {
          const list = mh[k]; if (!list.length) return;
          const adj = M.mapAdjust(heroes, list);
          const byId = new Map(list.map((h) => [h.heroId, h]));
          const o = heroes.map((h) => { const x = byId.get(h.heroId); return x && x.nEff >= 30 && x.wrW > 0 && h.wrW > 0 ? r2((x.wrWin / x.wrW - h.wrWin / h.wrW) * 100) : 0; });
          mapData[m.hex] = { a: heroes.map((h) => r4(adj.get(h.heroId) || 0)), o };
        });
      }
      heroes.forEach((h) => seen.set(h.heroId, h));
      out[tier] = {
        tier, ids: heroes.map((h) => h.heroId),
        b: Array.from(b, r4), pick: heroes.map((h) => h.pickRate ?? 0), wr: heroes.map((h) => h.winRate ?? null),
        S: upper(heroes.length, (i, j) => r4(S[i][j])), C: upper(heroes.length, (i, j) => r4(C[i][j])),
        Z1: upper(heroes.length, (i, j) => r2(Zt.Z1[i][j])), Z2: upper(heroes.length, (i, j) => r2(Zt.Z2[i][j])),
        maps: mapData,
      };
      log(`tier ${tier}: ${heroes.length} heroes, ${cP.length} pairs (prev ${pP.length}), ${Date.now() - t0}ms`);
    }

    const metaOut = {
      generatedAt: new Date().toISOString(),
      season: cur.seasonName, seasonRefreshedAt: cur.refreshedAt, interactionSeason: prev?.seasonName ?? cur.seasonName,
      tiers: Object.keys(out).map(Number).map((t) => ({ tier: t, name: TIER_NAMES[t] ?? `tier ${t}` })),
      maps: maps.map((m) => ({ ...m, groupName: groups[m.group] ?? '' })),
      heroes: [...seen.keys()].map((id) => { const m = metaById.get(id); return { id, name: m.name, role: m.role, subrole: m.subrole, img: m.thumbnailUrl, color: m.color }; })
        .sort((a, b) => a.name.localeCompare(b.name, 'ko')),
    };
    return { meta: metaOut, tiers: out };
  }

  root.OWBuild = { build };
})(typeof window !== 'undefined' ? window : globalThis);
