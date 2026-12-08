/* =====================================================================
 * 00b FALLBACK — 대체값·삼킨 오류를 소리 내서 모으는 곳 (2026-12-06)
 *
 * 왜: 측면보정이 실측 대신 두상 타원체 면을 조용히 써 와서 얼굴이 늘 표준 얼굴처럼 나왔고,
 *     그게 몇 주 동안 안 보였음. 사용자: "몰래 백업으로 돌아가는 거 찾아봐.. 다 수정해야지."
 * 규칙: 실측을 못 해서 대신 값을 쓰는 자리, 오류를 catch로 삼키는 자리는 전부 여기로 알림.
 *   FALLBACK.hit(분야, 키, 설명)  — 대체값을 썼음(같은 키는 처음 한 번만 콘솔 경고, 횟수는 셈)
 *   FALLBACK.err(자리, e)         — 오류를 삼켰음(같은 자리 처음 한 번만 콘솔 경고+스택)
 *   FALLBACK.report()             — 지금까지 모인 것 표로
 * 화면 오른쪽 아래 빨간 배지(⚠ 대체 N · 오류 M) — 누르면 목록. 0이면 안 보임.
 * 끄지 않음. 조용히 하려면 FALLBACK.quiet=true(배지·콘솔만 숨김, 모으기는 계속).
 * ===================================================================== */
var FALLBACK = (function () {
  /* strict = 대체값을 아예 안 씀 — 못 잰 자리는 비워 둠(사용자: "대체값 안쓰고 결과가 어떻게 나오는지 보자").
     켜기: 주소 끝에 ?strict=1 또는 콘솔 FALLBACK.strict=true 뒤 사진 다시 분석. 지원 자리: 헐 높이띠(12b 두상·13c 헤어 헐) */
  var F = { quiet: false, items: new Map(), errs: new Map(),
            strict: (function () { try { return /[?&]strict=1\b/.test(location.search); } catch (e) { return false; } })() };
  var badge = null, panel = null, pending = false;

  function now() { try { return new Date().toLocaleTimeString(); } catch (e) { return ''; } }
  function schedule() {
    if (pending || F.quiet || typeof document === 'undefined') return; pending = true;
    setTimeout(function () { pending = false; try { draw(); } catch (e) {} }, 300);
  }
  F.hit = function (area, key, msg) {
    var k = area + '|' + key, it = F.items.get(k);
    if (it) { it.n++; it.last = now(); if (msg && msg !== it.msg) it.msg = msg; return; }
    F.items.set(k, { area: area, key: key, msg: msg || '', n: 1, first: now(), last: now() });
    if (!F.quiet) try { console.warn('⚠ [대체값·' + area + '] ' + key + (msg ? ' — ' + msg : '')); } catch (e) {}
    schedule();
  };
  F.err = function (site, e) {
    var it = F.errs.get(site);
    if (it) { it.n++; return; }
    F.errs.set(site, { site: site, msg: String((e && e.message) || e), stack: e && e.stack ? String(e.stack).split('\n').slice(0, 4).join(' | ') : '', n: 1, first: now() });
    if (!F.quiet) try { console.warn('⚠ [삼킨 오류] ' + site + ' — ' + ((e && e.message) || e), e); } catch (x) {}
    schedule();
  };
  F.clear = function (area) {
    if (!area) { F.items.clear(); F.errs.clear(); }
    else F.items.forEach(function (v, k) { if (v.area === area) F.items.delete(k); });
    schedule(); if (badge && !F.items.size && !F.errs.size) badge.style.display = 'none';
  };
  F.report = function () {
    var a = [], b = [];
    F.items.forEach(function (v) { a.push({ 분야: v.area, 무엇: v.key, 횟수: v.n, 설명: v.msg }); });
    F.errs.forEach(function (v) { b.push({ 자리: v.site, 횟수: v.n, 오류: v.msg }); });
    try { console.log('[대체값] ' + a.length + '종'); if (a.length) console.table(a); console.log('[삼킨 오류] ' + b.length + '곳'); if (b.length) console.table(b); } catch (e) {}
    return { fallbacks: a, errors: b };
  };
  function esc(s) { return String(s).replace(/[&<>]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'; }); }
  function draw() {
    if (F.quiet || !document.body) return;
    var nf = F.items.size, ne = F.errs.size;
    if (!badge) {
      badge = document.createElement('div');
      badge.style.cssText = 'position:fixed;right:10px;bottom:10px;z-index:99999;background:#c62828;color:#fff;font:12px/1.4 sans-serif;padding:5px 9px;border-radius:14px;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.4)';
      badge.title = '실측 대신 대체값을 썼거나 오류를 삼킨 자리 — 눌러서 보기';
      badge.onclick = function () { panel && panel.style.display === 'block' ? (panel.style.display = 'none') : show(); };
      document.body.appendChild(badge);
    }
    badge.style.display = (nf || ne) ? 'block' : 'none';
    badge.textContent = (F.strict ? '[대체 끔] ' : '') + '⚠ 대체 ' + nf + ' · 오류 ' + ne;
    if (panel && panel.style.display === 'block') show();
  }
  function show() {
    if (!panel) {
      panel = document.createElement('div');
      panel.style.cssText = 'position:fixed;right:10px;bottom:44px;z-index:99999;max-width:min(560px,92vw);max-height:60vh;overflow:auto;background:#fff;color:#222;font:12px/1.45 sans-serif;padding:10px;border:2px solid #c62828;border-radius:8px;box-shadow:0 2px 10px rgba(0,0,0,.35)';
      document.body.appendChild(panel);
    }
    var h = '<b>실측 대신 대체값을 쓴 곳</b> <button data-c="1" style="float:right">지우기</button><br>';
    if (!F.items.size) h += '<i>없음</i><br>';
    F.items.forEach(function (v) { h += '• <b>' + esc(v.area) + '</b> · ' + esc(v.key) + ' <span style="color:#888">×' + v.n + '</span><br><span style="color:#555;margin-left:10px">' + esc(v.msg) + '</span><br>'; });
    h += '<br><b>삼킨 오류</b><br>';
    if (!F.errs.size) h += '<i>없음</i><br>';
    F.errs.forEach(function (v) { h += '• ' + esc(v.site) + ' <span style="color:#888">×' + v.n + '</span> — <span style="color:#b71c1c">' + esc(v.msg) + '</span><br>'; });
    panel.innerHTML = h; panel.style.display = 'block';
    var c = panel.querySelector('[data-c]'); if (c) c.onclick = function () { F.clear(); panel.style.display = 'none'; };
  }
  if (typeof window !== 'undefined') window.FALLBACK = F;
  return F;
})();
