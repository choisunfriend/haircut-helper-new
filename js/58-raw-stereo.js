/* ══════════════════════════════════════════════════════════════════
   [원본 무늬 맞춤] RAW_STEREO (2026-12-06)
   ─────────────────────────────────────────────────────────────────
   사용자: "확대와 다듬기가 문제면 그 전에 맞춰놓고 나서 다듬기를 하면 되잖아. 잡음이라도 동일한 상태면 맞추기에 도움이 되겠지."
           "사용할 수 있는 거 다 써야지." · "2번으로 맞추기 하고 나서 깊이를 정해야 하니까, 1·2번 같이"
   디버그 1325 오프라인:
     · 정면과 45° 사진이 함께 보는 점(앞머리·이마 위 9.6%)에서 left 머리 영역이 허락하는 깊이 구간이 22cm
       → 머리 영역만으로는 깊이가 안 정해짐
     · 분석 사진(×1.2 확대 + ORIG_CLEAN 블록·계단 다듬기)에서 13px 조각 밝기 표준편차 ≈5/255 → 조각 맞춤 22%만 뚜렷하고 이웃끼리 제각각
   그래서:
     ① 깊이 맞춤은 <b>원본 픽셀</b>(키우기·다듬기 전 사진: _zoomFrom / shotsHi.hi)에서 함. 분석 좌표 → 원본 좌표는 03b의 _zoomXform(ox,oy,k)
        잡음도 두 사진에 똑같이 남아 있어서 맞추기 재료가 됨
     ② 조각은 두피 접평면 위에서 잘라 상대 사진에 옮겨 그림(롤·축소가 반영된 조각) → 54 LIFT_DEPTH의 깊이 후보마다 NCC
        밝기 차가 큰 조각(헤어라인·앞머리 끝·가르마·안경테 옆 머리 경계)일수록 무게가 커짐 = 뚜렷한 선을 저절로 씀
     ③ 사진끼리 남은 세로·가로 어긋남 — 얼굴 랜드마크 468점을 기준 사진의 시선선(에피폴라)에 대 보고 중앙값만큼 옮겨서 맞춤
        (1325: left 3.5px · right 11px · 이마 26px). 깊이 맞춤에만 쓰고 카메라는 안 바꿈
   끄기: RAW_STEREO.on=false (54는 예전 그대로) · 무게 LIFT_DEPTH.wRaw · 어긋남 보정만 끄기 RAW_STEREO.epiFix=false
   ══════════════════════════════════════════════════════════════════ */
