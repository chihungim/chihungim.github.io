#!/usr/bin/env node
/**
 * 열린 피드백 이슈(라벨 feedback)를 본문·댓글과 함께 출력한다. 반영은 사람이(또는 Claude가) 읽고 판단해서
 *   1) _tools/counters/feedback.json 에 { a, b, lv(-3..+3), by, owner, issue, src, at } 항목 추가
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
