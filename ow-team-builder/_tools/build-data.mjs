#!/usr/bin/env node
/**
 * 넥슨 Labs API → 학습 → 정적 JSON (data/meta.json, data/tier-<t>.json)
 *
 *   node ow-team-builder/_tools/build-data.mjs [--tiers 0,1,...] [--no-maps]
 *
 * API 접근에 실패하면 기존 data/ 를 그대로 두고 data/status.json 에 오류만 기록한다 (exit 0).
 * 브라우저(overwatch.nexon.com 탭)에서도 같은 로직을 돌릴 수 있도록 build() 를 export 한다.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DATA = path.join(ROOT, 'data');
const BASE = 'https://overwatch-api.nexon.com';
const TIER_NAMES = ['모든 등급', '브론즈', '실버', '골드', '플래티넘', '에메랄드', '다이아몬드', '마스터', '그랜드마스터·챔피언'];

// model.js (브라우저/Node 공용 IIFE) 로드
const modelSrc = await readFile(path.join(ROOT, 'model.js'), 'utf8');
new Function(modelSrc)();
const M = globalThis.OWEmbed;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJSON(p, tries = 3) {
  let err;
  for (let k = 0; k < tries; k++) {
    try {
      const r = await fetch(BASE + p, {
        headers: { Accept: 'application/json', Origin: 'https://overwatch.nexon.com', Referer: 'https://overwatch.nexon.com/hero/team-builder' },
      });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${p}`);
      const j = await r.json();
      if (j.status !== 'success') throw new Error(`API ${j.status} ${p}`);
      return j.data;
    } catch (e) { err = e; await sleep(800 * (k + 1)); }
  }
  throw err;
}
const qs = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

const r4 = (x) => Math.round(x * 1e4) / 1e4;
const r2 = (x) => Math.round(x * 100) / 100;
const hexNorm = (h) => '0x' + String(h).slice(2).toUpperCase();
const upper = (n, f) => { const a = []; for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) a.push(f(i, j)); return a; };

/** 넥슨 원식의 쌍 값 Z (%p, 200게임 수축, prior 쪽으로) — hcbVQ783.js Xr/Yr */
function nexonZ(heroes, pairs, prior) {
  const idx = new Map(heroes.map((h, k) => [hexNorm(h.heroHex), k]));
  const n = heroes.length;
  const Z1 = Array.from({ length: n }, () => new Float64Array(n));
  const Z2 = Array.from({ length: n }, () => new Float64Array(n));
  const W1 = Array.from({ length: n }, () => new Float64Array(n));
  const W2 = Array.from({ length: n }, () => new Float64Array(n));
  for (const p of pairs) {
    const i = idx.get(hexNorm(p.h1Hex)), j = idx.get(hexNorm(p.h2Hex));
    if (i == null || j == null || !(p.w > 0)) continue;
    const v = (p.h1Win / p.w) * 100 - 50;
    if (p.rel === 2) { Z2[i][j] = v; Z2[j][i] = -v; W2[i][j] = W2[j][i] = p.w; }
    else { Z1[i][j] = Z1[j][i] = v; W1[i][j] = W1[j][i] = p.w; }
  }
  const shrink = (v, w, pr) => (w <= 0 ? pr : w >= 200 ? v : (w * v + 200 * pr) / (w + 200));
  const id = heroes.map((h) => h.heroId);
  const pr = (Z, a, b) => (prior ? prior(Z, id[a], id[b]) : 0);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    Z1[i][j] = shrink(Z1[i][j], W1[i][j], pr('Z1', i, j));
    Z2[i][j] = shrink(Z2[i][j], W2[i][j], pr('Z2', i, j));
  }
  const byId = new Map(id.map((x, k) => [x, k]));
  return { Z1, Z2, get: (Z, a, b) => { const i = byId.get(a), j = byId.get(b); return i == null || j == null ? 0 : (Z === 'Z1' ? Z1 : Z2)[i][j]; } };
}

export async function build({ tiers = [0, 1, 2, 3, 4, 5, 6, 7, 8], withMaps = true, log = console.log } = {}) {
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

    let mapData = {};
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
      games: Math.round(cH.reduce((s, h) => s + (h.wrW || 0), 0) / 10),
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

// ---- CLI ----
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
  const tiers = arg('--tiers') ? arg('--tiers').split(',').map(Number) : undefined;
  await mkdir(DATA, { recursive: true });
  try {
    const { meta, tiers: tt } = await build({ tiers, withMaps: !process.argv.includes('--no-maps') });
    for (const [t, d] of Object.entries(tt)) await writeFile(path.join(DATA, `tier-${t}.json`), JSON.stringify(d));
    await writeFile(path.join(DATA, 'meta.json'), JSON.stringify(meta, null, 1));
    await writeFile(path.join(DATA, 'status.json'), JSON.stringify({ ok: true, at: meta.generatedAt }, null, 1));
    console.log('done');
  } catch (e) {
    console.error('BUILD FAILED (기존 데이터 유지):', e.message);
    const probe = {};
    for (const p of ['/Labs/seasons', '/Hero/meta', '/HeroRate/filters', '/Labs/heroes?queueType=2&tier=0&map=all']) {
      try { const r = await fetch(BASE + p, { headers: { Referer: 'https://overwatch.nexon.com/' } }); probe[p] = r.status; } catch (x) { probe[p] = String(x.message); }
    }
    console.error('probe:', JSON.stringify(probe));
    await writeFile(path.join(DATA, 'status.json'), JSON.stringify({ ok: false, at: new Date().toISOString(), error: String(e.message), probe }, null, 1));
  }
}
