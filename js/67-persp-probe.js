/* 67-persp-probe.js (2026-12-27) — [원근 측정] 재기만 함 · 앱 결과는 안 바꿈
   질문: 얼굴·머리가 안 맞는 게 사진 투영식에 원근이 없어서인가?
   방법: 정면↔왼쪽·오른쪽의 같은 점(얼굴 랜드마크 + 59번과 같은 방식의 머리 무늬 점)을
         ① 지금 식(정사영) ② 원근 식 으로 각각 같은 조건에서 다시 맞추고 어긋남(시선선 수직 px)을 비교.
     · 두 식 모두 푸는 값이 같음: Δyaw·Δpitch·Δroll·배율·세로·가로 (사전값도 같음)
     · 원근 식:  px = pp + (정사영 px − pp) × D/(D − lz)   pp = 원본 사진 한가운데 · D = 초점거리(px) × s
     · 초점거리는 모르므로 긴 변 화각 65°(폰 기본 렌즈 근처)를 기준으로 판정하고, 다른 화각은 참고로만 적음
     · 점을 자리별로 5묶음으로 나눠, 맞출 때 안 쓴 묶음에서 잰 값으로 비교(외워서 줄어든 것은 안 셈)
   쓰기: 주소 끝에 ?persp=1 → 3D까지 만든 뒤 왼쪽 아래 [원근 측정] 버튼.  또는 콘솔에서 PERSP_PROBE.run() */
