#!/usr/bin/env node
/**
 * 상성 사전 빌드: counters/namu.json(나무위키 판정) + counters/feedback.json(피드백 원장) + counters/conditions.json(상황표)
 *   → expert-counters.json
 *
 * 단계(lv, -3..+3) → pp = lv × 1.5 (%p). |lv| ≥ 2.5 이면 hard(⚠ 경고 대상). 한 쌍은 최대 ±3단계(±4.5%p).
 *
 * 기본값 (상황을 고르지 않았을 때, 지금까지와 같음)
 *   - 나무위키: 문서마다 그 쌍의 모든 판정(조건이 붙은 것 포함)을 평균하고, 양쪽 문서를 다시 평균 (namu.m)
 *   - 피드백 중 상황(cond)이 없거나, 조건 원문(condRaw)이 상황표에 아직 없는 것
 *   - owner(저장소 주인) 피드백이 있으면 owner 평균으로 덮어씀
 *   - 아니면 (나무위키 lv × 1 + Σ 피드백 lv × 2) / (1 + n × 2)   (나무위키 없으면 피드백 평균)
 * 상황별 값 (cond)
 *   - 나무위키 괄호 조건(namu.c)과 cond 가 붙은 피드백을 같은 규칙으로 합친 뒤(raw)
 *   - 넥슨 데이터로 검증할 수 없으므로 보수적으로: 값 = 기본 + COND_K × (raw − 기본)
 *   - 단 owner 피드백이 있는 상황은 owner 값을 그대로 쓴다
 *   - kind=base 인 조건(평상시, 수색 모드 …)은 기본값에만 들어간다
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadConditions } from './conditions-lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
export const PP_PER_LV = 1.5, HARD_LV = 2.5, FEEDBACK_W = 2, COND_K = 0.5, MAX_LV = 3;
const r2 = (x) => Math.round(x * 100) / 100;
const clamp = (x) => Math.max(-MAX_LV, Math.min(MAX_LV, x));
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;

/** opts.write=false 면 파일을 쓰지 않고 결과만 돌려준다 */
export async function buildCounters(opts = {}) {
  const write = opts.write !== false;
  const namu = JSON.parse(await readFile(path.join(HERE, 'counters/namu.json'), 'utf8'));
  const fb = JSON.parse(await readFile(path.join(HERE, 'counters/feedback.json'), 'utf8'));
  const CI = await loadConditions();
  const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const pairs = new Map(); // key -> {a,b, namu, owner:[], other:[], srcs:[], cond: Map(id -> {namu:[], owner:[], other:[], srcs:[]})}
  const slot = (a, b) => { const k = key(a, b); if (!pairs.has(k)) { const [x, y] = k.split('|'); pairs.set(k, { a: x, b: y, namu: null, owner: [], other: [], srcs: [], cond: new Map() }); } return pairs.get(k); };
  const cslot = (p, id) => { if (!p.cond.has(id)) p.cond.set(id, { namu: [], namuLabels: new Set(), owner: [], other: [], srcs: [] }); return p.cond.get(id); };
  const orient = (p, a, lv) => (p.a === a ? lv : -lv);
  const unmatched = new Map(); // 원문 -> {n, ex:[]}
  const pending = []; // 상황표에 없는 조건이 붙은 피드백 (기본값에만 반영됨)

  // 나무위키 기본 행렬
  const { ids, m } = namu; let k = 0;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const c = m[k++]; if (c === '.') continue;
    const p = slot(ids[i], ids[j]); p.namu = orient(p, ids[i], (c.charCodeAt(0) - 103) / 2);
  }
  // 나무위키 조건별 판정: [i, j, lv(i 관점), 조건 원문]
  for (const [i, j, lv, label] of namu.c || []) {
    const a = ids[i], b = ids[j]; if (!a || !b || !Number.isFinite(lv)) continue;
    const c = CI.match(label, a, b);
    if (!c) {
      const u = unmatched.get(label) || { n: 0, ex: [] }; u.n++; if (u.ex.length < 4) u.ex.push(`${a} vs ${b}`); unmatched.set(label, u);
      continue;
    }
    if (c.kind === 'base') continue; // 기본값(namu.m)에 이미 들어 있음
    const p = slot(a, b); const s = cslot(p, c.id); s.namu.push(orient(p, a, lv)); s.namuLabels.add(label);
  }
  // 피드백
  for (const e of fb.entries) {
    if (!e.a || !e.b || e.a === e.b || !Number.isFinite(e.lv)) continue;
    const p = slot(e.a, e.b); const v = orient(p, e.a, e.lv);
    const tag = `${e.owner ? '주인' : '피드백'}${e.issue ? ` #${e.issue}` : ''}: ${e.src || ''}`.trim();
    let c = e.cond ? CI.get(e.cond) : null;
    if (!c && e.condRaw) c = CI.match(e.condRaw, e.a, e.b);
    if (e.cond && !c) throw new Error(`feedback.json: 상황표에 없는 cond "${e.cond}" (${e.a} vs ${e.b}). 상황을 추가하거나 condRaw 로 옮기세요.`);
    if (e.condRaw && !c) pending.push(e);
    if (c && c.kind !== 'base') {
      const s = cslot(p, c.id); (e.owner ? s.owner : s.other).push(v); s.srcs.push(tag);
    } else {
      (e.owner ? p.owner : p.other).push(v); p.srcs.push(tag + (e.condRaw && !c ? ` (조건 "${e.condRaw}" 은 상황표에 없어 기본값에 반영)` : ''));
    }
  }

  // 합치기: 나무위키 값 하나 + 피드백(owner/other)
  const combine = (nv, owner, other) => {
    if (owner.length) return { lv: mean(owner), owner: true };
    if (other.length) return { lv: nv == null ? mean(other) : (nv + FEEDBACK_W * other.reduce((s, x) => s + x, 0)) / (1 + other.length * FEEDBACK_W), owner: false };
    return nv == null ? null : { lv: nv, owner: false };
  };
  const out = []; const condCount = new Map();
  for (const p of pairs.values()) {
    const base = combine(p.namu, p.owner, p.other);
    let lv = base ? clamp(base.lv) : 0;
    let src = !base ? '' : p.owner.length ? p.srcs.join(' / ') : p.other.length ? `나무위키${p.namu == null ? ' 없음' : ` ${p.namu}`} + ` + p.srcs.join(' / ') : '나무위키';
    const ownerBase = !!(base && base.owner);
    if (Math.abs(lv) < 0.5 && !ownerBase) lv = 0; // 중립은 0 (기본값에는 영향 없음, 주인이 중립이라 한 건 기록)
    const cond = {};
    for (const [id, s] of p.cond) {
      const nv = s.namu.length ? mean(s.namu) : null;
      const raw = combine(nv, s.owner, s.other); if (!raw) continue;
      const v = clamp(raw.owner ? raw.lv : lv + COND_K * (raw.lv - lv));
      if (Math.abs(v - lv) < 0.1 && !raw.owner) continue; // 기본값과 같음
      const parts = [];
      if (nv != null) parts.push(`나무위키 {{${r2(nv)}}} (${[...s.namuLabels].join(', ')})`); // {{}} = 아래에서 출력 a 관점으로 부호를 맞춤
      if (s.srcs.length) parts.push(...s.srcs);
      cond[id] = { lv: v, src: parts.join(' / ') + (raw.owner ? '' : ` → 기본값에서 ${COND_K * 100}%만 반영`) };
      condCount.set(id, (condCount.get(id) || 0) + 1);
    }
    if (!lv && !ownerBase && !Object.keys(cond).length) continue;
    let { a, b } = p; let sign = 1;
    if (lv < 0) { [a, b] = [b, a]; lv = -lv; sign = -1; }
    const row = { a, b, pp: r2(lv * PP_PER_LV), hard: lv >= HARD_LV, lv: r2(lv), src: src || '나무위키 중립' };
    if (Object.keys(cond).length) {
      row.cond = {};
      for (const [id, c] of Object.entries(cond)) { const v = sign * c.lv; row.cond[id] = { pp: r2(v * PP_PER_LV), lv: r2(v), hard: Math.abs(v) >= HARD_LV, src: c.src.replace(/\{\{(-?[\d.]+)\}\}/, (_, x) => `${r2(sign * Number(x))}단계`) }; }
    }
    out.push(row);
  }
  out.sort((x, y) => x.a.localeCompare(y.a) || y.pp - x.pp);
  const conditions = CI.list.map((c) => ({ id: c.id, name: c.name, kind: c.kind, ...(c.hero ? { hero: c.hero } : {}), desc: c.desc, aliases: c.aliases || [], added: c.added, source: c.source, pairs: condCount.get(c.id) || 0 }));
  const doc = {
    about: '전문가 상성 사전 (자동 생성: _tools/build-counters.mjs). a 가 b 상대로 pp(%p)만큼 유리(기본값). cond[상황 id] = 그 상황에서의 값(같은 a 관점, 음수면 b 가 유리). 나무위키 영웅 문서 상성 판정(양쪽 문서 평균) + 피드백 원장 + 상황표(_tools/counters/conditions.json). 저장소 주인 의견은 나무위키를 덮어쓰고, 다른 피드백은 1건당 나무위키의 2배 무게로 평균한다. 상황별 값은 기본값에서 조건 판정 쪽으로 50%만 옮긴다(주인 의견은 그대로). 1단계 = 1.5%p, 2.5단계 이상은 hard.',
    version: 4, generatedAt: new Date().toISOString(),
    sources: { 나무위키: `나무위키 각 영웅 문서 상성 항목, ${namu.collected} 수집 (${namu.license})`, 피드백: 'GitHub Issues 라벨 feedback' },
    feedbackCount: fb.entries.length, condK: COND_K, conditions, pairs: out,
  };
  if (write) await writeFile(path.join(ROOT, 'expert-counters.json'), JSON.stringify(doc, null, 0).replace(/\},\{"a"/g, '},\n{"a"'));
  doc.unmatched = [...unmatched].map(([label, u]) => ({ label, ...u })).sort((x, y) => y.n - x.n);
  doc.pending = pending;
  return doc;
}

