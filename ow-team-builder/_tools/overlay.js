
/* ---------------- 페이지 오버레이 ---------------- */
(function () {
  'use strict';
  if (window.__owEmbedOverlay) return;
  window.__owEmbedOverlay = true;

  const ROLE_KO = { tank: '돌격', damage: '공격', support: '지원' };
  const SLOT_ROLES = ['tank', 'damage', 'damage', 'support', 'support'];
  const TIERS = [[1, /브론즈/], [2, /실버/], [3, /골드/], [4, /플래티넘/], [5, /에메랄드/], [6, /다이아/], [8, /그랜드마스터|챔피언/], [7, /마스터/]];

  const nuxtData = () => { try { return window.useNuxtApp?.().payload?.data ?? {}; } catch { return {}; } };
  const roleById = () => new Map((nuxtData()['hero-rate-heroes'] || []).map((h) => [h.id, h.role]));

  function readFilters() {
    const badges = [...document.querySelectorAll('.team-builder-simulator .section-header__badges .badge')].map((b) => b.innerText.trim());
    let tier = 0;
    for (const t of badges) { const hit = TIERS.find(([, re]) => re.test(t)); if (hit) { tier = hit[0]; break; } }
    const maps = nuxtData()['hero-rate-filters']?.data?.maps || [];
    const m = maps.find((x) => x.hexValue && x.value !== 'all' && badges.includes(x.name));
    return { tier, map: m ? m.hexValue : 'all' };
  }

  function readTeams(nameToId) {
    const side = (cls) => [...document.querySelectorAll(`.team.${cls} .hero-slot`)].map((s) => {
      const btn = s.querySelector('.hero-slot__image[aria-label]');
      if (!btn) return null;
      const name = btn.getAttribute('aria-label').replace(/\s*변경$/, '').trim();
      return nameToId.get(name) ?? null;
    });
    return { ally: side('is-ally'), enemy: side('is-enemy') };
  }

  // ---- UI ----
  const box = document.createElement('div');
  box.id = 'ow-embed-panel';
  box.innerHTML = `
    <style>
      #ow-embed-panel{position:fixed;right:16px;bottom:16px;z-index:99999;width:300px;background:#15171c;color:#e8eaed;
        font:13px/1.45 system-ui,'Noto Sans KR',sans-serif;border:1px solid #2c3038;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.4)}
      #ow-embed-panel header{display:flex;justify-content:space-between;align-items:center;padding:10px 12px;border-bottom:1px solid #2c3038;cursor:pointer}
      #ow-embed-panel header b{font-size:13px}
      #ow-embed-panel .body{padding:10px 12px}
      #ow-embed-panel .rate{font-size:28px;font-weight:700;letter-spacing:-.5px}
      #ow-embed-panel .sub{color:#9aa0a6;font-size:12px}
      #ow-embed-panel .row{display:flex;justify-content:space-between;padding:2px 0}
      #ow-embed-panel .pos{color:#4f95ff}#ow-embed-panel .neg{color:#f87575}
      #ow-embed-panel h4{margin:10px 0 4px;font-size:12px;color:#9aa0a6;font-weight:600}
      #ow-embed-panel .sw{font-size:12px;padding:1px 0}
      #ow-embed-panel.min .body,#ow-embed-panel.min .exp{display:none}
      #ow-embed-panel .exp{border-top:1px solid #2c3038;padding:8px 12px;display:flex;gap:8px;align-items:center}
      #ow-embed-panel .exp button{background:#ff9c38;color:#1b1206;border:0;border-radius:6px;padding:5px 10px;font:inherit;font-weight:700;cursor:pointer}
      #ow-embed-panel .exp button[disabled]{opacity:.5;cursor:wait}
    </style>
    <header><b>임베딩 모델 예상 승률</b><span class="sub" id="owe-toggle">접기</span></header>
    <div class="body"><div class="sub">모델 학습 중…</div></div>
    <div class="exp"><button id="owe-export">데이터 내보내기</button><span class="sub" id="owe-export-log">GitHub Pages용 전체 데이터</span></div>`;
  document.body.appendChild(box);
  box.querySelector('header').onclick = () => {
    box.classList.toggle('min');
    box.querySelector('#owe-toggle').textContent = box.classList.contains('min') ? '펼치기' : '접기';
  };
  const body = box.querySelector('.body');

  // GitHub Pages 용 데이터 내보내기: 이 페이지 안에서 전 등급·전장을 학습해 JSON 한 파일로 내려받는다.
  // → node ow-team-builder/_tools/refresh.mjs --from <파일>
  box.querySelector('#owe-export').onclick = async (ev) => {
    const btn = ev.currentTarget, logEl = box.querySelector('#owe-export-log');
    btn.disabled = true;
    try {
      const res = await OWBuild.build({ log: (m) => { logEl.textContent = m; } });
      const blob = new Blob([JSON.stringify(res)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `ow-team-builder-data-${new Date().toLocaleDateString('sv-SE')}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
      logEl.textContent = `완료 (${Math.round(blob.size / 1024)}KB) → refresh.mjs --from`;
    } catch (e) {
      logEl.textContent = '실패: ' + e.message;
    } finally { btn.disabled = false; }
  };

  const sgn = (x, d = 1) => (x > 0 ? '+' : '') + x.toFixed(d);
  const cls = (x) => (x > 0.05 ? 'pos' : x < -0.05 ? 'neg' : '');

  let model = null, filtersKey = '', nameToId = new Map(), idToName = new Map(), roles = new Map(), loading = null;

  async function ensureModel() {
    const f = readFilters();
    const key = `${f.tier}|${f.map}`;
    if (model && key === filtersKey) return model;
    if (loading && loading.key === key) return loading.p;
    filtersKey = key;
    body.innerHTML = '<div class="sub">모델 학습 중… (최초 1~2초)</div>';
    const p = OWEmbed.load(f).then((m) => {
      model = m;
      nameToId = new Map(m.heroes.map((h) => [h.heroName, h.heroId]));
      idToName = new Map(m.heroes.map((h) => [h.heroId, h.heroName]));
      roles = roleById();
      return m;
    });
    loading = { key, p };
    return p;
  }

  async function render() {
    let m;
    try { m = await ensureModel(); } catch (e) { body.innerHTML = `<div class="neg">로드 실패: ${e.message}</div>`; return; }
    const { ally, enemy } = readTeams(nameToId);
    const n = ally.filter(Boolean).length + enemy.filter(Boolean).length;
    if (!n) { body.innerHTML = `<div class="sub">영웅을 배치하면 계산합니다.<br>강도: ${m.meta.season} · 상호작용: ${m.meta.interactionSeason}</div>`; return; }

    const r = m.predict(ally, enemy), o = m.original(ally, enemy);
    const swaps = ally.map((cur, slot) => {
      const role = SLOT_ROLES[slot];
      const cands = m.heroes.map((h) => h.heroId).filter((id) => roles.get(id) === role && (id === cur || !ally.includes(id)));
      const rec = m.recommend(ally, enemy, slot, cands).filter((x) => x.heroId !== cur && x.delta > 0.05).slice(0, 3);
      const label = `${ROLE_KO[role]} ${slot === 0 ? 1 : slot === 1 || slot === 3 ? 1 : 2}`;
      return `<div class="sw"><span class="sub">${label}</span> ${cur ? idToName.get(cur) : '빈 슬롯'} → ` +
        (rec.length ? rec.map((x) => `${idToName.get(x.heroId)} <span class="pos">${sgn(x.delta)}</span>`).join(', ') : '<span class="sub">유지</span>') + '</div>';
    }).join('');

    body.innerHTML = `
      <div class="rate ${cls(r.rate - 50)}">${r.rate.toFixed(1)}%</div>
      <div class="sub">기존 사이트 공식: ${o.rate.toFixed(1)}%</div>
      <h4>요인 (승률 기여 %p)</h4>
      <div class="row"><span>영웅 강도</span><span class="${cls(r.pp.hero)}">${sgn(r.pp.hero)}</span></div>
      <div class="row"><span>카운터</span><span class="${cls(r.pp.counter)}">${sgn(r.pp.counter)}</span></div>
      <div class="row"><span>시너지</span><span class="${cls(r.pp.synergy)}">${sgn(r.pp.synergy)}</span></div>
      <div class="row"><span>전장</span><span class="${cls(r.pp.map)}">${sgn(r.pp.map)}</span></div>
      <h4>교체 추천 (우리 팀)</h4>${swaps}
      <div class="sub" style="margin-top:8px">강도: ${m.meta.season} · 상호작용: ${m.meta.interactionSeason}</div>`;
  }

  let t = null;
  const schedule = () => { clearTimeout(t); t = setTimeout(render, 150); };
  new MutationObserver((muts) => { if (muts.some((x) => !box.contains(x.target))) schedule(); }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label'] });
  schedule();
})();
