/*
 * 나무위키 상성 판정 내보내기 (북마클릿용). namu.wiki 페이지에서 실행합니다.
 * 영웅 문서 "<이름>(오버워치)" 또는 "<이름>"을 하나씩 숨은 iframe으로 열어(사람이 보는 속도, 문서당 약 3초)
 * "상성" 절의 "vs 영웅 - [매우|약간] 유리/불리/중립" 판정 라벨만 읽습니다. 본문 설명은 가져오지 않습니다.
 * 결과: namu-counters-YYYY-MM-DD.json (counters/namu.json과 같은 형식) 다운로드.
 * 반영: node ow-team-builder/_tools/refresh-namu.mjs --latest
 */
(async () => {
  'use strict';
  if (window.__owNamuRunning) return; window.__owNamuRunning = true;
  const SITE = 'https://chihungim.github.io/ow-team-builder/';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s).replace(/[\u200b-\u200f\ufeff\s]/g, '').toLowerCase();

  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;width:340px;background:#16263d;color:#e8eef7;font:13px/1.5 sans-serif;padding:14px 16px;border-left:4px solid #f99e1a;box-shadow:0 6px 24px rgba(0,0,0,.4)';
  box.innerHTML = '<b style="font-size:14px">나무위키 상성 내보내기</b><div id="__nm_s" style="margin-top:6px">준비 중…</div><div style="height:6px;background:#0d1828;margin-top:8px"><div id="__nm_b" style="height:100%;width:0;background:#f99e1a"></div></div><div id="__nm_w" style="margin-top:6px;color:#ffb4b4;font-size:12px"></div>';
  document.body.appendChild(box);
  const status = (t, f) => { box.querySelector('#__nm_s').textContent = t; if (f != null) box.querySelector('#__nm_b').style.width = (f * 100).toFixed(1) + '%'; };
  const warn = [];
  const addWarn = (t) => { warn.push(t); box.querySelector('#__nm_w').textContent = `건너뜀 ${warn.length}: ` + warn.slice(-3).join(', '); };

  try {
    if (!/namu\.wiki$/.test(location.hostname)) throw new Error('namu.wiki 페이지에서 실행하세요.');
    const meta = await fetch(SITE + 'data/meta.json', { cache: 'no-store' }).then((r) => r.json());
    const heroes = meta.heroes;
    const byName = new Map(heroes.map((h) => [norm(h.name), h.id]));

    // 판정 문자열 → 단계
    const LV = { 유리: 2, 불리: -2, 중립: 0, 우세: 2, 열세: -2 };
    const MOD = { 매우: 1.5, 극: 1.5, 약간: 0.5, 다소: 0.5, 조금: 0.5 };
    function verdict(words) {
      const vals = []; let mod = 1;
      for (const w of words) {
        if (MOD[w] != null) { mod = MOD[w]; continue; }
        const base = Object.keys(LV).find((k) => w === k || w.startsWith(k));
        if (base) { vals.push(Math.max(-3, Math.min(3, LV[base] * mod))); mod = 1; }
      }
      return vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : null;
    }
    // "상성" h2 ~ 다음 h2 사이의 텍스트를 단어로 쪼개 "vs 이름 - 판정" 을 읽는다
    function parse(doc) {
      const hs = [...doc.querySelectorAll('h2')];
      const A = hs.find((h) => /^\s*[\d.]*\s*상성/.test(h.textContent.replace(/\[편집\]/, '')));
      if (!A) return null;
      const B = hs[hs.indexOf(A) + 1];
      const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT); const toks = []; let n;
      while ((n = w.nextNode())) {
        if (!(A.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
        if (B && (B.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
        const s = n.textContent.replace(/[\u200b-\u200f\ufeff]/g, '').trim();
        if (!s) continue;
        if (s.length > 20) { toks.push('\u0000'); continue; } // 본문 문장 = 구분자
        toks.push(...s.split(/\s+/));
      }
      // "[vs] 영웅이름 - [매우|약간] 유리/불리/중립 (...)" : 대시 앞 1~4 단어가 영웅 이름이면 판정으로 읽는다
      const DASH = /^[-–—]$/, STOP = (t) => t === '\u0000' || DASH.test(t);
      const out = new Map();
      for (let i = 1; i < toks.length; i++) {
        if (!DASH.test(toks[i])) continue;
        let id = null;
        for (let k = 1; k <= 4 && i - k >= 0 && !id; k++) {
          const seg = toks.slice(i - k, i);
          if (seg.some(STOP)) break;
          id = byName.get(norm(seg.filter((t) => t !== 'vs').join('')));
        }
        if (!id) continue;
        const words = []; let j = i + 1;
        while (j < toks.length && !STOP(toks[j]) && toks[j] !== 'vs' && words.length < 16) {
          if (byName.has(norm(toks[j])) && DASH.test(toks[j + 1] || '')) break; // 다음 영웅
          words.push(toks[j++]);
        }
        const v = verdict(words);
        if (v != null) out.set(id, v);
      }
      return out;
    }
    // 문서 하나를 숨은 iframe으로 열어 판정을 읽는다. 없는 문서면 null.
    function loadOne(title) {
      return new Promise((resolve) => {
        const f = document.createElement('iframe');
        f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1000px;height:800px;visibility:hidden';
        f.src = '/w/' + encodeURIComponent(title);
        document.body.appendChild(f);
        const t0 = Date.now();
        const done = (v) => { f.remove(); resolve(v); };
        const tick = () => {
          try {
            const d = f.contentDocument;
            if (d && d.body) {
              if (/문서를 찾을 수 없습니다/.test(d.body.textContent || '')) return done(null);
              const hs = d.querySelectorAll('h2');
              if (hs.length && [...hs].some((h) => /상성/.test(h.textContent))) return done(parse(d));
              if (hs.length > 3 && Date.now() - t0 > 6000) return done(null); // 렌더는 됐는데 상성 절이 없음
            }
          } catch (e) { /* 아직 로딩 */ }
          if (Date.now() - t0 > 20000) return done(null);
          setTimeout(tick, 500);
        };
        setTimeout(tick, 800);
      });
    }
    // 문서 제목은 "이름(오버워치)" 또는 "이름" 둘 중 하나
    async function load(name) {
      for (const t of [`${name}(오버워치)`, name]) {
        const r = await loadOne(t);
        if (r && r.size) return r;
        await sleep(800);
      }
      return null;
    }

    const pages = new Map();
    for (let k = 0; k < heroes.length; k++) {
      const h = heroes[k];
      status(`${k + 1}/${heroes.length} ${h.name} 문서 읽는 중…`, k / heroes.length);
      const res = await load(h.name);
      if (res && res.size) pages.set(h.id, res); else addWarn(h.name);
      await sleep(1200);
    }

    // 양쪽 문서 판정 평균 → 상삼각 행렬 문자열
    const ids = heroes.map((h) => h.id);
    let m = '', filled = 0;
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const v = []; const a = pages.get(ids[i]), b = pages.get(ids[j]);
      if (a && a.has(ids[j])) v.push(a.get(ids[j]));
      if (b && b.has(ids[i])) v.push(-b.get(ids[i]));
      if (!v.length) { m += '.'; continue; }
      const lv = Math.max(-3, Math.min(3, Math.round((v.reduce((s, x) => s + x, 0) / v.length) * 2) / 2));
      m += String.fromCharCode(Math.round(lv * 2) + 103); filled++;
    }
    const today = new Date().toLocaleDateString('sv-SE');
    const out = {
      about: '나무위키 영웅 문서 상성 항목 판정을 양쪽 문서 평균한 행렬. ids 순서의 상삼각(i<j)을 한 글자씩: "."=자료 없음, 그 외 (charCode-103)/2 = i 가 j 상대로의 단계(-3..+3). 판정 라벨만 사용, 본문 미포함.',
      collected: today, license: 'CC BY-NC-SA 2.0 KR (namu.wiki)', ids, m,
      stats: { pages: pages.size, heroes: heroes.length, pairs: filled, skipped: warn },
    };
    const blob = new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `namu-counters-${today}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    status(`완료: 문서 ${pages.size}/${heroes.length}개, 상성 ${filled}쌍. 파일을 내려받았습니다.`, 1);
    window.__owNamuResult = out;
  } catch (e) {
    status('실패: ' + (e && e.message || e));
  } finally {
    window.__owNamuRunning = false;
    setTimeout(() => box.remove(), 30000);
  }
})();