/** 상황표에 없는 조건을 빈도순으로 출력 */
export function printUnmatched(d, min = 2) {
  if (d.unmatched.length) {
    const cand = d.unmatched.filter((u) => u.n >= min), rare = d.unmatched.filter((u) => u.n < min);
    console.log(`\n상황표에 없는 나무위키 조건 ${d.unmatched.length}종 (기본값에만 반영됨):`);
    if (cand.length) { console.log(`  새 상황 후보 (${min}회 이상):`); cand.forEach((u) => console.log(`    ${String(u.n).padStart(3)}회  "${u.label}"  예: ${u.ex.join(', ')}`)); }
    if (rare.length) console.log(`  1회: ${rare.map((u) => `"${u.label}"(${u.ex[0]})`).join(', ')}`);
    console.log('  승인하려면: node ow-team-builder/_tools/conditions.mjs alias <상황id> "<조건>"   또는   conditions.mjs add <id> --name … --alias "<조건>"');
  }
  if (d.pending.length) {
    console.log(`\n상황표에 없는 조건이 붙은 피드백 ${d.pending.length}건 (승인 전이라 기본값에만 반영됨):`);
    d.pending.forEach((e) => console.log(`  #${e.issue ?? '-'} ${e.a} vs ${e.b} ${e.lv}: "${e.condRaw}"`));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const d = await buildCounters({ write: !process.argv.includes('--dry') });
  const nc = d.pairs.filter((p) => p.cond).length;
  console.log(`expert-counters.json: ${d.pairs.length} pairs (hard ${d.pairs.filter((p) => p.hard).length}), 상황별 값이 있는 쌍 ${nc}, feedback ${d.feedbackCount}`);
  for (const c of d.conditions) if (c.kind !== 'base') console.log(`  ${c.id.padEnd(32)} ${String(c.pairs).padStart(3)}쌍  ${c.name}`);
  printUnmatched(d);
}
