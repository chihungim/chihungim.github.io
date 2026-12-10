/**
 * 상황표(counters/conditions.json) 읽기·매칭 공용 함수.
 *
 *   label → 상황 id : 나무위키 괄호 조건이나 피드백 조건 원문을 별칭과 비교한다.
 *     - 띄어쓰기, 전각 문자(：→:), 끝의 "시"는 무시한다 ("공격 시" = "공격시" = "공격").
 *     - perk/skill 상황은 그 영웅(hero)이 낀 쌍에서만 매칭된다.
 *     - 같은 표현이 여러 상황에 걸리면 영웅 전용(perk/skill)이 먼저다.
 *   id → 상황 : 합치거나 이름을 바꾼 옛 id(oldIds)도 지금 상황으로 연결한다.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const COND_FILE = path.join(HERE, 'counters', 'conditions.json');
export const KINDS = { base: '기본', situation: '상황', perk: '특전', skill: '스킬·형태' };

export const normLabel = (s) => String(s ?? '').normalize('NFKC').toLowerCase()
  .replace(/[\s​-‏﻿]/g, '').replace(/^\((.*)\)$/, '$1').replace(/시$/, '');

export async function loadConditions(file = COND_FILE) {
  const doc = JSON.parse(await readFile(file, 'utf8'));
  return indexConditions(doc);
}

export function indexConditions(doc) {
  const list = doc.conditions || [];
  const byId = new Map(); const exact = new Map(); const rx = [];
  for (const c of list) {
    if (byId.has(c.id)) throw new Error(`conditions.json: id 중복 ${c.id}`);
    byId.set(c.id, c);
  }
  for (const c of list) for (const o of c.oldIds || []) if (!byId.has(o)) byId.set(o, c);
  for (const c of list) {
    for (const a of [c.name.replace(/^.*?:\s*/, ''), ...(c.aliases || [])]) {
      const k = normLabel(a); if (!k) continue;
      if (!exact.has(k)) exact.set(k, []);
      exact.get(k).push(c);
    }
    if (c.match) rx.push([new RegExp(c.match), c]);
  }
  const rank = (c) => (c.kind === 'perk' || c.kind === 'skill' ? 0 : 1);
  const fits = (c, a, b) => !c.hero || a == null || c.hero === a || c.hero === b;
  return {
    doc, list, byId,
    /** 조건 원문 → 상황 객체 (없으면 null). a,b 는 그 쌍의 영웅 id (영웅 전용 상황 확인용) */
    match(label, a, b) {
      const k = normLabel(label); if (!k) return null;
      const hits = (exact.get(k) || []).filter((c) => fits(c, a, b)).sort((x, y) => rank(x) - rank(y));
      if (hits.length) return hits[0];
      for (const [r, c] of rx) if (fits(c, a, b) && r.test(String(label))) return c;
      return null;
    },
    /** id(옛 id 포함) → 상황 객체 */
    get(id) { return id == null ? null : byId.get(id) || null; },
  };
}

export async function saveConditions(doc, file = COND_FILE) {
  doc.updated = new Date().toLocaleDateString('sv-SE');
  await writeFile(file, JSON.stringify(doc, null, 1) + '\n');
}
