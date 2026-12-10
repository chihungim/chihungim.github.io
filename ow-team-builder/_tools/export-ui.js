
/* 데이터 내보내기 (북마클릿용). overwatch.nexon.com 팀 빌더 페이지에서 실행된다.
   전 등급·전장을 학습해 JSON 한 파일을 내려받는다 → refresh.mjs --from <파일> */
(async function () {
  'use strict';
  if (!/(^|\.)nexon\.com$/.test(location.hostname)) {
    alert('overwatch.nexon.com 팀 빌더 페이지에서 눌러 주세요.\nhttps://overwatch.nexon.com/hero/team-builder');
    return;
  }
  if (window.__owExportRunning) return;
  window.__owExportRunning = true;
  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:999999;background:#16263D;color:#EEF3F9;border-left:4px solid #F99E1A;padding:12px 16px;font:13px/1.5 system-ui,sans-serif;max-width:360px;box-shadow:0 8px 24px #0008';
  box.innerHTML = '<b>OW 팀 빌더 데이터 내보내기</b><div id="owx-log" style="color:#8DA2BD;margin-top:4px">시작하는 중…</div>';
  document.body.appendChild(box);
  const log = (m) => { box.querySelector('#owx-log').textContent = m; };
  try {
    const t0 = Date.now();
    const res = await OWBuild.build({ log });
    const blob = new Blob([JSON.stringify(res)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ow-team-builder-data-${new Date().toLocaleDateString('sv-SE')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    log(`완료: ${a.download} (${Math.round(blob.size / 1024)}KB, ${Math.round((Date.now() - t0) / 1000)}초). 이제 refresh.mjs --from 으로 푸시하세요.`);
    box.style.borderLeftColor = '#3FA9F5';
  } catch (e) {
    log('실패: ' + e.message + ' — 페이지를 새로고침한 뒤 다시 눌러 보세요.');
    box.style.borderLeftColor = '#E5484D';
  } finally {
    window.__owExportRunning = false;
    setTimeout(() => box.remove(), 60000);
  }
})();
