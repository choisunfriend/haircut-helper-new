/* ══════════════════════════════════════════════════════════════════
   [헤어 2차 맞춤] HAIR_CAM_FIT (2026-12-06)
   ─────────────────────────────────────────────────────────────────
   사용자: "얼굴 축회전·yaw 맞춤으로 1차 맞춤한 다음에, 헤어 특징으로 맞추면서 얼굴까지 따라오는 2차 추가 조정단계를 거치면
           동시에 조정되지 않을까? 헤어특징이 좀 더 미세한 조정이니까"
   디버그 1414 오프라인(정면 기준 · 옆 사진만 고침):
     · 큰 조각(원본 36px · 9×9칸)으로 정면 머리 점을 옆 사진에서 2D로 찾으면 45~49%가 NCC>0.7로 맞음
     · 시선선에 수직인 어긋남(깊이와 상관없는 순수 카메라 오차) — 머리 left 6.1 · right 22.0px / 얼굴 4.1 · 11.1px
       → 얼굴로 맞춘 카메라가 얼굴에선 맞지만 얼굴에서 먼 머리 위쪽에서 벌어짐(롤·위아래·배율이 조금씩 틀림)
     · 머리+얼굴을 <b>같이</b> 넣어 옆 카메라의 Δyaw·Δpitch·Δroll·배율·세로를 풀면
         left  Δroll −7.5° Δpitch +2.6° ×1.07 → 머리 6.1→4.9px · 얼굴 4.1→3.0px
         right Δroll +10.9° Δpitch +3.0° ×1.11 → 머리 22.0→6.7px · 얼굴 11.1→3.1px
       머리 깊이(정면 시선)는 left −3.8cm · right −3.5cm로 두 짝이 같은 답(맞추기 전엔 −3.2 · −2.1)
     · 머리만 넣으면 발산(배율 ×1.77 · 얼굴 35px) → 얼굴이 닻이어야 함. 위/아래 반으로 나눠 풀어도 같은 쪽 · 롤 차 3~4°
   그래서 순서: ① 얼굴(57 AXIS_YAW: 롤 세우기 + yaw) → ② 여기(머리 대응점 + 얼굴 랜드마크를 같이)
     · 시선선 방향 이동(=깊이 기준)은 안 풂 — 두 장으로는 관측 불가. 1차(얼굴·귀)가 정한 그대로
     · 회전은 각도 함수(getViewYaw/Pitch/RollDeg)에 얹음 → 얼굴 메쉬·헐·가닥이 모두 같은 카메라 = "얼굴까지 따라옴"
     · 배율·세로는 헤어 쪽 카메라(13c views)에만 · 얼굴 자(눈→턱)는 그대로
     · 넣는 조건: 머리 어긋남 20%↑ 줄고 · 얼굴 어긋남이 1px 넘게 나빠지지 않고 · 위/아래 반의 답이 롤 5°·피치 4° 안
   끄기 HAIR_CAM_FIT.on=false · 재기만 HAIR_CAM_FIT.apply=false · 지우기 HAIR_CAM_FIT.reset()
   ══════════════════════════════════════════════════════════════════ */
