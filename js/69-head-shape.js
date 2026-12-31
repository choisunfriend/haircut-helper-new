/* 69-head-shape.js (2026-12-31) — [머리형] 헤어 조각을 입체로 만들어 이은 두상 + 머리 결로 하는 각도 미세조정
   사용자: "매끈한 두상을 미리 만들지 말고, 저걸로만 헐을 만들 수 있는지" → "뒤가 넓고 앞쪽으로 갈 수록 좁아져. 저게 실제와 가장 가까워" → "이 방식이 꼭 들어가야돼"
   왜: 13c 헐은 높이마다 타원(폭·깊이)을 쌓은 것이라 앞이 좁고 뒤가 넓은 머리를 못 그림. 12-30 68 투표는 두피 타원에서 출발했음(뺌).
   ① build — 사진마다 머리 조각을 윤곽에서 부풀려(∇²h² = −4) 방향별 반지름으로 옮기고, 이어 붙인 뒤 다른 사진 윤곽에 맞게 휨. 타원·표준 두상은 안 씀.
   ② fit   — 1차(얼굴 점) 각도 근처에서만 yaw·숙임·기울임을 조금씩 바꿔 가며 ①을 다시 만들고, 겹친 자리의 <b>결 방향</b>(주) + <b>음영</b>(보조)이
             가장 잘 맞는 각도를 고름. 매끈한 면끼리는 미끄러져도 붙으므로 모양의 맞음은 각도 고르기에 안 씀.
   ③ depth — 13c가 가닥을 올릴 때 타원 깊이 대신 이 겉면을 씀. 65는 그리는 두상이 이 겉면 밖으로 못 나오게 함.
   한계: 어느 사진에도 안 찍힌 자리(대개 정수리 한쪽)는 이웃에서 이음 · 한 올 단위로 맞추지 않음.
   결 기준(실사 4장을 머리 폭 240·149·84px로 줄여 각도를 0~12° 틀어 잼): 이득 0.05 넘을 때만 넣으면 8° 넘게 틀린 각도 10° → 4~5° · 3° 안이던 각도는 그대로(2° → 2°).
     아무 때나 넣으면(0.01) 작은 사진에서 맞던 각도가 2° → 3.4°로 나빠졌음. 윤곽만으로는 각도가 안 나아졌음(미끄러짐) → 결이 없으면 각도는 1차 그대로, ①겉면은 그대로 만듦(겉면 차 0.5cm로 같음).
   끄기 HEAD_SHAPE.on=false(전부) · .useDepth=false(③) · .useFit=false(②) · 기록 HEAD_SHAPE.last · HEAD_SHAPE.lines().join('\n') */
