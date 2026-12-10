#!/usr/bin/env node
// header + model.js + build-core.js + overlay.js → ow-teambuilder-embed.user.js
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const [h, m, c, o, x] = await Promise.all([
  readFile(path.join(HERE, 'userscript-header.txt'), 'utf8'),
  readFile(path.join(ROOT, 'model.js'), 'utf8'),
  readFile(path.join(HERE, 'build-core.js'), 'utf8'),
  readFile(path.join(HERE, 'overlay.js'), 'utf8'),
  readFile(path.join(HERE, 'export-ui.js'), 'utf8'),
]);
await writeFile(path.join(ROOT, 'ow-teambuilder-embed.user.js'), h + m + '\n' + c + '\n' + o);
// 북마클릿이 불러가는 내보내기 스크립트 (확장 프로그램 없이)
await writeFile(path.join(ROOT, 'export.js'), m + '\n' + c + '\n' + x);
console.log('ow-teambuilder-embed.user.js, export.js written');
