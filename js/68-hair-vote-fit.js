/* 68-hair-vote-fit.js (2026-12-30) — [얼굴+머리 조합 맞춤] 59 HAIR_CAM_FIT의 머리 맞춤 부분을 대신함
   사용자: "머리끼리 맞추는 부분에서 오류가 커서 문제 … 얼굴맞춤과 머리맞춤을 조합하게"
   왜: 59는 점마다 가장 닮은 곳을 그대로 믿고(반복되는 머릿결은 엉뚱한 데도 닮음), 시험 모드(test:true)에선 회전 크기·얼굴 조건도 안 봄.
   순서
     ① 윤곽 → 두상: 사진들의 머리 윤곽(귀 높이 위)에 맞는 볼록한 입체 하나(좌우 대칭 · 지지함수 · 선형 최소제곱). 못 풀면 두피 타원
     (원근 포함 — 카메라 거리 F.persp)
     ② 그 겉면에 두 사진 머리를 펼쳐 칸마다 가장 잘 맞는 이동을 찾음 — 가는 파장의 가닥 무늬 + 결 방향 반반
     ③ 칸 투표: 여러 칸이 <b>같은 이동</b>을 가리키는 비율. 진짜 자리면 모이고, 우연이면 흩어짐
     ④ 가짜 기준선: 뒤집은 머리(좌우·상하·둘 다)를 같은 자세들로 똑같이 재고, 그 최고점보다 margin 넘게 높아야 믿음 + 안 쓴 파장으로 재확인
     ⑤ 모인 칸만 대응점으로 삼아 <b>얼굴 점과 같이</b> 풂(두 묶음 무게 같게) · 회전 maxDeg 안 · 얼굴이 나빠지면 안 넣음
     yaw: 360 센서값이 있는 사진은 센서 yaw를 그대로 두고 숙임·기울임·세로만 조정(머리·얼굴 대응점은 yaw를 잘 못 가름) · 끄기 HAIR_VOTE.sensorYaw=false
     못 넘으면 그 사진은 얼굴 맞춤(1차) 그대로 — 억지로 안 붙임
   끄기(예전 59) HAIR_CAM_FIT.combo=false · 결과 HAIR_VOTE.last · 이 파일은 계산만 하고 카메라는 59가 넣음 */
