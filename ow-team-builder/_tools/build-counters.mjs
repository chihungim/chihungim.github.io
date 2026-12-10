#!/usr/bin/env node
/**
 * 상성 사전 빌드: counters/namu.json(나무위키 판정 행렬) + counters/feedback.json(피드백 원장) → expert-counters.json
 *
 * 단계(lv, -3..+3) → pp = lv × 1.5 (%p). |lv| ≥ 2.5 이면 hard(⚠ 경고 대상).
 * 합치는 규칙 (쌍마다, a 관점으로 맞춘 뒤):
 *   - owner(저장소 주인) 피드백이 있으면: owner 피드백 평균으로 덮어씀
 *   - 아니면: (나무위키 lv × 1 + Σ 피드백 lv × FEEDBACK_W) / (1 + n × FEEDBACK_W)   (나무위키 없으면 피드백 평균)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const PP_PER_LV = 1.5, HARD_LV = 2.5, FEEDBACK_W = 2;

export async function buildCounters() {
  const namu = JSON.parse(await readFile(path.join(HERE, 'counters/namu.json'), 'utf8'));
  const fb = JSON.parse(await readFile(path.join(HERE, 'counters/feedback.json'), 'utf8'));
  const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const pairs = new Map(); // key -> {a,b, namu, owner:[], other:[], srcs:[]}
  const slot = (a, b) => { const k = key(a, b); if (!pairs.has(k)) { const [x, y] = k.split('|'); pairs.set(k, { a: x, b: y, namu: null, owner: [], other: [], srcs: [] }); } return pairs.get(k); };
  const orient = (p, a, lv) => (p.a === a ? lv : -lv);

  const { ids, m } = namu; let k = 0;
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const c = m[k++]; if (c === '.') continue;
    const p = slot(ids[i], ids[j]); p.namu = orient(p, ids[i], (c.charCodeAt(0) - 103) / 2);
  }
  for (const e of fb.entries) {
    if (!e.a || !e.b || e.a === e.b || !Number.isFinite(e.lv)) continue;
    const p = slot(e.a, e.b); const v = orient(p, e.a, e.lv);
    (e.owner ? p.owner : p.other).push(v);
    p.srcs.push(`${e.owner ? '주인' : '피드백'}${e.issue ? ` #${e.issue}` : ''}: ${e.src || ''}`.trim());
  }

  const out = [];
  for (const p of pairs.values()) {
    let lv, src;
    const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
    if (p.owner.length) { lv = mean(p.owner); src = p.srcs.join(' / '); }
    else if (p.other.length) {
      const w = p.other.length * FEEDBACK_W;
      lv = p.namu == null ? mean(p.other) : (p.namu + FEEDBACK_W * p.other.reduce((s, x) => s + x, 0)) / (1 + w);
      src = `나무위키${p.namu == null ? ' 없음' : ` ${p.namu}`} + ` + p.srcs.join(' / ');
    } else { lv = p.namu; src = '나무위키'; }
    if (lv == null) continue;
    if (Math.abs(lv) < 0.5 && !p.owner.length) continue; // 중립은 생략 (주인이 중립이라 한 건 기록)
    let { a, b } = p; if (lv < 0) { [a, b] = [b, a]; lv = -lv; }
    out.push({ a, b, pp: Math.round(lv * PP_PER_LV * 100) / 100, hard: lv >= HARD_LV, lv: Math.round(lv * 100) / 100, src });
  }
  out.sort((x, y) => x.a.localeCompare(y.a) || y.pp - x.pp);
  const doc = {
    about: '전문가 상성 사전 (자동 생성: _tools/build-counters.mjs). a 가 b 상대로 pp(%p)만큼 유리. 나무위키 영웅 문서 상성 판정(양쪽 문서 평균) + 피드백 원장(_tools/counters/feedback.json). 저장소 주인 의견은 나무위키를 덮어쓰고, 다른 피드백은 1건당 나무위키의 2배 무게로 평균한다. 1단계 = 1.5%p, 2.5단계 이상은 hard.',
    version: 3, generatedAt: new Date().toISOString(),
    sources: { 나무위키: `나무위키 각 영웅 문서 상성 항목, ${namu.collected} 수집 (${namu.license})`, 피드백: 'GitHub Issues 라벨 counter-feedback' },
    feedbackCount: fb.entries.length, pairs: out,
  };
  await writeFile(path.join(ROOT, 'expert-counters.json'), JSON.stringify(doc, null, 0).replace(/\},\{/g, '},\n{'));
  return doc;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const d = await buildCounters();
  console.log(`expert-counters.json: ${d.pairs.length} pairs (hard ${d.pairs.filter((p) => p.hard).length}), feedback ${d.feedbackCount}`);
}
