#!/usr/bin/env node
/**
 * 나무위키 상성 갱신 + 커밋 + 푸시
 *
 *   node ow-team-builder/_tools/refresh-namu.mjs --latest          # 다운로드 폴더의 최신 namu-counters-*.json (권장)
 *   node ow-team-builder/_tools/refresh-namu.mjs --from <파일>
 *   ... --no-push                                                  # 커밋/푸시 생략
 *
 * 파일은 namu.wiki 에서 "나무위키 상성 내보내기" 북마클릿(update.html)으로 받는다.
 * counters/namu.json 을 교체하고 build-counters 로 expert-counters.json 을 다시 만든다.
 * 피드백 원장(counters/feedback.json)은 그대로 유지되어 다시 합쳐진다.
 * 끝에 상황표(counters/conditions.json)의 별칭에 매칭되지 않은 괄호 조건을 빈도순으로 출력한다.
 * 자주 나오는 것은 새 상황 후보다. 승인하면 conditions.mjs 로 추가(add)하거나 기존 상황의 별칭(alias)으로 넣는다.
 * 승인 전에는 그 조건의 판정이 기본값(평균)에만 들어간다.
 */
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildCounters, printUnmatched } from './build-counters.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const NAMU = path.join(HERE, 'counters', 'namu.json');
const EXPERT = path.resolve(HERE, '..', 'expert-counters.json');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: REPO, stdio: 'inherit' });
const out = (cmd, args) => execFileSync(cmd, args, { cwd: REPO, encoding: 'utf8' }).trim();
const argv = process.argv.slice(2);
const fromIdx = argv.indexOf('--from');

async function latest() {
  const dir = path.join(os.homedir(), 'Downloads');
  const files = (await readdir(dir)).filter((f) => /^namu-counters.*\.json$/.test(f));
  if (!files.length) throw new Error(`${dir} 에 namu-counters-*.json 이 없습니다. namu.wiki 에서 먼저 "나무위키 상성 내보내기"를 하세요.`);
  const t = await Promise.all(files.map(async (f) => ({ f, t: (await stat(path.join(dir, f))).mtimeMs })));
  t.sort((a, b) => b.t - a.t);
  console.log(`최신 파일: ${t[0].f}`);
  return path.join(dir, t[0].f);
}

const pairMap = (doc) => new Map(doc.pairs.map((p) => [`${p.a}>${p.b}`, p.pp]));
const signed = (m, a, b) => (m.has(`${a}>${b}`) ? m.get(`${a}>${b}`) : m.has(`${b}>${a}`) ? -m.get(`${b}>${a}`) : 0);

try {
  const file = argv.includes('--latest') ? await latest() : fromIdx >= 0 && argv[fromIdx + 1] ? path.resolve(argv[fromIdx + 1]) : null;
  if (!file) throw new Error('--latest 또는 --from <파일> 을 주세요');
  const n = JSON.parse(await readFile(file, 'utf8'));
  const H = n?.ids?.length || 0;
  if (!H || typeof n.m !== 'string' || n.m.length !== (H * (H - 1)) / 2) throw new Error(`${file}: 나무위키 상성 내보내기 파일이 아닙니다`);
  const filled = [...n.m].filter((c) => c !== '.').length;
  if (n.stats?.pages != null && n.stats.pages < H * 0.6) throw new Error(`영웅 문서를 ${n.stats.pages}/${H}개만 읽었습니다. 나무위키 구조가 바뀌었을 수 있으니 반영하지 않습니다.`);
  if (filled < ((H * (H - 1)) / 2) * 0.3) throw new Error(`상성이 ${filled}쌍뿐입니다. 너무 적어서 반영하지 않습니다.`);
  if (n.c != null && (!Array.isArray(n.c) || n.c.some((x) => !Array.isArray(x) || x.length !== 4 || typeof x[3] !== 'string' || x[3].length > 40))) throw new Error(`${file}: 조건별 판정(c) 형식이 이상합니다`);
  if (n.c == null) console.log('이 파일에는 조건별 판정(c)이 없습니다(옛 북마클릿). 기본값만 갱신하고, 기존 조건별 판정은 비웁니다.');
  if (n.stats?.skipped?.length) console.log(`읽지 못한 문서: ${n.stats.skipped.join(', ')} (이 영웅들은 상대 문서의 판정만 씁니다)`);

  const before = pairMap(JSON.parse(await readFile(EXPERT, 'utf8')));
  // 조건별 판정(c)은 한 줄에 하나씩
  const { c: conds, ...rest } = n;
  let body = JSON.stringify(rest, null, 1);
  if (conds) body = body.replace(/\n}$/, `,\n "c": [\n${conds.map((x) => '  ' + JSON.stringify(x)).join(',\n')}\n ]\n}`);
  await writeFile(NAMU, body + '\n');
  const after = await buildCounters();
  const am = pairMap(after);
  const ids = n.ids; const changed = [];
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const d = signed(am, ids[i], ids[j]) - signed(before, ids[i], ids[j]);
    if (Math.abs(d) >= 0.5) changed.push([ids[i], ids[j], signed(before, ids[i], ids[j]), signed(am, ids[i], ids[j])]);
  }
  console.log(`나무위키 ${n.collected}: 문서 ${n.stats?.pages ?? '?'}/${H}, 상성 ${filled}쌍 → expert-counters ${after.pairs.length}쌍, 바뀐 상성 ${changed.length}쌍`);
  changed.sort((x, y) => Math.abs(y[3] - y[2]) - Math.abs(x[3] - x[2])).slice(0, 15).forEach(([a, b, x, y]) => console.log(`  ${a} vs ${b}: ${x} → ${y}`));
  console.log(`조건별 판정 ${n.c?.length ?? 0}개 → 상황별 값이 있는 쌍 ${after.pairs.filter((p) => p.cond).length}개`);
  for (const c of after.conditions) if (c.kind !== 'base' && c.pairs) console.log(`  ${c.name}: ${c.pairs}쌍`);
  printUnmatched(after);
} catch (e) {
  console.error(e.message.split('\n')[0]);
  process.exitCode = 1;
}

if (!process.exitCode && !argv.includes('--no-push')) {
  run('git', ['add', 'ow-team-builder/_tools/counters/namu.json', 'ow-team-builder/expert-counters.json']);
  if (!out('git', ['diff', '--cached', '--name-only'])) console.log('변경 없음');
  else {
    run('git', ['commit', '-m', `ow-team-builder: namu.wiki counters refresh ${new Date().toLocaleDateString('sv-SE')}`]);
    run('git', ['pull', '--rebase', 'origin', 'master']);
    run('git', ['push', 'origin', 'HEAD:master']);
    console.log('푸시 완료 — 1~2분 뒤 상성표에 반영됩니다.');
  }
}