var HAIR_VOTE = (function () {
  'use strict';
  var W0 = window, D2R = Math.PI / 180;
  var F = Object.assign({
    step: 0.5, elTop: 80, elBot: -20,        // 펼친 지도(°)
    cell: 28, stride: 14, search: 20,        // 칸 14° · 간격 7° · 이동 ±10°
    tol: 4, minCells: 12,                    // 같은 이동 = 2° 안
    waves: [1.5, 2.5],                      // 찾기 · 재확인 파장(지도 칸)
    starts: [[0, 0], [0, -8], [0, 8], [-6, 0], [6, 0], [-6, -8], [6, -8], [-6, 8], [6, 8]],   // 출발 Δyaw·Δpitch
    minRate: 0.4, margin: 0.08, minCheck: 0.35,
    maxDeg: 8, maxDegNoFace: 8, faceWorse: 1, hairGain: 0.1, maxVertCm: 0.8,
    face: 1,                                 // 얼굴 묶음 무게(머리 묶음 = 1)
    sensorYaw: true,
    persp: 8, faceDepth: 0.75,               // 원근: 카메라 거리(두상 반폭의 몇 배 · 0=끔) · 얼굴 자를 잰 깊이(반폭의 몇 배 앞)
    minFacing: 0.4, last: {}
  }, W0.HAIR_VOTE || {});

  /* ── 선형 풀이 ── */
  function solve(A, b) {
    var n = b.length, i, j, r, f; A = A.map(function (q) { return Array.prototype.slice.call(q); }); b = Array.prototype.slice.call(b);
    for (i = 0; i < n; i++) {
      var p = i; for (r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
      if (Math.abs(A[p][i]) < 1e-12) return null;
      var t = A[i]; A[i] = A[p]; A[p] = t; t = b[i]; b[i] = b[p]; b[p] = t;
      for (r = i + 1; r < n; r++) { f = A[r][i] / A[i][i]; if (f) { for (j = i; j < n; j++) A[r][j] -= f * A[i][j]; b[r] -= f * b[i]; } }
    }
    var x = new Array(n); for (i = n - 1; i >= 0; i--) { f = b[i]; for (j = i + 1; j < n; j++) f -= A[i][j] * x[j]; x[i] = f / A[i][i]; } return x;
  }

  /* ── 원근 (2026-12-30b) — 앱 카메라는 정사영이고 자(s)는 얼굴 깊이에서 잰 값. 머리는 그보다 뒤라 더 작게 찍힘.
     여기서만 원근 카메라로 바꿔 펼치고, 풀 때는 (찾은 자리 − 예상 자리) 차이만 정사영 쪽에 넘김 → 59의 식은 그대로 ── */
  function pcam(c, U, face) {
    if (!F.persp) return Object.assign({}, c, { K: 0 });
    var K = F.persp * U, zf = face ? F.faceDepth * U * c.R[8] : 0, k = K / (K - zf);
    return Object.assign({}, c, { K: K, s: c.s * k, sy: c.sy * k, crown0: c.crownY, sy0: c.sy });
  }
  function pproj(c, x, y, z, ctx, q) {   // y = 두상 중심 기준
    var R = c.R, Z = R[6] * x + R[7] * y + R[8] * z, m = c.K ? c.K / (c.K - Z) : 1;
    q[0] = c.cx + (R[0] * x + R[1] * y + R[2] * z) * m / c.s;
    q[1] = (c.K ? c.crown0 + (ctx.yTop - ctx.CY) / c.sy0 : c.crownY + (ctx.yTop - ctx.CY) / c.sy) - (R[3] * x + R[4] * y + R[5] * z) * m / c.sy;
  }

  /* ── ① 두상: 지지함수 h(n), 겉면 점 X(n) = ∇h ── */
  // 좌우 대칭 구면조화 4차까지(15개)
  var MONO = []; (function () { for (var l = 0; l <= 4; l++) for (var m = 0; m <= l; m++) MONO.push([l, m]); })();
  function basis(x, y, z, o) {   // 실수 구면조화(cos mφ) · φ는 앞(+z)에서 잰 방위 → x 부호에 짝수
    var a = Math.atan2(x, z), ct = y, st = Math.sqrt(Math.max(0, 1 - y * y)), P = [], l, m, k = 0;
    for (m = 0; m <= 4; m++) { P[m] = []; P[m][m] = m === 0 ? 1 : P[m - 1][m - 1] * (2 * m - 1) * st; if (m < 4) P[m][m + 1] = ct * (2 * m + 1) * P[m][m]; for (l = m + 2; l <= 4; l++) P[m][l] = ((2 * l - 1) * ct * P[m][l - 1] - (l + m - 1) * P[m][l - 2]) / (l - m); }
    var fac = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
    for (l = 0; l <= 4; l++) for (m = 0; m <= l; m++) o[k++] = Math.sqrt((2 * l + 1) * fac[l - m] / fac[l + m]) * P[m][l] * Math.cos(m * a);
    return o;
  }
  var NB = MONO.length, _b = new Float64Array(NB);
  function hOf(co, x, y, z) { var r = Math.sqrt(x * x + y * y + z * z), s = 0; basis(x / r, y / r, z / r, _b); for (var i = 0; i < NB; i++) s += co[i] * _b[i]; return s * r; }
  function surfPt(co, x, y, z, o) { var e = 1e-3; o[0] = (hOf(co, x + e, y, z) - hOf(co, x - e, y, z)) / 2 / e; o[1] = (hOf(co, x, y + e, z) - hOf(co, x, y - e, z)) / 2 / e; o[2] = (hOf(co, x, y, z + e) - hOf(co, x, y, z - e)) / 2 / e; return o; }
  function sphere(n) { var a = [], g = Math.PI * (3 - Math.sqrt(5)); for (var i = 0; i < n; i++) { var y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y); a.push([r * Math.cos(g * i), y, r * Math.sin(g * i)]); } return a; }
  var DIR = sphere(400);
  function lsq(rows, nx) { var A = [], b = new Float64Array(nx), i, j; for (i = 0; i < nx; i++) A.push(new Float64Array(nx)); rows.forEach(function (q) { var v = q[0]; for (i = 0; i < nx; i++) if (v[i]) { b[i] += v[i] * q[1]; for (j = 0; j < nx; j++) A[i][j] += v[i] * v[j]; } }); return solve(A, b); }
  function minCurv(co) {   // 가장 작은 곡률 반지름(음수 = 오목)
    var lo = 1e9, e = 1e-2, p = [0, 0, 0], q = [0, 0, 0];
    DIR.forEach(function (n) {
      var ux = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], a = [n[1] * ux[2] - n[2] * ux[1], n[2] * ux[0] - n[0] * ux[2], n[0] * ux[1] - n[1] * ux[0]], L = Math.hypot(a[0], a[1], a[2]); a = a.map(function (v) { return v / L; });
      var b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]], J = [a, b].map(function (T) { surfPt(co, n[0] + e * T[0], n[1] + e * T[1], n[2] + e * T[2], p); surfPt(co, n[0] - e * T[0], n[1] - e * T[1], n[2] - e * T[2], q); var d = [(p[0] - q[0]) / 2 / e, (p[1] - q[1]) / 2 / e, (p[2] - q[2]) / 2 / e]; return [d[0] * a[0] + d[1] * a[1] + d[2] * a[2], d[0] * b[0] + d[1] * b[1] + d[2] * b[2]]; });
      var m = (J[0][0] + J[1][1]) / 2, dd = (J[0][0] - J[1][1]) / 2, c = (J[0][1] + J[1][0]) / 2; lo = Math.min(lo, m - Math.hypot(dd, c));
    });
    return lo;
  }
  /* list = [{name, cam:{R,cx,crownY,s,sy}, smp, iw, ih}] → { co, U(길이 단위), src, rms } */
  F.shape = function (list, yTop, CY, E) {
    var U = E.a, prior0 = lsq(DIR.map(function (n) { return [basis(n[0], n[1], n[2], new Float64Array(NB)), Math.hypot(E.a / U * n[0], E.b / U * n[1], E.c / U * n[2])]; }), NB);
    var ell = { co: prior0, U: U, src: '두피 타원', rms: null }, M = [];
    list.forEach(function (v, vi) {
      var c = pcam(v.cam, U, v.face), cyp = v.cam.crownY + (yTop - CY) / v.cam.sy, st = Math.max(1, Math.round(U / c.s / 60)), pts = [], y, x;
      for (y = 0; y < v.ih; y += st) {
        var ly = (cyp - y) * c.sy; if (ly < -0.1 * E.b) break;   // 귀 높이 위만 — 긴 머리·목은 안 봄
        var x0 = -1, x1 = -1; for (x = 0; x < v.iw; x += st) if (v.smp.at(x, y) > 0) { if (x0 < 0) x0 = x; x1 = x; }
        if (x0 >= 0) { pts.push([(x0 - c.cx) * c.s / U, ly / U]); pts.push([(x1 - c.cx) * c.s / U, ly / U]); }
      }
      if (pts.length < 20) return;
      for (var ph = 10; ph <= 170; ph += 5) {
        var cs = Math.cos(ph * D2R), sn = Math.sin(ph * D2R), h = -9; pts.forEach(function (p) { h = Math.max(h, p[0] * cs + p[1] * sn); });
        var R = c.R; M.push({ v: vi, h: h, h0: h, K: c.K ? F.persp : 0, r: [R[6], R[7], R[8]], cs: cs, sn: sn, n: [cs * R[0] + sn * R[3], cs * R[1] + sn * R[4], cs * R[2] + sn * R[5]] });
      }
    });
    if (M.length < 40) return ell;
    var rat = M.map(function (m) { return m.h / hOf(prior0, m.n[0], m.n[1], m.n[2]); }).sort(function (a, b) { return a - b; }), k = Math.min(1.8, Math.max(0.9, rat[rat.length >> 1]));
    var prior = prior0.map(function (v) { return v * k; }), nx = NB + 2 * list.length;
    ell = { co: prior, U: U, src: '두피 타원 ×' + k.toFixed(2), rms: null };
    var pass = 0; for (var reg = 1; reg <= 64; reg *= 2) {
      var rows = M.map(function (m) { var r = new Float64Array(nx); basis(m.n[0], m.n[1], m.n[2], r); r[NB + 2 * m.v] = m.cs; r[NB + 2 * m.v + 1] = m.sn; return [r, m.h]; });
      MONO.forEach(function (q, i) { var w = 0.06 * reg * q[0] * (q[0] + 1), r = new Float64Array(nx); r[i] = w; rows.push([r, w * prior[i]]); });
      for (var i = NB; i < nx; i++) { var r2 = new Float64Array(nx); r2[i] = 0.5; rows.push([r2, 0]); }
      var x2 = lsq(rows, nx); if (!x2) return ell;
      var co = x2.slice(0, NB); if (minCurv(co) < 0.3) continue;
      if (F.persp && pass < 3) {   // 윤곽이 닿은 점의 깊이만큼 원근을 되돌리고 다시
        var sp = [0, 0, 0]; M.forEach(function (m) { if (!m.K) return; surfPt(co, m.n[0], m.n[1], m.n[2], sp); var zc = sp[0] * m.r[0] + sp[1] * m.r[1] + sp[2] * m.r[2]; m.h = m.h0 * (m.K - Math.max(-2, Math.min(2, zc))) / m.K; }); pass++; reg /= 2; continue;
      }
      var e2 = 0; M.forEach(function (m) { var d = hOf(co, m.n[0], m.n[1], m.n[2]) + x2[NB + 2 * m.v] * m.cs + x2[NB + 2 * m.v + 1] * m.sn - m.h; e2 += d * d; });
      return { co: co, U: U, src: '윤곽 두상(사진 ' + list.length + '장)', rms: Math.sqrt(e2 / M.length) };
    }
    return ell;
  };
  function grid(S) {   // 겉면 지도 — 위도(위→아래) × 경도(−180…180)
    if (S.g) return S.g;
    var w = Math.round(360 / F.step), h = Math.round((F.elTop - F.elBot) / F.step), X = new Float32Array(3 * w * h), N = new Float32Array(3 * w * h), o = [0, 0, 0];
    var q = 4;   // 4칸마다 계산하고 사이는 보간
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) { var a = (x * F.step - 180) * D2R, e = (F.elTop - y * F.step) * D2R, i = 3 * (y * w + x); N[i] = Math.cos(e) * Math.sin(a); N[i + 1] = Math.sin(e); N[i + 2] = Math.cos(e) * Math.cos(a);
      if (y % q === 0 || y === h - 1) { if (x % q === 0) { surfPt(S.co, N[i], N[i + 1], N[i + 2], o); X[i] = o[0] * S.U; X[i + 1] = o[1] * S.U; X[i + 2] = o[2] * S.U; } } }
    var rowsY = []; for (y = 0; y < h; y++) if (y % q === 0 || y === h - 1) { rowsY.push(y); for (x = 0; x < w; x++) if (x % q) { var x0 = x - x % q, x1 = (x0 + q) % w, f = (x % q) / q; for (var c = 0; c < 3; c++) X[3 * (y * w + x) + c] = X[3 * (y * w + x0) + c] * (1 - f) + X[3 * (y * w + x1) + c] * f; } }
    for (var j = 0; j + 1 < rowsY.length; j++) for (y = rowsY[j] + 1; y < rowsY[j + 1]; y++) { var g = (y - rowsY[j]) / (rowsY[j + 1] - rowsY[j]); for (x = 0; x < 3 * w; x++) X[3 * y * w + x] = X[3 * rowsY[j] * w + x] * (1 - g) + X[3 * rowsY[j + 1] * w + x] * g; }
    return (S.g = { w: w, h: h, X: X, N: N });
  }

  /* ── ② 펼치기 + 특징 ── */
  function blur(a, w, h, s) {
    var r = Math.max(1, Math.ceil(3 * s)), k = [], t = 0, i, x, y; for (i = -r; i <= r; i++) { k.push(Math.exp(-i * i / 2 / s / s)); t += k[k.length - 1]; } k = k.map(function (v) { return v / t; });
    var b = new Float32Array(w * h), c = new Float32Array(w * h), v;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) { v = 0; for (i = -r; i <= r; i++) { var xx = x + i; if (xx < 0) xx = 0; else if (xx >= w) xx = w - 1; v += k[i + r] * a[y * w + xx]; } b[y * w + x] = v; }
    for (y = 0; y < h; y++) for (i = -r; i <= r; i++) { var yy = y + i; if (yy < 0) yy = 0; else if (yy >= h) yy = h - 1; var q = k[i + r], o = yy * w, p = y * w; for (x = 0; x < w; x++) c[p + x] += q * b[o + x]; }
    return c;
  }
  var _pre = {};
  function rawFor(raw, cam, U) {   // 지도 한 칸이 원본 여러 px이면 미리 흐림(계단 막기)
    var px = U * F.step * D2R / cam.s * raw.ka * raw.k; if (px <= 1.4) return raw;
    var key = raw.w + 'x' + raw.h + ':' + (raw.url || raw.key || '').slice(-40) + ':' + px.toFixed(1), c = _pre[key]; if (c && c.src === raw.g) return c.v;
    if (Object.keys(_pre).length > 10) _pre = {};
    var v = Object.assign({}, raw, { g: blur(raw.g, raw.w, raw.h, 0.45 * px) }); _pre[key] = { src: raw.g, v: v }; return v;
  }
  function unwrap(ctx, S, cam0, raw, smp, face) {
    var cam = pcam(cam0, S.U, face);
    var G = grid(S), n = G.w * G.h, g = new Float32Array(n), ok = new Uint8Array(n), q = [0, 0], R = cam.R, sum = 0, m = 0, er = 0.035 * S.U / cam.s, rw = rawFor(raw, cam, S.U), i;
    for (i = 0; i < n; i++) {
      var j = 3 * i, nz = R[6] * G.N[j] + R[7] * G.N[j + 1] + R[8] * G.N[j + 2];
      if (cam.K) { var vx = cam.K * R[6] - G.X[j], vy = cam.K * R[7] - G.X[j + 1], vz = cam.K * R[8] - G.X[j + 2]; nz = (vx * G.N[j] + vy * G.N[j + 1] + vz * G.N[j + 2]) / Math.sqrt(vx * vx + vy * vy + vz * vz); }
      if (nz < 0.15) { g[i] = NaN; continue; }
      pproj(cam, G.X[j], G.X[j + 1], G.X[j + 2], ctx, q); var v = ctx.bil(rw, q[0], q[1]); g[i] = v; if (v !== v) continue; sum += v; m++;
      if (nz > F.minFacing && smp.at(q[0], q[1]) > 0 && smp.at(q[0] - er, q[1]) > 0 && smp.at(q[0] + er, q[1]) > 0 && smp.at(q[0], q[1] - er) > 0 && smp.at(q[0], q[1] + er) > 0) ok[i] = 1;
    }
    var mu = m ? sum / m : 0; for (i = 0; i < n; i++) if (g[i] !== g[i]) g[i] = mu;
    return { g: g, ok: ok, w: G.w, h: G.h };
  }
  function features(T, lam) {
    var w = T.w, h = T.h, n = w * h, a = blur(T.g, w, h, lam), b = blur(T.g, w, h, 4 * lam), d = new Float32Array(n), dd = new Float32Array(n), xx = new Float32Array(n), xy = new Float32Array(n), t = new Float32Array(n), i, x, y;
    for (i = 0; i < n; i++) { d[i] = a[i] - b[i]; dd[i] = d[i] * d[i]; }
    var v = blur(dd, w, h, 8);
    for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) { i = y * w + x; var gx = d[i + 1] - d[i - 1], gy = d[i + w] - d[i - w]; xx[i] = gx * gx - gy * gy; xy[i] = 2 * gx * gy; t[i] = gx * gx + gy * gy; }
    xx = blur(xx, w, h, 4); xy = blur(xy, w, h, 4); t = blur(t, w, h, 4);
    for (i = 0; i < n; i++) { d[i] /= Math.sqrt(v[i] + 1e-2); xx[i] /= t[i] + 1e-4; xy[i] /= t[i] + 1e-4; }
    return { w: w, h: h, d: d, c: xx, s: xy, ok: T.ok };
  }
  /* 가짜 머리 — 보이는 범위 안에서 뒤집음(결 방향도 같이) */
  function flip(f, fx, fy) {
    var w = f.w, h = f.h, cs = 0, sn = 0, n = w * h, i, x, y, o = { w: w, h: h, d: new Float32Array(n), c: new Float32Array(n), s: new Float32Array(n), ok: new Uint8Array(n) }, y0 = h, y1 = 0;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) if (f.ok[y * w + x]) { var a = 2 * Math.PI * x / w; cs += Math.cos(a); sn += Math.sin(a); if (y < y0) y0 = y; if (y > y1) y1 = y; }
    var c2 = Math.round(2 * Math.atan2(sn, cs) / 2 / Math.PI * w), sg = fx !== fy ? -1 : 1;
    for (y = 0; y < h; y++) { var yy = fy ? y0 + y1 - y : y; if (yy < 0 || yy >= h) continue; for (x = 0; x < w; x++) { var xx = fx ? (((c2 - x) % w) + w) % w : x, p = y * w + x, q = yy * w + xx; o.d[p] = f.d[q]; o.c[p] = f.c[q]; o.s[p] = sg * f.s[q]; o.ok[p] = f.ok[q]; } }
    return o;
  }

  /* ── ③ 칸 투표 ── */
  function cells(A, B) {
    var w = A.w, h = A.h, C = F.cell, S = F.search, out = [], x0, y0, n = (C / 2) * (C / 2), ia = new Int32Array(n), ax = new Int32Array(n), ay = new Int32Array(n);
    for (y0 = S; y0 + C + S <= h; y0 += F.stride) for (x0 = 0; x0 < w; x0 += F.stride) {
      var m = 0, x, y; for (y = 0; y < C; y += 2) for (x = 0; x < C; x += 2) { var xx = (x0 + x) % w, p = (y0 + y) * w + xx; if (A.ok[p]) { ia[m] = p; ax[m] = xx; ay[m] = y0 + y; m++; } }
      if (m < 0.6 * n) continue;
      var bst = -9, bx = 0, by = 0, cnt = 0, sc = function (dx, dy) {
        var k, N = 0, a1 = 0, b1 = 0, aa = 0, bb = 0, ab = 0, c1 = 0, s1 = 0, c2 = 0, s2 = 0, e1 = 0, e2 = 0, cc = 0;
        for (k = 0; k < m; k++) { var u = ax[k] + dx; if (u < 0) u += w; else if (u >= w) u -= w; var q = (ay[k] + dy) * w + u; if (!B.ok[q]) continue; var i = ia[k], va = A.d[i], vb = B.d[q], ca = A.c[i], sa = A.s[i], cb = B.c[q], sb = B.s[q]; N++; a1 += va; b1 += vb; aa += va * va; bb += vb * vb; ab += va * vb; c1 += ca; s1 += sa; c2 += cb; s2 += sb; e1 += ca * ca + sa * sa; e2 += cb * cb + sb * sb; cc += ca * cb + sa * sb; }
        if (N < 0.5 * n) return -9;
        var r1 = (ab - a1 * b1 / N) / Math.sqrt((aa - a1 * a1 / N) * (bb - b1 * b1 / N) + 1e-9), r2 = (cc - (c1 * c2 + s1 * s2) / N) / Math.sqrt((e1 - (c1 * c1 + s1 * s1) / N) * (e2 - (c2 * c2 + s2 * s2) / N) + 1e-9);
        return 0.5 * r1 + 0.5 * r2;
      };
      for (var dy = -S; dy <= S; dy += 2) for (var dx = -S; dx <= S; dx += 2) { var v = sc(dx, dy); if (v > -9) cnt++; if (v > bst) { bst = v; bx = dx; by = dy; } }
      if (cnt < 60) continue;
      out.push({ x: x0 + C / 2, y: y0 + C / 2, dx: bx, dy: by, v: bst });
    }
    return out;
  }
  function vote(cs) {
    if (cs.length < F.minCells) return { rate: 0, n: cs.length, inl: [] };
    var bk = -1, bi = 0, i; for (i = 0; i < cs.length; i++) { var k = 0, q = cs[i]; cs.forEach(function (c) { if (Math.hypot(c.dx - q.dx, c.dy - q.dy) <= F.tol) k++; }); if (k > bk) { bk = k; bi = i; } }
    var z = cs[bi], inl = cs.filter(function (c) { return Math.hypot(c.dx - z.dx, c.dy - z.dy) <= F.tol; }), md = function (key) { var a = inl.map(function (c) { return c[key]; }).sort(function (p, q) { return p - q; }); return a[a.length >> 1]; };
    return { rate: bk / cs.length, n: cs.length, inl: inl, dx: md('dx'), dy: md('dy') };
  }
  function near(cs, z) { if (!cs.length) return 0; return cs.filter(function (c) { return Math.hypot(c.dx - z.dx, c.dy - z.dy) <= F.tol + 1; }).length / cs.length; }

  /* ── ⑤ 얼굴 + 머리 같이 풀기 (Δyaw·Δpitch·Δroll·세로 · 배율 고정) ── */
  function joint(ctx, A, B0, hair, face, vert) {
    var p = [0, 0, 0, 0, 0], idx = (ctx.yawFixed ? [1, 2] : [0, 1, 2]).concat(vert ? [4] : []), H = [0.05, 0.05, 0.05, 0, 0.2], pr = [6, 6, 6, 1, 6], nH = hair.src.length, nF = face ? face.src.length : 0;
    var wH = 60 / Math.max(1, nH), wF = nF ? 60 * F.face / nF : 0, rH = new Float64Array(nH), rF = new Float64Array(nF);
    var res = function (q) { var B = ctx.camWith(B0, q), o = []; ctx.perpRes(A, B, hair.src, hair.dst, ctx.yTop, ctx.CY, rH); for (var i = 0; i < nH; i++) o.push(rH[i]); if (nF) { ctx.perpRes(A, B, face.src, face.dst, ctx.yTop, ctx.CY, rF); for (i = 0; i < nF; i++) o.push(rF[i]); } idx.forEach(function (j) { o.push(q[j] / pr[j]); }); return o; };
    for (var it = 0; it < 12; it++) {
      var r0 = res(p), m = r0.length, w = r0.map(function (v, i) { return i >= nH + nF ? 1 : (i < nH ? wH : wF) * Math.min(1, 4 / Math.max(1e-9, Math.abs(v))); });
      var J = idx.map(function (j) { var q = p.slice(); q[j] += H[j]; return res(q).map(function (v, i) { return (v - r0[i]) / H[j]; }); });
      var M = idx.map(function (_, a) { return idx.map(function (_, b) { var s = 0; for (var i = 0; i < m; i++) s += w[i] * J[a][i] * J[b][i]; return s; }); }), g = idx.map(function (_, a) { var s = 0; for (var i = 0; i < m; i++) s += w[i] * J[a][i] * r0[i]; return s; }), d = solve(M, g); if (!d) break;
      idx.forEach(function (j, a) { p[j] -= d[a]; }); if (d.every(function (v) { return Math.abs(v) < 0.01; })) break;
    }
    return p;
  }
  function pairs(ctx, S, A, B, V) {   // 모인 칸 → 두 사진 px
    var G = grid(S), pB = pcam(B, S.U, ctx.faceB), id = function (x, y) { x = ((x % G.w) + G.w) % G.w; y = Math.max(0, Math.min(G.h - 1, y)); return 3 * (y * G.w + x); };
    var ort = function (cam, j) { var q = [0, 0]; ctx.proj(cam, G.X[j], G.X[j + 1] + ctx.CY, G.X[j + 2], ctx.yTop, ctx.CY, q); return q; }, per = function (j) { var q = [0, 0]; pproj(pB, G.X[j], G.X[j + 1], G.X[j + 2], ctx, q); return q; };
    return { src: V.inl.map(function (c) { return ort(A, id(c.x, c.y)); }), dst: V.inl.map(function (c) { var j0 = id(c.x, c.y), o = ort(B, j0), a = per(j0), b = per(id(c.x + c.dx, c.y + c.dy)); return [o[0] + b[0] - a[0], o[1] + b[1] - a[1]]; }) };
  }

  /* ctx = { A, B0, rawA, rawB, smpA, smpB, face, yTop, CY, shape, cmPerUnit, proj, bil, camWith, perpRes, median } → { ok, p, … } */
  F.solve = function (ctx) {
    var S = ctx.shape, A = ctx.A, t0 = Date.now(), lam = F.waves[0], TA = unwrap(ctx, S, A, ctx.rawA, ctx.smpA, ctx.faceA), fA = features(TA, lam), looks = [], fakeMax = 0, best = null;
    var look = function (p) {
      var B = ctx.camWith(ctx.B0, p), T = unwrap(ctx, S, B, ctx.rawB, ctx.smpB, ctx.faceB), fB = features(T, lam), cs = cells(fA, fB), V = vote(cs), fk = 0;
      [[1, 0], [0, 1], [1, 1]].forEach(function (q) { fk = Math.max(fk, vote(cells(fA, flip(fB, q[0], q[1]))).rate); });
      fakeMax = Math.max(fakeMax, fk); var r = { p: p, B: B, T: T, cs: cs, V: V, fake: fk }; looks.push({ p: p, rate: V.rate, n: V.n, fake: fk }); if (!best || V.rate > best.V.rate) best = r; return r;
    };
    F.starts.filter(function (q) { return !ctx.yawFixed || !q[0]; }).forEach(function (q) { look([q[0], q[1], 0, 0, 0]); });
    var out = { ok: false, looks: looks, shape: S.src };
    var fin = function (why) { out.why = why; out.fake = fakeMax; out.rate = best ? best.V.rate : 0; out.cells = best ? best.V.n : 0; out.ms = Date.now() - t0; return out; };
    if (!best || best.V.n < F.minCells) return fin('겹친 머리가 적음(칸 ' + (best ? best.V.n : 0) + ' < ' + F.minCells + ')');
    var vert = !!ctx.face, p = null, h = null;
    var clamp = function (q) { return Math.max(Math.abs(q[0]), Math.abs(q[1]), Math.abs(q[2])) <= 2 * F.maxDeg; };
    for (var it = 0; it < 3; it++) { if (!best.V.inl.length) break; h = pairs(ctx, S, A, best.B, best.V); p = joint(ctx, A, ctx.B0, h, ctx.face, vert); if (!clamp(p)) break; var b0 = best; look(p); if (best === b0) break; }
    h = pairs(ctx, S, A, best.B, best.V); p = joint(ctx, A, ctx.B0, h, ctx.face, vert);
    if (vert && Math.abs(p[4] * ctx.B0.sy * ctx.cmPerUnit) > F.maxVertCm) { vert = false; p = joint(ctx, A, ctx.B0, h, ctx.face, false); }
    // 안 쓴 파장으로 재확인 · 좌/우 반
    var f2A = features(TA, F.waves[1]), f2B = features(best.T, F.waves[1]), c2 = cells(f2A, f2B), chk = near(c2, best.V), chkF = 0; [[1, 0], [0, 1], [1, 1]].forEach(function (q) { chkF = Math.max(chkF, near(cells(f2A, flip(f2B, q[0], q[1])), best.V)); });
    var mid = best.cs.map(function (c) { return (c.x + 0) % TA.w; }).sort(function (a, b) { return a - b; })[best.cs.length >> 1], hv = Math.min(near(best.cs.filter(function (c) { return c.x % TA.w <= mid; }), best.V), near(best.cs.filter(function (c) { return c.x % TA.w > mid; }), best.V));
    var med = function (B, k) { return ctx.median(ctx.perpRes(A, B, k.src, k.dst, ctx.yTop, ctx.CY, new Float64Array(k.src.length))); }, B1 = ctx.camWith(ctx.B0, p);
    var cols = {}; best.V.inl.forEach(function (c) { cols[c.x] = 1; }); var span = Object.keys(cols).length;
    Object.assign(out, { p: p, hair: h, span: span, h0: med(ctx.B0, h), h1: med(B1, h), f0: ctx.face ? med(ctx.B0, ctx.face) : 0, f1: ctx.face ? med(B1, ctx.face) : 0, check: chk, checkFake: chkF, half: hv, shift: [best.V.dx * F.step, best.V.dy * F.step] });
    var lim = ctx.face ? F.maxDeg : F.maxDegNoFace, big = Math.max(Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])), r = best.V.rate, W = [];
    if (r < Math.max(F.minRate, fakeMax + F.margin)) W.push('칸 일치가 가짜 기준선을 못 넘음');
    if (chk < Math.max(F.minCheck, chkF + F.margin)) W.push('다른 파장에서 안 맞음');
    if (span < 3) W.push('맞은 칸이 한곳에 몰림');
    if (big > lim) W.push('회전 ' + big.toFixed(1) + '° > ' + lim + '°');
    if (ctx.face && out.f1 > out.f0 + F.faceWorse) W.push('얼굴이 나빠짐');
    if (!(out.h1 <= out.h0 * (1 - F.hairGain) || out.h1 <= 1)) W.push('머리가 안 줄음');
    out.ok = !W.length; return fin(W.join('·'));
  };
  F._t = { unwrap: unwrap, features: features, cells: cells, vote: vote, flip: flip, grid: grid, hOf: hOf, minCurv: minCurv };
  return F;
})();
window.HAIR_VOTE = HAIR_VOTE;