var PERSP_PROBE = (function () {
  'use strict';
  var W = window, TAG = '[원근 측정]';
  var P = { fov: 65, fovs: [20, 35, 50, 65, 80], prior: [8, 8, 8, 0.1, 30, 15], huber: 4, folds: 5, cellPx: 40,
            minHair: 40, gainMin: 0.1, pxMin: 0.3, cyclePx: 6, keepMin: 0.15, rawMin: 0.75, last: null, text: '',
            gridPx: 4, maxPts: 900, rr: 4, stepRaw: 4.5, search: 60, coarse: 6, nccMin: 0.7 };
  var NP = 6, STEP = [0.05, 0.05, 0.05, 0.002, 0.2, 0.2];

  function mul(A, B) { var o = new Array(9); for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) o[3 * r + c] = A[3 * r] * B[c] + A[3 * r + 1] * B[3 + c] + A[3 * r + 2] * B[6 + c]; return o; }
  function rotD(a, b, c) {
    var y = a * Math.PI / 180, p = b * Math.PI / 180, r = c * Math.PI / 180;
    return mul([Math.cos(r), -Math.sin(r), 0, Math.sin(r), Math.cos(r), 0, 0, 0, 1],
      mul([1, 0, 0, 0, Math.cos(p), -Math.sin(p), 0, Math.sin(p), Math.cos(p)], [Math.cos(y), 0, Math.sin(y), 0, 1, 0, -Math.sin(y), 0, Math.cos(y)]));
  }
  function solveN(A, b) {
    var n = b.length, i, r, c;
    for (i = 0; i < n; i++) {
      var p = i; for (r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      if (Math.abs(A[p][i]) < 1e-12) return null;
      var t = A[i]; A[i] = A[p]; A[p] = t; t = b[i]; b[i] = b[p]; b[p] = t;
      for (r = i + 1; r < n; r++) { var f = A[r][i] / A[i][i]; for (c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
    }
    var x = new Array(n); for (i = n - 1; i >= 0; i--) { var s = b[i]; for (c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; } return x;
  }
  function median(a) { var b = a.map(Math.abs).sort(function (x, y) { return x - y; }); return b.length ? (b.length % 2 ? b[b.length >> 1] : (b[b.length / 2 - 1] + b[b.length / 2]) / 2) : NaN; }

  /* 카메라 { R, cx, y0, s, sy, ppx, ppy, f } — y0 = 두상 중심(모델 Y=CY)이 찍히는 줄 · f = 초점거리(분석 px) · f=0이면 정사영 */
  function proj(c, x, y, z, o) {
    var R = c.R, u = c.cx + (R[0] * x + R[1] * y + R[2] * z) / c.s, v = c.y0 - (R[3] * x + R[4] * y + R[5] * z) / c.sy;
    if (c.f) { var D = c.f * c.s, m = D / (D - (R[6] * x + R[7] * y + R[8] * z)); u = c.ppx + (u - c.ppx) * m; v = c.ppy + (v - c.ppy) * m; }
    o[0] = u; o[1] = v;
  }
  function ray(c, u, v, t, o) {   // 사진 점 + 카메라 쪽 깊이 t → 모델(두상 중심 기준)
    if (c.f) { var D = c.f * c.s, m = D / (D - t); u = c.ppx + (u - c.ppx) / m; v = c.ppy + (v - c.ppy) / m; }
    var a = (u - c.cx) * c.s, b = (c.y0 - v) * c.sy, R = c.R;
    o[0] = a * R[0] + b * R[3] + t * R[6]; o[1] = a * R[1] + b * R[4] + t * R[7]; o[2] = a * R[2] + b * R[5] + t * R[8];
  }
  function camWith(c, p) { var k = Math.exp(p[3]); return { R: mul(rotD(p[0], p[1], p[2]), c.R), cx: c.cx + p[5], y0: c.y0 + p[4], s: c.s * k, sy: c.sy * k, ppx: c.ppx, ppy: c.ppy, f: c.f }; }
  function withFov(c, fov) { return Object.assign({}, c, { f: fov ? c.longPx / 2 / Math.tan(fov * Math.PI / 360) : 0 }); }
  var _a = [0, 0, 0], _q = [0, 0], _r = [0, 0];
  function resid(A, B, pt) {
    ray(A, pt.a[0], pt.a[1], -0.5, _a); proj(B, _a[0], _a[1], _a[2], _q);
    ray(A, pt.a[0], pt.a[1], 0.5, _a); proj(B, _a[0], _a[1], _a[2], _r);
    var dx = _r[0] - _q[0], dy = _r[1] - _q[1], L = Math.hypot(dx, dy) || 1;
    return ((pt.b[0] - _q[0]) * dy - (pt.b[1] - _q[1]) * dx) / L;
  }
  function fit(A, B0, pts) {   // 얼굴·머리 무게 합이 같게
    var nF = 0, nH = 0, m = pts.length, p = [0, 0, 0, 0, 0, 0], i, j, k;
    pts.forEach(function (q) { if (q.kind === 'face') nF++; else nH++; });
    var wF = nF && nH ? m / 2 / nF : 1, wH = nF && nH ? m / 2 / nH : 1;
    var res = function (pp) { var B = camWith(B0, pp), r = new Float64Array(m); for (var n = 0; n < m; n++) r[n] = resid(A, B, pts[n]); return r; };
    var wt = function (i) { return pts[i].kind === 'face' ? wF : wH; };
    var cost = function (r, pp) { var c = 0, n; for (n = 0; n < m; n++) { var v = Math.abs(r[n]); c += wt(n) * (v !== v ? 1e9 : v <= P.huber ? v * v : P.huber * (2 * v - P.huber)); } for (n = 0; n < NP; n++) c += pp[n] * pp[n] / (P.prior[n] * P.prior[n]); return c; };
    var r0 = res(p), c0 = cost(r0, p), lam = 1e-3;   // 줄어들 때만 옮김(발산 막음)
    for (var it = 0; it < 60; it++) {
      var J = [], H = [], g = [];
      for (j = 0; j < NP; j++) { var q = p.slice(); q[j] += STEP[j]; var rj = res(q); for (i = 0; i < m; i++) rj[i] = (rj[i] - r0[i]) / STEP[j]; J.push(rj); }
      for (j = 0; j < NP; j++) { H.push(new Array(NP).fill(0)); g.push(0); }
      for (i = 0; i < m; i++) {
        var w = Math.min(1, P.huber / Math.max(1e-9, Math.abs(r0[i]))) * wt(i);
        for (j = 0; j < NP; j++) { g[j] += w * J[j][i] * r0[i]; for (k = 0; k < NP; k++) H[j][k] += w * J[j][i] * J[k][i]; }
      }
      for (j = 0; j < NP; j++) { var ip = 1 / (P.prior[j] * P.prior[j]); H[j][j] += ip; g[j] += ip * p[j]; }
      var ok = false, dc = 0;
      for (var tr = 0; tr < 10 && !ok; tr++) {
        var M = H.map(function (row, a) { var c = row.slice(); c[a] *= 1 + lam; return c; }), d = solveN(M, g.slice());
        if (d) { var pn = p.map(function (v, a) { return v - d[a]; }), rn = res(pn), cn = cost(rn, pn); if (cn < c0) { ok = true; dc = c0 - cn; p = pn; r0 = rn; c0 = cn; lam = Math.max(1e-7, lam / 5); break; } }
        lam *= 6;
      }
      if (!ok || dc < 1e-7 * c0) break;
    }
    return p;
  }
  /* 한 식(화각 fov, 0 = 정사영)으로 재기 */
  function evalModel(A0, B0, pts, fov) {
    var A = withFov(A0, fov), B = withFov(B0, fov), out = { fov: fov, fold: [] }, hair = [], face = [];
    for (var k = 0; k < P.folds; k++) {
      var tr = pts.filter(function (q) { return q.fold !== k; }), te = pts.filter(function (q) { return q.fold === k; });
      if (!te.length || tr.length < 20) { out.fold.push(null); continue; }
      var C = camWith(B, fit(A, B, tr)), rh = [], rf = [];
      te.forEach(function (q) { var r = resid(A, C, q); (q.kind === 'face' ? rf : rh).push(r); });
      hair = hair.concat(rh); face = face.concat(rf); out.fold.push({ h: median(rh), f: median(rf) });
    }
    out.hair = median(hair); out.face = median(face);
    out.p = fit(A, B, pts);
    var F = pts.filter(function (q) { return q.kind === 'face'; }), H = pts.filter(function (q) { return q.kind !== 'face'; });
    if (F.length > 50 && H.length) { var Cf = camWith(B, fit(A, B, F)); out.follow = median(H.map(function (q) { return resid(A, Cf, q); })); }
    out.D = fov ? [A.f * A.s, B.f * B.s * Math.exp(out.p[3])] : null;
    return out;
  }

  /* ── 재료 ── */
  function rawOf(n) { var v = (typeof RAW_STEREO !== 'undefined') && RAW_STEREO.views[n]; return v && v.g ? v : null; }
  function lmPx(n) { var L = state.landmarks && state.landmarks[n], r = L && L.rawLandmarks; return r && r.length && L.imgW > 0 ? r.map(function (q) { return [q.x * L.imgW, q.y * L.imgH]; }) : null; }
  function bil(v, ix, iy) {
    var x = (v.ox + ix * v.ka) * v.k, y = (v.oy + iy * v.ka) * v.k;
    if (!(x >= 0 && y >= 0 && x < v.w - 1 && y < v.h - 1)) return NaN;
    var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * v.w + x0, g = v.g;
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + v.w] * (1 - fx) + g[i + v.w + 1] * fx) * fy;
  }
  function camOf(n, C) {
    var c = C[n], v = rawOf(n); if (!c || !v) return null;
    var fw = v.w / v.k, fh = v.h / v.k;   // 원본 사진 크기(px) → 분석 px로: (원본 − o)/ka
    return { R: c.R, cx: c.cx, y0: c.crownY + (C.yTop - C.CY) / c.sy, s: c.s, sy: c.sy, f: 0,
             ppx: (fw / 2 - v.ox) / v.ka, ppy: (fh / 2 - v.oy) / v.ka, longPx: Math.max(fw, fh) / v.ka };
  }
  /* 머리 무늬 점 — 59 matches와 같은 방식(두피 타원 접평면 조각 · NCC · ±search px). 찾는 자리는 두 식에 공통 */
  function hairPts(A, B, vA, vB, sA, sB, iw, ih, E, list) {   // list = 격자 대신 이 자리들만(되돌려 찾기)
    var rr = P.rr, n = (2 * rr + 1) * (2 * rr + 1), st = P.stepRaw / (vA.ka * vA.k), offs = [], cand = [], out = [], q = [0, 0], R = A.R, S = P.search, cs = P.coarse, x, y, k;
    for (y = -rr; y <= rr; y++) for (x = -rr; x <= rr; x++) offs.push([x * st, y * st]);
    var a2 = 1 / (E.a * E.a), b2 = 1 / (E.b * E.b), c2 = 1 / (E.c * E.c), bA = [R[6], R[7], R[8]], bB = [B.R[6], B.R[7], B.R[8]], O = [0, 0, 0];
    var seeds = list || []; if (!list) for (y = 0; y < ih; y += P.gridPx) for (x = 0; x < iw; x += P.gridPx) seeds.push([x, y]);
    for (var si = 0; si < seeds.length; si++) {
      x = seeds[si][0]; y = seeds[si][1];
      if (!(sA.at(x, y) > 0)) continue;
      ray(A, x, y, 0, O);
      var qa = bA[0] * bA[0] * a2 + bA[1] * bA[1] * b2 + bA[2] * bA[2] * c2, qb = 2 * (O[0] * bA[0] * a2 + O[1] * bA[1] * b2 + O[2] * bA[2] * c2), qc = O[0] * O[0] * a2 + O[1] * O[1] * b2 + O[2] * O[2] * c2 - 1, D = qb * qb - 4 * qa * qc;
      if (D < 0) continue;
      var t = (-qb + Math.sqrt(D)) / (2 * qa), X = O[0] + t * bA[0], Y = O[1] + t * bA[1], Z = O[2] + t * bA[2], nx = X * a2, ny = Y * b2, nz = Z * c2, nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      var nv = nx * bA[0] + ny * bA[1] + nz * bA[2]; if (nv < 0.3 || nx * bB[0] + ny * bB[1] + nz * bB[2] < 0.3) continue;
      proj(B, X, Y, Z, q); if (!(sB.at(q[0], q[1]) > 0)) continue;
      cand.push([x, y, X, Y, Z, nx, ny, nz, nv, si]);
    }
    if (cand.length > P.maxPts) { var stp = cand.length / P.maxPts, c3 = []; for (k = 0; k < P.maxPts; k++) c3.push(cand[Math.floor(k * stp)]); cand = c3; }
    var a = new Float32Array(n), bb = new Float32Array(n), Q = new Float32Array(2 * n), mid = (n - 1) >> 1;
    cand.forEach(function (c) {
      var sum = 0, sq = 0, i, g;
      for (i = 0; i < n; i++) { g = bil(vA, c[0] + offs[i][0], c[1] + offs[i][1]); if (g !== g) return; a[i] = g; sum += g; }
      for (i = 0; i < n; i++) { a[i] -= sum / n; sq += a[i] * a[i]; } if (sq < n * 4) return;
      for (i = 0; i < n; i++) {
        var u = offs[i][0] * A.s, w = -offs[i][1] * A.sy, ex = u * R[0] + w * R[3], ey = u * R[1] + w * R[4], ez = u * R[2] + w * R[5], dt = -(c[5] * ex + c[6] * ey + c[7] * ez) / c[8];
        proj(B, c[2] + ex + dt * bA[0], c[3] + ey + dt * bA[1], c[4] + ez + dt * bA[2], q); Q[2 * i] = q[0]; Q[2 * i + 1] = q[1];
      }
      var score = function (sx, sy) { var s2 = 0, s3 = 0, dot = 0, j, v; for (j = 0; j < n; j++) { v = bil(vB, Q[2 * j] + sx, Q[2 * j + 1] + sy); if (v !== v) return -2; bb[j] = v; s2 += v; } s2 /= n; for (j = 0; j < n; j++) { v = bb[j] - s2; dot += v * a[j]; s3 += v * v; } return s3 > 1e-6 ? dot / Math.sqrt(sq * s3) : -2; };
      var best = -2, bx = 0, by = 0, sx, sy, v;
      for (sy = -S; sy <= S; sy += cs) for (sx = -S; sx <= S; sx += cs) { v = score(sx, sy); if (v > best) { best = v; bx = sx; by = sy; } }
      var x0 = bx, y0 = by;
      for (sy = y0 - cs + 1; sy < y0 + cs; sy++) for (sx = x0 - cs + 1; sx < x0 + cs; sx++) { v = score(sx, sy); if (v > best) { best = v; bx = sx; by = sy; } }
      if (best < P.nccMin || Math.abs(bx) >= S - 1 || Math.abs(by) >= S - 1) return;
      out.push({ kind: 'hair', i: c[9], a: [c[0], c[1]], b: [Q[2 * mid] + bx, Q[2 * mid + 1] + by] });
    });
    out.cand = cand.length; return out;
  }
  /* 되돌려 찾기 — 옆 사진에서 찾은 자리에서 정면으로 거꾸로 찾아 처음 자리로 돌아온 짝만 진짜로 봄(비슷한 컬끼리 우연히 맞은 짝 거름) */
  function cycleHair(A, B, vA, vB, sA, sB, iw, ih, iwB, ihB, E) {
    var H = hairPts(A, B, vA, vB, sA, sB, iw, ih, E), keep = [];
    if (H.length) hairPts(B, A, vB, vA, sB, sA, iwB, ihB, E, H.map(function (h) { return h.b; })).forEach(function (q) { var h = H[q.i]; if (Math.hypot(q.b[0] - h.a[0], q.b[1] - h.a[1]) <= P.cyclePx) keep.push(h); });
    keep.cand = H.cand; keep.raw = H.length; return keep;
  }
  function folds(pts) {   // 이웃한 점은 같은 묶음 — 자리(칸)로 나눔
    pts.forEach(function (q) { var i = Math.floor(q.a[0] / P.cellPx), j = Math.floor(q.a[1] / P.cellPx); q.fold = (((i + 2 * j) % P.folds) + P.folds) % P.folds; });
  }
  function judge(o, p) {
    var gH = 1 - p.hair / o.hair, gF = 1 - p.face / o.face, win = 0, n = 0;
    o.fold.forEach(function (f, i) { var g = p.fold[i]; if (!f || !g) return; ['h', 'f'].forEach(function (k) { if (f[k] === f[k] && g[k] === g[k]) { n++; if (g[k] < f[k]) win++; } }); });
    var big = Math.max(o.hair - p.hair, o.face - p.face) >= P.pxMin;   // 0.3px 미만 변화는 차이로 안 봄
    var tiny = Math.abs(o.hair - p.hair) < P.pxMin && Math.abs(o.face - p.face) < P.pxMin;
    var v = tiny ? 'same' : (big && Math.max(gH, gF) >= P.gainMin && Math.min(gH, gF) > -0.05 && win >= 0.7 * n) ? 'better'
          : (Math.min(gH, gF) <= -P.gainMin && Math.max(gH, gF) < 0.05) ? 'worse' : (Math.abs(gH) < P.gainMin && Math.abs(gF) < P.gainMin) ? 'same' : 'mixed';
    return { gH: gH, gF: gF, win: win, n: n, v: v };
  }
  P._evalPair = function (A, B, pts) { folds(pts); var o = evalModel(A, B, pts, 0), p = evalModel(A, B, pts, P.fov); return { ortho: o, persp: p, scan: P.fovs.map(function (f) { return f === P.fov ? p : evalModel(A, B, pts, f); }), judge: judge(o, p) }; };
  P._t = { proj: proj, ray: ray, rotD: rotD, mul: mul, withFov: withFov, hairPts: hairPts, camOf: camOf, cycleHair: cycleHair };

  var VT = { better: '원근 식이 더 잘 맞음', same: '차이 없음(10% 미만)', worse: '원근 식이 더 안 맞음', mixed: '얼굴·머리 결과가 엇갈림' };
  P.run = function () {
    var L = [TAG + ' v2 · ' + new Date().toLocaleString()], t0 = Date.now(), res = {}, why = null;
    var C = (typeof HAIR_CAM_FIT !== 'undefined') && HAIR_CAM_FIT.cams, E = null;
    try { E = getScalpEllipsoid(); } catch (e) {}
    if (!C || !C.front) why = '3D 카메라가 없습니다. 사진을 분석해 3D 머리까지 만든 뒤 다시 눌러 주세요.';
    else if (!rawOf('front')) why = '정면 원본 사진이 아직 준비되지 않았습니다. 잠시 뒤 다시 눌러 주세요.';
    else if (!E) why = '두피 타원체가 없습니다.';
    else if (C._lm.front !== (state.landmarks && state.landmarks.front)) why = '사진이 바뀌었습니다. 3D를 다시 만든 뒤 눌러 주세요.';
    if (why) { L.push('재지 못함: ' + why); return done(); }
    var cmU = 19; try { cmU = modelCmPerUnit() || 19; } catch (e) {}
    var A = camOf('front', C), vA = rawOf('front'), lA = lmPx('front'), mi = state.hairMasks.front;
    L.push('사진 얼굴까지 거리(MediaPipe 추정): ' + ['front', 'left', 'right'].map(function (n) { var q = state.landmarks && state.landmarks[n]; return n + ' ' + (q && isFinite(q.poseTzCm) && q.poseTzCm != null ? q.poseTzCm.toFixed(0) + 'cm' : '-'); }).join(' · '));
    var f1 = function (v) { return isFinite(v) ? v.toFixed(1) : '-'; }, pc = function (v) { return isFinite(v) ? (v >= 0 ? '-' : '+') + Math.abs(v * 100).toFixed(0) + '%' : '-'; };
    ['left', 'right'].forEach(function (n) {
      L.push('', '■ 정면 ↔ ' + (n === 'left' ? '왼쪽' : '오른쪽'));
      try {
        var B = camOf(n, C), vB = rawOf(n), lB = lmPx(n);
        if (!B) { L.push('  사진·카메라 없음 — 안 잼'); return; }
        if (C._lm[n] !== (state.landmarks && state.landmarks[n])) { L.push('  사진이 바뀜 — 3D를 다시 만든 뒤'); return; }
        var sA = getViewMaskSampler('front'), sB = getViewMaskSampler(n);
        var mB = state.hairMasks[n], H = sA && sB ? cycleHair(A, B, vA, vB, sA, sB, mi.w, mi.h, mB.w, mB.h, E) : [];
        var F = lA && lB && lA.length === lB.length ? lA.map(function (q, i) { return { kind: 'face', a: q, b: lB[i] }; }) : [];
        L.push('  점: 얼굴 ' + F.length + ' · 머리 ' + H.length + ' (비슷한 짝 ' + (H.raw || 0) + '개 중 되돌려 찾아도 같은 자리인 것 · 후보 ' + (H.cand || 0) + ')');
        var rk = Math.min(vA.ka * vA.k, vB.ka * vB.k); if (rk < P.rawMin) L.push('  ⚠ 원본이 분석 사진보다 작음(×' + rk.toFixed(2) + ') — 머릿결 비교가 어려움');
        var bad = F.length < 50 ? '얼굴 점 없음' : H.length < P.minHair ? '두 사진에서 확실히 같은 머리 점이 ' + P.minHair + '개보다 적음' : H.length < P.keepMin * H.raw ? '머리 짝이 거의 되돌아오지 않음(우연히 맞은 짝이 많음)' : '';
        if (bad) { L.push('  판정 못 함: ' + bad); return; }
        var r = P._evalPair(A, B, H.concat(F)), o = r.ortho, p = r.persp, j = r.judge; res[n] = r; r.nHair = H.length;
        L.push('  어긋남(px)          지금 식   원근 식   변화',
               '  머리              ' + f1(o.hair).padStart(8) + f1(p.hair).padStart(10) + pc(j.gH).padStart(8),
               '  얼굴              ' + f1(o.face).padStart(8) + f1(p.face).padStart(10) + pc(j.gF).padStart(8),
               '  얼굴로만 맞춘 뒤 머리' + f1(o.follow).padStart(6) + f1(p.follow).padStart(10) + pc(1 - p.follow / o.follow).padStart(8),
               '  묶음별로 원근이 나은 횟수 ' + j.win + '/' + j.n + ' → ' + VT[j.v],
               '  화각별(머리/얼굴 px · 정면 거리): ' + r.scan.map(function (q) { return q.fov + '° ' + f1(q.hair) + '/' + f1(q.face) + ' ' + (q.D[0] * cmU).toFixed(0) + 'cm'; }).join(' | '),
               '  맞추며 돌린 값(yaw/pitch/roll) 지금 ' + o.p.slice(0, 3).map(f1).join('/') + '° · 원근 ' + p.p.slice(0, 3).map(f1).join('/') + '°');
      } catch (e) { L.push('  오류: ' + (e && e.message)); try { console.error(TAG, e); } catch (x) {} }
    });
    var ks = Object.keys(res), vs = ks.map(function (k) { return res[k].judge.v; }), sum;
    if (!ks.length) sum = '판정 못 함 — 이 사진으로는 원근이 도움이 되는지 알 수 없습니다(도움이 안 된다는 뜻이 아님).';
    else if (vs.every(function (v) { return v === 'better'; })) sum = (ks.length < 2 ? '한쪽 사진만 재서 참고용: ' : '') + '원근 식이 더 잘 맞습니다. 다른 손님 사진에서도 같으면 2단계로 갈 근거가 됩니다.';
    else if (vs.every(function (v) { return v === 'same' || v === 'worse'; })) sum = '이 사진에서는 원근을 넣어도 나아지지 않습니다. 각도·마스크 쪽을 먼저 봐야 합니다.';
    else sum = '왼쪽·오른쪽 또는 얼굴·머리 결과가 엇갈려 이 사진만으로는 정할 수 없습니다.';
    L.push('', '▶ ' + sum);
    return done();
    function done() { L.push('(' + ((Date.now() - t0) / 1000).toFixed(1) + '초 · 앱 결과는 바꾸지 않음)'); P.last = res; P.text = L.join('\n'); try { console.log(P.text); } catch (e) {} return P.text; }
  };

  function show(txt) {
    var o = document.getElementById('perspProbeBox'); if (o) o.remove();
    o = document.createElement('div'); o.id = 'perspProbeBox';
    o.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;max-height:75vh;overflow:auto;z-index:100000;background:#fff;color:#111;border:1px solid #888;border-radius:10px;padding:12px;font:12px/1.5 monospace';
    var pre = document.createElement('pre'); pre.style.cssText = 'white-space:pre-wrap;margin:0 0 10px;font:inherit;user-select:text;-webkit-user-select:text'; pre.textContent = txt;
    var bt = function (t, fn) { var b = document.createElement('button'); b.textContent = t; b.style.cssText = 'font:14px sans-serif;padding:8px 14px;margin-right:8px;border:1px solid #888;border-radius:8px;background:#f3f3f3;color:#111'; b.onclick = fn; return b; };
    o.appendChild(pre);
    var cp = bt('복사', function () { try { navigator.clipboard.writeText(txt).then(function () { cp.textContent = '복사됨'; }, function () { cp.textContent = '직접 선택해 복사하세요'; }); } catch (e) { cp.textContent = '직접 선택해 복사하세요'; } });
    o.appendChild(cp); o.appendChild(bt('닫기', function () { o.remove(); })); document.body.appendChild(o);
  }
  P.show = function () { show(P.run()); };
  function button() {
    var b = document.createElement('button'); b.id = 'perspProbeBtn'; b.textContent = '원근 측정';
    b.style.cssText = 'position:fixed;left:10px;bottom:10px;z-index:99998;font:14px sans-serif;padding:10px 14px;border:0;border-radius:20px;background:#1f4e8c;color:#fff';
    b.onclick = function () { b.textContent = '재는 중…'; b.disabled = true; setTimeout(function () { try { P.show(); } catch (e) { show(TAG + ' 오류: ' + (e && e.message)); } b.textContent = '원근 측정'; b.disabled = false; }, 60); };
    document.body.appendChild(b);
  }
  try { if (/[?&]persp=1\b/.test(location.search)) { if (document.body) button(); else document.addEventListener('DOMContentLoaded', button); } } catch (e) {}
  return P;
})();
window.PERSP_PROBE = PERSP_PROBE;