var RAW_STEREO = (function () {
  'use strict';
  var W = window, TAG = '[원본 무늬 맞춤]';
  var R = Object.assign({
    on: true,
    epiFix: true,      // ③ 랜드마크 시선선 어긋남 보정
    maxSide: 2400,     // 원본이 이보다 크면 줄여서 보관(폰 메모리)
    r: 4, step: 4.5,   // 조각 반경(칸) · 칸 간격(원본 px) → 9×9 = 81점 · 36px (12-06b: 10px 조각은 45° 차이에서 꼭대기가 없었음 · 36px는 NCC 0.47~0.56 · 59 2차 맞춤 뒤 두 짝 깊이가 같음)
    minStd: 2.5,       // 원본 조각 밝기 표준편차가 이보다 작으면 무늬 없음 — 안 씀
    hit: 0.8,          // 이 NCC를 넘는 깊이가 '맞음'
    maxPts: 60000,     // 한 번에 맞춰 볼 점 상한(폰 시간)
    waitMs: 30000,     // 3D 만들기 전에 원본 읽기를 기다리는 최대 시간 — (2026-12-06f) 2.5s면 첫 3D가 원본 없이 조용히 지어짐. 사용자: "시간걸려도 적용되도록" → 다 읽을 때까지(최대 30s · 넘으면 경고)
    views: {}, stats: null
  }, W.RAW_STEREO || {});

  function loadImg(url) {
    return new Promise(function (res) { if (!url) return res(null); var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { res(null); }; im.src = url; });
  }
  function gray(im) {
    var w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, k = Math.min(1, R.maxSide / Math.max(w, h));
    var cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(h * k));
    var cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
    var cx = cv.getContext('2d', { willReadFrequently: true }); cx.imageSmoothingEnabled = k < 1; cx.drawImage(im, 0, 0, cw, ch);
    var d = cx.getImageData(0, 0, cw, ch).data, g = new Float32Array(cw * ch);
    for (var i = 0, j = 0; i < g.length; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    cv.width = 0; cv.height = 0;
    return { g: g, w: cw, h: ch, k: k };
  }
  /* 이 각도의 원본과 「분석 px → 원본 px」 변환 */
  function srcOf(angle) {
    var cur = state.shots && state.shots[angle]; if (!cur) return null;
    var zx = state._zoomXform && state._zoomXform[angle];
    if (zx && zx.url === cur && zx.src) return { key: cur, url: zx.src, ox: zx.ox, oy: zx.oy, k: zx.k, zoomed: true };
    var hi = state.shotsHi && state.shotsHi[angle];
    if (hi && hi.lo === cur && hi.hi) return { key: cur, url: hi.hi, ox: 0, oy: 0, k: 0, zoomed: false, needScale: true };   // 줄이기 전 원본 — 비율은 읽고 나서
    return { key: cur, url: cur, ox: 0, oy: 0, k: 1, zoomed: false };
  }
  var busy = null;
  R.prepare = function () {
    if (!R.on) return Promise.resolve(false);
    if (busy) return busy;
    var names = ['front', 'left', 'right', 'back'].concat(Object.keys(state.shots || {})).filter(function (n, i, a) { return a.indexOf(n) === i && state.shots && state.shots[n]; });
    busy = Promise.all(names.map(function (n) {
      var s = srcOf(n); if (!s) return null;
      var v = R.views[n]; if (v && v.key === s.key && v.url === s.url) return null;
      return loadImg(s.url).then(function (im) {
        if (!im) { FALLBACK.hit('원본', n + ' 원본 사진 못 읽음', '무늬 맞춤·2차 카메라 맞춤에서 이 사진 빠짐'); return; }
        var G = gray(im), k = s.k;
        if (s.needScale) { var cur = state.shots[n]; return loadImg(cur).then(function (lo) { var lw = lo ? (lo.naturalWidth || lo.width) : 0; k = lw ? (im.naturalWidth || im.width) / lw : 1; R.views[n] = Object.assign(G, { key: s.key, url: s.url, ox: s.ox, oy: s.oy, ka: k, zoomed: s.zoomed }); }); }
        R.views[n] = Object.assign(G, { key: s.key, url: s.url, ox: s.ox, oy: s.oy, ka: k, zoomed: s.zoomed });
      });
    })).then(function () {
      busy = null;
      var L = Object.keys(R.views).map(function (n) { var v = R.views[n]; return n + ' ' + v.w + '×' + v.h + (v.zoomed ? '(키우기 전)' : '') + ' ×' + (v.ka * v.k).toFixed(2); });
      console.log(TAG + ' 원본 준비 — ' + L.join(' · ') + ' (분석 px → 원본 px 배율 · 다듬기·확대 안 거침)');
      return true;
    }, function (e) { busy = null; console.warn(TAG + ' 준비 실패', e); return false; });
    return busy;
  };
  /* 분석 px → 보관한 원본 격자 px */
  function toRaw(v, ix, iy, out) { out[0] = (v.ox + ix * v.ka) * v.k; out[1] = (v.oy + iy * v.ka) * v.k; }
  function bil(v, x, y) {
    if (x < 0 || y < 0 || x >= v.w - 1 || y >= v.h - 1) return NaN;
    var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * v.w + x0, g = v.g;
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + v.w] * (1 - fx) + g[i + v.w + 1] * fx) * fy;
  }

  /* ③ 랜드마크로 잰 시선선 어긋남(분석 px) — 기준 사진 A의 점을 시선선으로 B에 옮겨 B 점과의 수직 차 중앙값 */
  function lmPx(angle) {
    var L = state.landmarks && state.landmarks[angle], raw = L && L.rawLandmarks; if (!raw || !raw.length) return null;
    var w = L.imgW, h = L.imgH; if (!(w > 0 && h > 0)) return null;
    return raw.map(function (q) { return [q.x * w, q.y * h]; });
  }
  function epiShift(A, B, yTop, CY) {
    if (!R.epiFix) return null;
    var la = lmPx(A.angle), lb = lmPx(B.angle); if (!la || !lb || la.length !== lb.length) return null;
    var Ra = A.R, Rb = B.R, res = [], dirs = [];
    for (var i = 0; i < la.length; i++) {
      var lx = (la[i][0] - A.cx) * A.s, ly = yTop - CY - (la[i][1] - A.crownY) * A.sy, q = [[0, 0], [0, 0]];
      for (var e = 0; e < 2; e++) {
        var t = e ? 0.6 : -0.6, X = lx * Ra[0] + ly * Ra[3] + t * Ra[6], Y = lx * Ra[1] + ly * Ra[4] + t * Ra[7], Z = lx * Ra[2] + ly * Ra[5] + t * Ra[8];
        var bx = Rb[0] * X + Rb[1] * Y + Rb[2] * Z, by = Rb[3] * X + Rb[4] * Y + Rb[5] * Z;
        q[e][0] = bx / B.s + B.cx; q[e][1] = B.crownY + (yTop - (by + CY)) / B.sy;
      }
      var dx = q[1][0] - q[0][0], dy = q[1][1] - q[0][1], L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
      var rx = lb[i][0] - q[0][0], ry = lb[i][1] - q[0][1];
      res.push(rx * dy - ry * dx); dirs.push([dy, -dx]);
    }
    var ord = res.map(function (v, i) { return i; }).sort(function (a, b) { return res[a] - res[b]; }), mi = ord[ord.length >> 1], med = res[mi];
    var mad = res.map(function (v) { return Math.abs(v - med); }).sort(function (a, b) { return a - b; })[res.length >> 1];
    if (!(Math.abs(med) > 1.5) || mad > Math.max(6, Math.abs(med))) return { px: med, mad: mad, used: false };   // 작거나 흩어지면 안 옮김
    var nx = dirs[mi][0], ny = dirs[mi][1];
    return { px: med, mad: mad, used: true, dx: med * nx, dy: med * ny };   // B에서 이만큼 옮겨 읽으면 시선선 위
  }

  /* 54 LIFT_DEPTH에서 부름 — 사진 짝마다 준비 */
  R.begin = function (cams, yTop, CY) {
    var st = R.stats = { pairs: {}, evalPts: 0, texPts: 0, flat: 0, hits: 0, uniq: 0, notUniq: 0, epi: {}, missing: [] };
    if (!R.on) return null;
    var ready = 0;
    cams.forEach(function (c) { var v = R.views[c.angle], s = srcOf(c.angle); c.raw = (v && s && v.key === s.key) ? v : null; if (c.raw) ready++; else st.missing.push(c.angle); });
    if (ready < 2) { FALLBACK.hit('원본', '원본 무늬 맞춤 안 함', '원본 준비된 사진 ' + ready + '장(빠짐: ' + st.missing.join('·') + ') — 이번 3D는 원본 무늬 깊이 없이'); R.prepare(); return null; }   // 다음 3D 만들 때 씀
    cams.forEach(function (A) { A.epi = {}; cams.forEach(function (B) { if (A === B || !A.raw || !B.raw) return; var e = epiShift(A, B, yTop, CY); A.epi[B.angle] = e; if (e) st.epi[A.angle + '→' + B.angle] = e; }); });
    var n = (2 * R.r + 1); R._ox = new Float32Array(n * n); R._oy = new Float32Array(n * n);
    for (var y = -R.r, k = 0; y <= R.r; y++) for (var x = -R.r; x <= R.r; x++, k++) { R._ox[k] = x * R.step; R._oy[k] = y * R.step; }
    return st;
  };
  /* 점 하나(기준 사진 A) — 조각 준비. 반환 null = 무늬 없음 */
  var tmp = [0, 0];
  R.patchA = function (A, px, wy, pz, nx, ny, nz, yTop, CY) {
    if (!A.raw || R.stats.evalPts >= R.maxPts) return null;
    var Ra = A.R, lx = Ra[0] * px + Ra[1] * wy + Ra[2] * pz, ly = Ra[3] * px + Ra[4] * wy + Ra[5] * pz;
    var ix = lx / A.s + A.cx, iy = A.crownY + (yTop - (ly + CY)) / A.sy;
    var m = R._ox.length, a = new Float32Array(m), rpx = A.s / (A.raw.ka * A.raw.k);   // 원본 1px = 모델 몇 단위
    toRaw(A.raw, ix, iy, tmp); var X0 = tmp[0], Y0 = tmp[1], sum = 0, sq = 0;
    for (var k = 0; k < m; k++) { var g = bil(A.raw, X0 + R._ox[k], Y0 + R._oy[k]); if (g !== g) return null; a[k] = g; sum += g; }
    var mu = sum / m; for (k = 0; k < m; k++) { a[k] -= mu; sq += a[k] * a[k]; }
    var sd = Math.sqrt(sq / m); R.stats.evalPts++;
    if (sd < R.minStd) { R.stats.flat++; return null; }
    R.stats.texPts++;
    var nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    var nv = nx * A.vx + ny * A.vy + nz * A.vz; if (nv < 0.15) return null;
    // 조각 칸의 3D 옮김(접평면 위) — 사진 오른쪽 = R 0행, 위 = R 1행(원본 y 아래라 −)
    var dX = new Float32Array(m * 3);
    for (k = 0; k < m; k++) {
      var u = R._ox[k] * rpx, w = -R._oy[k] * rpx;
      var ex = u * Ra[0] + w * Ra[3], ey = u * Ra[1] + w * Ra[4], ez = u * Ra[2] + w * Ra[5];
      var dt = -(nx * ex + ny * ey + nz * ez) / nv;
      dX[3 * k] = ex + dt * A.vx; dX[3 * k + 1] = ey + dt * A.vy; dX[3 * k + 2] = ez + dt * A.vz;
    }
    return { a: a, norm: Math.sqrt(sq) || 1, sd: sd, dX: dX };
  };
  /* 깊이 후보 점(px,wy,pz)에서 상대 사진 B의 NCC */
  R.ncc = function (P, A, B, px, wy, pz, yTop, CY) {
    if (!B.raw) return NaN;
    var Rb = B.R, m = P.a.length, b = new Float32Array(m), sum = 0, e = A.epi && A.epi[B.angle], ox = e && e.used ? e.dx : 0, oy = e && e.used ? e.dy : 0;
    for (var k = 0; k < m; k++) {
      var x = px + P.dX[3 * k], y = wy + P.dX[3 * k + 1], z = pz + P.dX[3 * k + 2];
      var ix = (Rb[0] * x + Rb[1] * y + Rb[2] * z) / B.s + B.cx + ox, iy = B.crownY + (yTop - ((Rb[3] * x + Rb[4] * y + Rb[5] * z) + CY)) / B.sy + oy;
      toRaw(B.raw, ix, iy, tmp); var g = bil(B.raw, tmp[0], tmp[1]); if (g !== g) return NaN; b[k] = g; sum += g;
    }
    var mu = sum / m, dot = 0, sq = 0; for (k = 0; k < m; k++) { var d = b[k] - mu; dot += d * P.a[k]; sq += d * d; }
    return sq > 1e-6 ? dot / (P.norm * Math.sqrt(sq)) : 0;
  };
  R.lines = function () {
    var s = R.stats; if (!s) return [TAG + ' 아직 안 돌았음'];
    if (s.missing.length && s.evalPts === 0) return [TAG + ' 원본이 아직 준비 안 됨(' + s.missing.join('·') + ') — 읽어 두고 다음 3D부터 씀 (RAW_STEREO.prepare())'];
    var L = [TAG + ' 원본 픽셀로 깊이 맞춤 — 맞춰 본 점 ' + s.evalPts + ' · 무늬 있음 ' + s.texPts + '(' + (100 * s.texPts / Math.max(1, s.evalPts)).toFixed(0) + '% · 밝기 표준편차 ≥' + R.minStd + ') · 한 깊이에서만 맞음 ' + s.uniq + ' · 여러 깊이에서 맞아 안 씀 ' + s.notUniq + ' (끄기 RAW_STEREO.on=false · 무게 LIFT_DEPTH.wRaw)'];
    var E = Object.keys(s.epi);
    if (E.length) L.push('  사진끼리 시선선 어긋남(랜드마크 중앙값 · 분석 px) — ' + E.map(function (k) { var e = s.epi[k]; return k + ' ' + e.px.toFixed(1) + '(±' + e.mad.toFixed(1) + ')' + (e.used ? ' 보정' : ''); }).join(' · ') + ' (끄기 RAW_STEREO.epiFix=false)');
    return L;
  };
  /* 3D를 만들기 시작할 때 원본 읽기를 먼저 걸어 둠(안 기다림) */
  try {
    var _b = W.buildNeutralHair3D;
    /* 55 YAW_FUSE와 같은 방식 — 원본이 다 읽혀 있으면 바로, 아니면 읽은 뒤(최대 waitMs) 만듦. 콜백 방식이라 반환값 안 씀 */
    if (typeof _b === 'function' && !_b._rawStereo) {
      W.buildNeutralHair3D = function () {
        var self = this, args = arguments, p; try { p = R.prepare(); } catch (e) { p = null; }
        if (!R.on || !p || !busy) return _b.apply(self, args);       // 이미 준비됨(또는 꺼짐) → 바로
        var done = false, go = function () { if (done) return; done = true; _b.apply(self, args); };
        p.then(go, function (e) { FALLBACK.err('58 원본 읽기', e); go(); });
        setTimeout(function () { if (!done) FALLBACK.hit('원본', '원본 읽기 ' + (R.waitMs / 1000) + 's 넘음', '원본 없이 3D를 먼저 지음 — 무늬 깊이·2차 카메라 맞춤 빠짐'); go(); }, R.waitMs);
      };
      W.buildNeutralHair3D._rawStereo = true;
    }
    var _z = W.subjectZoom;
    if (typeof _z === 'function' && !_z._rawStereo) { W.subjectZoom = function () { var p = _z.apply(this, arguments); try { Promise.resolve(p).then(function () { R.prepare(); }); } catch(e){FALLBACK.err('58:185',e)} return p; }; W.subjectZoom._rawStereo = true; }
  } catch(e){FALLBACK.err('58:186',e)}
  return R;
})();
window.RAW_STEREO = RAW_STEREO;
console.log('[원본 무늬 맞춤] 설치 — 깊이 맞춤을 키우기·다듬기 전 원본 픽셀로(접평면 조각 NCC) · 랜드마크 시선선 어긋남 보정 · 끄기 RAW_STEREO.on=false');
