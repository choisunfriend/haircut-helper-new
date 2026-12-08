/* ==========================================================================
 * 60-salon-book.js (2026-12-01) — 미용실 스타일을 입어 본 뒤 「○○ 예약하기」 버튼
 *   사용자: "미용실에서 머리를 try-on 한 다음에 쇼핑몰의 구매하기 버튼처럼 예약하기 버튼이 생겨야 — 안 그러면 다시 맵을 뒤져서 살롱을 찾아야"
 *   · 미용실 지도(iframe)가 보내는 { type: "gyeol-style", salon: { id, name } } 를 같이 들어서 마지막 미용실을 기억
 *   · 왼쪽 줄 「맵에서 고르기」 바로 아래에 버튼(없으면 3D 화면 오른쪽 위) → 누르면 미용실 지도를 그 미용실이 열린 채로(?salon=<id>) 띄움 → 예약
 *   · 35-salon-bridge(openSalonMap) · 21-body-base(BODY_SHOP·shopUrlWithLang) 를 그대로 씀 — 그 파일들은 안 건드림
 *   끄기: window.SALON_BOOK = { on: false } (이 파일보다 먼저)
 * ========================================================================== */
(function () {
  'use strict';
  var W = window;
  if (W.SALON_BOOK && W.SALON_BOOK.on === false) return;
  var KEY = 'gyeol.lastSalon', ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
  var origin = '';
  try { origin = new URL(BODY_SHOP.assetBase || BODY_SHOP.pageUrl, location.href).origin; } catch (e) { return; }
  function en() { try { return typeof uiLang !== 'undefined' && uiLang === 'en'; } catch (e) { return false; } }
  function load() { try { var v = JSON.parse(sessionStorage.getItem(KEY) || 'null'); return v && ID_RE.test(v.id) ? v : null; } catch (e) { return null; } }
  function save(v) { try { sessionStorage.setItem(KEY, JSON.stringify(v)); } catch (e) {} }
  var last = load(), btn = null;

  // (2026-12-01 2차) 버튼 위치: 3D 화면 오른쪽 위 → 왼쪽 줄(#bodyGarmentRack)의 「맵에서 고르기」 바로 아래
  //   그 줄이 없을 때만(예전 화면) 3D 화면 오른쪽 위로
  function render() {
    var rack = document.getElementById('bodyGarmentRack');
    var pick = rack && rack.querySelector('.bb-salon-btn');
    // (2026-12-01 3차) 왼쪽 줄이 숨겨진 화면(헤어 화면 등)이면 3D 화면 쪽으로 — 숨은 줄에 넣으면 안 보였음
    if (pick && !pick.offsetParent) pick = null;
    var vp = document.getElementById('model3dViewport');
    if (!last) { if (btn) btn.style.display = 'none'; return; }
    var host = pick ? rack : vp;
    if (!host) return;
    var placed = btn && btn.parentNode === host && (!pick || pick.nextSibling === btn);
    if (!placed) {
      if (btn && btn.parentNode) btn.parentNode.removeChild(btn);
      btn = document.createElement('button');
      btn.type = 'button'; btn.id = 'salonBookBtn';
      btn.addEventListener('click', openBooking);
      if (pick) {
        btn.className = 'bb-buy';   // (2026-12-01 3차) 옷 「구매(이 옷 보기)」 버튼과 같은 모양 — 데모 미용실도 똑같이 보임
        // (2026-12-01 5차) font:inherit 이 11px 를 덮어써서 글자가 컸음 → 옆 버튼들과 같은 크기
        // (2026-12-01 6차) 미용실 이름이 길면 옆으로 늘지 말고 줄바꿈해 아래로 — 폭은 위 버튼들 폭에 맞춤
        //   width:0 + min-width:100% → 버튼 글자가 줄 폭을 넓히지 않고, 줄 폭(가장 넓은 버튼)만큼만 차지
        btn.style.cssText = 'cursor:pointer;font-family:inherit;white-space:normal;word-break:keep-all;overflow-wrap:anywhere;'
          + 'width:0;min-width:100%;box-sizing:border-box;line-height:1.3;border-radius:10px;';
        rack.insertBefore(btn, pick.nextSibling);
      } else {
        btn.style.cssText = 'position:absolute;top:14px;right:12px;z-index:16;max-width:58%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;'
          + 'padding:9px 14px;border-radius:999px;border:none;cursor:pointer;font:600 13px/1.2 inherit;'
          + 'background:var(--btn,#302D29);color:var(--on-btn,#fff);box-shadow:0 4px 14px rgba(48,45,41,0.18);';
        vp.appendChild(btn);
      }
    }
    var name = last.name || '';
    btn.textContent = '✂ ' + (en() ? ('Book' + (name ? ' at ' + name : ' this salon')) : ((name ? name + ' ' : '') + '예약하기'));
    btn.title = btn.textContent;
    btn.style.display = '';
  }

  function openBooking() {
    if (!last) return;
    var url = origin + '/salons?salon=' + encodeURIComponent(last.id);
    try { if (typeof shopUrlWithLang === 'function') url = shopUrlWithLang(url); } catch (e) {}
    if (typeof W.openSalonMap === 'function') {
      W.openSalonMap();                               // 지도 창을 열고(닫기·되돌리기는 35 가 처리)
      var fr = document.getElementById('bbShopFrame');
      if (fr && fr.src !== url) fr.src = url;         // 그 미용실이 열린 주소로
    } else {
      try { W.open(url, '_blank', 'noopener'); } catch (e) {}
    }
  }

  // 미용실 지도가 스타일을 보낼 때 같이 들음 (적용은 35-salon-bridge 가 함)
  function remember(id, name) {
    if (!ID_RE.test(String(id || ''))) return;
    last = { id: String(id), name: typeof name === 'string' ? name.slice(0, 40) : '' };
    save(last);
    setTimeout(render, 300);
  }
  W.salonBookRemember = remember;   // (2026-12-05) 에이전트 링크(61-agent-link.js)로 들어온 미용실도 예약 버튼에 반영
  W.addEventListener('message', function onSalonMsg(ev) {
    if (ev.origin !== origin) return;
    // (2026-12-01 4차) 35-salon-bridge 가 같은 메시지를 먼저 받아 지도 창(bbShopFrame)을 바로 닫음
    //   → 여기 올 땐 프레임이 이미 없어서 예전엔 늘 return → 버튼이 안 떴음. 프레임이 남아 있을 때만 출처를 대조
    var fr = document.getElementById('bbShopFrame');
    if (fr && ev.source !== fr.contentWindow) return;
    if (!ev.source || ev.source === W) return;
    var d = ev.data;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
    if (!d || d.type !== 'gyeol-style') return;
    if (d.salon && ID_RE.test(String(d.salon.id || ''))) return remember(d.salon.id, d.salon.name);
    // (2026-12-01 3차) 지도가 salon 을 안 보내는 경우(예전 쇼핑몰 배포 등) — 스타일 id 로 서버에 미용실을 물어봄
    var sid = String(d.id || '');
    if (!ID_RE.test(sid)) return;
    fetch(origin + '/api/salons/styles/' + encodeURIComponent(sid), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) { var sa = j && j.style && j.style.salon; if (sa) remember(sa.id, sa.name); })
      .catch(function () {});
  });

  // 3D 화면이 늦게 만들어지거나 다시 만들어질 수 있어서 가볍게 확인 · 언어 바꾸면 글자도
  // 왼쪽 줄은 옷을 고를 때마다 다시 만들어짐 → 버튼이 빠졌거나 자리가 바뀌었으면 다시 넣음
  setInterval(function () {
    if (!last) return;
    var pick = document.querySelector('#bodyGarmentRack .bb-salon-btn');
    if (!btn || !document.body.contains(btn) || (pick && pick.nextSibling !== btn)) render();
  }, 800);
  document.addEventListener('click', function (e) {
    if (e.target && e.target.closest && e.target.closest('#langToggle')) setTimeout(render, 0);
  }, true);
  render();
})();