var HAIR_CAM_FIT = (function () {
  'use strict';
  var W = window, TAG = '[헤어 2차 맞춤]';
  var F = Object.assign({
    on: true, apply: true,
    ref: 'front', views: ['left', 'right'],
    gridPx: 4,           // 정면 머리 점 간격(분석 px) · 1414: 4px → 대응점 218·250 · 0.75s
    maxPts: 900,
    rr: 4, stepRaw: 4.5, // 9×9칸 · 칸 간격 원본 4.5px → 36px 조각
    search: 60, coarse: 6,
    nccMin: 0.7,
    prior: [3, 3, 3, 0.05, 10],   // Δyaw° Δpitch° Δroll° log배율 세로px — 1차 맞춤 근처
    huber: 4,
    faceOnly: true,   // 원본이 작으면 얼굴 점만으로 맞춤
    hairOnly: true,   // (2026-12-08) 좌·우 2차는 머리 무늬만으로 풂(얼굴은 1차 출발점 · 각도 함수로 따라옴) · 예전(머리+얼굴) false
    /* (2026-12-08b 미세조정) 사용자: "1차를 축 yaw로 해서 각도를 맞춘 다음에 얼굴을 맞춰. 그 다음에 미세한 부분(헤어가 더 미세하니까)조정"
       1151 남자: 5개(회전·배율·세로)를 다 풀어 right 배율 ×1.774 · 세로 +30.8px · 피치 +18.8° → 정수리 위 3.6% · 헐 접힘 27.4% · 두상 12° 기울어짐.
       그래서 머리 무늬 2차는 <b>회전만 · 각 축 ±maxDeg 안</b>에서만 넣음 · 배율·세로는 1차(얼굴) 그대로 · 얼굴이 나빠지면 안 넣음.
       예전(5개 다 풂) HAIR_CAM_FIT.fine=false */
    fine: true, maxDeg: 3, fineGain: 0.1,
    /* (2026-12-08c 시험) 사용자: "머리무늬 이동범위를 제한을 두지 말고 한번 해보자" — 회전 크기·얼굴·위/아래 반 조건을 다 풀고
       머리 어긋남이 10%↑ 줄면 넣음(배율·세로는 여전히 1차 그대로). 막혔을 조건은 로그에 같이 적음. 끄기 HAIR_CAM_FIT.test=false */
    /* (2026-12-08e 짝 묶기) 사용자: "아예 맞춤을 하지 않는쪽은 반대쪽과 안맞게 되잖아" — 1740 웨이브: left만 2차(피치 +34° · 세로 +115px) · right는
       점 모자라 1차 그대로 → 두 옆 카메라가 다른 기준에 서서 경계 깎기가 left 기준으로 머리 1184조각을 배경으로 지움.
       'lock' = 좌·우(F.views) 둘 다 넣을 때만 둘 다 넣음 · 한쪽이라도 안 들어가면 둘 다 1차 그대로. 예전(따로) HAIR_CAM_FIT.pair=false */
    pair: 'lock',
    test: true, testVert: true,   // (12-08d) 사용자: "배율말고 세로까지 풀면 어떨지" — 시험에서 세로도 풂(배율은 고정) · 세로 고정 HAIR_CAM_FIT.testVert=false
    gainMin: 0.2, faceWorse: 1, faceGain: 0.3, hairWorse: 0.5, halfRoll: 5, halfPitch: 4,
    /* (2026-12-31) 2차 = 69 HEAD_SHAPE(조각을 입체로 이은 두상 위에서 결 방향·음영). 켜져 있으면 위 test·pair·hairOnly·무늬 점은 안 씀. 예전 HAIR_CAM_FIT.combo=false */
    combo: true,
    delta: {}, last: {}
  }, W.HAIR_CAM_FIT || {});

  /* ── 작은 3×3 도구 ── */
  function mul(A, B) { var o = new Array(9); for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) o[3 * r + c] = A[3 * r] * B[c] + A[3 * r + 1] * B[3 + c] + A[3 * r + 2] * B[6 + c]; return o; }
  function rotD(dyaw, dpit, drol) {   // 카메라 쪽 작은 회전 Rz·Rx·Ry (도)
    var y = dyaw * Math.PI / 180, p = dpit * Math.PI / 180, r = drol * Math.PI / 180;
    var Ry = [Math.cos(y), 0, Math.sin(y), 0, 1, 0, -Math.sin(y), 0, Math.cos(y)];
    var Rx = [1, 0, 0, 0, Math.cos(p), -Math.sin(p), 0, Math.sin(p), Math.cos(p)];
    var Rz = [Math.cos(r), -Math.sin(r), 0, Math.sin(r), Math.cos(r), 0, 0, 0, 1];
    return mul(Rz, mul(Rx, Ry));
  }
  /* R → composeRotationZYX의 (yaw,pitch,roll) — 수치로 풂(관례를 몰라도 같은 함수로 되짚음) */
  function decompose(Rt, y0, p0, r0) {
    var x = [y0, p0, r0];
    for (var it = 0; it < 12; it++) {
      var R = composeRotationZYX(x[0], x[1], x[2]), e = []; for (var k = 0; k < 9; k++) e.push(R[k] - Rt[k]);
      var Jm = [];
      for (var j = 0; j < 3; j++) { var xx = x.slice(); xx[j] += 1e-5; var Rj = composeRotationZYX(xx[0], xx[1], xx[2]); var col = []; for (k = 0; k < 9; k++) col.push((Rj[k] - R[k]) / 1e-5); Jm.push(col); }
      var A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], g = [0, 0, 0];
      for (var a = 0; a < 3; a++) { for (var b = 0; b < 3; b++) for (k = 0; k < 9; k++) A[a][b] += Jm[a][k] * Jm[b][k]; for (k = 0; k < 9; k++) g[a] += Jm[a][k] * e[k]; A[a][a] += 1e-9; }
      var d = solve3(A, g); if (!d) break; x[0] -= d[0]; x[1] -= d[1]; x[2] -= d[2];
      if (Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) < 1e-9) break;
    }
    return x;
  }
  function solve3(A, b) { return solveN(A.map(function (r) { return r.slice(); }), b.slice()); }
  function solveN(A, b) {
    var n = b.length;
    for (var i = 0; i < n; i++) {
      var p = i; for (var r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      if (Math.abs(A[p][i]) < 1e-12) return null;
      var t = A[i]; A[i] = A[p]; A[p] = t; var tb = b[i]; b[i] = b[p]; b[p] = tb;
      for (r = i + 1; r < n; r++) { var f = A[r][i] / A[i][i]; for (var c = i; c < n; c++) A[r][c] -= f * A[i][c]; b[r] -= f * b[i]; }
    }
    var x = new Array(n); for (i = n - 1; i >= 0; i--) { var s = b[i]; for (var c2 = i + 1; c2 < n; c2++) s -= A[i][c2] * x[c2]; x[i] = s / A[i][i]; } return x;
  }

  /* ── 사진 픽셀(원본) ── */
  function rawOf(angle) { var v = (typeof RAW_STEREO !== 'undefined') ? RAW_STEREO.views[angle] : null; return v && v.g ? v : null; }
  function bil(v, ix, iy) {   // 분석 px → 원본
    var x = (v.ox + ix * v.ka) * v.k, y = (v.oy + iy * v.ka) * v.k;
    if (x < 0 || y < 0 || x >= v.w - 1 || y >= v.h - 1) return NaN;
    var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * v.w + x0, g = v.g;
    return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + v.w] * (1 - fx) + g[i + v.w + 1] * fx) * fy;
  }
  function lmPx(angle) {
    var L = state.landmarks && state.landmarks[angle], raw = L && L.rawLandmarks; if (!raw || !raw.length || !(L.imgW > 0)) return null;
    return raw.map(function (q) { return [q.x * L.imgW, q.y * L.imgH]; });
  }

  /* 카메라: { R(9), cx, crownY, s, sy } · 모델 → 분석 px */
  function proj(c, X, Y, Z, yTop, CY, o) { var wy = Y - CY, R = c.R; o[0] = (R[0] * X + R[1] * wy + R[2] * Z) / c.s + c.cx; o[1] = c.crownY + (yTop - ((R[3] * X + R[4] * wy + R[5] * Z) + CY)) / c.sy; }
  function ray(c, px, py, t, yTop, CY, o) {   // 분석 px + 시선 깊이 t → 모델
    var lx = (px - c.cx) * c.s, ly = yTop - CY - (py - c.crownY) * c.sy, R = c.R;
    o[0] = lx * R[0] + ly * R[3] + t * R[6]; o[1] = lx * R[1] + ly * R[4] + t * R[7] + CY; o[2] = lx * R[2] + ly * R[5] + t * R[8];
  }
  function camWith(c0, p) {   // p = [Δyaw, Δpitch, Δroll, log배율, 세로px]
    var k = Math.exp(p[3]); return { R: mul(rotD(p[0], p[1], p[2]), c0.R), cx: c0.cx, crownY: c0.crownY + p[4], s: c0.s * k, sy: c0.sy * k };
  }
  /* 시선선에 수직인 어긋남(분석 px) — 기준 사진 점 → 옆 사진 시선선 */
  function perpRes(A, B, src, dst, yTop, CY, out) {
    var a = [0, 0, 0], q0 = [0, 0], q1 = [0, 0];
    for (var i = 0; i < src.length; i++) {
      ray(A, src[i][0], src[i][1], -0.5, yTop, CY, a); proj(B, a[0], a[1], a[2], yTop, CY, q0);
      ray(A, src[i][0], src[i][1], 0.5, yTop, CY, a); proj(B, a[0], a[1], a[2], yTop, CY, q1);
      var dx = q1[0] - q0[0], dy = q1[1] - q0[1], L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
      var rx = dst[i][0] - q0[0], ry = dst[i][1] - q0[1]; out[i] = rx * dy - ry * dx;
    }
    return out;
  }
  function median(a) { var b = Array.prototype.slice.call(a).map(Math.abs).sort(function (x, y) { return x - y; }); return b.length ? b[b.length >> 1] : 0; }

  /* ── 머리 대응점: 정면 머리 점 → 옆 사진 2D 탐색(큰 조각, 접평면으로 옮겨 그림) ── */
  function matches(A, B, rawA, rawB, smpA, smpB, E, yTop, CY, opt) {
    var nMin = (opt && opt.nccMin) || F.nccMin, uq = (opt && opt.uniq) || 0, uniqDrop = 0;
    var out = { src: [], dst: [], y: [] }, rr = F.rr, n = (2 * rr + 1) * (2 * rr + 1);
    var stA = F.stepRaw / (rawA.ka * rawA.k), offs = [];
    for (var yy = -rr; yy <= rr; yy++) for (var xx = -rr; xx <= rr; xx++) offs.push([xx * stA, yy * stA]);
    var cand = [], a3 = [0, 0, 0], q = [0, 0];
    var bA = [A.R[6], A.R[7], A.R[8]], bB = [B.R[6], B.R[7], B.R[8]];
    for (var py = 0; py < A.ih; py += F.gridPx) for (var px = 0; px < A.iw; px += F.gridPx) {
      if (!(smpA.at(px, py) > 0)) continue;
      // 두피 타원 앞면 깊이(시작점만 — 탐색 ±search px가 덮음)
      var lx = (px - A.cx) * A.s, ly = yTop - CY - (py - A.crownY) * A.sy, R = A.R;
      var O = [lx * R[0] + ly * R[3], lx * R[1] + ly * R[4], lx * R[2] + ly * R[5]];
      var qa = bA[0] * bA[0] / (E.a * E.a) + bA[1] * bA[1] / (E.b * E.b) + bA[2] * bA[2] / (E.c * E.c);
      var qb = 2 * (O[0] * bA[0] / (E.a * E.a) + O[1] * bA[1] / (E.b * E.b) + O[2] * bA[2] / (E.c * E.c));
      var qc = O[0] * O[0] / (E.a * E.a) + O[1] * O[1] / (E.b * E.b) + O[2] * O[2] / (E.c * E.c) - 1, D = qb * qb - 4 * qa * qc;
      if (D < 0) continue;
      var t = (-qb + Math.sqrt(D)) / (2 * qa), X = O[0] + t * bA[0], Yw = O[1] + t * bA[1], Z = O[2] + t * bA[2];
      var nx = X / (E.a * E.a), ny = Yw / (E.b * E.b), nz = Z / (E.c * E.c), nl = Math.hypot(nx, ny, nz); nx /= nl; ny /= nl; nz /= nl;
      if (nx * bA[0] + ny * bA[1] + nz * bA[2] < 0.3 || nx * bB[0] + ny * bB[1] + nz * bB[2] < 0.3) continue;
      proj(B, X, Yw + CY, Z, yTop, CY, q); if (!(smpB.at(q[0], q[1]) > 0)) continue;
      cand.push([px, py, X, Yw, Z, nx, ny, nz, t]);
    }
    if (cand.length > F.maxPts) { var stp = cand.length / F.maxPts, c2 = []; for (var ci = 0; ci < F.maxPts; ci++) c2.push(cand[Math.floor(ci * stp)]); cand = c2; }
    var a = new Float32Array(n), b = new Float32Array(n), qB = new Float32Array(2 * n);
    cand.forEach(function (cd) {
      var px = cd[0], py = cd[1], nx = cd[5], ny = cd[6], nz = cd[7], nv = nx * bA[0] + ny * bA[1] + nz * bA[2], sum = 0, sq = 0, k;
      for (k = 0; k < n; k++) { var g = bil(rawA, px + offs[k][0], py + offs[k][1]); if (g !== g) return; a[k] = g; sum += g; }
      var mu = sum / n; for (k = 0; k < n; k++) { a[k] -= mu; sq += a[k] * a[k]; } if (sq < n * 4) return; var na = Math.sqrt(sq);
      for (k = 0; k < n; k++) {   // 조각 칸 → 접평면 3D → 옆 사진 px(지금 깊이 기준)
        var u = offs[k][0] * A.s, w = -offs[k][1] * A.sy, R = A.R;
        var ex = u * R[0] + w * R[3], ey = u * R[1] + w * R[4], ez = u * R[2] + w * R[5], dt = -(nx * ex + ny * ey + nz * ez) / nv;
        proj(B, cd[2] + ex + dt * bA[0], cd[3] + CY + ey + dt * bA[1], cd[4] + ez + dt * bA[2], yTop, CY, q); qB[2 * k] = q[0]; qB[2 * k + 1] = q[1];
      }
      var score = function (sx, sy) { var s2 = 0, s3 = 0, k2; for (k2 = 0; k2 < n; k2++) { var g2 = bil(rawB, qB[2 * k2] + sx, qB[2 * k2 + 1] + sy); if (g2 !== g2) return -2; b[k2] = g2; s2 += g2; } var m2 = s2 / n, dot = 0; for (k2 = 0; k2 < n; k2++) { var d2 = b[k2] - m2; dot += d2 * a[k2]; s3 += d2 * d2; } return s3 > 1e-6 ? dot / (na * Math.sqrt(s3)) : -2; };
      var best = -2, bx = 0, by = 0, S = F.search, cs = F.coarse, grid = uq ? [] : null;
      for (var sy0 = -S; sy0 <= S; sy0 += cs) for (var sx0 = -S; sx0 <= S; sx0 += cs) { var v = score(sx0, sy0); if (grid) grid.push([v, sx0, sy0]); if (v > best) { best = v; bx = sx0; by = sy0; } }
      if (grid) {   // 두 번째 봉우리(최고점에서 한 칸 넘게 떨어진 곳)와 차가 uq 넘어야 — 반복 무늬 거름
        var sec = -2; grid.forEach(function (g) { if ((Math.abs(g[1] - bx) > cs || Math.abs(g[2] - by) > cs) && g[0] > sec) sec = g[0]; });
        if (best - sec < uq) { uniqDrop++; return; }
      }
      var cx0 = bx, cy0 = by;
      for (var sy1 = cy0 - cs + 1; sy1 <= cy0 + cs - 1; sy1++) for (var sx1 = cx0 - cs + 1; sx1 <= cx0 + cs - 1; sx1++) { var v1 = score(sx1, sy1); if (v1 > best) { best = v1; bx = sx1; by = sy1; } }
      if (best < nMin || Math.abs(bx) >= S - 1 || Math.abs(by) >= S - 1) return;
      var mid = (n - 1) >> 1;
      out.src.push([px, py]); out.dst.push([qB[2 * mid] + bx, qB[2 * mid + 1] + by]); out.y.push(cd[3] + CY);
    });
    out.cand = cand.length; out.uniqDrop = uniqDrop;
    return out;
  }

  /* ── Δ 풀기(가우스-뉴턴 · 휴버 가중 · 1차 근처 사전) ── */
  function fit(A, B0, hair, face, yTop, CY, fixed) {   // fixed = [i…] 풀지 않을 칸(0으로 고정)
    var p = [0, 0, 0, 0, 0], nH = hair.src.length, nF = face ? face.src.length : 0, rH = new Float64Array(nH), rF = new Float64Array(nF);
    function res(pp) { var B = camWith(B0, pp); perpRes(A, B, hair.src, hair.dst, yTop, CY, rH); if (nF) perpRes(A, B, face.src, face.dst, yTop, CY, rF); var r = Array.prototype.slice.call(rH).concat(Array.prototype.slice.call(rF)); for (var k = 0; k < 5; k++) r.push(pp[k] / F.prior[k]); return r; }
    for (var it = 0; it < 15; it++) {
      var r0 = res(p), m = r0.length, w = r0.map(function (v, i) { return i >= m - 5 ? 1 : Math.min(1, F.huber / Math.max(1e-9, Math.abs(v))); });
      var Jc = [];
      for (var j = 0; j < 5; j++) { var pp = p.slice(), h = [0.05, 0.05, 0.05, 0.002, 0.2][j]; pp[j] += h; var rj = res(pp); Jc.push(rj.map(function (v, i) { return (v - r0[i]) / h; })); }
      var Ah = [], g = [];
      for (var a = 0; a < 5; a++) { Ah.push([0, 0, 0, 0, 0]); g.push(0); for (var b = 0; b < 5; b++) { var s = 0; for (var i = 0; i < m; i++) s += w[i] * Jc[a][i] * Jc[b][i]; Ah[a][b] = s; } var sg = 0; for (i = 0; i < m; i++) sg += w[i] * Jc[a][i] * r0[i]; g[a] = sg; }
      if (fixed) fixed.forEach(function (fj) { for (var q = 0; q < 5; q++) { Ah[fj][q] = 0; Ah[q][fj] = 0; } Ah[fj][fj] = 1; g[fj] = 0; });
      var d = solveN(Ah, g); if (!d) break;
      for (j = 0; j < 5; j++) p[j] -= d[j];
      if (Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]) < 0.01 && Math.abs(d[3]) < 1e-4) break;
    }
    return p;
  }


  /* ══ (2026-12-08f) 대응점 더하기 — 사용자: "점이 될만한 것들을 추가해야지 근본적으로는" ══════════════════════
     머리 무늬(NCC) 하나만으로는 옆 사진 각도가 크거나 무늬가 반복되면 점이 안 모임(1740 웨이브 right 35개 → 2차 못 함).
     같은 식(기준 사진 점 → 옆 사진 시선선 수직 어긋남)에 넣을 수 있는 2D 짝을 네 가지 더 모음:
       ① pose  — PoseLandmarker 머리 점(코·눈·입·귀) · 얼굴 감지가 실패해도 대개 나옴 · 둘 다 보임 ≥ poseVis
       ② crown — 머리 영역 꼭대기(정수리 꼭짓점) · yaw만 돌면 같은 3D 점 · 두 사진 피치가 작을 때만
       ③ part  — 가르마(60 PART_LINE 판정을 사진마다) · 두 사진 다 "살이 보이는 갈림"일 때만
       ④ clump — 컬 타래 조각 가운데(REGROW.clumpsFor) · 시선선 띠 안 후보가 하나뿐이고 폭이 비슷하고 서로 하나일 때만
       ⑤ ncc2  — 무늬 점이 모자랄 때 문턱을 낮춰 한 번 더(nccMin2) · 두 번째 봉우리와 차 ≥ uniqMargin 인 것만
     ①②는 점 수가 적어 무게(복제 수)를 줌 · 종류별 점 수·어긋남 전후·못 쓴 이유를 F.last[n].kinds / F.report()에 남김
     끄기 HAIR_CAM_FIT.extra = false · 종류별 .use = { pose, crown, part, clump, ncc2 } */
  F.extra = F.extra !== false;
  F.use = Object.assign({ pose: true, crown: true, part: true, clump: true, ncc2: true }, F.use || {});
  F.poseVis = 0.6; F.poseW = 6; F.crownW = 8; F.partW = 6; F.crownMaxPitch = 12;
  F.clumpBandPx = 24; F.clumpWidRatio = 1.6; F.clumpMinArea = 30; F.nccMin2 = 0.6; F.uniqMargin = 0.08;
  F.minTotal = 60; F.minAnchor = 4;

  /* ① 포즈 점 — 사진(키우기 전 원본)마다 한 번 재서 사진과 묶어 둠. refine은 동기라 미리 재 둠(prefetch) */
  var POSE_HEAD = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];   // 코·눈 6·귀 2·입 2 (어깨는 머리와 따로 돌아서 뺌)
  F.pose = {};
  function poseShot(angle) { try { return (typeof _sidePoseShot === 'function') ? _sidePoseShot(angle) : (state.shots && state.shots[angle]); } catch (e) { return state.shots && state.shots[angle]; } }
  F.prefetchPose = async function (angles) {
    angles = angles || ['front', 'left', 'right', 'back'];
    try {
      if (typeof ensurePoseLandmarker !== 'function') { F.pose._why = '포즈 모델 함수 없음'; return; }
      await ensurePoseLandmarker();
      if (typeof poseLandmarkerState === 'undefined' || poseLandmarkerState !== 'ready' || !posePoseLandmarker) { F.pose._why = '포즈 모델 준비 안 됨'; return; }
      for (var i = 0; i < angles.length; i++) {
        var a = angles[i], shot = poseShot(a); if (!shot) continue;
        if (F.pose[a] && F.pose[a].shot === shot) continue;
        var img = await new Promise(function (res) { var im = new Image(); im.onload = function () { res(im); }; im.onerror = function () { res(null); }; im.src = shot; });
        if (!img) { F.pose[a] = { shot: shot, why: '사진 못 읽음' }; continue; }
        var r = null; try { r = posePoseLandmarker.detect(img); } catch (e) { r = null; }
        var lm = r && r.landmarks && r.landmarks[0];
        F.pose[a] = lm ? { shot: shot, W: img.naturalWidth, H: img.naturalHeight, lm: lm.map(function (q) { return { x: q.x, y: q.y, v: typeof q.visibility === 'number' ? q.visibility : 1 }; }) }
                       : { shot: shot, why: '사람을 못 찾음' };
      }
    } catch (e) { F.pose._why = '포즈 재기 실패: ' + (e && e.message); FALLBACK.err('59 포즈 점 재기', e); }
  };
  // 옆 사진 각도 재기(01 SIDE_POSE_YAW.measure)가 돌 때 네 장 모두 같이 재 둠 — 2차 맞춤 전에 준비되게
  try {
    if (typeof SIDE_POSE_YAW !== 'undefined' && SIDE_POSE_YAW.measure && !SIDE_POSE_YAW.measure._hcf) {
      var _m = SIDE_POSE_YAW.measure;
      SIDE_POSE_YAW.measure = function () { var r = _m.apply(this, arguments); try { F.prefetchPose(); } catch (e) { /* 무시 */ } return r; };
      SIDE_POSE_YAW.measure._hcf = true;
    }
  } catch (e) { /* 무시 */ }
  function posePx(angle) {   // → { pts: [[ix,iy] | null ×11], why }
    var P = F.pose[angle];
    if (!P || P.shot !== poseShot(angle)) return { why: P && P.why ? P.why : '아직 안 잼(다음 3D부터)' };
    if (!P.lm) return { why: P.why || '없음' };
    var rv = rawOf(angle); if (!rv) return { why: '원본 좌표 틀 없음' };
    return { pts: POSE_HEAD.map(function (i) {
      var q = P.lm[i]; if (!q || q.v < F.poseVis) return null;
      return [(q.x * P.W - rv.ox) / rv.ka, (q.y * P.H - rv.oy) / rv.ka];   // 원본 px = ox + 분석 px × ka
    }) };
  }
  function pairPose(a, b, K) {
    var A = posePx(a), B = posePx(b);
    if (!A.pts || !B.pts) { K.why.push('pose: ' + (!A.pts ? a + ' ' + A.why : b + ' ' + B.why)); return; }
    var m = 0;
    for (var i = 0; i < A.pts.length; i++) if (A.pts[i] && B.pts[i]) { K.add('pose', A.pts[i], B.pts[i], F.poseW); m++; }
    if (!m) K.why.push('pose: 두 사진에서 같이 보이는 머리 점 없음(보임 ≥ ' + F.poseVis + ')');
  }

  /* ② 정수리 꼭짓점 — 머리 영역 가장 위 두 줄의 가운데 */
  function crownPx(smp, iw, ih) {
    var step = 2, top = -1, xs = [];
    for (var y = 0; y < ih && top < 0; y += step) for (var x = 0; x < iw; x += step) if (smp.at(x, y) > 0) { top = y; break; }
    if (top < 0) return null;
    for (var yy = top; yy <= top + 2 * step; yy += step) for (var xx = 0; xx < iw; xx += step) if (smp.at(xx, yy) > 0) xs.push(xx);
    xs.sort(function (p, q) { return p - q; });
    return [xs[xs.length >> 1], top];
  }
  function pitchOf(c) { return Math.asin(Math.max(-1, Math.min(1, -c.R[7]))) * 180 / Math.PI; }
  function pairCrown(A, B, smpA, smpB, iwB, ihB, K) {
    if (Math.abs(pitchOf(A)) > F.crownMaxPitch || Math.abs(pitchOf(B)) > F.crownMaxPitch) { K.why.push('crown: 카메라 숙임이 ±' + F.crownMaxPitch + '° 넘음(꼭짓점이 같은 3D 점이 아님)'); return; }
    var a = crownPx(smpA, A.iw, A.ih), b = crownPx(smpB, iwB, ihB);
    if (!a || !b) { K.why.push('crown: 머리 영역 꼭대기 없음'); return; }
    K.add('crown', a, b, F.crownW);
  }

  /* ③ 가르마 — 60 PART_LINE.detect를 사진마다 그 사진 결·밝기로 */
  function partPx(angle, cam) {
    if (typeof PART_LINE === 'undefined' || !PART_LINE.detect) return { why: '가르마 모듈 없음' };
    var mi = state.hairMasks && state.hairMasks[angle], ori = mi && mi.orientation, rv = rawOf(angle);
    if (!ori || !rv) return { why: (!ori ? '결 없음' : '원본 없음') };
    var keep = PART_LINE._io;
    PART_LINE._io = {
      dir: function (ix, iy) { var mw = mi.maskW || mi.w, mh = mi.maskH || mi.h, sm = sampleOrientation(ori, ix * mw / mi.w, mw, iy * mh / mi.h); if (!sm || !isFinite(sm.angle) || !isFinite(sm.coherence)) return null; return [-sm.angle * 180 / Math.PI, sm.coherence]; },
      gray: function (ix, iy) { return bil(rv, ix, iy); }
    };
    try {
      var d = PART_LINE.detect({ iw: cam.iw, ih: cam.ih, smp: cam.smp, s: cam.s }, 0, 0);
      if (!d || !d.ok) return { why: (d && d.why) || '못 찾음' };
      var top = -1; for (var y = 0; y < cam.ih; y += 2) if (cam.smp.at(d.xpx, y) > 0) { top = y; break; }
      return top < 0 ? { why: '가르마 열에 머리 없음' } : { pt: [d.xpx, top + 6] };
    } catch (e) { return { why: '판정 오류 ' + (e && e.message) }; }
    finally { PART_LINE._io = keep; }
  }
  function pairPart(a, b, A, B, smpA, smpB, iwB, ihB, K) {
    var pa = partPx(a, { iw: A.iw, ih: A.ih, smp: smpA, s: A.s }), pb = partPx(b, { iw: iwB, ih: ihB, smp: smpB, s: B.s });
    if (!pa.pt || !pb.pt) { K.why.push('part: ' + (!pa.pt ? a + ' ' + pa.why : b + ' ' + pb.why)); return; }
    K.add('part', pa.pt, pb.pt, F.partW);
  }

  /* ④ 컬 타래 조각 가운데 */
  function clumpCenters(angle) {
    var cl = null; try { cl = (typeof REGROW !== 'undefined' && REGROW.clumpsFor) ? REGROW.clumpsFor(angle) : null; } catch (e) { cl = null; }
    var mi = state.hairMasks && state.hairMasks[angle];
    if (!cl || !cl.lab || !mi) return { why: '타래 조각 없음(곧은 머리이거나 아직 안 읽음)' };
    var kx = cl.W / (mi.w || cl.W), ky = cl.H / (mi.h || cl.H), S = {}, i, lb;
    for (var y = 0; y < cl.H; y++) for (var x = 0; x < cl.W; x++) { lb = cl.lab[y * cl.W + x]; if (lb > 0) { var s = S[lb] || (S[lb] = [0, 0, 0]); s[0] += x; s[1] += y; s[2]++; } }
    var out = []; for (i in S) { var t = S[i]; if (t[2] < F.clumpMinArea) continue; out.push({ x: (t[0] / t[2] + 0.5) / kx, y: (t[1] / t[2] + 0.5) / ky, w: (cl.wid && cl.wid[i]) || Math.sqrt(t[2]) }); }
    return { list: out };
  }
  function epi(A, B, p, yTop, CY) {   // 기준 점 → 옆 사진 시선선(점 + 단위 방향)
    var a3 = [0, 0, 0], q0 = [0, 0], q1 = [0, 0];
    ray(A, p[0], p[1], -0.6, yTop, CY, a3); proj(B, a3[0], a3[1], a3[2], yTop, CY, q0);
    ray(A, p[0], p[1], 0.6, yTop, CY, a3); proj(B, a3[0], a3[1], a3[2], yTop, CY, q1);
    var dx = q1[0] - q0[0], dy = q1[1] - q0[1], L = Math.hypot(dx, dy) || 1;
    return { x: q0[0], y: q0[1], dx: dx / L, dy: dy / L, L: L };
  }
  function inBand(e, q) { var rx = q[0] - e.x, ry = q[1] - e.y, t = rx * e.dx + ry * e.dy; return t >= -F.clumpBandPx && t <= e.L + F.clumpBandPx && Math.abs(rx * e.dy - ry * e.dx) <= F.clumpBandPx; }
  function pairClump(a, b, A, B0, yTop, CY, K) {
    var CA = clumpCenters(a), CB = clumpCenters(b);
    if (!CA.list || !CB.list) { K.why.push('clump: ' + (!CA.list ? a + ' ' + CA.why : b + ' ' + CB.why)); return; }
    var m = 0, multi = 0, none = 0, wid = 0;
    CA.list.forEach(function (ca) {
      var e = epi(A, B0, [ca.x, ca.y], yTop, CY), hit = CB.list.filter(function (cb) { return inBand(e, [cb.x, cb.y]); });
      if (!hit.length) { none++; return; }
      if (hit.length > 1) { multi++; return; }
      var cb = hit[0], r = Math.max(ca.w, cb.w) / Math.max(1e-6, Math.min(ca.w, cb.w));
      if (r > F.clumpWidRatio) { wid++; return; }
      // 서로 하나 — 옆 사진 조각에서 거꾸로 봐도 이 조각 하나만
      var back = CA.list.filter(function (c2) { var e2 = epi(A, B0, [c2.x, c2.y], yTop, CY); return inBand(e2, [cb.x, cb.y]); });
      if (back.length !== 1) { multi++; return; }
      K.add('clump', [ca.x, ca.y], [cb.x, cb.y], 1); m++;
    });
    if (!m) K.why.push('clump: 조각 ' + CA.list.length + '/' + CB.list.length + '개 중 짝 0 (띠 안 없음 ' + none + ' · 여럿 ' + multi + ' · 폭 다름 ' + wid + ')');
    else K.note.push('clump 조각 ' + CA.list.length + '/' + CB.list.length + ' → 짝 ' + m + ' (여럿 ' + multi + ' · 없음 ' + none + ' · 폭 ' + wid + ')');
  }

  /* 종류별 모음 — hair(무늬)와 같은 { src, dst, y } 꼴로 합침 · 무게 = 복제 수 */
  function Kinds() {
    var K = { src: [], dst: [], kind: [], n: {}, why: [], note: [] };
    K.add = function (kind, s, d, w) {
      if (!s || !d || !isFinite(s[0] + s[1] + d[0] + d[1])) return;
      for (var i = 0; i < (w || 1); i++) { K.src.push(s); K.dst.push(d); K.kind.push(kind); }
      K.n[kind] = (K.n[kind] || 0) + 1;
    };
    return K;
  }
  // 종류별 어긋남(중앙값 px) — 맞추기 전·후
  function perKind(A, B, K, yTop, CY) {
    var out = {}, r = new Float64Array(K.src.length); if (!K.src.length) return out;
    perpRes(A, B, K.src, K.dst, yTop, CY, r);
    var by = {}; K.kind.forEach(function (k, i) { (by[k] = by[k] || []).push(r[i]); });
    Object.keys(by).forEach(function (k) { out[k] = median(by[k]); });
    return out;
  }
  F.report = function () {
    var L = [];
    Object.keys(F.last || {}).forEach(function (n) {
      var r = F.last[n], k = r && r.kinds; if (!k) { L.push(n + ': 대응점 기록 없음'); return; }
      L.push(n + ': 무늬 ' + (r.n || 0) + (k.ncc2 ? ' (+ 낮춘 문턱 ' + k.ncc2 + ')' : '') + ' · ' + ['pose', 'crown', 'part', 'clump'].map(function (q) { return q + ' ' + (k.n[q] || 0); }).join(' · ')
        + (k.before ? ' | 어긋남 전→후 ' + Object.keys(k.before).map(function (q) { return q + ' ' + k.before[q].toFixed(1) + '→' + (k.after && k.after[q] != null ? k.after[q].toFixed(1) : '-'); }).join(' · ') : '')
        + (k.why.length ? '\n    못 쓴 것: ' + k.why.join(' / ') : '') + (k.note.length ? '\n    ' + k.note.join(' / ') : '')
        + (k.err ? '\n    ⚠ 오류: ' + k.err.join(' / ') : ''));
    });
    return L;
  };

  /* 13c에서 views를 다 만든 직후 부름 — views[n] = { maskInf, cx, crownY, s, sy, pose, Rb, cos2, sin2, ... } */
  function snapCams(views, yTop, CY) {
    F.cams = { yTop: yTop, CY: CY, refined: false, _lm: {} };
    ['front', 'left', 'right', 'back'].forEach(function (k) { F.cams._lm[k] = state.landmarks && state.landmarks[k]; });
    Object.keys(views).forEach(function (k) { var V = views[k]; if (V && V.Rb) F.cams[k] = { R: V.Rb.slice ? V.Rb.slice() : V.Rb, cx: V.cx, crownY: V.crownY, s: V.s, sy: V.sy }; });
  }
  F.refine = function (views, yTop, CY, E) {
    F.last = {}; F._shape = null; if (typeof HEAD_SHAPE !== 'undefined') HEAD_SHAPE.exclude = []; F.checkShots();
    if (F.extra && F.use.pose) { try { F.prefetchPose(); } catch (e) { /* 무시 */ } }   // 다음 3D 대비(지금 것은 이미 재 둔 것을 씀)
    snapCams(views, yTop, CY);   // 1차 카메라 — 2차가 중간에 그만둬도 얼굴 삼각측량은 이 카메라로(예전 손님 카메라가 남지 않게 매번 새로)
    if (!F.on || typeof composeRotationZYX !== 'function') { FALLBACK.hit('카메라', '2차 맞춤 꺼짐', 'HAIR_CAM_FIT.on=false 또는 회전 함수 없음 → 얼굴 측면보정(삼각측량)도 못 함'); return; }
    var A0 = views[F.ref]; if (!A0 || !A0.Rb) return;
    var rawA = rawOf(F.ref), smpA = (typeof getViewMaskSampler === 'function') ? getViewMaskSampler(F.ref) : null, refN = F.ref;
    if (!rawA || !smpA) { FALLBACK.hit('카메라', '2차 맞춤 안 함', !rawA ? '원본 사진이 아직 없음(RAW_STEREO)' : '정면 머리 영역 없음'); console.log(TAG + ' 안 함 — ' + (!rawA ? '원본 사진이 아직 없음(RAW_STEREO)' : '정면 머리 영역 없음')); return; }
    var A = { R: A0.Rb, cx: A0.cx, crownY: A0.crownY, s: A0.s, sy: A0.sy, iw: A0.maskInf.w, ih: A0.maskInf.h };
    var lA = lmPx(F.ref), rows = [], t0 = performance.now();
    /* (2026-12-06f) 360 세트 — 옆(left·right)은 정면 기준 그대로, 나머지 사진(v45·vm135·back …)은 이미 맞춘 사진 중
       각도가 가장 가까운 이웃을 기준으로 한 쌍씩 맞춤(정면에서 바깥쪽으로 차례로). 얼굴 점이 없는 쌍은 머리 무늬만(점 ≥ chainMinPts).
       끄기 HAIR_CAM_FIT.chain360 = false */
    var yawOf = function (k) { var V = views[k]; return V && V.pose ? V.pose.yaw * 180 / Math.PI : 0; };
    var angD = function (x, y) { var d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };
    var done = [F.ref], plan = F.views.map(function (n) { return [F.ref, n]; }), chainRef = {};
    var has360 = Object.keys(views).some(function (k) { return /^v(m)?\d+$/.test(k); });
    var extra = (F.chain360 !== false && has360) ? Object.keys(views).filter(function (k) { return k !== F.ref && F.views.indexOf(k) < 0 && views[k] && views[k].Rb && !/-mirror$/.test(k); })
      .sort(function (x, y) { return angD(yawOf(x), 0) - angD(yawOf(y), 0); }) : [];
    var runOne = function (pair) {
      var r = pair[0], n = pair[1];
      if (r !== refN) { var R0 = views[r]; rawA = rawOf(r); smpA = getViewMaskSampler(r); refN = r; lA = lmPx(r);
        if (!R0 || !rawA || !smpA) { FALLBACK.hit('카메라', n + ' 360 쌍 맞춤 안 함', '기준 ' + r + ' 원본·머리 영역 없음'); rows.push('  ' + n + ' ← ' + r + ': 기준 사진 원본 없음'); return; }
        A = { R: R0.Rb, cx: R0.cx, crownY: R0.crownY, s: R0.s, sy: R0.sy, iw: R0.maskInf.w, ih: R0.maskInf.h }; }
      fitView(n);
    };
    var pending = {}, inPlan = true;
    plan.forEach(function (pr) { runOne(pr); if (F.last[pr[1]]) done.push(pr[1]); });
    inPlan = false;
    resolvePair();
    if (done.indexOf('left') < 0) done.push('left'); if (done.indexOf('right') < 0) done.push('right');
    done = done.filter(function (k) { return views[k] && views[k].Rb; });
    extra.forEach(function (n) {
      var best = null, bd = 1e9; done.forEach(function (k) { var d = angD(yawOf(k), yawOf(n)); if (d < bd) { bd = d; best = k; } });
      if (!best) return;
      if (bd > (F.chainMaxDeg || 75)) { FALLBACK.hit('카메라', n + ' 360 쌍 맞춤 안 함', '가장 가까운 맞춘 사진 ' + best + '와 ' + Math.round(bd) + '° 떨어짐'); rows.push('  ' + n + ': 이웃 ' + best + ' ' + Math.round(bd) + '° — 멀어 안 함'); return; }
      rows.push('  ' + n + ' ← 기준 ' + best + ' (' + Math.round(bd) + '° 차)'); runOne([best, n]); done.push(n); chainRef[n] = best;
    });
    /* (2026-12-08 8장) 마지막 8장 전체맞춤 — 사용자: "순차적으로 8장에 적용하면서 최종 8장 전체맞춤"
       ① 고리 닫기: 순차 맞춤은 정면에서 바깥으로 한 쪽 이웃만 봄 → 뒤쪽(±135°·후면)에 오차가 쌓임.
          정면 말고 모든 사진을 <b>순차 때 안 쓴 다른 쪽 이웃</b>과 한 번 더 맞춤(같은 넣는 조건 · 회전만). 양쪽 이웃에 다 맞아야 남음.
       ② 전체 확인: 8장 카메라로 13b 사진끼리 맞추기(p2p) — 기준 4장 + 추가 사진 하나씩, 모든 사진의 머리 영역이 설명되는 비율.
          p2pMin(90%) 아래인 추가 사진은 views에서 빼서 가닥·헐·형태 계산에 안 넣음(기준 4장은 빼지 않고 ⚠만 — 13b gateBase와 같은 이유).
       끄기 HAIR_CAM_FIT.global8=false · 빼기만 끄기 .global8Drop=false */
    if (F.global8 !== false && extra.length) {
      rows.push('  ── 8장 전체맞춤 ①고리 닫기(다른 쪽 이웃과 한 번 더)');
      done.slice().filter(function (k) { return k !== F.ref; }).sort(function (x, y) { return angD(yawOf(x), 0) - angD(yawOf(y), 0); }).forEach(function (n) {
        var r0 = chainRef[n] || F.ref, best = null, bd = 1e9;
        done.forEach(function (k) { if (k === n || k === r0) return; var d = angD(yawOf(k), yawOf(n)); if (d < bd) { bd = d; best = k; } });
        if (!best || bd > (F.chainMaxDeg || 75)) { rows.push('  ' + n + ': 다른 쪽 이웃 없음(' + (best ? best + ' ' + Math.round(bd) + '°' : '-') + ')'); return; }
        var was = F.last[n]; rows.push('  ' + n + ' ← 다른 쪽 ' + best + ' (' + Math.round(bd) + '° 차 · 순차 기준 ' + r0 + ')');
        runOne([best, n]); F.loop = F.loop || {}; F.loop[n] = F.last[n]; if (was) F.last[n] = was;
      });
      try {
        var V3 = (typeof VIEWS360 !== 'undefined') ? VIEWS360 : null;
        if (V3 && V3._p2pCheck) {
          var baseL = ['front', 'left', 'right', 'back'].filter(function (k) { return views[k] && views[k].pose; }).map(function (k) { return { name: k, cal: views[k] }; });
          var exL = Object.keys(views).filter(function (k) { return /^vm?\d+$/.test(k) && views[k].pose; }).map(function (k) { return { name: k, cal: views[k] }; });
          var P2 = exL.length ? V3._p2pCheck(baseL, exL, yTop, CY) : null, minQ = V3.p2pMin || 0.9; F.global = P2;
          if (P2) {
            rows.push('  ── 8장 전체맞춤 ②사진끼리 확인(기준 + 추가 하나씩 · 넣는 기준 ' + Math.round(minQ * 100) + '%): ' + exL.map(function (e) { var q = P2.extra[e.name]; return e.name + ' ' + (q ? Math.round(q.mean * 100) + '%' : '-'); }).join(' · ')
              + ' | 기준 사진 최저 ' + Object.keys(P2.base || {}).map(function (a) { var q = P2.base[a]; return a + ' ' + Math.round(q.min * 100) + '%'; }).join(' · '));
            exL.forEach(function (e) {
              var q = P2.extra[e.name]; if (!q || q.mean >= minQ || F.global8Drop === false) return;
              V3.global8Drop[e.name] = Math.round(q.mean * 100) + '%'; delete views[e.name];
              FALLBACK.hit('카메라', e.name + ' 8장 전체맞춤에서 뺌', '사진끼리 설명 ' + Math.round(q.mean * 100) + '% < ' + Math.round(minQ * 100) + '% → 가닥·헐·형태 계산에 안 넣음');
              rows.push('  ' + e.name + ': <b>뺌</b>(사진끼리 ' + Math.round(q.mean * 100) + '%) — 다음 3D부터 가닥 뜨기에서도 빠짐');
            });
          }
        }
      } catch (eG) { FALLBACK.err('59 8장 전체맞춤 확인', eG); }
    }
    function fitView(n) {
      var V = views[n]; if (!V || !V.Rb) return;
      var rawB = rawOf(n), smpB = getViewMaskSampler(n), lB = lmPx(n);
      if (!rawB || !smpB) { FALLBACK.hit('카메라', n + ' 2차 맞춤 안 함', '원본·머리 영역 없음'); rows.push('  ' + n + ': 원본·머리 영역 없음'); return; }
      var B0 = { R: V.Rb, cx: V.cx, crownY: V.crownY, s: V.s, sy: V.sy };
      var face = (lA && lB && lA.length === lB.length) ? { src: lA, dst: lB } : null;
      /* (2026-12-06d) 원본이 작으면(생성 사진) 머리 무늬는 빼고 얼굴 점만으로 — 사용자: 단발(1831) "코라인이 좀 납작하게"
         1831: 시선선 세로 어긋남 front→left 27px · right 18px(≈1.8cm) → 측면보정이 코끝 대신 코 아래 높이를 읽어 −0.096(−1.8cm). 얼굴 점 삼각측량으로는 코-눈꼬리 4.9cm(MediaPipe 4.6)라 yaw는 맞음 */
      var small = rawB.ka * rawB.k < 0.75 || rawA.ka * rawA.k < 0.75;
      var hair = (small || useCombo()) ? { src: [], dst: [], y: [], cand: 0 } : matches(A, B0, rawA, rawB, smpA, smpB, E, yTop, CY);
      var rec = { n: hair.src.length, cand: hair.cand, faceOnly: small };
      /* (2026-12-31) 머리 결 2차는 확대 배율이 아니라 <b>원본에 찍힌 머리 크기</b>로 판단 — 머리를 키워 분석한 사진(원본 머리 폭 240px 등)에서도 돎 */
      if (useCombo() && hsOpen() && Math.min(F._hsU / B0.s * rawB.ka * rawB.k, F._hsU / A.s * rawA.ka * rawA.k) >= HEAD_SHAPE.minRawPx) { fitCombo(n, V, B0, rawB, smpB, face, rec); return; }
      if (small && face && F.faceOnly) {
        var pF = fit(A, B0, hair, face, yTop, CY), B1f = camWith(B0, pF);
        var f0s = median(perpRes(A, B0, face.src, face.dst, yTop, CY, new Float64Array(face.src.length))), f1s = median(perpRes(A, B1f, face.src, face.dst, yTop, CY, new Float64Array(face.src.length)));
        var okF = f1s <= f0s * (1 - F.faceGain) && f0s > 3;
        Object.assign(rec, { p: pF, f0: f0s, f1: f1s, used: okF && F.apply }); F.last[n] = rec;
        rows.push('  ' + n + ': 원본이 작음(×' + (rawB.ka * rawB.k).toFixed(2) + ') — <b>얼굴 점만</b> · Δyaw ' + pF[0].toFixed(1) + '° Δpitch ' + pF[1].toFixed(1) + '° Δroll ' + pF[2].toFixed(1) + '° 배율 ×' + Math.exp(pF[3]).toFixed(3) + ' 세로 ' + pF[4].toFixed(1) + 'px · 얼굴 어긋남 ' + f0s.toFixed(1) + '→' + f1s.toFixed(1) + 'px → ' + (okF && F.apply ? '<b>적용</b>' : '안 넣음(덜 줄음)'));
        if (okF && F.apply) commit(n, V, pF);
        return;
      }
      if (small) { FALLBACK.hit('카메라', n + ' 무늬 맞춤 안 함', '원본이 분석 사진보다 작음(생성·저해상) — 얼굴 점만으로 맞춤도 못 함'); rows.push('  ' + n + ': 원본이 분석 사진보다 작음(×' + (rawB.ka * rawB.k).toFixed(2) + ') — 무늬 맞춤 안 함(생성·저해상 사진)'); return; }
      if (useCombo()) { fitCombo(n, V, B0, rawB, smpB, face, rec); return; }
      /* (12-08f) 대응점 더하기 — 무늬가 모자라면 문턱 낮춰 한 번 더(유일한 봉우리만) + 포즈·정수리·가르마·타래 */
      var K = Kinds(), nHair1 = hair.src.length; K.err = [];
      if (F.extra) {
        var tryK = function (nm, fn) { if (!F.use[nm]) return; try { fn(); } catch (e) { K.err.push(nm + ' ' + (e && e.message)); FALLBACK.err('59 대응점 ' + nm + ' (' + n + ')', e); } };
        tryK('ncc2', function () {
          if (hair.src.length >= F.minTotal) return;
          var h2 = matches(A, B0, rawA, rawB, smpA, smpB, E, yTop, CY, { nccMin: F.nccMin2, uniq: F.uniqMargin });
          if (h2.src.length > hair.src.length) { K.ncc2 = h2.src.length - hair.src.length; K.note.push('ncc2 문턱 ' + F.nccMin2 + ' → 무늬 ' + nHair1 + '→' + h2.src.length + ' (반복 무늬로 버림 ' + h2.uniqDrop + ')'); hair = h2; }
          else K.why.push('ncc2: 문턱 낮춰도 안 늘음(' + h2.src.length + ' · 반복 무늬로 버림 ' + h2.uniqDrop + ')');
        });
        var iwB = V.maskInf ? V.maskInf.w : A.iw, ihB = V.maskInf ? V.maskInf.h : A.ih;
        tryK('pose', function () { pairPose(refN, n, K); });
        tryK('crown', function () { pairCrown(A, B0, smpA, smpB, iwB, ihB, K); });
        tryK('part', function () { pairPart(refN, n, A, B0, smpA, smpB, iwB, ihB, K); });
        tryK('clump', function () { pairClump(refN, n, A, B0, yTop, CY, K); });
      }
      var a3y = [0, 0, 0], yOf = function (pt) { ray(A, pt[0], pt[1], 0, yTop, CY, a3y); return a3y[1]; };
      var nExtra = Object.keys(K.n).reduce(function (t, k) { return t + K.n[k]; }, 0), nAnchor = (K.n.pose || 0) + (K.n.crown || 0) + (K.n.part || 0);
      var total = hair.src.length + nExtra, anchorOk = !!face || nAnchor >= F.minAnchor;
      rec.n = hair.src.length; rec.cand = hair.cand;
      rec.kinds = { n: K.n, why: K.why, note: K.note, err: K.err, ncc2: K.ncc2 || 0, hair1: nHair1 };
      if (K.src.length) hair = { src: hair.src.concat(K.src), dst: hair.dst.concat(K.dst), y: hair.y.concat(K.src.map(yOf)), cand: hair.cand };
      var kindTxt = ' [무늬 ' + rec.n + (K.ncc2 ? '(+' + K.ncc2 + ' 낮춘 문턱)' : '') + ' · ' + ['pose', 'crown', 'part', 'clump'].map(function (q) { return q + ' ' + (K.n[q] || 0); }).join(' · ') + ']';
      if (total < F.minTotal || (!anchorOk && (refN === F.ref || total < (F.chainMinPts || 120)))) {
        FALLBACK.hit('카메라', n + ' 2차 맞춤 점 모자람', '대응점 ' + total + kindTxt + (face ? '' : ' · 얼굴 점 없음 · 닻 점(pose·crown·part) ' + nAnchor + ' < ' + F.minAnchor) + ' → 1차 카메라 그대로');
        rows.push('  ' + n + ': 대응점 ' + total + '/' + hair.cand + kindTxt + (face ? '' : ' · 얼굴 점 없음 · 닻 ' + nAnchor) + ' — 모자라 안 함' + (K.why.length ? '\n      못 쓴 것: ' + K.why.join(' / ') : '') + (K.err.length ? '\n      ⚠ 오류: ' + K.err.join(' / ') : ''));
        F.last[n] = rec; return;
      }
      /* (2026-12-08 hairOnly) 사용자: "얼굴점이 아닌, 얼굴로 먼저 맞춘 1차 맞춤 후 미세조정으로 헤어를 맞춰서 얼굴을 조정하자고 했어 …
         실제 얼굴에선 가능한 방법이라고." — 1차(57 AXIS_YAW · 얼굴)가 출발점이고, 2차는 <b>머리 무늬만</b>으로 풂(얼굴 점은 목표에 안 넣음).
         얼굴은 각도 함수(아래 W[fn] 감싸기)로 같은 카메라를 따라옴 · 얼굴 어긋남은 재서 기록만. 1차 근처 사전(F.prior)은 그대로.
         예전(머리+얼굴 같이 풂 · 얼굴이 닻) HAIR_CAM_FIT.hairOnly=false */
      var fitFace = F.hairOnly === false ? face : null;
      var fine = F.fine !== false, fx = fine ? ((F.test && F.testVert) ? [3] : [3, 4]) : null;   // 미세조정: 배율·세로 고정 · (12-08d 시험) testVert면 세로도 풂
      var p = fit(A, B0, hair, fitFace, yTop, CY, fx);
      var pAll = fine ? fit(A, B0, hair, fitFace, yTop, CY) : p;   // 기록만 — 5개 다 풀었다면
      // 위/아래 반으로 나눠 다시 — 답이 같은 쪽이어야
      var ys = hair.y.slice().sort(function (a, b) { return a - b; }), ym = ys[ys.length >> 1];
      var half = function (top) { var h = { src: [], dst: [] }; hair.y.forEach(function (y, i) { if ((y >= ym) === top) { h.src.push(hair.src[i]); h.dst.push(hair.dst[i]); } }); return fit(A, B0, h, fitFace, yTop, CY, fx); };
      var pT = half(true), pB = half(false);
      var B1 = camWith(B0, p), h0 = median(perpRes(A, B0, hair.src, hair.dst, yTop, CY, new Float64Array(hair.src.length))), h1 = median(perpRes(A, B1, hair.src, hair.dst, yTop, CY, new Float64Array(hair.src.length)));
      var f0 = face ? median(perpRes(A, B0, face.src, face.dst, yTop, CY, new Float64Array(face.src.length))) : 0, f1 = face ? median(perpRes(A, B1, face.src, face.dst, yTop, CY, new Float64Array(face.src.length))) : 0;   // 360 쌍(얼굴 점 없음)은 머리만
      if (K.src.length) { rec.kinds.before = perKind(A, B0, K, yTop, CY); rec.kinds.after = perKind(A, B1, K, yTop, CY); }
      var agree = Math.abs(pT[2] - pB[2]) <= F.halfRoll && Math.abs(pT[1] - pB[1]) <= F.halfPitch;
      /* 넣는 조건: (머리가 20%↑ 줄고 얼굴이 안 나빠짐) 또는 (머리는 그대로(+0.5px 안)인데 얼굴이 30%↑ 줄음) · 위/아래 반 답이 같은 쪽
         1414 left: 머리 5.1→5.4 · 얼굴 4.1→1.8 → 둘째 조건으로 넣음(머리는 이미 맞고, 얼굴이 머리 쪽 카메라를 따라옴) */
      var small3 = Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])) <= F.maxDeg;
      var faceOk = !face || f1 <= f0 + F.faceWorse;
      var good = (fine && F.test) ? h1 <= h0 * (1 - F.fineGain)
        : fine
        ? agree && small3 && faceOk && h1 <= h0 * (1 - F.fineGain)   // 미세조정: 작게 · 머리 10%↑ 줄고 · 얼굴 안 나빠짐
        : F.hairOnly === false
        ? agree && ((h1 <= h0 * (1 - F.gainMin) && f1 <= f0 + F.faceWorse) || (h1 <= h0 + F.hairWorse && f1 <= f0 * (1 - F.faceGain)))
        : agree && h1 <= h0 * (1 - F.gainMin);   // (12-08 hairOnly) 머리가 20%↑ 줄 때만 · 얼굴은 따라온 결과를 기록만
      var use = good && F.apply;
      /* (2026-12-08 기록만) 세로·배율을 빼고 회전만 넣었다면 — 비교용(동작 안 바꿈). 13c는 각 사진 정수리 픽셀을 두피 꼭대기에 고정하므로
         세로 Δ만큼 그 사진 가닥 전체가 위아래로 옮겨짐(1103 right +21.7px ≈ +1.4cm → 정수리 위 조각). */
      var pR = [p[0], p[1], p[2], 0, 0], BR = camWith(B0, pR);
      var hR = median(perpRes(A, BR, hair.src, hair.dst, yTop, CY, new Float64Array(hair.src.length)));
      var fR = face ? median(perpRes(A, BR, face.src, face.dst, yTop, CY, new Float64Array(face.src.length))) : 0;
      var cmU = 19; try { cmU = (typeof modelCmPerUnit === 'function' && modelCmPerUnit()) || 19; } catch (e) {}
      var liftCm = p[4] * B0.sy * cmU;
      rec.alt = { hR: hR, fR: fR, liftCm: liftCm };
      if (!use && (f0 > 4 || h0 > 12)) FALLBACK.hit('카메라', n + ' 2차 맞춤 안 들어감', '어긋남이 큰데(얼굴 ' + f0.toFixed(1) + 'px · 머리 ' + h0.toFixed(1) + 'px) ' + (fine ? [!small3 && ('회전 ±' + F.maxDeg + '° 넘음'), !faceOk && '얼굴 나빠짐', !agree && '위/아래 반 답이 갈림', !(h1 <= h0 * (1 - F.fineGain)) && '머리 안 줄음'].filter(Boolean).join('·') : (agree ? '줄지 않음' : '위/아래 반 답이 갈림')) + ' → 1차 카메라 그대로');
      Object.assign(rec, { p: p, pT: pT, pB: pB, h0: h0, h1: h1, f0: f0, f1: f1, agree: agree, used: use });
      F.last[n] = rec;
      var sg = function (v, d) { return (v >= 0 ? '+' : '') + v.toFixed(d == null ? 1 : d); };
      rows.push('  ' + n + ': 대응점 ' + hair.src.length + '/' + hair.cand + kindTxt + ' · Δyaw ' + sg(p[0]) + '° Δpitch ' + sg(p[1]) + '° Δroll ' + sg(p[2]) + '° 배율 ×' + Math.exp(p[3]).toFixed(3) + ' 세로 ' + sg(p[4]) + 'px'
        + ' · 시선선 수직 어긋남 머리 ' + h0.toFixed(1) + '→' + h1.toFixed(1) + 'px · 얼굴 ' + f0.toFixed(1) + '→' + f1.toFixed(1) + 'px'
        + ' · 위/아래 반 롤 ' + sg(pT[2]) + '/' + sg(pB[2]) + '° 피치 ' + sg(pT[1]) + '/' + sg(pB[1]) + '°'
        + ' → ' + (use ? '<b>적용</b>(얼굴·헐·가닥 같이)' : good ? '재기만(HAIR_CAM_FIT.apply=false)' : '안 넣음(' + (fine ? [!small3 && ('회전이 ±' + F.maxDeg + '° 넘음 = 미세조정 아님'), !faceOk && '얼굴이 나빠짐', !agree && '위/아래 반 답이 갈림', !(h1 <= h0 * (1 - F.fineGain)) && '머리가 10% 넘게 안 줄음'] : [agree ? (F.hairOnly === false ? '머리·얼굴이 같이 안 줄음' : '머리가 20% 넘게 안 줄음') : '위/아래 반 답이 갈림']).filter(Boolean).join('·') + ')')
        + ((fine && F.test) ? ' [시험: 회전 제한 없음 · 배율 1차 그대로 · 세로 ' + (F.testVert ? '풂(' + sg(p[4]) + 'px = ' + sg(p[4] * B0.sy * cmU, 2) + 'cm)' : '1차 그대로') + (function () { var w = [!small3 && ('회전 ±' + F.maxDeg + '° 넘음'), !faceOk && ('얼굴 ' + f0.toFixed(1) + '→' + f1.toFixed(1) + 'px'), !agree && '위/아래 반 갈림'].filter(Boolean); return w.length ? ' · 평소면 막혔을 것: ' + w.join('·') : ''; })() + ']'
          : fine ? ' [미세조정: 회전만 ±' + F.maxDeg + '° · 배율·세로 1차 그대로]' : F.hairOnly === false ? ' [머리+얼굴로 풂]' : ' [머리 무늬만으로 풂 · 얼굴은 따라옴]')
        + (fine ? '\n      비교(기록만) 5개 다 풀었다면: Δyaw ' + sg(pAll[0]) + '° Δpitch ' + sg(pAll[1]) + '° Δroll ' + sg(pAll[2]) + '° 배율 ×' + Math.exp(pAll[3]).toFixed(3) + ' 세로 ' + sg(pAll[4]) + 'px' : '')
        + '\n      비교(기록만) 회전만 넣고 세로·배율 뺐다면: 머리 ' + hR.toFixed(1) + 'px · 얼굴 ' + fR.toFixed(1) + 'px · 지금 세로 Δ가 이 사진 가닥을 ' + sg(liftCm, 2) + 'cm 옮김(+ = 위)'
        + (rec.kinds.before ? '\n      종류별 어긋남 전→후(px): 무늬 ' + median(perpRes(A, B0, hair.src.slice(0, rec.n), hair.dst.slice(0, rec.n), yTop, CY, new Float64Array(rec.n))).toFixed(1) + '→' + median(perpRes(A, B1, hair.src.slice(0, rec.n), hair.dst.slice(0, rec.n), yTop, CY, new Float64Array(rec.n))).toFixed(1) + ' · ' + Object.keys(rec.kinds.before).map(function (q) { return q + ' ' + rec.kinds.before[q].toFixed(1) + '→' + rec.kinds.after[q].toFixed(1); }).join(' · ') : '')
        + (K.why.length ? '\n      못 쓴 것: ' + K.why.join(' / ') : '') + (K.note.length ? '\n      ' + K.note.join(' / ') : '') + (K.err.length ? '\n      ⚠ 오류: ' + K.err.join(' / ') : ''));
      if (!use) return;
      commit(n, V, p);
    }
    /* (2026-12-31) 2차 맞춤 = 69 HEAD_SHAPE.fit — 1차(얼굴) 각도 근처에서 머리 조각을 입체로 이어 보고 결 방향·음영이 가장 잘 맞는 각도로. 12-30 칸 투표(68)는 뺌 */
    function useCombo() { return F.combo !== false && typeof HEAD_SHAPE !== 'undefined' && HEAD_SHAPE.on && HEAD_SHAPE.useFit !== false; }
    function hsView(k) {
      var V = views[k], c = { R: V.Rb, cx: V.cx, crownY: V.crownY, s: V.s, sy: V.sy }, smp = V.maskInf && getViewMaskSampler(k); if (!smp) return null;
      return { name: k, cam: HEAD_SHAPE.toPersp(c, !!lmPx(k), yTop, CY, F._hsU), smp: smp, iw: V.maskInf.w, ih: V.maskInf.h, raw: rawOf(k) };
    }
    function hsOpen() {
      if (F._shape) return F._shape;
      var four = ['front', 'left', 'right', 'back'].filter(function (k) { return views[k] && views[k].Rb && views[k].maskInf; });
      F._hsU = HEAD_SHAPE.sizeOf(four.map(function (k) { var V = views[k]; return { cam: { R: V.Rb, cx: V.cx, crownY: V.crownY, s: V.s, sy: V.sy }, smp: getViewMaskSampler(k), iw: V.maskInf.w, ih: V.maskInf.h }; }).filter(function (v) { return v.smp; }), yTop, CY);
      return (F._shape = HEAD_SHAPE.open(four.map(hsView).filter(Boolean), yTop, CY, bil));
    }
    /* (2026-12-31) 헐로 각도 확인 — 사용자: "확실히 틀린 경우를 제외할 수 있을거고, 그러면 얼굴각도의 확인에도 도움이 될거야". 의심되면 넓게 다시 찾고, 그래도 확실히 틀리면 헐에서 뺌 */
    function verify(n, V, S, yawFixed, B1, face, med, rec) {
      var c = HEAD_SHAPE.verify === false ? null : HEAD_SHAPE.check(S, refN, n), pc = function (k) { return '머리가 살·벽에 떨어진 비율 ' + Math.round(100 * k.miss) + '%' + (k.ori != null ? ' · 결 ' + k.ori.toFixed(2) : ''); }; if (!c) return;
      rec.check = c; var x = HEAD_SHAPE.exclude, i = x.indexOf(n); if (i >= 0) x.splice(i, 1);
      if (c.state === 'ok') { rows.push('  ' + n + ' [헐로 확인] 모순 없음 — ' + pc(c)); return; }
      var q = HEAD_SHAPE.rescue(S, refN, n, yawFixed), f0 = med(B1), f1 = q ? med(camWith(B1, q.p)) : 0;
      if (q && (!face || f1 <= f0 + HEAD_SHAPE.faceWorse)) { applyTo(n, V, q.p); HEAD_SHAPE.setAngle(S, n, q.p); rec.check = q.check; rec.rescued = q.p; rows.push('  ' + n + ' [헐로 확인] ⚠ 의심(' + pc(c) + ') → 다시 맞춤 Δyaw ' + q.p[0].toFixed(0) + '° Δpitch ' + q.p[1].toFixed(0) + '° Δroll ' + q.p[2].toFixed(0) + '° → ' + pc(q.check)); return; }
      if (c.state === 'bad') { x.push(n); FALLBACK.hit('카메라', n + ' 각도가 확실히 안 맞음', '머리가 다른 사진의 살·벽에 떨어짐 → 머리카락 겉면 만들 때 뺌(다시 찍기 권함)'); }
      rows.push('  ' + n + ' [헐로 확인] ⚠ ' + (c.state === 'bad' ? '<b>확실히 틀림 — 겉면에서 뺌</b>' : '의심스러움(그대로 씀)') + ' — ' + pc(c) + (q ? ' · 다시 맞춘 각도는 얼굴 점과 안 맞아 안 씀' : ''));
    }
    function fitCombo(n, V, B0, rawB, smpB, face, rec) {
      var yawFixed = false; try { yawFixed = HEAD_SHAPE.sensorYaw !== false && typeof VIEWS360 !== 'undefined' && !!VIEWS360.sensorYaw && VIEWS360.sensorYaw(n) != null; } catch (e) { /* 센서 없음 */ }
      var r = null, S = null, sg = function (v) { return (v >= 0 ? '+' : '') + v.toFixed(1); }, med = function (B) { return face ? median(perpRes(A, B, face.src, face.dst, yTop, CY, new Float64Array(face.src.length))) : 0; };
      try {
        S = hsOpen(); if (S && !S.P[n]) { var hv = hsView(n); if (hv) HEAD_SHAPE.add(S, hv); }
        r = HEAD_SHAPE.fit(S, refN, n, yawFixed);
      } catch (e) { FALLBACK.err('59 머리 결 2차 맞춤 (' + n + ')', e); }
      if (!r) { F.last[n] = Object.assign(rec, { combo: null, used: false }); rows.push('  ' + n + ': 2차 맞춤 오류 → 얼굴 맞춤 그대로'); return; }
      var f0 = med(B0), f1 = r.p ? med(camWith(B0, r.p)) : f0;
      if (r.ok && f1 > f0 + HEAD_SHAPE.faceWorse) {   // 얼굴이 나빠지면 허용치까지만 돌림
        var k = 1; while (k > 0.2 && med(camWith(B0, r.p.map(function (v) { return v * k; }))) > f0 + HEAD_SHAPE.faceWorse) k -= 0.1;
        if (k <= 0.2) { r.ok = false; r.why = '얼굴이 나빠짐'; } else { r.p = r.p.map(function (v) { return v * k; }); f1 = med(camWith(B0, r.p)); r.cut = k; }
      }
      var use = r.ok && F.apply;
      F.last[n] = Object.assign(rec, { combo: r, n: r.after ? r.after.n : 0, p: r.p, f0: f0, f1: f1, used: use });
      rows.push('  ' + n + ' [머리 결 2차' + (yawFixed ? ' · yaw 센서 고정' : '') + ']: ' + (r.before && r.after ? '겹친 점 ' + r.after.n + ' · 결 방향 ' + r.before.ori.toFixed(2) + '→' + r.after.ori.toFixed(2) + ' · 음영 ' + r.before.sh.toFixed(2) + '→' + r.after.sh.toFixed(2) + ' · Δyaw ' + sg(r.p[0]) + '° Δpitch ' + sg(r.p[1]) + '° Δroll ' + sg(r.p[2]) + '°' + (r.cut ? '(얼굴 때문에 ' + Math.round(100 * r.cut) + '%만)' : '') + (face ? ' · 얼굴 ' + f0.toFixed(1) + '→' + f1.toFixed(1) + 'px' : '') : '')
        + ' → ' + (use ? '<b>적용</b>' : r.ok ? '재기만(apply=false)' : '1차 그대로(' + r.why + ')') + ' · ' + (r.ms || 0) + 'ms');
      if (use) { applyTo(n, V, r.p); if (S) HEAD_SHAPE.setAngle(S, n, r.p); }
      try { verify(n, V, S, yawFixed, use ? camWith(B0, r.p) : B0, face, med, rec); } catch (e) { FALLBACK.err('59 헐로 각도 확인 (' + n + ')', e); }
      // 360 추가 사진도 남겨 둠 — 다음 사진의 기준(이웃)이 됨
    }
    // 좌·우는 짝 판단이 끝날 때까지 보류 — 나머지(360 쌍)는 바로 넣음
    function commit(n, V, p) {
      if (F.pair === 'lock' && inPlan && F.views.indexOf(n) >= 0) { pending[n] = { V: V, p: p }; return; }
      applyTo(n, V, p);
    }
    function resolvePair() {
      var names = F.views.filter(function (k) { return views[k] && views[k].Rb; });
      if (F.pair !== 'lock' || !names.length) return;
      var all = names.every(function (k) { return pending[k]; });
      if (all) { names.forEach(function (k) { applyTo(k, pending[k].V, pending[k].p); }); return; }
      var ok = names.filter(function (k) { return pending[k]; }), no = names.filter(function (k) { return !pending[k]; });
      if (!ok.length) return;
      ok.forEach(function (k) { if (F.last[k]) { F.last[k].used = false; F.last[k].pairBlocked = no.slice(); } });
      FALLBACK.hit('카메라', ok.join('·') + ' 2차 맞춤 짝 묶기로 뺌', no.join('·') + '이(가) 2차에 안 들어가서 ' + ok.join('·') + '도 1차 카메라 그대로(좌우 기준 맞춤 · 예전 HAIR_CAM_FIT.pair=false)');
      rows.push('  ── 짝 묶기: ' + no.join('·') + ' 안 들어감 → ' + ok.join('·') + '의 2차도 <b>안 넣음</b>(좌우가 같은 1차 기준에 서게 · 끄기 HAIR_CAM_FIT.pair=false)');
    }
    function applyTo(n, V, p) {
      // 헤어 카메라(views)에 넣음
      var Rn = mul(rotD(p[0], p[1], p[2]), V.Rb), k = Math.exp(p[3]);
      var ang = decompose(Rn, V.pose.yaw, V.pose.pitch || 0, V.pose.roll || 0);
      // 얼굴 쪽 Δ = (맞춘 각도) − (이 단계 없이 각도 함수가 주는 값) — 누적하지 않음(같은 사진으로 다시 만들어도 두 번 안 더함)
      var base = function (key, fb) { try { var f = F._prev[key]; var v = f ? f(n) : null; return typeof v === 'number' ? v : fb; } catch (e) { return fb; } };
      F.delta[n] = { yaw: ang[0] * 180 / Math.PI - base('yaw', V.pose.yaw * 180 / Math.PI), pitch: ang[1] * 180 / Math.PI - base('pitch', (V.pose.pitch || 0) * 180 / Math.PI),
                     roll: ang[2] * 180 / Math.PI - base('roll', (V.pose.roll || 0) * 180 / Math.PI) };
      V.pose = Object.assign({}, V.pose, { yaw: ang[0], pitch: ang[1], roll: ang[2] });
      V.Rb = composeRotationZYX(ang[0], ang[1], ang[2]); V.cos2 = Math.cos(ang[0]) * Math.cos(ang[0]); V.sin2 = Math.sin(ang[0]) * Math.sin(ang[0]);
      V.s *= k; V.sy *= k; V.crownY += p[4];
    }
    /* 맞춘 카메라를 남겨 둠 — 12a 얼굴 측면보정이 삼각측량에 씀(F.triZ) */
    snapCams(views, yTop, CY);   // 맞춘 뒤 카메라로 덮어씀
    if (rows.length) console.log(TAG + ' 1차(얼굴 롤·yaw) 위에 머리 무늬 + 얼굴 점으로 옆 카메라 미세 조정 · ' + Math.round(performance.now() - t0) + 'ms (시선선 방향 = 깊이 기준은 1차 그대로)\n' + rows.join('\n')
      + '\n  읽는 법 — 시선선 수직 어긋남은 깊이와 상관없는 카메라 오차. 머리·얼굴이 같이 줄면 두 사진이 같은 카메라로 맞은 것. 끄기 HAIR_CAM_FIT.on=false · 재기만 .apply=false');
  };
  F.reset = function () { F.delta = {}; };
  /* (2026-12-07) 12a 정면 얼굴 세우기가 쓰는 정면 카메라 회전 — 지금 랜드마크로 만든 카메라일 때만 */
  F.frontR = function () {
    var C = F.cams, A = C && C[F.ref];
    if (!A || !A.R || C._lm[F.ref] !== (state.landmarks && state.landmarks[F.ref])) return null;
    return A.R;
  };
  /* (2026-12-06e) 얼굴 점 삼각측량 — 정면 점의 시선 위에서 옆 사진 점에 가장 가까운 깊이 → 모델 z(앞 +)
     12a 측면보정이 예전엔 옆 사진 점 하나를 두상 타원체 겉면에 쏴 z를 얻었음 = 코처럼 타원체 밖으로 나온 자리는 늘 타원체 면으로 끌려감(코 납작) */
  /* (2026-12-07) 같은 삼각측량을 <b>정면 카메라 시선 깊이 t</b>로 — 12a 얼굴 메쉬는 정면 사진 좌표(카메라 틀)로 짓고 마지막에 정면 카메라 R로 한 번 세우므로
     깊이도 같은 틀이어야 함. triZ(모델 z)를 카메라 틀 깊이에 섞으면 정면 피치·롤만큼 깊이가 섞임 */
  F.triT = function (angle) { return F._tri(angle, true); };
  F.triZ = function (angle) { return F._tri(angle, false); };
  F._tri = function (angle, wantT) {
    var C = F.cams, A = C && C[F.ref], B = C && C[angle];
    if (!A || !B) { FALLBACK.hit('얼굴', angle + ' 삼각측량 카메라 없음', '헤어 3D(13c)가 아직 안 돌아 카메라가 없음 — 얼굴을 먼저 지었음'); return null; }
    if (C._lm[F.ref] !== (state.landmarks && state.landmarks[F.ref]) || C._lm[angle] !== (state.landmarks && state.landmarks[angle])) { FALLBACK.hit('얼굴', angle + ' 삼각측량 카메라 낡음', '카메라가 다른(이전) 랜드마크로 만든 것 — 헤어 3D 다시 지은 뒤 맞음'); return null; }
    var la = lmPx(F.ref), lb = lmPx(angle); if (!la || !lb || la.length !== lb.length) return null;
    var out = new Float64Array(la.length), a = [0, 0, 0], q0 = [0, 0], q1 = [0, 0];
    for (var i = 0; i < la.length; i++) {
      ray(A, la[i][0], la[i][1], -0.5, C.yTop, C.CY, a); proj(B, a[0], a[1], a[2], C.yTop, C.CY, q0);
      ray(A, la[i][0], la[i][1], 0.5, C.yTop, C.CY, a); proj(B, a[0], a[1], a[2], C.yTop, C.CY, q1);
      var dx = q1[0] - q0[0], dy = q1[1] - q0[1], L2 = dx * dx + dy * dy || 1, t = -0.5 + ((lb[i][0] - q0[0]) * dx + (lb[i][1] - q0[1]) * dy) / L2;
      if (wantT) { out[i] = t; continue; }
      ray(A, la[i][0], la[i][1], t, C.yTop, C.CY, a); out[i] = a[2];
    }
    return out;
  };
  /* 회전 Δ를 각도 함수에 얹음 → 얼굴 메쉬(12a)도 같은 카메라. 다음 3D 만들 때는 views가 이미 Δ를 담고 시작(위에서 누적) */
  ['getViewYawDeg', 'getViewPitchDeg', 'getViewRollDeg'].forEach(function (fn, i) {
    try {
      var prev = W[fn]; if (typeof prev !== 'function' || prev._hairCamFit) return;
      var key = ['yaw', 'pitch', 'roll'][i]; F._prev = F._prev || {}; F._prev[key] = prev;
      W[fn] = function (angle) { var v = prev.apply(this, arguments); var d = F.on && F.apply && F.delta[angle]; return (d && typeof v === 'number') ? v + d[key] : v; };
      W[fn]._hairCamFit = true;
    } catch(e){FALLBACK.err('59:266',e)}
  });
  /* 사진이 바뀌면 Δ를 버림 */
  var sig = '';
  F.checkShots = function () { var s = ['front', 'left', 'right', 'back'].map(function (n) { var u = state.shots && state.shots[n]; return u ? u.length + ':' + u.slice(-24) : '-'; }).join('|'); if (s !== sig) { sig = s; F.delta = {}; } };
  return F;
})();
window.HAIR_CAM_FIT = HAIR_CAM_FIT;
console.log('[헤어 2차 맞춤] 설치(12-31' + (HAIR_CAM_FIT.combo !== false ? ' · 머리 결 2차: 69 머리형' : HAIR_CAM_FIT.test ? ' · 시험: 회전 제한 없음 · 세로 ' + (HAIR_CAM_FIT.testVert ? '풂' : '고정') + ' · 배율 고정' : '') + ') — 얼굴 1차 맞춤 위에 머리 무늬(원본 36px 조각)+얼굴 점으로 옆 카메라 롤·피치·yaw·배율·세로 미세 조정 · 얼굴까지 같은 카메라 · 끄기 HAIR_CAM_FIT.on=false');
