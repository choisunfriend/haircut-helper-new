/* (2026-12-15) 에이전트 결과 — 헤어만 바뀌면 흉상으로 확대
   · 에이전트 링크(?from=agent)에 옷(outfits/product)이 없고 헤어(hair/style)만 있으면,
     63 의 AGENT_RESULT.capture 가 그림·영상을 찍는 동안만 3D 카메라를 상반신(머리~가슴)으로 확대한다.
   · 옷이 있거나 옷+헤어면 손대지 않음(원래처럼 전신).
   · 카메라를 옮기지 않고 setViewOffset 으로 화면 일부만 크게 그림 → 해상도 손실 없음, 회전 조작과 안 부딪힘. 끝나면 원래대로 되돌림.
   · 61 이 주소의 파라미터를 지우기 전에 읽어야 하므로 index.html 에서 61 보다 먼저 불러온다.
   · (2026-12-15) 글래스(dt=glasses)로 보낼 때는 옷이 바뀌어도 전신을 화면에 꽉 차게 맞춤(63 의 400×600 세로 그림에 맞춰 크게 보이도록)
   · 끄기: AGENT_BUST.on=false */
var AGENT_BUST = (function () {
  'use strict';
  var cfg = window.AGENT_BUST || {};
  var B = {
    on: cfg.on !== false,
    // 몸 전체 높이(머리카락 꼭대기~발) 중 위쪽 몇 %를 보여 줄지 — 머리·어깨·가슴 위쪽
    bust: typeof cfg.bust === 'number' ? cfg.bust : 0.36,
    // 머리카락 위 여백(흉상 높이 대비)
    top: typeof cfg.top === 'number' ? cfg.top : 0.06,
    // (글래스) 전신을 꽉 채울 때 위아래·양옆 여백
    pad: typeof cfg.pad === 'number' ? cfg.pad : 0.04,
    hairOnly: false,
    last: null
  };

  var ID = /^[A-Za-z0-9_-]{1,80}$/;
  function list(v) {
    return String(v || '').split(',').map(function (s) { return s.trim(); })
      .filter(function (s) { return ID.test(s); }).slice(0, 3);
  }
  try {
    var q = new URLSearchParams(location.search);
    if (q.get('from') === 'agent') {
      var outfits = list(q.get('outfits') || q.get('product'));
      var hair = list(q.get('hair') || q.get('style'));
      B.hairOnly = !outfits.length && hair.length > 0;
    }
  } catch (e) {}

  // headGroup 안의 보이는 메시만으로 세계 좌표 상자를 만든다(숨은 보조 객체 제외)
  function visibleBox(root) {
    var box = new THREE.Box3(), part = new THREE.Box3(), any = false;
    root.updateMatrixWorld(true);
    root.traverse(function (o) {
      if (!o.isMesh || !o.geometry) return;
      for (var p = o; p; p = p.parent) if (p.visible === false) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      part.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
      box.union(part); any = true;
    });
    return any ? box : null;
  }

  // 화면(그림 버퍼) 기준으로 찍을 영역을 구한다 — 없으면 null(손대지 않음)
  //   mode 'bust': 머리카락 꼭대기~몸 높이의 bust 만큼 / 'body': 전신을 꽉 차게(여백 B.pad)
  //   영상은 headGroup 을 y축으로 한 바퀴 돌리므로, 가로는 돌아가는 축 둘레의 원기둥으로 잡아 팔이 잘리지 않게 한다
  function frameRect(m, mode) {
    var cam = m.camera, cv = m.renderer.domElement, W = cv.width, H = cv.height;
    if (!W || !H) return null;
    var box = visibleBox(m.headGroup);
    if (!box || box.isEmpty()) return null;
    var axis = new THREE.Vector3(); m.headGroup.getWorldPosition(axis);
    var R = 0;
    [box.min.x, box.max.x].forEach(function (x) { [box.min.z, box.max.z].forEach(function (z) {
      R = Math.max(R, Math.hypot(x - axis.x, z - axis.z)); }); });
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, v = new THREE.Vector3();
    for (var i = 0; i < 8; i++) {
      v.set(axis.x + (i & 1 ? R : -R), i & 2 ? box.max.y : box.min.y, axis.z + (i & 4 ? R : -R)).project(cam);
      var x = (v.x + 1) / 2 * W, y = (1 - v.y) / 2 * H;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    var bodyH = maxY - minY, a = W / H, cx = (minX + maxX) / 2, h, top;
    if (!(bodyH > 0)) return null;
    if (mode === 'bust') {
      h = bodyH * B.bust * (1 + B.top);
      top = minY - bodyH * B.bust * B.top;
    } else {
      h = Math.max(bodyH, (maxX - minX) / a) * (1 + 2 * B.pad);
      top = (minY + maxY) / 2 - h / 2;
    }
    if (h >= H * 0.95) return null; // 이미 화면을 거의 채움
    var w = h * a;
    return { W: W, H: H, x: cx - w / 2, y: top, w: w, h: h, mode: mode };
  }

  // 확대 걸기 — 되돌리는 함수를 돌려줌(걸 것이 없으면 아무것도 안 하는 함수)
  function apply(dt) {
    var cam = null, prev = null;
    try {
      var mode = B.hairOnly ? 'bust' : (dt === 'glasses' ? 'body' : null);
      if (B.on && mode && typeof THREE !== 'undefined' && typeof model3D !== 'undefined' &&
          model3D && model3D.camera && model3D.renderer && model3D.headGroup) {
        cam = model3D.camera;
        var r = frameRect(model3D, mode);
        if (r) {
          prev = cam.view && cam.view.enabled ? Object.assign({}, cam.view) : null;
          cam.setViewOffset(r.W, r.H, r.x, r.y, r.w, r.h);
          B.last = { rect: r };
          console.log('[에이전트 흉상] ' + (mode === 'bust' ? '헤어만 바뀜 → 상반신으로 확대 ' : '글래스 → 전신을 꽉 차게 ') + Math.round(r.w) + '×' + Math.round(r.h) + ' / ' + r.W + '×' + r.H);
          return function restore() {
            try {
              if (prev) cam.setViewOffset(prev.fullWidth, prev.fullHeight, prev.offsetX, prev.offsetY, prev.width, prev.height);
              else cam.clearViewOffset();
              if (typeof GPU_DIET !== 'undefined' && GPU_DIET.markDirty) GPU_DIET.markDirty();
            } catch (e2) {}
          };
        }
      }
    } catch (e) { console.warn('[에이전트 흉상] 확대 실패 — 전신으로 보냄', e); }
    return function () {};
  }
  // 글래스 모드(66)처럼 오래 걸어 둘 때: var release = AGENT_BUST.hold('glasses'); … release();
  B.hold = apply;

  // fn 을 감싸서, 부르는 동안만 확대. dtOf(인자들) 로 보낼 곳(glasses/tv/chat)을 알아낸다
  function zoomWrap(orig, dtOf) {
    var w = async function () {
      var restore = apply(dtOf.apply(null, arguments));
      try {
        return await orig.apply(this, arguments);
      } finally {
        restore();
      }
    };
    w.__bust = true;
    return w;
  }

  function wrap() {
    var R = window.AGENT_RESULT;
    if (!R) return;
    // 에이전트로 보내기(웹훅): capture(job) — job.dt
    if (typeof R.capture === 'function' && !R.capture.__bust)
      R.capture = zoomWrap(R.capture, function (job) { return job && job.dt; });
    // (2026-12-15) DAT 글래스용 각도별 그림: frames(dt, angles)
    if (typeof R.frames === 'function' && !R.frames.__bust)
      R.frames = zoomWrap(R.frames, function (dt) { return dt || 'glasses'; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wrap);
  else setTimeout(wrap, 0);

  B._frameRect = frameRect; // 테스트용
  return B;
})();
