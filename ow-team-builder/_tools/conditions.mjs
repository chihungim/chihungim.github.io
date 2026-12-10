#!/usr/bin/env node
/**
 * 상황표(counters/conditions.json) 편집. 고친 뒤 expert-counters.json 을 다시 만든다(커밋·푸시는 직접).
 *
 *   node ow-team-builder/_tools/conditions.mjs list                       # 상황 목록과 상성 쌍 수
 *   node ow-team-builder/_tools/conditions.mjs candidates                 # 상황표에 없는 나무위키 조건·피드백 조건(빈도순)
 *   node ow-team-builder/_tools/conditions.mjs add <id> --name "표시 이름" [--kind situation|perk|skill|base]
 *        [--hero <영웅 id>] [--desc "설명"] [--alias "표현1,표현2"] [--match "정규식"] [--source "출처"]
 *   node ow-team-builder/_tools/conditions.mjs alias <id> "표현1" ["표현2" …]   # 기존 상황에 별칭 추가
 *   node ow-team-builder/_tools/conditions.mjs rename <id> [--id <새 id>] [--name "새 이름"] [--desc …]
 *   node ow-team-builder/_tools/conditions.mjs merge <없앨 id> <남길 id>     # 합치기
 *
 * id 가 깨지지 않게:
 *   - rename --id: 옛 id 를 oldIds 에 남긴다. 피드백 원장의 cond: "옛 id" 는 그대로 새 상황으로 연결된다.
 *   - merge: 없앨 상황의 이름·별칭은 남길 상황의 별칭으로, id 와 oldIds 는 남길 상황의 oldIds 로 옮긴다.
 *   - 상황을 지우는 명령은 없다(데이터가 가리키는 id 가 사라지지 않게). 쓰지 않으려면 merge 로 다른 상황에 합친다.
 */
import { loadConditions, saveConditions, KINDS, normLabel } from './conditions-lib.mjs';
import { buildCounters, printUnmatched } from './build-counters.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0];
const opt = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const pos = argv.slice(1).filter((x, i, a) => !x.startsWith('--') && !(i > 0 && a[i - 1].startsWith('--')));
const today = new Date().toLocaleDateString('sv-SE');
const ID_RE = /^[a-z0-9][a-z0-9.-]*$/;

const CI = await loadConditions();
const doc = CI.doc;
const find = (id) => { const c = CI.get(id); if (!c) throw new Error(`상황 "${id}" 이(가) 없습니다. list 로 확인하세요.`); return c; };
const taken = (id) => CI.get(id) != null;
const addAliases = (c, labels) => {
  const have = new Set([c.name, ...(c.aliases || [])].map(normLabel));
  for (const l of labels) {
    const other = CI.match(l, c.hero, c.hero);
    if (other && other.id !== c.id) console.log(`  주의: "${l}" 은(는) 이미 "${other.name}"(${other.id})에 매칭됩니다. ${c.hero ? '영웅 전용 상황이 우선합니다.' : '기존 상황이 먼저 매칭될 수 있습니다.'}`);
    if (!have.has(normLabel(l))) { (c.aliases ||= []).push(l); have.add(normLabel(l)); }
  }
};

async function rebuild() {
  await saveConditions(doc);
  const d = await buildCounters();
  console.log(`conditions.json 저장, expert-counters.json 재생성: ${d.pairs.length}쌍, 상황별 값이 있는 쌍 ${d.pairs.filter((p) => p.cond).length}`);
  return d;
}