var HEAD_SHAPE = (function () {
  'use strict';
  var W = window, D = Math.PI / 180;
  var H = Object.assign({
    on: true, useDepth: true, useFit: true,
    step: 4, elBot: -72, elBlend: 16, dphi: 4, iters: 30, sig: [26, 12], lam: 0.5, shiftMax: 0.04, hullTol: 0.04, lowCut: 1.5,
    minViews: 3,
    core: 0.035,                    // 머리 가장자리(살과 섞이는 자리)를 폭의 이만큼 빼고 결을 잼
    yawSpan: 12, tiltSpan: 4, prior: 10, priorTilt: 6, minPts: 150, minRawPx: 39, minGain: 0.05, faceWorse: 1.5,
    maxLW: 1.12, backBulge: 1.06,
    kFront: 1.25, kBack: 0.85, kSide: 0.85, sdK: 0.15, sdB: 0.3, shapePrior: 0.03,
    warnMiss: 0.115, dropMiss: 0.14, lowOri: 0.6, wideSpan: 36, moveCost: 0.006, rescueGain: 0.15, rescueOri: 0.75, exclude: [],   // 헐로 하는 확인(아래 H.check)
    axisWarn: 15, axisSharp: 1.3,
    centerK: 1.45, persp: 8, faceDepth: 0.75,
    gap: 0.02, cur: null, last: null, ver: 0
  }, W.HEAD_SHAPE || {});
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  /* ── 카메라: { R(9), cx, crownY, s, sy } · 두상 중심의 사진 자리 ── */
  /* dy = 이어 만드는 중심이 앱 중심(CY)에서 떨어진 높이. 앱 중심은 타원 높이에 딸려 있어서 안 쓰고, 정수리에서 머리 반폭의 centerK배 아래로 잡음 */
  function cam2(c, yTop, CY, dy) { dy = dy || 0; return { R: c.R, cx: c.cx + c.R[1] * dy / c.s, y0: c.crownY + (yTop - CY - c.R[4] * dy) / c.sy, s: c.s, sy: c.sy, K: c.K || 0 }; }

  /* 길이 단위 = 귀 높이 위 머리 반폭의 0.94(사진들의 중앙값) — 타원 치수를 안 씀 */
  function sizeOf(list, yTop, CY) {
    var U = NaN; for (var it = 0; it < 3; it++) {   // 폭을 잴 아래 끝이 폭에 딸려 있어 세 번 되풀이
      var a = []; list.forEach(function (v) { var c = cam2(v.cam, yTop, CY), st = Math.max(1, Math.round(v.iw / 400)), x0 = 1e9, x1 = -1, bot = U === U ? Math.min(v.ih, v.cam.crownY + 1.3 * U / v.cam.sy) : Math.min(v.ih, v.cam.crownY + 0.55 / v.cam.sy); for (var y = 0; y < bot; y += st) for (var x = 0; x < v.iw; x += st) if (v.smp.at(x, y) > 0) { if (x < x0) x0 = x; if (x > x1) x1 = x; } if (x1 > x0) a.push(0.47 * (x1 - x0) * c.s); });
      if (!a.length) return NaN; a.sort(function (p, q) { return p - q; }); U = a.length % 2 ? a[a.length >> 1] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
    }
    return U;
  }
  H.sizeOf = sizeOf;
  /* ── ①-1 조각 부풀리기 : 폭 ≈ 90칸으로 줄여서 ── */
  function patch(v, yTop, CY, U) {
    var c = cam2(v.cam, yTop, CY, yTop - CY - H.centerK * U), q = U / 45, st = q / c.s, W0 = 144, hw = W0 / 2, M = new Uint8Array(W0 * W0), x, y, i;   // 격자 한 칸 = q(모델 길이), 가운데 = 두상 중심
    var x0 = W0, x1 = -1, yy0 = W0, yy1 = -1, low = hw + H.lowCut * U / q, up = 70;                                         // 세로 가운데는 아래로 치우침(up)
    for (y = 0; y < W0; y++) for (x = 0; x < W0; x++) { if (y - up > low - hw) continue; var px = c.cx + (x - hw) * st, py = c.y0 + (y - up) * q / c.sy; if (px < 0 || py < 0 || px >= v.iw || py >= v.ih) continue; if (v.smp.at(px, py) > 0) { M[y * W0 + x] = 1; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < yy0) yy0 = y; if (y > yy1) yy1 = y; } }
    if (x1 - x0 < 20) return null;
    // 볼록 껍질 = 조각 + 이마·얼굴로 열린 자리
    var P = []; for (y = yy0; y <= yy1; y++) { var a = -1, b = -1; for (x = x0; x <= x1; x++) if (M[y * W0 + x]) { if (a < 0) a = x; b = x; } if (a >= 0) { P.push([a, y]); if (b > a) P.push([b, y]); } }
    P.sort(function (p, r) { return p[0] - r[0] || p[1] - r[1]; });
    var half = function (Q) { var h = []; Q.forEach(function (p) { while (h.length > 1) { var u = h[h.length - 2], w = h[h.length - 1]; if ((w[0] - u[0]) * (p[1] - u[1]) - (w[1] - u[1]) * (p[0] - u[0]) <= 0) h.pop(); else break; } h.push(p); }); return h; };
    var lo = half(P), hi = half(P.slice().reverse()), hull = lo.slice(0, -1).concat(hi.slice(0, -1)), dom = new Uint8Array(W0 * W0);
    for (y = yy0; y <= yy1; y++) { var xs = []; for (i = 0; i < hull.length; i++) { var p = hull[i], r = hull[(i + 1) % hull.length]; if ((p[1] <= y && r[1] >= y) || (r[1] <= y && p[1] >= y)) { if (p[1] === r[1]) { xs.push(p[0], r[0]); } else xs.push(p[0] + (r[0] - p[0]) * (y - p[1]) / (r[1] - p[1])); } } if (xs.length) { var l = Math.ceil(Math.min.apply(null, xs) - 1e-6), g = Math.floor(Math.max.apply(null, xs) + 1e-6); for (x = l; x <= g; x++) dom[y * W0 + x] = 1; } }
    // 바깥 테두리: 조각과 2칸 안이면 벽과 닿은 진짜 윤곽(높이 0) · 아래쪽과 얼굴 쪽은 열어 둠
    var nearM = function (x, y) { for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) if (M[(y + dy) * W0 + x + dx]) return true; return false; };
    var Z = new Float32Array(W0 * W0), id = [], nb = [], cnt = [];
    for (y = yy0; y <= yy1; y++) for (x = x0; x <= x1; x++) { i = y * W0 + x; if (!dom[i]) continue; var L = [], n = 0; [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (o) { var j = (y + o[1]) * W0 + x + o[0]; if (dom[j]) { L.push(j); n++; } else if (o[1] !== 1 && nearM(x + o[0], y + o[1])) n++; }); id.push(i); nb.push(L); cnt.push(Math.max(1, n)); Z[i] = 400; }
    for (var it = 0; it < 260; it++) { for (var k = 0; k < id.length; k++) { var sum = 4, Lk = nb[k]; for (var m = 0; m < Lk.length; m++) sum += Z[Lk[m]]; Z[id[k]] += 1.88 * (sum / cnt[k] - Z[id[k]]); } }
    for (k = 0; k < id.length; k++) Z[id[k]] = Math.sqrt(Math.max(0, Z[id[k]])) * q;
    return { c: c, at: function (u, w) { var fx = u / q + hw, fy = up - w / q, X = Math.floor(fx), Y = Math.floor(fy); if (X < 0 || Y < 0 || X >= W0 - 1 || Y >= W0 - 1) return -1; var j = Y * W0 + X; if (!M[Math.round(fy) * W0 + Math.round(fx)]) return -1; fx -= X; fy -= Y; return (Z[j] * (1 - fx) + Z[j + 1] * fx) * (1 - fy) + (Z[j + W0] * (1 - fx) + Z[j + W0 + 1] * fx) * fy; } };
  }
  /* ── ①-2 윤곽: 중심에서 φ 방향으로 가장 먼 머리 칸 · 얼굴 쪽 안 경계는 뺌 ── */
  function outline(v, c, U) {
    var all = [], ph, rMax = 2.6 * U / c.s, st = Math.max(0.5, U / c.s / 160);
    for (ph = -28; ph <= 208; ph += H.dphi) {
      var cs = Math.cos(ph * D), sn = Math.sin(ph * D), hit = -1, edge = false;
      for (var r = st; r < rMax; r += st) { var x = c.cx + r * cs, y = c.y0 - r * sn; if (x < 0 || y < 0 || x >= v.iw || y >= v.ih) break; if (v.smp.at(x, y) > 0) { hit = r; edge = x < 2 || y < 2 || x > v.iw - 3 || y > v.ih - 3; } }
      if (hit > 0 && !edge) all.push({ ph: ph, u: hit * cs * c.s, v: hit * sn * c.sy });
    }
    all.forEach(function (p) {
      p.r = Math.hypot(p.u, p.v); var best = 1e9;
      for (var a = p.ph - 60; a <= p.ph + 60; a += 6) { var ca = Math.cos(a * D), sa = Math.sin(a * D), sup = -1e9; all.forEach(function (q) { sup = Math.max(sup, q.u * ca + q.v * sa); }); best = Math.min(best, sup - (p.u * ca + p.v * sa)); }
      p.ok = best < H.hullTol * U * (p.ph > 40 && p.ph < 140 ? 3 : 1);
    });
    return all.filter(function (p) { return p.ok; });
  }
  /* 사진마다 한 번만 재는 것(각도와 상관없음) */
  function prep(v, yTop, CY, U) { var pt = patch(v, yTop, CY, U); if (!pt) return null; var o = outline(v, pt.c, U); return o.length < 12 ? null : { name: v.name, cam: v.cam, smp: v.smp, c: pt.c, at: pt.at, pts: o }; }
  function gridOf(step) {
    var nA = Math.round(360 / step), nE = Math.floor((90 - H.elBot) / step) + 1, dir = new Float32Array(3 * nA * nE);
    for (var j = 0; j < nE; j++) for (var i = 0; i < nA; i++) { var e = (90 - j * step) * D, a = (i * step - 180) * D, q = 3 * (j * nA + i); dir[q] = Math.cos(e) * Math.sin(a); dir[q + 1] = Math.sin(e); dir[q + 2] = Math.cos(e) * Math.cos(a); }
    return { nA: nA, nE: nE, n: nA * nE, dir: dir, step: step };
  }
  /* ── ①-3 잇기 + 휘기 ── */
  function join(PV, U, step, iters) {
    var G = gridOf(step), n = G.n, dir = G.dir, R = new Float32Array(n), w = new Float32Array(n), R2 = new Float32Array(n), i, j, it;
    PV.forEach(function (p) {
      var Q = p.c.R, K = p.c.K, pc = p.k == null ? 1 : p.k, pb = (p.b || 0) * U;
      for (i = 0; i < n; i++) {
        var a = 3 * i, du = Q[0] * dir[a] + Q[1] * dir[a + 1] + Q[2] * dir[a + 2], dv = Q[3] * dir[a] + Q[4] * dir[a + 1] + Q[5] * dir[a + 2], dz = Q[6] * dir[a] + Q[7] * dir[a + 1] + Q[8] * dir[a + 2]; if (dz < 0.12) continue;
        var f = function (r) { var m = K ? K / (K - r * dz) : 1, h = p.at(r * du * m, r * dv * m); return h < 0 ? NaN : r * dz - pb - pc * h; }, lo = NaN, hi = NaN;
        for (var r = 2.2 * U; r > 0.3 * U; r -= 0.07 * U) { var t = f(r); if (t !== t) { if (hi === hi) { hi = NaN; } continue; } if (t > 0) hi = r; else { lo = r; break; } }
        if (!(lo === lo && hi === hi)) continue;
        for (var k = 0; k < 7; k++) { var md = (lo + hi) / 2, tm = f(md); if (tm !== tm || tm > 0) hi = md; else lo = md; }
        var ww = dz * dz; R[i] += ww * lo; R2[i] += ww * lo * lo; w[i] += ww;
      }
    });
    var seen = new Uint8Array(n), mean = 0, c = 0, vr = 0; for (i = 0; i < n; i++) if (w[i] > 0) { R[i] /= w[i]; vr += Math.sqrt(Math.max(0, R2[i] / w[i] - R[i] * R[i])) / U; seen[i] = 1; mean += R[i]; c++; }
    if (c < 0.2 * n) return null; mean /= c;
    var nA = G.nA, nE = G.nE; for (i = 0; i < n; i++) if (!seen[i]) R[i] = mean;
    var relax = function (all, k) { for (; k > 0; k--) for (var y = 0; y < nE; y++) { var ce = Math.max(0.05, Math.cos((90 - y * step) * D)); for (var x = 0; x < nA; x++) { var q = y * nA + x; if (!all && seen[q]) continue; var wx = 1 / (ce * ce), l = R[y * nA + (x + nA - 1) % nA], rr = R[y * nA + (x + 1) % nA], u = y ? R[q - nA] : R[(x + nA / 2 | 0) % nA], d = y < nE - 1 ? R[q + nA] : R[q], av = (wx * (l + rr) + u + d) / (2 * wx + 2); R[q] += (all ? 0.5 : 1) * (av - R[q]); } } };
    relax(false, 120); relax(true, 2);
    var sideOn = PV.some(function (p) { return Math.abs(p.c.R[8]) < 0.34; }), views = PV.map(function (p) { return { p: p, dx: 0, dy: 0 }; }), nb = Math.round(360 / H.dphi);
    var resid = function (o) {
      var m = new Float32Array(nb), id = new Int32Array(nb).fill(-1), Q = o.p.c.R, K = o.p.c.K, out = [];
      for (var q = 0; q < n; q++) { var r = R[q], X = dir[3 * q] * r, Y = dir[3 * q + 1] * r, Z = dir[3 * q + 2] * r, g = K ? K / (K - (Q[6] * X + Q[7] * Y + Q[8] * Z)) : 1, u = (Q[0] * X + Q[1] * Y + Q[2] * Z) * g, v = (Q[3] * X + Q[4] * Y + Q[5] * Z) * g, b = ((Math.round(Math.atan2(v, u) / D / H.dphi) % nb) + nb) % nb, h = u * u + v * v; if (h > m[b]) { m[b] = h; id[b] = q; } }
      o.p.pts.forEach(function (p) { var b = ((Math.round(p.ph / H.dphi) % nb) + nb) % nb; if (id[b] < 0) return; var pr = Math.sqrt(m[b]) + o.dx * Math.cos(p.ph * D) + o.dy * Math.sin(p.ph * D); out.push({ q: id[b], d: Math.log(p.r / Math.max(1e-6, pr)), e: p.r - pr, ph: p.ph }); });
      return out;
    };
    if (iters < 0) {   // 조각 모양 고르기용 점수: 다른 사진 윤곽과의 차 + 겹친 조각끼리의 차
      var co = 0, cn = 0; views.forEach(function (o) { resid(o).forEach(function (r) { co += Math.min(0.3, Math.abs(r.e) / U); cn++; }); }); return co / Math.max(1, cn) + vr / c;
    }
    for (it = 0; it < iters; it++) {
      var src = []; views.forEach(function (o) {
        var rs = resid(o), A = 0, B = 0, C = 0, P = 0, S = 0, L = rs.length; rs.forEach(function (r) { var c = Math.cos(r.ph * D), s = Math.sin(r.ph * D); A += c * c; B += c * s; C += s * s; P += c * r.e; S += s * r.e; }); A += L; C += L;
        var dt = A * C - B * B, lim = H.shiftMax * U; o.dx = clamp(o.dx + 0.3 * (C * P - B * S) / dt, -lim, lim); o.dy = clamp(o.dy + 0.3 * (A * S - B * P) / dt, -lim, lim); src = src.concat(rs);
      });
      if (H.maxLW && !sideOn) {   // 완전한 옆모습(70~110°)이 없으면 뒤통수 가운데 깊이는 안 찍힌 것 — 앞뒤 ≤ 폭 × maxLW 로만 막음
        var wd = 0, zf = 0; for (i = 0; i < n; i++) if (dir[3 * i + 1] > 0) { wd = Math.max(wd, Math.abs(dir[3 * i] * R[i])); zf = Math.max(zf, dir[3 * i + 2] * R[i]); }
        // 넘친 칸만 자르면 뒤통수가 칼로 자른 벽이 되고(12-31 실사·펌), 전체를 당기면 가운데가 모서리보다 들어감 → 가운데만, 뒤 모서리보다 조금 나온 데까지만 매끄럽게
        var zc = 0, zk = 0; for (i = 0; i < n; i++) { var zz = -dir[3 * i + 2] * R[i], sx = Math.abs(dir[3 * i]) / (Math.hypot(dir[3 * i], dir[3 * i + 2]) || 1); if (dir[3 * i + 2] < 0 && Math.abs(dir[3 * i + 1]) < 0.6) { if (sx < 0.35) zc = Math.max(zc, zz); else if (sx > 0.5) zk = Math.max(zk, zz); } }
        var lim2 = 2 * wd * H.maxLW - zf, over = 1 - Math.max(lim2, H.backBulge * zk) / zc; if (over > 0) for (i = 0; i < n; i++) if (dir[3 * i + 2] < 0) { var c2 = 1 - dir[3 * i] * dir[3 * i] / (dir[3 * i] * dir[3 * i] + dir[3 * i + 2] * dir[3 * i + 2]); R[i] *= 1 - 0.6 * over * c2 * c2; }
      }
      var kap = 1 / Math.pow((it < iters / 2 ? H.sig[0] : H.sig[1]) * D, 2);
      for (i = 0; i < n; i++) { var sw = 0, sd = 0; for (j = 0; j < src.length; j++) { var t2 = 3 * src[j].q, e = (dir[3 * i] * dir[t2] + dir[3 * i + 1] * dir[t2 + 1] + dir[3 * i + 2] * dir[t2 + 2] - 1) * kap; if (e < -6) continue; var ws = Math.exp(e); sw += ws; sd += ws * src[j].d; } if (sw) R[i] *= Math.exp(clamp(0.7 * sd / (sw + H.lam), -0.1, 0.1)); }
    }
    relax(false, 40);
    // 뒤통수 가운데는 윤곽에 안 찍힘 → 두 뒤 모서리를 잇는 선보다 안으로 패이지 않게(위에서 본 하트 모양 막기)
    if (!sideOn) for (var y9 = 0; y9 < nE; y9++) { var e9 = 90 - y9 * step; if (e9 > 75 || e9 < -40) continue; var Q9 = [], m9 = Math.round(60 / step); for (i = -m9; i <= m9; i++) { var c9 = (i + nA) % nA, t9 = i * step * D, r9 = R[y9 * nA + c9]; Q9.push([Math.sin(t9) * r9, Math.cos(t9) * r9, y9 * nA + c9, t9]); }   // 칸 0 = 방위 -180° = 정후면
      for (i = 1; i < Q9.length - 1; i++) { var up9 = 0; for (var a9 = 0; a9 < i; a9++) for (var b9 = i + 1; b9 < Q9.length; b9++) { var A9 = Q9[a9], B9 = Q9[b9], sn = Math.sin(Q9[i][3]), cs = Math.cos(Q9[i][3]), dn = sn * (B9[1] - A9[1]) - cs * (B9[0] - A9[0]); if (Math.abs(dn) < 1e-9) continue; var rr9 = (A9[0] * (B9[1] - A9[1]) - A9[1] * (B9[0] - A9[0])) / dn; if (rr9 > up9 && rr9 < 1.4 * R[Q9[i][2]]) up9 = rr9; } if (up9 > R[Q9[i][2]]) R[Q9[i][2]] = up9; } }
    relax(true, 2);
    var e2 = 0, m2 = 0; views.forEach(function (o) { resid(o).forEach(function (r) { e2 += r.e * r.e; m2++; }); });
    var B = { R: R, seen: seen, nA: nA, nE: nE, step: step, U: U, rms: Math.sqrt(e2 / Math.max(1, m2)), views: PV.map(function (p) { return p.name; }) };
    B.r = function (x, y, z) {   // 방향(단위 아니어도 됨) → 겉면 반지름
      var l = Math.sqrt(x * x + y * y + z * z) || 1, v = (90 - Math.asin(clamp(y / l, -1, 1)) / D) / step, u = (Math.atan2(x, z) / D + 180) / step, j0, i0, f, g; if (v > nE - 1.001) v = nE - 1.001; j0 = v | 0; i0 = Math.floor(u); f = u - i0; g = v - j0; i0 = ((i0 % nA) + nA) % nA; var i1 = (i0 + 1) % nA, a = j0 * nA, b = a + nA;
      return (R[a + i0] * (1 - f) + R[a + i1] * f) * (1 - g) + (R[b + i0] * (1 - f) + R[b + i1] * f) * g;
    };
    return B;
  }
  /* 조각마다 볼록한 정도 k와 가장 넓은 자리의 앞뒤 b — 공처럼 부풀리면 뒤통수 가운데가 튀어나오고 '뒤가 넓고 앞이 좁은' 모양이 사라짐. 이웃 사진 윤곽에 맞춰 한 값씩 */
  function k0(p) { var f = p.c.R[8]; return f > 0.85 ? H.kFront : f < -0.85 ? H.kBack : H.kSide; }   // 정면·후면 한가운데의 볼록함은 윤곽에 안 찍힘 → 확인받은 두상(12-31 사용자)의 값에서 출발
  function shapeUp(PV, U) {
    var cost = function () { var v = join(PV, U, 8, -1), pr = 0; PV.forEach(function (p) { pr += Math.pow((p.k - k0(p)) / H.sdK, 2) + Math.pow(p.b / H.sdB, 2); }); return typeof v === 'number' ? v + H.shapePrior * pr / PV.length : 9; };
    PV.forEach(function (p) { p.k = k0(p); p.b = 0; }); var best = cost();
    [0.2, 0.1, 0.05].forEach(function (h) { for (var rd = 0; rd < 2; rd++) PV.forEach(function (p) { ['k', 'b'].forEach(function (a) { [-1, 1].forEach(function (d) { for (var g = 0; g < 3; g++) { var o = p[a]; p[a] = clamp(o + d * h, a === 'k' ? 0.5 : -0.5, a === 'k' ? 1.7 : 0.5); var c = p[a] === o ? 9 : cost(); if (c < best - 1e-5) best = c; else { p[a] = o; break; } } }); }); }); });
    return best;
  }
  /* 시선(카메라 평면 자리 u,w) → 겉면 깊이(카메라 쪽 +). 못 만나면 NaN */
  function hitZ(B, Q, u, w, K, near) {
    var U = B.U, g = function (z) { var m = K ? (K - z) / K : 1, a = u * m, b = w * m, x = a * Q[0] + b * Q[3] + z * Q[6], y = a * Q[1] + b * Q[4] + z * Q[7], q = a * Q[2] + b * Q[5] + z * Q[8]; return Math.sqrt(x * x + y * y + q * q) - B.r(x, y, q); };
    var hi = 2 * U, st = 0.09 * U, z; for (z = hi; z > -1.2 * U; z -= st) if (g(z) < 0) break; if (z <= -1.2 * U) { if (!near) return NaN; var bz = 0, bg = 1e9; for (z = -0.8 * U; z < 0.8 * U; z += 0.05 * U) { var e = g(z); if (e < bg) { bg = e; bz = z; } } return bz; }
    var lo = z, h2 = z + st; for (var k = 0; k < 8; k++) { var m = (lo + h2) / 2; if (g(m) < 0) lo = m; else h2 = m; } return lo;
  }

  /* ── ② 결·음영 지도 : 머리 중심 둘레를 같은 크기로 다시 뽑아(U = 110칸) 잼 ── */
  function blur(a, w, h, s) {
    var r = Math.max(1, Math.ceil(2.6 * s)), k = [], t = 0, i, x, y; for (i = -r; i <= r; i++) { k.push(Math.exp(-i * i / 2 / s / s)); t += k[k.length - 1]; } var b = new Float32Array(w * h), c = new Float32Array(w * h);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) { var v = 0; for (i = -r; i <= r; i++) { var X = x + i; if (X >= 0 && X < w) v += k[i + r] * a[y * w + X]; } b[y * w + x] = v / t; }
    for (y = 0; y < h; y++) for (i = -r; i <= r; i++) { var Y = y + i; if (Y < 0 || Y >= h) continue; var q = k[i + r] / t, o = Y * w, p = y * w; for (x = 0; x < w; x++) c[p + x] += q * b[o + x]; } return c;
  }
  function look(p, raw, smp, bil, U) {   // p = prep 결과 · raw = 원본 흑백
    var N = 340, hw = 170, up = 230, q = U / 110, c = p.c, n = N * N, g = new Float32Array(n), m = new Float32Array(n), x, y, i, vals = [];
    for (y = 0; y < N; y++) for (x = 0; x < N; x++) { var px = c.cx + (x - hw) * q / c.s, py = c.y0 + (y - up) * q / c.sy; if (!(smp.at(px, py) > 0)) continue; var v = bil(raw, px, py); if (v !== v) continue; i = y * N + x; g[i] = v; m[i] = 1; if ((x + y) % 5 === 0) vals.push(v); }
    if (vals.length < 300) return null; vals.sort(function (a, b) { return a - b; }); var med = vals[vals.length >> 1], dev = vals.map(function (v) { return Math.abs(v - med); }).sort(function (a, b) { return a - b; })[vals.length >> 1], cut = med + Math.max(25, 5 * dev);
    var nb = function (a, s, M) { var t = new Float32Array(n), j; for (j = 0; j < n; j++) t[j] = a[j] * M[j]; var u = blur(t, N, N, s), z = blur(M, N, N, s); for (j = 0; j < n; j++) u[j] /= Math.max(z[j], 0.05); return u; };
    var g2 = nb(g, 1.5, m); for (i = 0; i < n; i++) if (m[i] && g2[i] > cut) m[i] = 0;   // 비친 살
    var er = blur(m, N, N, Math.max(2, H.core * 110)), core = new Uint8Array(n); for (i = 0; i < n; i++) core[i] = m[i] && er[i] > 0.93 ? 1 : 0;
    var hi = nb(g, 0.8, m), lo = nb(g, 4, m), h = new Float32Array(n), sq = new Float32Array(n); for (i = 0; i < n; i++) { h[i] = hi[i] - lo[i]; sq[i] = h[i] * h[i]; } sq = nb(sq, 14, m); for (i = 0; i < n; i++) h[i] /= Math.sqrt(sq[i] + 0.5);
    var xx = new Float32Array(n), xy = new Float32Array(n), yy = new Float32Array(n); for (y = 1; y < N - 1; y++) for (x = 1; x < N - 1; x++) { i = y * N + x; if (!core[i]) continue; var gx = h[i + 1] - h[i - 1], gy = h[i + N] - h[i - N]; xx[i] = gx * gx; xy[i] = gx * gy; yy[i] = gy * gy; }
    var sa = nb(g, 3, m), sb = nb(g, 12, m), sh = new Float32Array(n), s2 = new Float32Array(n); for (i = 0; i < n; i++) { sh[i] = (sa[i] - sb[i]) * m[i]; s2[i] = sh[i] * sh[i]; } s2 = nb(s2, 20, m); for (i = 0; i < n; i++) sh[i] /= Math.sqrt(s2[i] + 0.5);
    return { N: N, hw: hw, up: up, q: q, core: core, xx: blur(xx, N, N, 5), xy: blur(xy, N, N, 5), yy: blur(yy, N, N, 5), sh: sh };
  }
  function lerp(a, N, x, y) { var X = x | 0, Y = y | 0, f = x - X, g = y - Y, i = Y * N + X; return (a[i] * (1 - f) + a[i + 1] * f) * (1 - g) + (a[i + N] * (1 - f) + a[i + N + 1] * f) * g; }
  function ori(L, x, y) { var a = lerp(L.xx, L.N, x, y), b = lerp(L.xy, L.N, x, y), c = lerp(L.yy, L.N, x, y); return [0.5 * Math.atan2(2 * b, a - c) + Math.PI / 2, Math.sqrt((a - c) * (a - c) + 4 * b * b) / (a + c + 1e-6)]; }
  /* 겹친 자리에서 결 방향·음영이 얼마나 맞나 */
  function agree(B, cA, LA, cB, LB) {
    var QA = cA.R, QB = cB.R, KA = cA.K, KB = cB.K, q = LA.q, N = LA.N, st = 4, n = 0, so = 0, sw = 0, a1 = 0, b1 = 0, aa = 0, bb = 0, ab = 0;
    var at = function (x, y, o) { var u = (x - LA.hw) * q, w = (LA.up - y) * q, z = hitZ(B, QA, u, w, KA); if (z !== z) return false; var m = KA ? (KA - z) / KA : 1; u *= m; w *= m; for (var k = 0; k < 3; k++) o[k] = u * QA[k] + w * QA[3 + k] + z * QA[6 + k]; return true; };
    var pr = function (X, o) { var z = QB[6] * X[0] + QB[7] * X[1] + QB[8] * X[2], m = KB ? KB / (KB - z) : 1; o[0] = LB.hw + (QB[0] * X[0] + QB[1] * X[1] + QB[2] * X[2]) * m / LB.q; o[1] = LB.up - (QB[3] * X[0] + QB[4] * X[1] + QB[5] * X[2]) * m / LB.q; };
    var X = [0, 0, 0], Xa = [0, 0, 0], Xb = [0, 0, 0], p = [0, 0], pa = [0, 0], pb = [0, 0];
    for (var y = 4; y < N - 4; y += st) for (var x = 4; x < N - 4; x += st) {
      if (!LA.core[y * N + x] || !at(x, y, X) || !at(x + 2, y, Xa) || !at(x, y + 2, Xb)) continue;
      var ux = Xa[0] - X[0], uy = Xa[1] - X[1], uz = Xa[2] - X[2], vx = Xb[0] - X[0], vy = Xb[1] - X[1], vz = Xb[2] - X[2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      var fa = (nx * QA[6] + ny * QA[7] + nz * QA[8]) / l, sg = fa < 0 ? -1 : 1, fb = sg * (nx * QB[6] + ny * QB[7] + nz * QB[8]) / l; if (fa * sg < 0.3 || fb < 0.3) continue;
      pr(X, p); if (p[0] < 2 || p[1] < 2 || p[0] > LB.N - 3 || p[1] > LB.N - 3 || !LB.core[(p[1] + 0.5 | 0) * LB.N + (p[0] + 0.5 | 0)]) continue; pr(Xa, pa); pr(Xb, pb);
      var o1 = ori(LA, x, y), c = Math.cos(o1[0]), s = Math.sin(o1[0]), t = Math.atan2(c * (pa[1] - p[1]) + s * (pb[1] - p[1]), c * (pa[0] - p[0]) + s * (pb[0] - p[0])), o2 = ori(LB, p[0], p[1]), w = o1[1] * o2[1];
      so += w * Math.cos(2 * (t - o2[0])); sw += w; var va = lerp(LA.sh, N, x, y), vb = lerp(LB.sh, LB.N, p[0], p[1]); a1 += va; b1 += vb; aa += va * va; bb += vb * vb; ab += va * vb; n++;
    }
    if (n < 20) return { n: n, ori: 0, sh: 0 };
    return { n: n, ori: so / Math.max(1e-6, sw), sh: (ab - a1 * b1 / n) / Math.sqrt((aa - a1 * a1 / n) * (bb - b1 * b1 / n) + 1e-9) };
  }
  function mul(A, B) { var o = new Array(9); for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) o[3 * r + c] = A[3 * r] * B[c] + A[3 * r + 1] * B[3 + c] + A[3 * r + 2] * B[6 + c]; return o; }
  function rotD(y, p, r) { y *= D; p *= D; r *= D; var C = Math.cos, S = Math.sin; return mul([C(r), -S(r), 0, S(r), C(r), 0, 0, 0, 1], mul([1, 0, 0, 0, C(p), -S(p), 0, S(p), C(p)], [C(y), 0, S(y), 0, 1, 0, -S(y), 0, C(y)])); }   // 59 rotD와 같은 순서
  /* 사진들 준비(한 번) : list = [{name, cam, smp, iw, ih, raw}] */
  H.open = function (list, yTop, CY, bil) {
    var U = sizeOf(list, yTop, CY), S = { U: U, P: {}, L: {}, yTop: yTop, CY: CY };
    H.add = function (S, v) { var p = prep(v, S.yTop, S.CY, S.U); if (!p) return false; S.P[v.name] = p; if (v.raw) { var L = look(p, v.raw, v.smp, bil, S.U); if (L) S.L[v.name] = L; } return true; };
    list.forEach(function (v) { H.add(S, v); });
    return Object.keys(S.P).length >= H.minViews ? S : null;
  };
  /* 앱 카메라(정사영 · 자는 얼굴 깊이에서 잼) → 원근 카메라. 각도 고르기에만 씀 — 정사영으로 겹치면 결이 몇 도 치우친 각도에서 맞음 */
  H.toPersp = function (cam, face, yTop, CY, U) {
    if (!H.persp) return cam; var K = H.persp * U, k = K / (K - (face ? H.faceDepth * U * cam.R[8] : 0)), y0 = cam.crownY + (yTop - CY) / cam.sy, sy = cam.sy * k; return { R: cam.R, cx: cam.cx, s: cam.s * k, sy: sy, crownY: y0 - (yTop - CY) / sy, K: K };
  };
  /* 기준(front)과 name 사진 사이 — 1차 각도 + p 에서 점수 */
  function scoreAt(S, ref, name, p) {
    var P = S.P[name], c = Object.assign({}, P.c, { R: mul(rotD(p[0], p[1], p[2]), P.c.R) }), PV = Object.keys(S.P).filter(function (k) { return k === name || k === ref || /^(front|left|right|back)$/.test(k); }).map(function (k) { return k === name ? Object.assign({}, P, { c: c }) : S.P[k]; }), B = join(PV, S.U, 6, 12); if (!B) return null;
    var a = agree(B, S.P[ref].c, S.L[ref], c, S.L[name]), pen = 0.02 * (p[0] * p[0] / (H.prior * H.prior) + (p[1] * p[1] + p[2] * p[2]) / (H.priorTilt * H.priorTilt)); a.p = p; a.s = a.ori + 0.15 * a.sh - pen; return a;
  }
  H.fit = function (S, ref, name, yawFixed) {
    var t0 = Date.now(), out = { ok: false, tries: 0 }; if (!S || !S.L[ref] || !S.L[name] || !S.P[name]) { out.why = '원본 사진·머리 영역이 모자람'; return out; }
    var memo = {}, f = function (p) { var k = p.map(function (v) { return v.toFixed(2); }).join(); if (!(k in memo)) { memo[k] = scoreAt(S, ref, name, p); out.tries++; } return memo[k]; };
    var a0 = f([0, 0, 0]); if (!a0 || a0.n * 16 < H.minPts * 16 || a0.n < H.minPts / 2) { out.why = '겹친 머리가 적음(점 ' + (a0 ? a0.n : 0) + ')'; out.ms = Date.now() - t0; return out; }
    var best = a0, line = function (ax, h, m) {   // 한 축을 훑고 꼭대기를 포물선으로
      var c = best.p.slice(), v = [], i; for (i = -m; i <= m; i++) { var p = c.slice(); p[ax] += i * h; if (Math.abs(p[ax]) > (ax ? H.tiltSpan * 1.5 : H.yawSpan) + 1e-6) { v.push(null); continue; } var a = f(p); v.push(a && a.n > 0.55 * a0.n ? a : null); }
      var k = -1; v.forEach(function (a, i) { if (a && (k < 0 || a.s > v[k].s)) k = i; }); if (k < 0) return; var b = v[k], l = v[k - 1], r = v[k + 1];
      if (l && r) { var de = l.s - 2 * b.s + r.s; if (de < -1e-6) { var q = b.p.slice(); q[ax] += clamp(0.5 * (l.s - r.s) / de, -0.5, 0.5) * h; var e = f(q); if (e && e.s > b.s) b = e; } }
      if (b.s > best.s) best = b;
    };
    if (!yawFixed) line(0, 4, 3); line(1, H.tiltSpan, 1); line(2, H.tiltSpan, 1); if (!yawFixed) line(0, 2, 1);
    out.p = [best.p[0], best.p[1], best.p[2], 0, 0]; out.before = a0; out.after = best; out.ms = Date.now() - t0;
    if (best.s < a0.s + H.minGain) out.why = '결이 확실히 나아지지 않음(이득 ' + (best.s - a0.s).toFixed(2) + ' < ' + H.minGain + ')'; else out.ok = true;
    return out;
  };
  /* ── 헐로 각도 확인 (2026-12-31) 사용자: "헐을 맞췄을 때 이게 오류가 있다는 걸 알면, 확실히 틀린 경우를 제외할 수 있을거고, 그러면 얼굴각도의 확인에도 도움이 될거야"
     겉면끼리의 맞음은 미끄러져도 그대로라 못 씀(윤곽 어긋남은 30° 틀려도 0.23cm). 대신 한 사진의 머리를 다른 사진에 비췄을 때 <b>보이는 자리인데 머리가 아닌 곳(살·벽)</b>에 떨어진 비율을 봄.
     실사 4장: 맞을 때 7~9% · 숙임·기울임 15°나 좌우 30° 넘게 틀리면 대개 12~22%. 좌우 20° 안쪽은 이걸로 못 가름(결이 맡음) ── */
  function missPart(B, a, b, U) {
    var QA = a.c.R, QB = b.c.R, KA = a.c.K, KB = b.c.K, n = 0, bad = 0, st = 0.07 * U, X = [0, 0, 0], X1 = [0, 0, 0], X2 = [0, 0, 0];
    var pt = function (u, w, o) { var z = hitZ(B, QA, u, w, KA); if (z !== z) return false; var m = KA ? (KA - z) / KA : 1; for (var k = 0; k < 3; k++) o[k] = u * m * QA[k] + w * m * QA[3 + k] + z * QA[6 + k]; return true; };
    for (var w = 1.5 * U; w > -0.9 * U; w -= st) for (var u = -1.3 * U; u < 1.3 * U; u += st) {
      if (!(a.smp.at(a.c.cx + u / a.c.s, a.c.y0 - w / a.c.sy) > 0) || !pt(u, w, X) || !pt(u + 0.02 * U, w, X1) || !pt(u, w + 0.02 * U, X2)) continue;
      var p0 = X1[0] - X[0], p1 = X1[1] - X[1], p2 = X1[2] - X[2], q0 = X2[0] - X[0], q1 = X2[1] - X[1], q2 = X2[2] - X[2], nx = p1 * q2 - p2 * q1, ny = p2 * q0 - p0 * q2, nz = p0 * q1 - p1 * q0;
      if ((nx * QB[6] + ny * QB[7] + nz * QB[8]) / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1) < 0.35) continue;
      var z = QB[6] * X[0] + QB[7] * X[1] + QB[8] * X[2], m = KB ? KB / (KB - z) : 1, x = b.c.cx + (QB[0] * X[0] + QB[1] * X[1] + QB[2] * X[2]) * m / b.c.s, y = b.c.y0 - (QB[3] * X[0] + QB[4] * X[1] + QB[5] * X[2]) * m / b.c.sy, e = 0.05 * U / b.c.s;
      n++; if (!(b.smp.at(x, y) > 0 || b.smp.at(x + e, y) > 0 || b.smp.at(x - e, y) > 0 || b.smp.at(x, y + e) > 0 || b.smp.at(x, y - e) > 0)) bad++;
    }
    return [bad, n];
  }
  H.check = function (S, ref, name, p) {   // → { miss, ori, n, state: 'ok' | 'warn' | 'bad' }
    if (!S || !S.P[ref] || !S.P[name]) return null; var P = S.P[name], q = p ? Object.assign({}, P, { c: Object.assign({}, P.c, { R: mul(rotD(p[0], p[1], p[2]), P.c.R) }) }) : P;
    var PV = Object.keys(S.P).filter(function (k) { return k === name || k === ref || /^(front|left|right|back)$/.test(k); }).map(function (k) { return k === name ? q : S.P[k]; }), B = join(PV, S.U, 5, 20); if (!B) return null;
    var a = missPart(B, S.P[ref], q, S.U), b = missPart(B, q, S.P[ref], S.U), n = a[1] + b[1]; if (n < 60) return null;
    var g = S.L[ref] && S.L[name] ? scoreAt(S, ref, name, p || [0, 0, 0]) : null, o = { miss: (a[0] + b[0]) / n, n: n, ori: g && g.n >= H.minPts / 2 ? g.ori : null };
    o.state = o.miss >= H.dropMiss ? 'bad' : o.miss >= H.warnMiss || (o.ori != null && o.ori < H.lowOri) ? 'warn' : 'ok'; return o;
  };
  /* 의심스러운 사진만: 넓게(±wideSpan°) 다시 찾기 — 결이 있어야 하고, 헐 확인까지 통과해야 씀 */
  H.rescue = function (S, ref, name, yawFixed) {
    if (!S.L[ref] || !S.L[name]) return null;
    var memo = {}, f = function (p) { var k = p.join(); if (!(k in memo)) { var a = scoreAt(S, ref, name, p); memo[k] = a && a.n >= H.minPts / 2 ? { p: p, ori: a.ori, s: a.ori + 0.15 * a.sh - H.moveCost * (Math.abs(p[0]) / 2 + Math.abs(p[1]) + Math.abs(p[2])) } : null; } return memo[k]; };
    var from = f([0, 0, 0]), ends = [];
    // 무엇이 틀렸는지 모르니 좌우부터 · 숙임부터 · 기울임부터 세 길로 찾아 보고 고름(한 길로만 가면 숙임이 틀린 사진을 좌우로 돌려 버림)
    [[0, 2, 1], [1, 2, 0], [2, 1, 0]].forEach(function (order) {
      var best = from; for (var rd = 0; rd < 2; rd++) order.forEach(function (ax) { if (!ax && yawFixed) return; var c = best ? best.p : [0, 0, 0], h = rd ? 3 : ax ? 5 : 6, m = rd ? 1 : ax ? 3 : Math.round(H.wideSpan / 6); for (var i = -m; i <= m; i++) { var p = c.slice(); p[ax] += i * h; if (Math.abs(p[ax]) > (ax ? 18 : H.wideSpan)) continue; var a = f(p); if (a && (!best || a.s > best.s)) best = a; } });
      if (best && best !== from) ends.push(best);
    });
    var was = H.check(S, ref, name), pick = null; ends.forEach(function (e) { if (from && e.ori < from.ori + H.rescueGain) return; var k = H.check(S, ref, name, e.p); if (!k || k.state !== 'ok' || k.ori == null || k.ori < H.rescueOri || k.miss > was.miss) return; var v = e.s - 2 * k.miss; if (!pick || v > pick.v) pick = { v: v, p: [e.p[0], e.p[1], e.p[2], 0, 0], check: k }; });
    return pick;
  };
  H.setAngle = function (S, name, p) { var P = S.P[name]; P.c = Object.assign({}, P.c, { R: mul(rotD(p[0], p[1], p[2]), P.c.R) }); };
  H.build = function (list, yTop, CY) {
    var U = sizeOf(list, yTop, CY), t0 = Date.now(), PV = list.map(function (v) { return prep(v, yTop, CY, U); }).filter(Boolean); if (PV.length < H.minViews) return null;
    shapeUp(PV, U); var B = join(PV, U, H.step, H.iters); if (B) { B.ms = Date.now() - t0; B.yTop = yTop; B.CY = CY; B.form = PV.map(function (p) { return p.name + ' ×' + p.k.toFixed(2) + '/' + p.b.toFixed(2); }); B.dy = yTop - CY - H.centerK * U; } return B;
  };
  /* 13c: 2차 맞춤이 끝난 사진들로 두상을 만들어 둠(가닥과 같은 정사영 카메라) */
  H.fromViews = function (views, yTop, CY) {
    H.cur = null; H.ver++; if (!H.on) return null;
    var names = Object.keys(views).filter(function (k) { var V = views[k]; return V && V.Rb && V.maskInf && !/-mirror$/.test(k); }), out = H.exclude || []; if (names.length - out.length < H.minViews) out = [];
    var L = names.filter(function (k) { return out.indexOf(k) < 0; }).map(function (k) { var V = views[k]; return { name: k, cam: { R: V.Rb, cx: V.cx, crownY: V.crownY, s: V.s, sy: V.sy }, smp: getViewMaskSampler(k), iw: V.maskInf.w, ih: V.maskInf.h }; }).filter(function (v) { return v.smp; });
    var B = H.build(L, yTop, CY); if (!B) { if (typeof FALLBACK !== 'undefined') FALLBACK.hit('두상', '조각을 이은 두상 못 만듦', '머리 영역이 있는 사진 ' + L.length + '장(' + H.minViews + '장 필요) → 높이마다 타원(예전)'); return null; }
    H.cur = B; var cm = 19; try { cm = modelCmPerUnit() || 19; } catch (e) { /* 기본값 */ }
    var top = [], el, az, z0 = 1e9, z1 = -1e9; for (el = 4; el < 86; el += 4) for (az = 0; az < 360; az += 4) { var ce = Math.cos(el * D), X = ce * Math.sin(az * D), Y = Math.sin(el * D), Z = ce * Math.cos(az * D), rr = B.r(X, Y, Z) * cm; top.push([X * rr, Z * rr]); z0 = Math.min(z0, Z * rr); z1 = Math.max(z1, Z * rr); }
    var wAt = function (f) { var z = z1 - f * (z1 - z0), lo = 1e9, hi = -1e9; top.forEach(function (p) { if (Math.abs(p[1] - z) < 0.045 * (z1 - z0)) { lo = Math.min(lo, p[0]); hi = Math.max(hi, p[0]); } }); return +(hi - lo).toFixed(1); };
    H.last = { views: B.views, out: out.slice(), rmsCm: +(B.rms * cm).toFixed(2), ms: B.ms, depthCm: +(z1 - z0).toFixed(1), widthsCm: [0.15, 0.3, 0.5, 0.7, 0.85].map(wAt), seen: Math.round(100 * B.seen.reduce(function (a, b) { return a + b; }, 0) / B.seen.length) };
    if (H.axisWarn) {
      var ax = H.axis(B); H.last.axisDeg = ax.deg; H.last.axisSharp = +ax.sharp.toFixed(2);
      if (Math.abs(ax.deg) > H.axisWarn && ax.sharp > H.axisSharp) { H.last.axisOff = true; if (typeof FALLBACK !== 'undefined') FALLBACK.hit('두상', '헐 중심선이 얼굴 정면과 ' + Math.abs(ax.deg) + '° 어긋남', '사진 각도가 전체로 돌아갔거나 옆 사진 하나가 크게 틀렸을 수 있음(경고만 · 각도는 안 고침)'); }
    }
    console.log('[머리형] ' + H.lines().join(' · ')); return B;
  };
  /* 13c 가닥 올리기: 카메라 R · 두상 중심 기준 자리(u,w) → { z } | null(두상 아래 = 예전 방식) · 윤곽 밖이면 z = NaN */
  H.depth = function (R, u, w) {
    var B = H.cur; if (!B || !H.useDepth) return null; u -= R[1] * B.dy; w -= R[4] * B.dy; var z = hitZ(B, R, u, w, 0), y, r;
    if (z !== z) z = hitZ(B, R, u, w, 0, true);     // 윤곽 바로 밖(잔머리) = 겉면에 가장 가까운 자리 — 테두리에서 끊기지 않음
    y = u * R[1] + w * R[4] + z * R[7]; r = Math.sqrt(u * u + w * w + z * z) || 1; var el = Math.asin(clamp(y / r, -1, 1)) / D, k = clamp((el - H.elBot - 4) / H.elBlend, 0, 1);
    return k <= 0 ? null : { z: z + R[7] * B.dy, k: k * k * (3 - 2 * k) };   // k < 1 = 헐 아래 끝에서 예전 깊이로 서서히
  };
  /* 앱 중심(CY)에서 (x,y,z) 방향으로 겉면까지의 거리 — 65가 그리는 두상을 이 안에 두는 데 씀 */
  H.reach = function (x, y, z) {
    var B = H.cur; if (!B) return NaN; var l = Math.sqrt(x * x + y * y + z * z) || 1, g = function (t) { var X = x / l * t, Y = y / l * t - B.dy, Z = z / l * t; return Math.sqrt(X * X + Y * Y + Z * Z) - B.r(X, Y, Z); }, t = 3 * B.U; for (; t > 0; t -= 0.1 * B.U) if (g(t) < 0) break; if (t <= 0) return NaN;
    var a = t, b = t + 0.1 * B.U; for (var k = 0; k < 8; k++) { var m = (a + b) / 2; if (g(m) < 0) a = m; else b = m; } return a;
  };
  /* 헐의 좌우 대칭 중심선 (2026-12-31) 사용자: "두상의 형태는 어느 정도 맞는데, 전체적으로 돌아가버려서 얼굴정렬선과 안맞을 경우" → "중심선 연결정도만 추가하자"
     어느 방위로 접어야 좌우가 가장 닮는지 찾아 얼굴 정면(0°)과 비교. 실사 4장: 제각도 6°(가르마·쏠림 몫) · 헐을 통째로 10°/20° 돌리면 그만큼 따라감 → axisWarn 넘을 때만 경고, 각도는 안 고침.
     두상 모양이 사람 범위인지는 안 봄(짱구 등 개인차를 틀렸다고 할 수 있음 · 재 보니 구별도 안 됨). 끄기 HEAD_SHAPE.axisWarn=0 */
  H.axis = function (B) {
    var best = [9, 0], v = [], a, el, t; var err = function (a) { var e = 0, n = 0; for (el = 5; el < 60; el += 8) for (t = 5; t < 180; t += 10) { var c = Math.cos(el * D), y = Math.sin(el * D), p = B.r(c * Math.sin((a + t) * D), y, c * Math.cos((a + t) * D)), q = B.r(c * Math.sin((a - t) * D), y, c * Math.cos((a - t) * D)); e += 2 * Math.abs(p - q) / (p + q); n++; } return e / n; };
    for (a = -44; a <= 44; a += 2) { var e = err(a); v.push(e); if (e < best[0]) best = [e, a]; }
    v.sort(function (p, q) { return p - q; }); return { deg: best[1], asym: best[0], sharp: v[v.length >> 1] / Math.max(1e-6, best[0]) };   // sharp: 골이 뚜렷한 정도(둥근 머리는 1에 가까움 = 중심선을 못 정함)
  };
  H.lines = function () { var l = H.last; return !H.on ? ['꺼짐'] : !l ? ['아직 안 만듦'] : ['사진 ' + l.views.join('·') + ' 조각을 이은 두상', '위에서 본 폭 앞→뒤 ' + l.widthsCm.join('·') + 'cm', '앞뒤 ' + l.depthCm + 'cm' + (l.out && l.out.length ? ' · ⚠ 각도가 안 맞아 뺀 사진 ' + l.out.join('·') : ''), (l.axisDeg == null ? '중심선 안 잼' : (l.axisOff ? '⚠ ' : '') + '헐 중심선 ' + (l.axisDeg > 0 ? '+' : '') + l.axisDeg + '°(얼굴 정면 = 0' + (l.axisOff ? ' — 전체가 돌아갔을 수 있음' : l.axisSharp <= H.axisSharp ? ' · 둥글어서 뚜렷하지 않음' : '') + ')'), '윤곽 어긋남 ' + l.rmsCm + 'cm', '사진에 보인 면 ' + l.seen + '%(나머지는 이웃에서 이음)', l.ms + 'ms']; };
  H._t = { prep: prep, join: join, hitZ: hitZ, patch: patch, scoreAt: scoreAt, rotD: rotD, mul: mul };
  return H;
})();
window.HEAD_SHAPE = HEAD_SHAPE;
console.log('[머리형] 설치(12-31) — 헤어 조각을 입체로 이은 두상 + 결 방향·음영으로 2차 각도 미세조정 · 끄기 HEAD_SHAPE.on=false');
