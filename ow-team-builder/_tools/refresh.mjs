#!/usr/bin/env node
/**
 * 데이터 갱신 + 커밋 + 푸시
 *
 *   node ow-team-builder/_tools/refresh.mjs --latest                              # 다운로드 폴더의 최신 내보내기 파일 (권장)
 *   node ow-team-builder/_tools/refresh.mjs --from <ow-team-builder-data.json>
 *       넥슨 팀 빌더 페이지 → 유저스크립트 패널 [데이터 내보내기] 로 받은 파일을 data/ 로 풀어 넣는다.
 *   node ow-team-builder/_tools/refresh.mjs                                      # Node 로 직접 API 호출 (현재 넥슨이 403으로 막음)
 *   ... --no-push                                                                 # 커밋/푸시 생략
 *
 * 푸시하면 GitHub Actions(ow-team-builder.yml)가 gh-pages 에 배포한다.
 */
import { execFileSync } from 'node:child_process';
import { readFile, writeFile, readdir, unlink, mkdir, stat } from 'node:fs/promises';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const DATA = path.resolve(HERE, '..', 'data');
const run = (cmd, args) => execFileSync(cmd, args, { cwd: REPO, stdio: 'inherit' });
const out = (cmd, args) => execFileSync(cmd, args, { cwd: REPO, encoding: 'utf8' }).trim();

const argv = process.argv.slice(2);
const fromIdx = argv.indexOf('--from');

async function latestExport() {
  const dir = path.join(os.homedir(), 'Downloads');
  const files = (await readdir(dir)).filter((f) => /^ow-team-builder-data.*\.json$/.test(f));
  if (!files.length) throw new Error(`${dir} 에 ow-team-builder-data-*.json 이 없습니다. 넥슨 팀 빌더에서 먼저 내보내기를 하세요.`);
  const withTime = await Promise.all(files.map(async (f) => ({ f, t: (await stat(path.join(dir, f))).mtimeMs })));
  withTime.sort((a, b) => b.t - a.t);
  console.log(`최신 내보내기 파일: ${withTime[0].f}`);
  return path.join(dir, withTime[0].f);
}

async function importBundle(file) {
  const b = JSON.parse(await readFile(file, 'utf8'));
  if (!b?.meta?.heroes?.length || !b.tiers || !Object.keys(b.tiers).length) throw new Error(`${file}: 데이터 내보내기 파일이 아닙니다`);
  for (const [t, d] of Object.entries(b.tiers)) {
    if (!Array.isArray(d.ids) || d.b?.length !== d.ids.length) throw new Error(`tier ${t}: 형식 오류`);
  }
  await mkdir(DATA, { recursive: true });
  for (const f of await readdir(DATA)) if (/^tier-\d+\.json$/.test(f)) await unlink(path.join(DATA, f));
  for (const [t, d] of Object.entries(b.tiers)) await writeFile(path.join(DATA, `tier-${t}.json`), JSON.stringify(d));
  b.meta.tiers = b.meta.tiers.filter((x) => b.tiers[x.tier]);
  await writeFile(path.join(DATA, 'meta.json'), JSON.stringify(b.meta, null, 1));
  console.log(`가져옴: ${b.meta.season} · 등급 ${Object.keys(b.tiers).length}개 · 학습 ${b.meta.generatedAt}`);
}

try {
  if (argv.includes('--latest')) {
    await importBundle(await latestExport());
  } else if (fromIdx >= 0) {
    const f = argv[fromIdx + 1];
    if (!f) throw new Error('--from 뒤에 파일 경로를 주세요');
    await importBundle(path.resolve(f));
  } else {
    const rest = argv.filter((a) => a !== '--no-push' && a !== '--latest');
    run(process.execPath, [path.join(HERE, 'build-data.mjs'), ...rest]);
  }
} catch (e) {
  console.error(e.message.split('\n')[0]);
  process.exitCode = 1;
}

if (!process.exitCode && !argv.includes('--no-push')) {
  run('git', ['add', 'ow-team-builder/data']);
  if (!out('git', ['diff', '--cached', '--name-only'])) console.log('변경 없음');
  else {
    run('git', ['commit', '-m', `ow-team-builder: data refresh ${new Date().toLocaleDateString('sv-SE')}`]);
    run('git', ['pull', '--rebase', 'origin', 'master']);
    run('git', ['push', 'origin', 'HEAD:master']);
    console.log('푸시 완료 — 1~2분 뒤 https://chihungim.github.io/ow-team-builder/ 에 반영됩니다.');
  }
}