try {
  if (cmd === 'list' || !cmd) {
    const d = await buildCounters({ write: false });
    const cnt = new Map(d.conditions.map((c) => [c.id, c.pairs]));
    for (const [k, label] of Object.entries(KINDS)) {
      const cs = doc.conditions.filter((c) => c.kind === k); if (!cs.length) continue;
      console.log(`\n[${label}]`);
      for (const c of cs) console.log(`  ${c.id.padEnd(32)} ${String(cnt.get(c.id) ?? 0).padStart(3)}쌍  ${c.name}  ← ${(c.aliases || []).join(', ')}${c.oldIds?.length ? `  (옛 id: ${c.oldIds.join(', ')})` : ''}`);
    }
  } else if (cmd === 'candidates') {
    printUnmatched(await buildCounters({ write: false }), 1);
  } else if (cmd === 'add') {
    const id = pos[0]; const name = opt('name'); const kind = opt('kind') || 'situation';
    if (!id || !ID_RE.test(id)) throw new Error('id 는 영문 소문자·숫자·점·하이픈 (예: poke, orisa.protective-barrier)');
    if (taken(id)) throw new Error(`id "${id}" 는 이미 쓰이고 있습니다(옛 id 포함).`);
    if (!name) throw new Error('--name 이 필요합니다');
    if (!KINDS[kind]) throw new Error(`--kind 는 ${Object.keys(KINDS).join('|')}`);
    const hero = opt('hero');
    if ((kind === 'perk' || kind === 'skill') && !hero) throw new Error('perk/skill 은 --hero <영웅 id> 가 필요합니다');
    const c = { id, name, kind, ...(hero ? { hero } : {}), desc: opt('desc') || '', aliases: [], ...(opt('match') ? { match: opt('match') } : {}), added: today, source: opt('source') || '저장소 주인 승인', oldIds: [] };
    if (c.match) new RegExp(c.match);
    doc.conditions.push(c);
    addAliases(c, (opt('alias') || '').split(',').map((s) => s.trim()).filter(Boolean));
    console.log(`추가: ${id} "${name}" (${KINDS[kind]})`);
    await rebuild();
  } else if (cmd === 'alias') {
    const c = find(pos[0]); const labels = pos.slice(1);
    if (!labels.length) throw new Error('추가할 표현을 주세요');
    addAliases(c, labels);
    console.log(`${c.id} 별칭: ${c.aliases.join(', ')}`);
    await rebuild();
  } else if (cmd === 'rename') {
    const c = find(pos[0]);
    if (CI.get(pos[0]) !== c || c.id !== pos[0]) throw new Error(`"${pos[0]}" 는 옛 id 입니다. 지금 id(${c.id})로 하세요.`);
    const nid = opt('id');
    if (nid) {
      if (!ID_RE.test(nid)) throw new Error('새 id 형식이 이상합니다');
      if (taken(nid) && CI.get(nid) !== c) throw new Error(`id "${nid}" 는 이미 쓰이고 있습니다`);
      c.oldIds = [...new Set([...(c.oldIds || []), c.id])].filter((x) => x !== nid); c.id = nid;
    }
    if (opt('name')) { addAliases(c, [c.name.replace(/^.*?:\s*/, '')]); c.name = opt('name'); }
    if (opt('desc')) c.desc = opt('desc');
    console.log(`이름 바꿈: ${pos[0]} → ${c.id} "${c.name}"${c.oldIds.length ? ` (옛 id: ${c.oldIds.join(', ')})` : ''}`);
    await rebuild();
  } else if (cmd === 'merge') {
    const from = find(pos[0]), into = find(pos[1]);
    if (from === into) throw new Error('같은 상황입니다');
    if (from.hero && into.hero && from.hero !== into.hero) throw new Error('다른 영웅의 특전/스킬끼리는 합칠 수 없습니다');
    addAliases(into, [from.name.replace(/^.*?:\s*/, ''), ...(from.aliases || [])]);
    into.oldIds = [...new Set([...(into.oldIds || []), from.id, ...(from.oldIds || [])])];
    doc.conditions = doc.conditions.filter((c) => c !== from);
    console.log(`합침: ${from.id} "${from.name}" → ${into.id} "${into.name}" (옛 id 는 ${into.id} 로 연결)`);
    await rebuild();
  } else throw new Error(`알 수 없는 명령: ${cmd}`);
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
