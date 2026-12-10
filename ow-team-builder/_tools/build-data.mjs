#!/usr/bin/env node
/**
 * 넥슨 Labs API → 학습 → data/meta.json, data/tier-<t>.json
 *
 *   node ow-team-builder/_tools/build-data.mjs [--tiers 0,1,...] [--no-maps]
 *
 * ⚠ 넥슨 API는 브라우저 밖에서 오는 요청(Node·CI 등)을 403으로 막는다 (한국 IP여도 마찬가지).
 *   보통은 유저스크립트의 [데이터 내보내기] + refresh.mjs --from 을 쓴다. 이 스크립트는 API가 열려 있을 때만 동작.
 *   실패하면 기존 data/ 는 그대로 두고 exit 1.
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const DATA = path.join(ROOT, 'data');

for (const f of [path.join(ROOT, 'model.js'), path.join(HERE, 'build-core.js')]) new Function(await readFile(f, 'utf8'))();
const { build } = globalThis.OWBuild;

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const tiers = arg('--tiers') ? arg('--tiers').split(',').map(Number) : undefined;
await mkdir(DATA, { recursive: true });
try {
  const { meta, tiers: tt } = await build({
    tiers, withMaps: !process.argv.includes('--no-maps'),
    fetchInit: { headers: { Accept: 'application/json', Origin: 'https://overwatch.nexon.com', Referer: 'https://overwatch.nexon.com/hero/team-builder' } },
  });
  for (const [t, d] of Object.entries(tt)) await writeFile(path.join(DATA, `tier-${t}.json`), JSON.stringify(d));
  await writeFile(path.join(DATA, 'meta.json'), JSON.stringify(meta, null, 1));
  console.log(`done → ${DATA}`);
} catch (e) {
  console.error('BUILD FAILED (기존 데이터 유지):', e.message);
  if (String(e.message).includes('403')) {
    console.error('넥슨 API는 브라우저 밖(Node, curl, CI)에서 오는 요청을 403으로 막습니다.');
    console.error('→ overwatch.nexon.com 팀 빌더에서 유저스크립트 패널의 [데이터 내보내기]로 파일을 받은 뒤');
    console.error('  node ow-team-builder/_tools/refresh.mjs --from <내려받은 파일> 을 실행하세요.');
  }
  process.exitCode = 1; // process.exit() 는 Windows+Node24 에서 libuv assertion 을 낸다
}
