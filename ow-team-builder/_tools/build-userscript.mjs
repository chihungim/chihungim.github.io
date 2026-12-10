#!/usr/bin/env node
// header + model.js + build-core.js + overlay.js → ow-teambuilder-embed.user.js
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const [h, m, c, o] = await Promise.all([
  readFile(path.join(HERE, 'userscript-header.txt'), 'utf8'),
  readFile(path.join(ROOT, 'model.js'), 'utf8'),
  readFile(path.join(HERE, 'build-core.js'), 'utf8'),
  readFile(path.join(HERE, 'overlay.js'), 'utf8'),
]);
await writeFile(path.join(ROOT, 'ow-teambuilder-embed.user.js'), h + m + '\n' + c + '\n' + o);
console.log('ow-teambuilder-embed.user.js written');
