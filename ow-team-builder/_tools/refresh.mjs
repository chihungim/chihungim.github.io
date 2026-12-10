#!/usr/bin/env node
/**
 * 데이터 갱신 + 커밋 + 푸시 (한국 IP의 PC에서 실행)
 *   node ow-team-builder/_tools/refresh.mjs            # 전 등급 + 전장
 *   node ow-team-builder/_tools/refresh.mjs --no-push  # 빌드만
 * 푸시하면 GitHub Actions(ow-team-builder.yml)가 gh-pages 에 배포한다.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const run = (cmd, args, opt = {}) => execFileSync(cmd, args, { cwd: REPO, stdio: 'inherit', ...opt });
const out = (cmd, args) => execFileSync(cmd, args, { cwd: REPO, encoding: 'utf8' }).trim();

const passthrough = process.argv.slice(2).filter((a) => a !== '--no-push');
run(process.execPath, [path.join(HERE, 'build-data.mjs'), ...passthrough]);
if (process.argv.includes('--no-push')) process.exit(0);

run('git', ['add', 'ow-team-builder/data']);
if (!out('git', ['diff', '--cached', '--name-only'])) { console.log('변경 없음'); process.exit(0); }
run('git', ['commit', '-m', `ow-team-builder: data refresh ${new Date().toISOString().slice(0, 10)}`]);
run('git', ['pull', '--rebase', 'origin', 'master']);
run('git', ['push', 'origin', 'HEAD:master']);
console.log('푸시 완료 — 1~2분 뒤 https://chihungim.github.io/ow-team-builder/ 에 반영됩니다.');
