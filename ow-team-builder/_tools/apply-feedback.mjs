#!/usr/bin/env node
/**
 * 열린 상성 피드백 이슈(라벨 counter-feedback)를 읽어 원장(counters/feedback.json)에 넣고 expert-counters.json 을 다시 만든다.
 *
 *   node ow-team-builder/_tools/apply-feedback.mjs            # 미리보기 (아무것도 안 바꿈)
 *   node ow-team-builder/_tools/apply-feedback.mjs --write    # 원장 + expert-counters.json 갱신
 *   node ow-team-builder/_tools/apply-feedback.mjs --write --close   # + 이슈에 결과 댓글, applied 라벨, 닫기
 *
 * gh CLI(REST)를 쓴다. 저장소 주인이 연 이슈는 owner=true (나무위키를 덮어씀).
 */
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildCounters } from './build-counters.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const REPO = process.env.OW_REPO || 'chihungim/chihungim.github.io';
const OWNER = REPO.split('/')[0];
const args = process.argv.slice(2);
const WRITE = args.includes('--write'), CLOSE = args.includes('--close');

const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8' });
const ALIAS = { 디바: 'D.Va', 디몬: 'D.Mon', 솔저: '솔저: 76', 솔저76: '솔저: 76', '솔저 76': '솔저: 76', 토르: '토르비욘', 위도우: '위도우메이커', 볼: '레킹볼', 햄스터: '레킹볼', 라인: '라인하르트', 라마: '라마트라', 퀸: '정커퀸', 시메: '시메트라', 바티: '바티스트', 브리: '브리기테', 라이프: '라이프위버', 젠: '젠야타', 윈스: '윈스턴', 둠피: '둠피스트', 로드: '로드호그', 오리: '오리사', 시그: '시그마', 자야: '자리야', 캣: '제트팩 캣' };

const meta = JSON.parse(await readFile(path.join(ROOT, 'data/meta.json'), 'utf8'));
const byName = new Map(meta.heroes.flatMap((h) => [[h.name.toLowerCase(), h.id], [h.id, h.id]]));
const nameOf = new Map(meta.heroes.map((h) => [h.id, h.name]));
const heroId = (s) => {
  if (!s) return null; let t = s.trim().replace(/\s+/g, ' ');
  t = ALIAS[t] || t;
  return byName.get(t.toLowerCase()) || byName.get(t.replace(/\s/g, '').toLowerCase()) || null;
};
const field = (body, label) => {
  const m = body.match(new RegExp(`###\\s*${label}[^\\n]*\\n+([\\s\\S]*?)(?=\\n###|$)`));
  const v = m ? m[1].trim() : '';
  return v === '_No response_' ? '' : v;
};

const ledgerPath = path.join(HERE, 'counters/feedback.json');
const ledger = JSON.parse(await readFile(ledgerPath, 'utf8'));
const done = new Set(ledger.entries.map((e) => e.issue).filter(Boolean));

const issues = JSON.parse(gh('api', `repos/${REPO}/issues?labels=counter-feedback&state=open&per_page=100`)).filter((i) => !i.pull_request);
const ok = [], bad = [];
for (const is of issues) {
  if (done.has(is.number)) continue;
  const body = is.body || '';
  const a = heroId(field(body, '영웅 A')), b = heroId(field(body, '영웅 B'));
  const vm = field(body, 'A가 B 상대로').match(/\(([+-]?\d)\)/);
  const reason = field(body, '근거').replace(/\s+/g, ' ').slice(0, 200);
  if (!a || !b || a === b || !vm) { bad.push({ is, why: !a ? '영웅 A 인식 실패' : !b ? '영웅 B 인식 실패' : a === b ? '같은 영웅' : '판정 없음' }); continue; }
  ok.push({ is, e: { a, b, lv: Number(vm[1]), by: is.user.login, owner: is.user.login === OWNER, issue: is.number, src: reason || '(근거 없음)', at: is.created_at.slice(0, 10) } });
}

console.log(`열린 피드백 ${issues.length}건 → 반영 대상 ${ok.length}건, 형식 오류 ${bad.length}건`);
for (const { e } of ok) console.log(`  #${e.issue} ${nameOf.get(e.a)} vs ${nameOf.get(e.b)}: ${e.lv > 0 ? '+' : ''}${e.lv} ${e.owner ? '(주인)' : `(${e.by})`} — ${e.src}`);
for (const { is, why } of bad) console.log(`  #${is.number} 건너뜀: ${why}`);
if (!WRITE) { console.log('\n미리보기입니다. 반영하려면 --write'); process.exit(0); }

const before = JSON.parse(await readFile(path.join(ROOT, 'expert-counters.json'), 'utf8'));
const ppOf = (doc, a, b) => { const p = doc.pairs.find((x) => x.a === a && x.b === b); if (p) return p.pp; const q = doc.pairs.find((x) => x.a === b && x.b === a); return q ? -q.pp : 0; };
ledger.entries.push(...ok.map((x) => x.e));
await writeFile(ledgerPath, JSON.stringify(ledger, null, 1));
const after = await buildCounters();
console.log(`\nexpert-counters.json 갱신: ${after.pairs.length}쌍, 피드백 누적 ${after.feedbackCount}건`);

const sgn = (v) => `${v > 0 ? '+' : ''}${Math.round(v * 10) / 10}`;
for (const { is, e } of ok) {
  const b0 = ppOf(before, e.a, e.b), b1 = ppOf(after, e.a, e.b);
  const msg = `반영했습니다: **${nameOf.get(e.a)} vs ${nameOf.get(e.b)}** ${sgn(b0)}%p → ${sgn(b1)}%p` + (e.owner ? ' (저장소 주인 의견, 나무위키보다 우선)' : ' (피드백 1건 = 나무위키의 2배 무게로 평균)');
  console.log(`  #${is.number}: ${msg}`);
  if (CLOSE) {
    gh('api', '-X', 'POST', `repos/${REPO}/issues/${is.number}/comments`, '-f', `body=${msg}`);
    gh('api', '-X', 'POST', `repos/${REPO}/issues/${is.number}/labels`, '-f', 'labels[]=applied');
    gh('api', '-X', 'PATCH', `repos/${REPO}/issues/${is.number}`, '-f', 'state=closed');
  }
}
for (const { is, why } of bad) if (CLOSE) gh('api', '-X', 'POST', `repos/${REPO}/issues/${is.number}/comments`, '-f', `body=반영하지 못했습니다: ${why}. 영웅 이름과 판정을 확인해 주세요.`);
