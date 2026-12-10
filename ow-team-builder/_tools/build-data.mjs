#!/usr/bin/env node
/**
 * 넥슨 Labs API → 학습 → data/meta.json, data/tier-<t>.json
 *
 *   node ow-team-builder/_tools/build-data.mjs [--tiers 0,1,...] [--no-maps]
 *
 * ⚠ 넥슨 API는 해외 IP(GitHub Actions 러너 포함)를 403으로 막는다. 한국 IP의 PC에서 실행할 것.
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
  if (String(e.message).includes('403')) console.error('넥슨 API가 이 IP를 막았습니다. 한국 IP에서 실행하세요.');
  process.exit(1);
}
