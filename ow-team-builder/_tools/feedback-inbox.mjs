#!/usr/bin/env node
/**
 * 열린 피드백 이슈(라벨 feedback)를 본문·댓글과 함께 출력한다. 반영은 사람이(또는 Claude가) 읽고 판단해서
 *   1) _tools/counters/feedback.json 에 { a, b, lv(-3..+3), by, owner, issue, src, at, [cond | condRaw] } 항목 추가
 *      - 조건이 붙은 의견("1대1이면", "보호 방벽 특전이면")은 상황표(counters/conditions.json)의 상황 id 를 cond 에 넣는다.
 *      - 상황표에 없는 조건이면 원문을 condRaw 에 넣고, 저장소 주인에게 새 상황 추가(또는 기존 상황 별칭)를 제안한다.
 *        승인 전에는 condRaw 항목이 기본값(평균)에만 반영된다. 승인되면 conditions.mjs add/alias 만 하면 자동으로 그 상황에 들어간다.
 *      - 조건 없는 의견은 cond 를 넣지 않는다(기본값).
 *   2) node ow-team-builder/_tools/build-counters.mjs
 *   3) 이슈에 무엇을 바꿨는지 댓글 + applied 라벨 + 닫기
 * 순서로 한다.
 *
 *   node ow-team-builder/_tools/feedback-inbox.mjs          # 열린 것
 *   node ow-team-builder/_tools/feedback-inbox.mjs --all    # 닫힌 것 포함
 */
import { execFileSync } from 'node:child_process';
const REPO = process.env.OW_REPO || 'chihungim/chihungim.github.io';
const state = process.argv.includes('--all') ? 'all' : 'open';
const gh = (p) => JSON.parse(execFileSync('gh', ['api', p], { encoding: 'utf8' }));
const issues = gh(`repos/${REPO}/issues?labels=feedback&state=${state}&per_page=100`).filter((i) => !i.pull_request);
if (!issues.length) { console.log('열린 피드백이 없습니다.'); process.exit(0); }
for (const is of issues) {
  console.log(`\n=== #${is.number} [${is.state}] ${is.title}  (by ${is.user.login}, ${is.created_at.slice(0, 10)})`);
  console.log((is.body || '').replace(/_No response_/g, '').trim());
  if (is.comments) for (const c of gh(`repos/${REPO}/issues/${is.number}/comments`)) console.log(`  └ ${c.user.login}: ${c.body.replace(/\n/g, ' ')}`);
}
// 해석할 때 쓸 상황표 (cond 에 넣을 id)
{
  const { loadConditions } = await import('./conditions-lib.mjs');
  const CI = await loadConditions();
  console.log('\n--- 상황표 (cond 에 넣을 id) ---');
  for (const c of CI.list) if (c.kind !== 'base') console.log(`  ${c.id}: ${c.name}  ← ${(c.aliases || []).join(', ')}`);
}
