/* (2026-12-15) 👓 글래스로 보기 — 버튼 하나
   ① 글래스 모드(기본): 3D 시착을 검은 배경 전체 화면으로 띄우고 천천히 돌림.
      유선 AR 글래스(RayNeo·XREAL·VITURE 등 USB-C 화면 출력)를 꽂으면 폰 화면이 그대로 글래스에 뜸.
      검은색은 글래스에서 투명하게 보이므로 63 의 글래스용 처리(검은 배경·띠·밝기)를 그대로 씀.
      헤어만 바뀐 에이전트 링크면 65 가 흉상으로, 아니면 전신을 꽉 차게. 화면을 탭하면 닫힘.
   ② Meta DAT: 네이티브 플러그인(StylepeekDat)이 있고 등록된 글래스(또는 가짜 글래스)가 있으면
      각도별 그림 4장(정면·45°·옆·뒤)을 폰 → 글래스로 직접 보냄(서버 거치지 않음). 실패하면 ①로.
   · 길게(0.8초) 누르기: DAT 플러그인이 있을 때만 — 시험용 가짜 Meta Display 글래스 켜기/끄기
   · 끄기: GLASSES_DAT.on=false */
var GLASSES_DAT = (function () {
  'use strict';
  var cfg = window.GLASSES_DAT || {};
  var G = {
    on: cfg.on !== false,
    angles: cfg.angles || [0, Math.PI / 4, Math.PI / 2, Math.PI],
    turnSeconds: cfg.turnSeconds || 10, // 글래스 모드 한 바퀴(초)
    fps: cfg.fps || 24,
    available: false, // DAT 플러그인 있음
    status: null,
    busy: false,
    mockOn: false,
    modeOpen: false,
    last: null
  };

  function plugin() {
    try {
      var C = window.Capacitor;
      if (C && C.isNativePlatform && C.isNativePlatform() && C.Plugins && C.Plugins.StylepeekDat) return C.Plugins.StylepeekDat;
    } catch (e) {}
    return null;
  }
  function en() { try { return typeof uiLang !== 'undefined' && uiLang === 'en'; } catch (e) { return false; } }
  function L(ko, e) { return en() ? e : ko; }
  function toast(t) {
    try { if (typeof bodyToast === 'function') return bodyToast(t); if (typeof showToast === 'function') return showToast(t); } catch (e) {}
  }
  function toB64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { rej(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function on3D() { try { return typeof currentScreen !== 'undefined' && currentScreen === 'model3d'; } catch (e) { return false; } }

  // ---------------- ① 글래스 모드 ----------------
  var veil = null, raf = 0, release = null, mk = null, rot0 = 0, t0 = 0, lastDraw = 0;

  G.openMode = function () {
    if (G.modeOpen) return true;
    var R = window.AGENT_RESULT;
    if (!R || typeof R.maker !== 'function' || typeof model3D === 'undefined' || !model3D || !model3D.headGroup) {
      console.warn('[글래스 모드] 3D 가 준비되지 않음');
      return false;
    }
    // 화면 크기에 맞춘 세로 캔버스(2:3). 픽셀 처리(밝기 보정) 때문에 세로 900 으로 제한
    var vh = Math.min(900, Math.round(window.innerHeight * Math.min(2, window.devicePixelRatio || 1)));
    var h = Math.max(600, vh - (vh % 2)), w = Math.round(h * 2 / 3 / 2) * 2;
    release = window.AGENT_BUST && AGENT_BUST.hold ? AGENT_BUST.hold('glasses') : function () {};
    mk = R.maker('glasses', { w: w, h: h });
    if (!mk) { release(); release = null; return false; }
    rot0 = model3D.headGroup.rotation.y;

    veil = document.createElement('div');
    veil.id = 'glassesMode';
    veil.style.cssText = 'position:fixed;inset:0;z-index:2147482000;background:#000;display:flex;align-items:center;justify-content:center;touch-action:none;cursor:pointer';
    mk.cv.style.cssText = 'max-width:100%;max-height:100%;width:auto;height:100%;object-fit:contain';
    veil.appendChild(mk.cv);
    var hint = document.createElement('div');
    hint.textContent = L('화면을 탭하면 닫혀요', 'Tap to close');
    hint.style.cssText = 'position:absolute;left:0;right:0;bottom:calc(18px + env(safe-area-inset-bottom));text-align:center;color:#666;font:500 12px system-ui,sans-serif;transition:opacity 1s';
    veil.appendChild(hint);
    setTimeout(function () { hint.style.opacity = '0'; }, 2500); // 글래스에서는 글씨도 보이므로 곧 숨김
    veil.addEventListener('click', G.closeMode);
    document.body.appendChild(veil);

    G.modeOpen = true;
    t0 = performance.now(); lastDraw = 0;
    (function loop(now) {
      if (!G.modeOpen) return;
      raf = requestAnimationFrame(loop);
      if (now - lastDraw < 1000 / G.fps) return;
      lastDraw = now;
      var a = ((now - t0) / 1000) / G.turnSeconds * Math.PI * 2;
      try { mk.draw(a); } catch (e) { console.warn('[글래스 모드] 그리기 실패', e); G.closeMode(); }
    })(t0);
    paint();
    console.log('[글래스 모드] 열림 ' + w + '×' + h + ' · 한 바퀴 ' + G.turnSeconds + '초');
    return true;
  };

  G.closeMode = function () {
    if (!G.modeOpen) return;
    G.modeOpen = false;
    cancelAnimationFrame(raf);
    try { model3D.headGroup.rotation.y = rot0; } catch (e) {}
    try { if (release) release(); } catch (e) {}
    release = null; mk = null;
    if (veil && veil.parentNode) veil.parentNode.removeChild(veil);
    veil = null;
    try { if (typeof GPU_DIET !== 'undefined' && GPU_DIET.markDirty) GPU_DIET.markDirty(); } catch (e) {}
    paint();
  };

  // ---------------- ② Meta DAT ----------------
  function datReady() {
    var s = G.status;
    return !!(G.available && (G.mockOn || (s && s.registration === 'registered')));
  }

  G.sendDat = async function () {
    var P = plugin();
    if (!P) return null;
    var R = window.AGENT_RESULT;
    if (!R || typeof R.frames !== 'function') return null;
    var t1 = performance.now(), out = { sent: false };
    toast(L('글래스로 보내는 중…', 'Sending to your glasses…'));
    var fr = await R.frames('glasses', G.angles);
    if (!fr || !fr.blobs || !fr.blobs.length) throw new Error('그림을 만들지 못함');
    var imgs = [];
    for (var i = 0; i < fr.blobs.length; i++) if (fr.blobs[i]) imgs.push(await toB64(fr.blobs[i]));
    out.size = { w: fr.w, h: fr.h };
    out.count = imgs.length;
    out.kb = Math.round(imgs.reduce(function (a, s) { return a + s.length * 0.75; }, 0) / 1024);
    G.status = await P.show({ images: imgs, index: 0 });
    out.sent = true;
    out.ms = Math.round(performance.now() - t1);
    toast(L('글래스에 띄웠어요 — 탭하면 다른 각도', 'On your glasses — tap for other angles'));
    console.log('[DAT 글래스] 그림 ' + out.count + '장 · ' + out.size.w + '×' + out.size.h + ' · ' + out.kb + 'KB · ' + out.ms + 'ms (서버 거치지 않음)');
    return out;
  };

  // 버튼: DAT 가 되면 DAT, 아니면(또는 실패하면) 글래스 모드
  G.send = async function () {
    if (!G.on || G.busy) return null;
    if (!on3D()) { toast(L('3D 화면에서 볼 수 있어요', 'Open the 3D view first')); return null; }
    G.busy = true; paint();
    var out = null;
    try {
      if (datReady()) {
        try { out = await G.sendDat(); }
        catch (e) {
          console.warn('[DAT 글래스] 실패 — 글래스 모드로', e);
          out = { sent: false, error: String((e && e.message) || e) };
        }
      }
      if (!out || !out.sent) {
        out = Object.assign(out || {}, { mode: G.openMode() });
      }
    } finally {
      G.busy = false; paint();
    }
    return (G.last = out);
  };

  // 가짜 Meta Display 글래스 켜기/끄기(다음 실행에도 유지)
  G.mock = async function (onOff) {
    try { localStorage.setItem('datmock', onOff ? '1' : '0'); } catch (e) {}
    var P = plugin(); if (!P) return null;
    G.status = onOff ? await P.enableMock({ preview: true }) : await P.disableMock();
    G.mockOn = !!onOff;
    return G.status;
  };

  // ---------------- 버튼(하나) ----------------
  var btn = null;
  function paint() {
    if (!btn) return;
    btn.style.display = G.on && on3D() && !G.modeOpen ? 'block' : 'none';
    btn.disabled = G.busy;
    btn.style.opacity = G.busy ? '.6' : '1';
    btn.textContent = G.busy ? L('준비 중…', 'Preparing…') : L('👓 글래스로 보기', '👓 View on glasses');
  }
  function makeButton() {
    if (btn) return;
    btn = document.createElement('button');
    btn.id = 'glassesDatBtn';
    btn.type = 'button';
    // (2026-12-16) 왼쪽 아래 → 아바타 화면(#model3dViewport) 우측 상단. 좌상단은 태그, 우하단은 확대 바
    btn.style.cssText = 'position:absolute;top:10px;right:10px;z-index:80;display:none;' +
      'border:0;border-radius:18px;padding:7px 12px;font:600 12px system-ui,sans-serif;' +
      'background:rgba(34,28,22,.92);color:#f3eadf;box-shadow:0 6px 18px rgba(0,0,0,.25);' +
      '-webkit-user-select:none;user-select:none;-webkit-touch-callout:none';
    // 길게 누르기 — DAT 플러그인이 있을 때만 가짜 글래스 켜기/끄기
    var timer = 0, longFired = false;
    function down() {
      longFired = false;
      clearTimeout(timer);
      if (!G.available) return;
      timer = setTimeout(async function () {
        longFired = true;
        var turnOn = !G.mockOn;
        try {
          await G.mock(turnOn);
          toast(turnOn ? L('시험용 가짜 글래스를 켰어요 — 오른쪽 아래가 글래스 화면', 'Test glasses on — bottom right shows the glasses view')
                       : L('시험용 가짜 글래스를 껐어요', 'Test glasses off'));
        } catch (e) { toast(L('가짜 글래스를 바꾸지 못했어요', "Couldn't switch test glasses")); }
      }, 800);
    }
    function up() { clearTimeout(timer); }
    btn.addEventListener('pointerdown', down);
    btn.addEventListener('pointerup', up);
    btn.addEventListener('pointerleave', up);
    btn.addEventListener('pointercancel', up);
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    btn.onclick = function () { if (longFired) { longFired = false; return; } G.send(); };
    (document.getElementById('model3dViewport') || document.body).appendChild(btn);
    setInterval(function () {
      paint();
      if (G.modeOpen && !on3D()) G.closeMode(); // 3D 화면을 떠나면 닫음
    }, 1000);
    paint();
  }

  async function boot() {
    makeButton();
    var P = plugin();
    if (!P) return; // 웹·플러그인 없음 → 글래스 모드만
    G.available = true;
    try {
      P.addListener('statusChange', function (s) { G.status = s; });
      var mock = /[?&]datmock\b/.test(location.search);
      try { mock = mock || localStorage.getItem('datmock') === '1'; } catch (e) {}
      if (mock) {
        await P.enableMock({ preview: true });
        G.mockOn = true;
        console.log('[DAT 글래스] 가짜 Meta Ray-Ban Display 사용');
      }
      G.status = await P.getStatus();
    } catch (e) { console.warn('[DAT 글래스] 상태 확인 실패', e); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else setTimeout(boot, 0);

  G._plugin = plugin; // 테스트용
  return G;
})();
