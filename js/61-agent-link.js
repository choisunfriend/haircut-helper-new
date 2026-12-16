/* ==========================================================================
 * 61-agent-link.js (2026-12-05) — AI 에이전트가 준 링크로 들어오면 고른 옷·헤어를 바로 입혀 3D 화면으로
 *   링크 모양 (쇼핑몰 /api/agent/mcp 가 만듦):
 *     ?from=agent&tryon=<작업>&mt=<결과 열쇠>&dt=<보낼 곳>&outfits=<상품id,…>&hair=<스타일id,…>   (입어 보기 — 한 번에)
 *       (2026-12-14) 다 입히면 63-agent-result 가 손님에게 묻고 결과 그림·영상을 그 작업에 올림
 *     ?from=agent&product=<상품id>                                   (구매하기 — 그 옷 입혀 보기)
 *     ?from=agent&salon=<미용실id>&style=<스타일id>                    (예약하기 — 그 헤어 입혀 보기)
 *   · 옷: 21-body-base 의 applyShopPick(id) — 몸이 아직 없으면 고른 옷만 기억했다가 입힘
 *   · 헤어: 3D 머리는 얼굴 사진이 있어야 만들어짐(마네킹도 사진 위에서 동작)
 *       - 이 기기에 저장된 사진(30-saved-photos)이 있으면 불러와 분석 → 입힘 → 3D 화면
 *       - 없으면 촬영 화면에서 안내 → 손님이 찍고 [다음]으로 넘어가 분석이 끝나면 자동으로 입힘
 *   · 링크 파라미터는 읽자마자 주소창에서 지움(새로고침해도 다시 입히지 않게)
 *   끄기: window.AGENT_LINK = { on: false } (이 파일보다 먼저)
 * ========================================================================== */
(function () {
  'use strict';
  var W = window;
  if (W.AGENT_LINK && W.AGENT_LINK.on === false) return;
  var cfg = W.AGENT_LINK || {};   // (2026-12-16) .early=false 면 예전 시작 순서
  var p;
  try { p = new URLSearchParams(location.search); } catch (e) { return; }
  if (p.get('from') !== 'agent') return;

  var ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
  function ids(v) { return String(v || '').split(',').map(function (s) { return s.trim(); }).filter(function (s) { return ID_RE.test(s); }).slice(0, 3); }
  var outfits = ids(p.get('outfits') || p.get('product'));
  var hair = ids(p.get('hair') || p.get('style'));
  // (2026-12-14) 작업 번호·결과 올리기 열쇠 — 다 입히면 63-agent-result 가 결과 그림·영상을 이 작업에 올림
  // dt = 결과를 보낼 곳(에이전트가 정함: glasses·tv = 그림+영상, chat = 그림만). 보낼 주소는 링크에 없음 — 서버가 앎
  var job = { id: String(p.get('tryon') || ''), mt: String(p.get('mt') || ''), dt: String(p.get('dt') || '') };
  if (!/^tj_[a-f0-9]{32}$/.test(job.id) || !/^[a-f0-9]{32}$/.test(job.mt) || !/^(glasses|tv|chat)$/.test(job.dt)) job = null;

  try {
    ['from', 'tryon', 'mt', 'dt', 'outfits', 'hair', 'product', 'salon', 'style'].forEach(function (k) { p.delete(k); });
    var q = p.toString();
    history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash);
  } catch (e) {}
  if (!outfits.length && !hair.length) { W.__agentNoCam = false; veil(false); return; }

  function en() { try { return typeof uiLang !== 'undefined' && uiLang === 'en'; } catch (e) { return false; } }
  function L(ko, eng) { return en() ? eng : ko; }
  function toast(m) {
    try { if (typeof bodyToast === 'function') return bodyToast(m); if (typeof showToast === 'function') return showToast(m); } catch (e) {}
  }
  function shopOrigin() {
    try { return new URL(BODY_SHOP.assetBase || BODY_SHOP.pageUrl, location.href).origin; } catch (e) { return ''; }
  }
  function ready() {
    return typeof applyShopPick === 'function' && typeof STYLES !== 'undefined' && typeof STYLE_SPECS !== 'undefined'
      && typeof state !== 'undefined' && typeof applyStyleSpecAndRender === 'function' && typeof navTo === 'function';
  }
  function whenReady(cb) {
    var t0 = Date.now();
    (function tick() {
      if (ready()) return setTimeout(cb, 400);
      if (Date.now() - t0 < 30000) return setTimeout(tick, 200);
      console.warn('[에이전트 링크] 앱 준비가 늦어 입혀 보기를 건너뜁니다');
      veil(false);
    }());
  }

  // 가림막(index.html 의 #agentVeil) — 촬영·스타일 화면이 지나가는 동안 덮어 둠
  function veil(on) { try { if (W.AGENT_VEIL) W.AGENT_VEIL[on ? 'show' : 'hide'](); } catch (e) {} }

  // ---- 옷 ----
  async function wearOutfits() {
    var ok = 0;
    for (var i = 0; i < outfits.length; i++) {
      try { if (await applyShopPick(outfits[i])) ok++; } catch (e) { console.warn('[에이전트 링크] 옷 입히기 실패', outfits[i], e); }
    }
    return ok;
  }

  // 스타일 하나를 받아 스타일 목록(STYLES)에 넣음 — 입히지는 않음
  async function registerHair(id) {
    var origin = shopOrigin();
    if (!origin) throw new Error('no shop origin');
    var r = await fetch(origin + '/api/salons/styles/' + encodeURIComponent(id), { cache: 'no-store' });
    var j = await r.json();
    var st = j && j.success && j.style;
    if (!st || !st.spec || typeof st.spec !== 'object' || !st.spec.cut) throw new Error('style not found');
    var spec = JSON.parse(JSON.stringify(st.spec));
    if (spec.color !== undefined && !/^#[0-9A-Fa-f]{6}$/.test(String(spec.color))) delete spec.color;
    var salonName = st.salon && typeof st.salon.name === 'string' ? st.salon.name.slice(0, 80) : '';
    var styleName = String(st.name || spec.name || L('미용실 스타일', 'Salon style')).slice(0, 80);
    spec.name = salonName ? salonName + ' · ' + styleName : styleName;
    var key = 'salon_' + id.replace(/-/g, '_');
    STYLE_SPECS[key] = spec;
    try {
      var base = typeof spec.base === 'string' ? spec.base : '';
      if (typeof STYLE_TUNES !== 'undefined') {
        if (base && Object.prototype.hasOwnProperty.call(STYLE_TUNES, base)) STYLE_TUNES[key] = STYLE_TUNES[base];
        else delete STYLE_TUNES[key];
      }
    } catch (e) {}
    var item = {
      id: key, specId: key, spec: spec, name: styleName,
      tags: salonName ? L('미용실 · ', 'Salon · ') + salonName : L('미용실 스타일', 'Salon style'),
      isSalon: true, colorHex: spec.color || '#6B4A2E', length: 50,
      curl: spec.perm && typeof spec.perm.curl === 'number' ? spec.perm.curl : 0, volume: 50
    };
    var at = STYLES.findIndex(function (s) { return s && s.id === key; });
    if (at >= 0) STYLES[at] = item; else STYLES.push(item);
    if (typeof buildStyleGrid === 'function') buildStyleGrid();
    return { key: key, styleName: styleName, st: st };
  }

  // 입혀 보기가 끝나면(또는 실패해도) 카메라 보류를 풂 — 촬영 화면으로 가면 앱이 카메라를 다시 켬
  function releaseCamera() { W.__agentNoCam = false; }
  setTimeout(releaseCamera, 60000);

  // ---- 사진 ----
  function hasShots() {
    try { return !!(state.shots && Object.keys(state.shots).some(function (k) { return !!state.shots[k]; })); } catch (e) { return false; }
  }
  // 30-saved-photos 와 같은 저장소: IndexedDB gyeol-saved-photos / shots / last = { shots, at }
  function savedPhotos() {
    return new Promise(function (resolve) {
      try {
        var rq = indexedDB.open('gyeol-saved-photos', 1);
        rq.onupgradeneeded = function () { rq.result.createObjectStore('shots'); };
        rq.onerror = function () { resolve(null); };
        rq.onsuccess = function () {
          try {
            var db = rq.result, tx = db.transaction('shots', 'readonly'), g = tx.objectStore('shots').get('last');
            g.onsuccess = function () { var v = g.result; db.close(); resolve(v && v.shots && Object.keys(v.shots).length ? v : null); };
            g.onerror = function () { db.close(); resolve(null); };
          } catch (e) { resolve(null); }
        };
      } catch (e) { resolve(null); }
    });
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  async function waitFor(test, ms, step) {
    var t0 = Date.now();
    while (Date.now() - t0 < ms) { try { if (test()) return true; } catch (e) {} await sleep(step || 200); }
    return false;
  }
  // 저장된 사진 불러오기 — 촬영 화면의 「Use saved photos」 버튼을 그대로 누름(앱과 같은 처리)
  async function loadSaved() {
    if (!(await waitFor(function () { return document.getElementById('useSavedBtn'); }, 8000))) return false;
    document.getElementById('useSavedBtn').click();
    return waitFor(hasShots, 8000);
  }

  // 사진이 없을 때 촬영 화면 위에 띄우는 안내 (사진을 찍고 넘어가면 사라짐)
  var banner = null;
  function showBanner() {
    if (banner) return;
    banner = document.createElement('div');
    banner.id = 'agentLinkBanner';
    banner.style.cssText = 'position:fixed;left:12px;right:12px;top:12px;z-index:9998;padding:12px 14px;border-radius:12px;'
      + 'background:rgba(34,28,22,.94);color:#f3eadf;font:600 13px/1.45 system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.3);';
    banner.textContent = L('추천받은 스타일이 준비됐어요 — 얼굴 사진을 찍고 [다음]을 누르면 입혀 드려요',
      'Your recommended styles are ready — take a face photo and press Next to try them on');
    document.body.appendChild(banner);
  }
  function hideBanner() { if (banner && banner.parentNode) banner.parentNode.removeChild(banner); banner = null; }

  // ---- 헤어 입히기 (사진·분석이 끝난 뒤) ----
  // 평소 고객 흐름과 똑같이: 스타일 선택(selectStyle 이 pendingSpecId 를 걺) → 3D 로 이동.
  // 48-customer 가 조정 화면에서 그 스타일을 입히고 끝나면 3D 로 넘김 (pendingSpecId 를 지우면 '스타일 없음'으로 보고 180초 기다림)
  async function applyHair(reg) {
    var key = reg.key;
    if (reg.st && reg.st.salon && typeof W.salonBookRemember === 'function') W.salonBookRemember(reg.st.salon.id, reg.st.salon.name);
    selectStyle(key);
    if (state.pendingSpecId !== key) state.pendingSpecId = key;
    state.specAppliedId = null;
    // (2026-12-15) 3D 화면은 pendingSpecId 를 걸어 주지 않음(조정 화면에서만 검) — 그래서 240초를 다 기다렸음.
    // 조정 화면으로 가서, 아직 안 걸렸으면 35-salon-bridge 처럼 여기서 바로 건다 → 걸리면 3D 로
    try { await navTo('adjust'); } catch (e) { console.warn('[에이전트 링크] 3D 이동 실패', e); }
    try {
      if (state.specAppliedId !== key && state.pendingSpecId === key) { state.pendingSpecId = null; applyStyleSpecAndRender(key); }
    } catch (e) { console.warn('[에이전트 링크] 헤어 스펙 바로 걸기 실패', e); }
    var ok = await waitFor(function () { return state.specAppliedId === key; }, 60000, 150);
    if (!ok) console.warn('[에이전트 링크] 헤어 입히기가 끝나지 않았습니다 · ' + state.specAppliedId + ' / ' + currentScreen);
    try { await navTo('model3d'); } catch (e) {}
    return ok;
  }

  // ---- 옷 성별에 맞춰 몸 바꾸기 (몸·옷을 부르기 전에) ----
  // 앱은 지금 몸 성별(BODY_BASE.gender)의 3D 파일이 있는 옷만 불러옴 → 고른 옷에 그 성별 파일이 없으면 반대 성별로
  async function matchBodyGender() {
    if (!outfits.length || typeof BODY_BASE === 'undefined' || typeof setBodyGender !== 'function') return;
    var items = [];
    try { items = (typeof loadShopCatalog === 'function' ? await loadShopCatalog() : []) || []; } catch (e) {}
    var item = null;
    for (var i = 0; i < outfits.length && !item; i++) item = items.find(function (it) { return it && it.id === outfits[i]; }) || null;
    if (!item || !item.mesh) return;
    var cur = BODY_BASE.gender, want = item.mesh[cur] ? cur : item.mesh.male ? 'male' : item.mesh.female ? 'female' : cur;
    if (want !== cur) {
      try { await setBodyGender(want); console.log('[에이전트 링크] 옷에 맞춰 몸을 ' + want + ' 로 바꿈'); } catch (e) { console.warn('[에이전트 링크] 몸 성별 바꾸기 실패', e); }
    }
  }

  // 3D 몸이 세워졌는지 — 21-body-base 의 _bodyRig (사진·3D 를 새로 만들면 resetBodyBase 가 고른 옷을 비우므로,
  // 옷은 반드시 몸이 생긴 뒤에 입힘)
  function bodyReady() { try { return typeof _bodyRig !== 'undefined' && !!_bodyRig; } catch (e) { return false; } }

  // (2026-12-16) 시작 순서 앞당김 — 노트북 실측: 저장된 사진은 분석 보관(45)으로 0.2초인데, 그 뒤 조정 화면에 들어가서야
  // 중립 3D(원본 머리 3D, 약 14초 · 폰 약 40초)를 만들기 시작했음. 그 앞에 헤어 스펙 받기 · 옷 목록 · 몸 성별 바꾸기가 차례로 있었음.
  // 이제: ① 사진 불러오기를 맨 먼저 ② 헤어 스펙·옷 목록은 동시에 받기 시작 ③ 분석이 끝나자마자 중립 3D를 뒤에서 시작
  //       (17b 단일 비행 — 나중에 조정·3D 화면이 부르면 새로 만들지 않고 끝나기를 기다림) ④ 그동안 몸 성별 바꾸기
  // 끄기: AGENT_LINK.early=false (예전 순서)
  function kickNeutral3D() {
    if (cfg.early === false) return;
    try {
      if (typeof state !== 'undefined' && !state.hair3Dneutral && typeof buildNeutralHair3D === 'function' && stylePrepDone === true) {
        console.log('[에이전트 링크] 중립 3D 미리 만들기 시작');
        var t0 = performance.now();
        buildNeutralHair3D(function () { console.log('[에이전트 링크] 중립 3D 미리 만들기 끝 ' + Math.round(performance.now() - t0) + 'ms'); });
      }
    } catch (e) { console.warn('[에이전트 링크] 중립 3D 미리 만들기 실패', e); }
  }

  whenReady(async function () {
    var early = cfg.early !== false;
    // ② 헤어 스펙은 받기만 먼저 시작(기다리지 않음) · 옷 목록도
    var regsP = (async function () {
      var out = [];
      for (var i = 0; i < hair.length; i++) {
        try { out.push(await registerHair(hair[i])); } catch (e) { console.warn('[에이전트 링크] 헤어 받기 실패', hair[i], e); }
      }
      return out;
    })();
    if (early && outfits.length && typeof loadShopCatalog === 'function') { try { loadShopCatalog(); } catch (e) {} }
    var regs = early ? null : await regsP;

    // 사진 준비: 이미 있음 → 저장된 사진 → 촬영 안내
    var source = hasShots() ? 'have' : ((await savedPhotos()) && (await loadSaved())) ? 'saved' : 'none';
    releaseCamera();
    if (source === 'none') {
      try { if (typeof currentScreen !== 'undefined' && currentScreen !== 'capture') navTo('capture'); } catch (e) {}
      try { if (typeof cameraStream === 'undefined' || !cameraStream) initCamera(); } catch (e) {}
      veil(false);
      showBanner();
      // 손님이 찍고 [다음]을 누르면 다시 덮음 → 분석이 끝날 때까지 (최대 30분)
      var left = await waitFor(function () { return hasShots() && currentScreen !== 'capture'; }, 30 * 60000, 300);
      hideBanner();
      if (!left) return;
      veil(true);
      var ready = await waitFor(function () { return stylePrepDone === true; }, 5 * 60000, 300);
      if (!ready) { veil(false); return; }
    } else {
      toast(source === 'saved' ? L('저장된 사진으로 추천 스타일을 입혀 볼게요…', 'Trying the picks on your saved photos…')
                               : L('추천받은 스타일을 입혀 볼게요…', 'Trying on your recommended picks…'));
      try { await navTo('style'); } catch (e) { console.warn('[에이전트 링크] 사진 분석 실패', e); }
    }

    // ③ 분석 끝 → 중립 3D 를 뒤에서 시작 · ④ 그동안 몸 성별 바꾸기와 헤어 스펙 받기를 마저
    if (early) {
      kickNeutral3D();
      var both = await Promise.all([regsP, matchBodyGender()]);
      regs = both[0];
    } else {
      await matchBodyGender();
    }
    if (hair.length && !regs.length) toast(L('헤어스타일을 불러오지 못했어요', "Couldn't load the hairstyle"));
    var hairName = null, hairOk = !regs.length;
    if (regs.length && await applyHair(regs[0])) { hairName = regs[0].styleName; hairOk = true; }

    // 옷: 3D 화면에서 몸이 생긴 뒤에 입힘 (헤어가 조정 화면으로 넘어갔으면 손님이 3D 로 갈 때까지 기다림)
    var wore = 0;
    if (!hairOk) veil(false);   // 헤어가 조정 화면으로 넘어갔으면 손님이 이어서 볼 수 있게 걷음
    if (outfits.length) {
      if (hairOk) { try { if (currentScreen !== 'model3d') navTo('model3d'); } catch (e) {} }
      if (await waitFor(bodyReady, hairOk ? 60000 : 10 * 60000, 300)) {
        await sleep(300);
        wore = await wearOutfits();
      } else {
        console.warn('[에이전트 링크] 3D 몸이 준비되지 않아 옷을 입히지 못했습니다');
      }
    }

    veil(false);
    var parts = [];
    if (wore) parts.push(L('옷 ' + wore + '벌', wore + ' outfit' + (wore > 1 ? 's' : '')));
    if (hairName) parts.push(hairName);
    if (parts.length) toast(L(parts.join(' + ') + ' 입혔어요', 'Applied ' + parts.join(' + ')));
    if (hairName && regs.length > 1) setTimeout(function () {
      toast(L('추천 헤어 ' + (regs.length - 1) + '개를 스타일 목록에 더 넣어 뒀어요', 'Added ' + (regs.length - 1) + ' more recommended hairstyle(s) to the style list'));
    }, 2500);

    // (2026-12-14) 결과 그림·영상을 에이전트 작업에 올림 — 3D 화면에서 무언가 입혔을 때만(묻고 나서)
    if (job && parts.length && typeof currentScreen !== 'undefined' && currentScreen === 'model3d'
        && W.AGENT_RESULT && typeof W.AGENT_RESULT.capture === 'function') {
      await sleep(1200);
      try { await W.AGENT_RESULT.capture(job); } catch (e) { console.warn('[에이전트 링크] 결과 올리기 실패', e); }
    }
  });
})();
