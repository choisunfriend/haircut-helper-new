/* ==========================================================================
 * 63-shape-spec.js — [형태 스펙] 사진에서 읽은 가닥(lift0)을 다발 수치로 등록하고, 걷지 않고 베껴서 입힘 (2026-12-24)
 *
 * 왜: 11-29부터 원본 머리 = lift0(state._hair3Dneutral.strands 그대로)인데, 등록 쪽은 옛 재료만 받고 있었음
 *   · 결 표(FLOW_SPEC)    ← 다시 기른 가닥(REGROW.model) : 기르기를 꺼서 없음
 *   · 스타일 길(STYLE_PATHS) ← ORIG_MQ 원본 화면(마네킹)   : 10-22에 꺼서 기록 안 됨
 *   → 스펙에 섹션 길이·컬 같은 숫자만 남아, 받는 손님은 마네킹 머리를 새로 만들었음(원본과 다름).
 *
 * 무엇을 (spec.shape):
 *   · 가닥을 "뿌리가 가깝고 가는 모양도 비슷한 것끼리" 다발로 묶음(다발마다 10가닥쯤 · 최대 maxBundles)
 *   · 다발마다 — 대표 1(평균이 아니라 실제 가닥 하나) · 벌어지는 다발만 대표 2 · 흩어짐(1/3·2/3·끝, cm) · 길이 범위 · 가닥 수
 *   · 점은 휘는 곳만 촘촘히(tolCm) · 두상으로 나눈 좌표 · base64 maxChars 이하(서버 cleanSpec: 문자열 40만 자 · 전체 512KB)
 * 입힐 때:
 *   · 마네킹 뿌리마다 가까운 다발 하나를 가닥 수 비율로 골라 대표 길을 베낌(결을 따라 걷지 않음 → 오차가 안 쌓임)
 *   · 점 사이는 곡선(centripetal Catmull-Rom)으로 — 펌 고리가 각지지 않게
 *   · 대표 둘을 섞어 평균 내지 않고 하나를 고름(섞으면 컬이 펴짐) + 적어 둔 흩어짐·길이 차이만큼 가닥마다 다르게(늘 같은 모양)
 *   · 두피 속에 든 점만 밖으로 · 슬라이더는 "등록 때 값에서 움직인 만큼만"
 * 옛 앱은 spec.shape를 모르므로 예전처럼 숫자로 입힘. 옛 스타일(shape 없음)은 이 파일이 아무것도 안 함.
 * 끄기: SHAPE_SPEC.on=false (등록·입히기) · SHAPE_SPEC.apply=false (입히기만) · 상태 SHAPE_SPEC.lines().join('\n') · 재기 SHAPE_SPEC.selfTest()
 * 자리: 17b·24·62 다음(맨 끝). STYLE_PATHS._adjust/_afterBuildSpec/_sigTail · FLOW_SPEC._beginApply/_endApply · _fringeTrimOut 를 감쌈.
 * ========================================================================== */
var SHAPE_SPEC = (function () {
  'use strict';
  var W = window, TAG = '[형태 스펙]';
  var S = Object.assign({
    on: true, apply: true,
    perBundle: 10, maxBundles: 3000,
    cellCm: 1.2,          // 묶기 전 뿌리 칸
    rep2GainMin: 0.25, rep2RmsCm: 0.7, rep2Share: 0.2,
    tolCm: 0.06, tolMaxCm: 0.12, maxSegCm: 3, maxPts: 120,   // 저장한 점을 곡선으로 이었을 때 원본과의 차이(cm) — 꺾인 직선이 아니라 곡선 기준이라 펌도 한 바퀴 4~6점이면 됨
    maxChars: 380000,
    pickCm: 0.45,         // 가장 가까운 다발보다 이만큼 먼 다발까지 후보(층이 섞이게)
    reachCm: 4,           // 이보다 멀면 그 뿌리는 예전 경로
    scatter: 1,           // 흩어짐 배수(0 = 없음)
    bendDeg: 24, spacingCm: 1.5, maxOut: 110,
    offKeepCm: 0.4, offFadeCm: 2.5
  }, W.SHAPE_SPEC || {});
  var ST = S.stats = { built: null, used: 0, fell: 0, pushed: 0, err: null };

  function cpu() { try { return modelCmPerUnit() || 16.4; } catch (e) { return 16.4; } }
  function photo() { try { return state._hair3Dneutral || null; } catch (e) { return null; } }
  function mqOn() { try { return !!MANNEQUIN.on; } catch (e) { return false; } }
  function env(m) {
    var E = null; try { E = getScalpEllipsoid(); } catch (e) {}
    if (!E || !(E.a > 0 && E.b > 0 && E.c > 0)) return null;
    var CY = m && isFinite(m.CY) ? m.CY : (typeof SCALP_CENTER_Y !== 'undefined' ? +SCALP_CENTER_Y : 0.15);
    return { a: E.a, b: E.b, c: E.c, CY: CY, cm: cpu() };
  }
  function envKey(e) { return [e.a, e.b, e.c, e.CY, e.cm].map(function (v) { return v.toFixed(5); }).join(','); }
  function h01(x, y, z, k) { var v = Math.sin(x * 127.1 + y * 311.7 + z * 74.7 + k * 53.3) * 43758.5453; return v - Math.floor(v); }
  function dist(p, q) { return Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z); }
  function arcs(p) { var A = [0], i; for (i = 1; i < p.length; i++) A.push(A[i - 1] + dist(p[i], p[i - 1])); return A; }
  function at(p, A, s) {
    var n = p.length, lo = 0, hi = n - 1; if (s <= 0) return p[0]; if (s >= A[n - 1]) return p[n - 1];
    while (hi - lo > 1) { var md = (lo + hi) >> 1; if (A[md] <= s) lo = md; else hi = md; }
    var u = (s - A[lo]) / Math.max(1e-12, A[hi] - A[lo]);
    return { x: p[lo].x + (p[hi].x - p[lo].x) * u, y: p[lo].y + (p[hi].y - p[lo].y) * u, z: p[lo].z + (p[hi].z - p[lo].z) * u };
  }
  function quant(a, f) { var b = a.slice().sort(function (x, y) { return x - y; }); return b.length ? b[Math.min(b.length - 1, Math.floor(b.length * f))] : 0; }

  /* ── 다발 묶기 (좌표는 모두 cm · 두피 중심이 원점) ─────────────────────── */
  function prep(strands, E) {
    var out = [], i, j, k;
    for (i = 0; i < strands.length; i++) {
      var P = strands[i] && strands[i].pts; if (!P || P.length < 3) continue;
      var p = [], bad = false;
      for (j = 0; j < P.length; j++) {
        var q = { x: P[j].x * E.cm, y: (P[j].y - E.CY) * E.cm, z: P[j].z * E.cm };
        if (!isFinite(q.x + q.y + q.z)) { bad = true; break; }
        if (!p.length || dist(q, p[p.length - 1]) > 1e-4) p.push(q);
      }
      if (bad || p.length < 3) continue;
      var A = arcs(p), L = A[A.length - 1]; if (!(L > 0.3)) continue;
      var f = [p[0].x, p[0].y, p[0].z];
      for (k = 1; k <= 4; k++) { var r = at(p, A, L * k / 4); f.push((r.x - p[0].x) * 0.5, (r.y - p[0].y) * 0.5, (r.z - p[0].z) * 0.5); }
      out.push({ p: p, A: A, L: L, f: f });
    }
    return out;
  }
  function fd(a, b) { var s = 0, i; for (i = 0; i < 15; i++) { var d = a[i] - b[i]; s += d * d; } return s; }
  function cluster(list, k) {
    if (k <= 1 || list.length <= k) return k <= 1 ? [list] : list.map(function (x) { return [x]; });
    var C = [list[0].f.slice()], D = list.map(function (x) { return fd(x.f, C[0]); }), i, j, it, g;
    while (C.length < k) {
      var bi = 0; for (i = 1; i < list.length; i++) if (D[i] > D[bi]) bi = i;
      if (!(D[bi] > 1e-9)) break;
      C.push(list[bi].f.slice()); for (i = 0; i < list.length; i++) D[i] = Math.min(D[i], fd(list[i].f, C[C.length - 1]));
    }
    for (it = 0; it < 4; it++) {
      g = C.map(function () { return []; });
      for (i = 0; i < list.length; i++) { var b = 0, bd = Infinity; for (j = 0; j < C.length; j++) { var d = fd(list[i].f, C[j]); if (d < bd) { bd = d; b = j; } } g[b].push(list[i]); }
      if (it < 3) g.forEach(function (m, ci) { if (m.length) for (var q = 0; q < 15; q++) { var s = 0; for (var w = 0; w < m.length; w++) s += m[w].f[q]; C[ci][q] = s / m.length; } });
    }
    return g.filter(function (m) { return m.length; });
  }
  function describe(m) {
    var n = m.length, i, j, best = 0, bs = Infinity;
    for (i = 0; i < n; i++) { var s = 0; for (j = 0; j < n; j++) s += Math.sqrt(fd(m[i].f, m[j].f)); if (s < bs) { bs = s; best = i; } }
    var r1 = m[best], r2 = null, sh = 1, d1 = m.map(function (x) { return Math.sqrt(fd(x.f, r1.f)); });
    var rms = Math.sqrt(d1.reduce(function (a, v) { return a + v * v; }, 0) / n);
    if (n >= 5 && rms > S.rep2RmsCm) {
      var bg = bs, bj = -1, bc = 0;
      for (i = 0; i < n; i++) { if (i === best) continue; var g = 0, c = 0; for (j = 0; j < n; j++) { var d = Math.sqrt(fd(m[j].f, m[i].f)); if (d < d1[j]) { g += d; c++; } else g += d1[j]; } if (g < bg) { bg = g; bj = i; bc = c; } }
      if (bj >= 0 && bg < bs * (1 - S.rep2GainMin) && bc / n >= S.rep2Share && bc / n <= 1 - S.rep2Share) { r2 = m[bj]; sh = 1 - bc / n; }
    }
    var sp = [0, 0, 0], lens = [];
    m.forEach(function (x, q) {
      var r = r2 && fd(x.f, r2.f) < d1[q] * d1[q] ? r2 : r1, L = Math.min(x.L, r.L); lens.push(x.L / r.L);
      for (var t = 1; t <= 3; t++) { var a = at(x.p, x.A, L * t / 3), b = at(r.p, r.A, L * t / 3), dx = a.x - x.p[0].x - b.x + r.p[0].x, dy = a.y - x.p[0].y - b.y + r.p[0].y, dz = a.z - x.p[0].z - b.z + r.p[0].z; sp[t - 1] += dx * dx + dy * dy + dz * dz; }
    });
    return { n: n, r: r2 ? [r1, r2] : [r1], sh: sh, sp: sp.map(function (v) { return Math.sqrt(v / n); }), q: [quant(lens, 0.1), quant(lens, 0.9)], rms: rms };
  }
  function bundles(list, maxB) {
    var cells = new Map(), out = [], N = list.length, per = Math.max(S.perBundle, N / maxB);
    list.forEach(function (x) { var k = [x.p[0].x, x.p[0].y, x.p[0].z].map(function (v) { return Math.floor(v / S.cellCm); }).join(','), a = cells.get(k); if (!a) cells.set(k, a = []); a.push(x); });
    var carry = 0;
    cells.forEach(function (m) { var w = m.length / per + carry, k = Math.max(1, Math.round(w)); carry = Math.max(-1, Math.min(1, w - k)); cluster(m, k).forEach(function (g) { out.push(describe(g)); }); });
    if (out.length > maxB) { out.sort(function (a, b) { return b.n - a.n; }); out.length = maxB; }
    return out;
  }

  /* 휘는 곳만 점 남기기(RDP) · 한 마디 maxSegCm 이하 */
  function thin(p, tol) {
    var keep = rdp(p, tol * 3), it, i, j, n = p.length;
    for (it = 0; it < 8; it++) {                                            // 곡선으로 이어 보고 원본에서 tol 넘게 벗어난 마디에만 점을 더함
      var ix = [], add = 0; for (i = 0; i < n; i++) if (keep[i]) ix.push(i);
      for (j = 0; j < ix.length - 1; j++) {
        var a = ix[j], b = ix[j + 1]; if (b - a < 2) continue;
        var p1 = p[a], p2 = p[b], p0 = j ? p[ix[j - 1]] : null, p3 = j < ix.length - 2 ? p[ix[j + 2]] : null, C = [p1], q, mx = 0, mi = -1; for (q = 1; q < 8; q++) C.push(cr(p0, p1, p2, p3, q / 8)); C.push(p2);
        for (i = a + 1; i < b; i++) { var d = seg(p[i], C); if (d > mx) { mx = d; mi = i; } }
        if (mx > tol) { keep[mi] = 1; add++; }
      }
      if (!add) break;
    }
    var o = [p[0]], last = p[0];
    for (i = 1; i < n; i++) if (keep[i]) {
      var L = dist(p[i], last), k = Math.ceil(L / S.maxSegCm);
      for (j = 1; j < k; j++) o.push({ x: last.x + (p[i].x - last.x) * j / k, y: last.y + (p[i].y - last.y) * j / k, z: last.z + (p[i].z - last.z) * j / k });
      o.push(p[i]); last = p[i];
    }
    if (o.length > S.maxPts) { var AA = arcs(o), LL = AA[AA.length - 1], r = []; for (i = 0; i < S.maxPts; i++) r.push(at(o, AA, LL * i / (S.maxPts - 1))); return r; }
    return o;
  }
  function seg(v, C) { var m = Infinity, i; for (i = 1; i < C.length; i++) { var a = C[i - 1], b = C[i], x = b.x - a.x, y = b.y - a.y, z = b.z - a.z, l = x * x + y * y + z * z, u = l > 0 ? Math.max(0, Math.min(1, ((v.x - a.x) * x + (v.y - a.y) * y + (v.z - a.z) * z) / l)) : 0, d = Math.hypot(v.x - a.x - u * x, v.y - a.y - u * y, v.z - a.z - u * z); if (d < m) m = d; } return m; }
  function mix(a, b, ta, tb, t) { var w = tb - ta > 1e-9 ? (t - ta) / (tb - ta) : 0; return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w, z: a.z + (b.z - a.z) * w }; }
  function cr(p0, p1, p2, p3, u) {                                          // centripetal Catmull-Rom — p1~p2 사이 u(0~1)
    if (!p0) p0 = { x: 2 * p1.x - p2.x, y: 2 * p1.y - p2.y, z: 2 * p1.z - p2.z }; if (!p3) p3 = { x: 2 * p2.x - p1.x, y: 2 * p2.y - p1.y, z: 2 * p2.z - p1.z };
    var t1 = Math.sqrt(dist(p0, p1)), t2 = t1 + Math.sqrt(dist(p1, p2)), t3 = t2 + Math.sqrt(dist(p2, p3)), t = t1 + (t2 - t1) * u, A1 = mix(p0, p1, 0, t1, t), A2 = mix(p1, p2, t1, t2, t), A3 = mix(p2, p3, t2, t3, t);
    return mix(mix(A1, A2, 0, t2, t), mix(A2, A3, t1, t3, t), t1, t2, t);
  }
  function rdp(p, tol) {
    var keep = new Uint8Array(p.length), st = [[0, p.length - 1]], i; keep[0] = keep[p.length - 1] = 1;
    while (st.length) {
      var s = st.pop(), a = p[s[0]], b = p[s[1]], vx = b.x - a.x, vy = b.y - a.y, vz = b.z - a.z, vv = vx * vx + vy * vy + vz * vz, mx = 0, mi = -1;
      for (i = s[0] + 1; i < s[1]; i++) { var wx = p[i].x - a.x, wy = p[i].y - a.y, wz = p[i].z - a.z, u = vv > 0 ? Math.max(0, Math.min(1, (wx * vx + wy * vy + wz * vz) / vv)) : 0, d = Math.hypot(wx - u * vx, wy - u * vy, wz - u * vz); if (d > mx) { mx = d; mi = i; } }
      if (mi > 0 && mx > tol) { keep[mi] = 1; st.push([s[0], mi], [mi, s[1]]); }
    }
    return keep;
  }

  /* ── 싣기 · 풀기 — 두상으로 나눈 좌표 ─────────────────────────────────── */
  var QR = 1e-4;
  function encode(B, E, tol) {
    var by = [], nr = 0, np = 0, ax = E.a * E.cm, ay = E.b * E.cm, az = E.c * E.cm;
    function u8(v) { by.push(Math.max(0, Math.min(255, Math.round(v)))); }
    function i16(v) { v = Math.max(-32768, Math.min(32767, Math.round(v))); by.push(v & 255, (v >> 8) & 255); }
    function i8(v) { by.push(v & 255); }
    B.forEach(function (b) {
      u8(b.r.length); u8(b.n); u8(b.sh * 200); b.sp.forEach(function (v) { u8(v * 40); }); u8(b.q[0] * 100); u8(b.q[1] * 100);
      b.r.forEach(function (x) {
        var t = (x._t && x._tol === tol) ? x._t : (x._tol = tol, x._t = thin(x.p, tol)), q = t.map(function (v) { return [v.x / ax, v.y / ay, v.z / az]; }), mx = 0, i, c;
        for (i = 1; i < q.length; i++) for (c = 0; c < 3; c++) mx = Math.max(mx, Math.abs(q[i][c] - q[i - 1][c]));
        var sc = Math.max(1, Math.ceil(mx / 126 / 1e-6)); if (sc > 65535) sc = 65535;
        for (c = 0; c < 3; c++) i16(q[0][c] / QR); by.push(sc & 255, (sc >> 8) & 255); u8(q.length);
        var l = [0, 1, 2].map(function (k) { return Math.round(q[0][k] / QR) * QR; }), s1 = sc * 1e-6;
        for (i = 1; i < q.length; i++) for (c = 0; c < 3; c++) { var d = Math.max(-127, Math.min(127, Math.round((q[i][c] - l[c]) / s1))); i8(d); l[c] += d * s1; }
        nr++; np += q.length;
      });
    });
    var s = '', i2; for (i2 = 0; i2 < by.length; i2 += 8192) s += String.fromCharCode.apply(null, by.slice(i2, i2 + 8192));
    return { d: btoa(s), nr: nr, np: np };
  }
  function decode(sh) {
    if (sh._dec) return sh._dec;
    var b = atob(sh.d), o = 0, N = b.length, B = [];
    function u8() { return b.charCodeAt(o++); }
    function i16() { var v = u8() | (u8() << 8); return v > 32767 ? v - 65536 : v; }
    function i8() { var v = u8(); return v > 127 ? v - 256 : v; }
    while (o + 8 < N) {
      var nr = u8(), e = { n: u8(), sh: u8() / 200, sp: [u8() / 40, u8() / 40, u8() / 40], q: [u8() / 100, u8() / 100], r: [] }, k, i;
      if (nr < 1 || nr > 2) break;
      for (k = 0; k < nr; k++) {
        var p = [{ x: i16() * QR, y: i16() * QR, z: i16() * QR }], sc = (u8() | (u8() << 8)) * 1e-6, M = u8();
        if (o + (M - 1) * 3 > N) { o = N; break; }
        for (i = 1; i < M; i++) { var l = p[i - 1]; p.push({ x: l.x + i8() * sc, y: l.y + i8() * sc, z: l.z + i8() * sc }); }
        e.r.push(p);
      }
      if (e.r.length) B.push(e);
    }
    Object.defineProperty(sh, '_dec', { enumerable: false, configurable: true, writable: true, value: { B: B, envs: {} } });
    return sh._dec;
  }

  /* 점 사이를 곡선으로 — 휘는 마디만 잘게 */
  function curve(p) {
    var n = p.length, i, j, out = [p[0]]; if (n < 3) return p.slice();
    function dot(a, b, c, d) { var ux = b.x - a.x, uy = b.y - a.y, uz = b.z - a.z, vx = d.x - c.x, vy = d.y - c.y, vz = d.z - c.z, m = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz); return m > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / m))) * 57.2958 : 0; }
    var bend = new Float32Array(n), K = [], tot = 1; for (i = 1; i < n - 1; i++) bend[i] = dot(p[i - 1], p[i], p[i], p[i + 1]);
    for (i = 0; i < n - 1; i++) { K[i] = Math.max(1, Math.ceil((bend[i] + bend[i + 1]) / 2 / S.bendDeg), Math.ceil(dist(p[i], p[i + 1]) / S.spacingCm)); tot += K[i]; }
    var f = tot > S.maxOut ? S.maxOut / tot : 1;
    for (i = 0; i < n - 1; i++) {
      var k = Math.max(1, Math.round(K[i] * f));
      for (j = 1; j < k; j++) out.push(cr(i ? p[i - 1] : null, p[i], p[i + 1], i < n - 2 ? p[i + 2] : null, j / k));
      out.push(p[i + 1]);
    }
    return out;
  }
  /* 이 손님 두상(E)에서의 다발 — cm 좌표 + 뿌리 찾기 칸 */
  function bake(sh, E) {
    var D = decode(sh), k = envKey(E); if (D.envs[k]) return D.envs[k];
    var ax = E.a * E.cm, ay = E.b * E.cm, az = E.c * E.cm, cells = new Map(), L = [];
    D.B.forEach(function (b) {
      b.r.forEach(function (r, i) {
        var p = curve(r.map(function (v) { return { x: v.x * ax, y: v.y * ay, z: v.z * az }; }));
        var e = { p: p, A: arcs(p), w: b.n * (i ? 1 - b.sh : (b.r.length > 1 ? b.sh : 1)), sp: b.sp, q: b.q }, key = [p[0].x, p[0].y, p[0].z].map(Math.floor).join(','), a = cells.get(key);
        L.push(e); if (!a) cells.set(key, a = []); a.push(e);
      });
    });
    D.envs = {}; return D.envs[k] = { L: L, cells: cells };
  }
  function pick(K, r, u) {
    var R, x, y, z, cx = Math.floor(r.x), cy = Math.floor(r.y), cz = Math.floor(r.z), c = [], dm = Infinity;
    for (R = 0; R <= Math.ceil(S.reachCm); R++) {
      for (x = -R; x <= R; x++) for (y = -R; y <= R; y++) for (z = -R; z <= R; z++) {
        if (Math.max(Math.abs(x), Math.abs(y), Math.abs(z)) !== R) continue;
        var a = K.cells.get((cx + x) + ',' + (cy + y) + ',' + (cz + z)); if (!a) continue;
        for (var i = 0; i < a.length; i++) { var d = dist(a[i].p[0], r); c.push([d, a[i]]); if (d < dm) dm = d; }
      }
      if (dm + S.pickCm <= R) break;
    }
    if (!(dm <= S.reachCm)) return null;
    var tot = 0; c = c.filter(function (v) { return v[0] <= dm + S.pickCm; }); c.forEach(function (v) { v[2] = v[1].w * Math.exp(-Math.pow((v[0] - dm) / S.pickCm, 2) * 2); tot += v[2]; });
    u *= tot; for (var j = 0; j < c.length; j++) { u -= c[j][2]; if (u <= 0) return c[j][1]; } return c[c.length - 1][1];
  }
  var seq = 0;
  function make(sh, E, root, id) {
    var K = bake(sh, E), r = { x: root.x * E.cm, y: (root.y - E.CY) * E.cm, z: root.z * E.cm }, k = id || 0;
    var g = pick(K, r, h01(root.x, root.y, root.z, 1 + k)); if (!g) return null;
    var p = g.p, A = g.A, L = A[A.length - 1], f = g.q[0] + (g.q[1] - g.q[0]) * h01(root.x, root.y, root.z, 2 + k), cut = f < 1 ? L * Math.max(0.2, f) : L, sc = f > 1 ? Math.min(1.2, f) : 1;
    function nrm(a) { return Math.max(-1.8, Math.min(1.8, Math.sqrt(-2 * Math.log(Math.max(1e-6, h01(root.x, root.y, root.z, a + k)))) * Math.cos(6.28318 * h01(root.x, root.y, root.z, a + 7 + k)))); }
    var vx = nrm(3), vy = nrm(4), vz = nrm(5), am = S.scatter / Math.sqrt(3), ox = r.x - p[0].x, oy = r.y - p[0].y, oz = r.z - p[0].z, od = Math.hypot(ox, oy, oz), keep = od > S.offKeepCm ? S.offKeepCm / od : 1;
    var ax = E.a * E.cm, ay = E.b * E.cm, az = E.c * E.cm, out = [{ x: root.x, y: root.y, z: root.z }], i;
    for (i = 1; i < p.length; i++) {
      var s = A[i], q = p[i], end = false; if (s >= cut) { q = at(p, A, cut); s = cut; end = true; }
      var t = s / L * 3, a = t < 1 ? g.sp[0] * t : t < 2 ? g.sp[0] + (g.sp[1] - g.sp[0]) * (t - 1) : g.sp[1] + (g.sp[2] - g.sp[1]) * (t - 2); a *= am;
      var w = keep < 1 ? Math.min(1, s / S.offFadeCm) : 0; w = 1 - w * w * (3 - 2 * w) * (1 - keep);
      var x = p[0].x + (q.x - p[0].x) * sc + ox * w + vx * a, y = p[0].y + (q.y - p[0].y) * sc + oy * w + vy * a, z = p[0].z + (q.z - p[0].z) * sc + oz * w + vz * a;
      var e = Math.sqrt(x * x / (ax * ax) + y * y / (ay * ay) + z * z / (az * az)); if (e < 1.01 && e > 1e-6) { x *= 1.01 / e; y *= 1.01 / e; z *= 1.01 / e; ST.pushed++; }
      out.push({ x: x / E.cm, y: y / E.cm + E.CY, z: z / E.cm }); if (end) break;
    }
    return out;
  }

  /* ── 등록 ─────────────────────────────────────────────────────────────── */
  function sliders() {
    var o = { sty: {}, len: {}, curl: {} };
    try { o.sty = Object.assign({}, uniformStyling() || {}); } catch (e) {}
    try { Object.keys(state.sections || {}).forEach(function (k) { var c = state.sections[k]; if (c) { if (typeof c.length === 'number') o.len[k] = c.length; o.curl[k] = c.curl || 0; } }); } catch (e) {}
    return o;
  }
  S.build = function (strands, E) {
    var t0 = Date.now(), list = prep(strands, E); if (list.length < 20) return null;
    var K = Math.min(S.maxBundles, Math.max(50, Math.round(list.length / S.perBundle))), tol = S.tolCm, note = [];
    /* 용량 어림 — 가닥 120개만 추려 대표 하나의 크기를 재고, 넘칠 머리(긴 펌)는 처음부터 다발 수를 맞춤(여러 번 다시 묶지 않게) */
    var smp = list.filter(function (x, i) { return i % Math.max(1, Math.floor(list.length / 120)) === 0; }), one = function (t) { return smp.reduce(function (a, x) { return a + 17 + 3 * (thin(x.p, t).length - 1); }, 0) / smp.length * 4 / 3; }, solo = false;
    if (one(tol) * K * 1.15 > S.maxChars) { tol = S.tolMaxCm; note.push('점 간격 완화'); var o1 = one(tol); if (o1 * K > S.maxChars * 0.97) { K = Math.max(50, Math.floor(S.maxChars * 0.97 / o1)); solo = true; note.push('대표 2 줄임', '다발 수 줄임'); } }
    var B = bundles(list, K); if (solo) B.forEach(function (b) { b.r.length = 1; b.sh = 1; });
    var r = encode(B, E, tol);
    while (r.d.length > S.maxChars) {                                       // 넘치면: 점 성기게(tolMaxCm까지) → 대표 2 빼기 → 다발 수 줄이기
      if (tol < S.tolMaxCm) { tol = Math.min(S.tolMaxCm, tol * 1.5); if (tol >= S.tolMaxCm && note.indexOf('점 간격 완화') < 0) note.push('점 간격 완화'); }
      else if (B.some(function (b) { return b.r.length > 1; })) { var two = B.filter(function (b) { return b.r.length > 1; }).sort(function (a, b) { return a.rms - b.rms; }); two.slice(0, Math.ceil(two.length / 2)).forEach(function (b) { b.r.length = 1; b.sh = 1; }); if (note.indexOf('대표 2 줄임') < 0) note.push('대표 2 줄임'); }
      else { K = Math.floor(K * Math.min(0.97, S.maxChars / r.d.length * 0.985)); if (K < 50) return null; B = bundles(list, K); B.forEach(function (b) { b.r.length = 1; b.sh = 1; }); if (note.indexOf('다발 수 줄임') < 0) note.push('다발 수 줄임'); }
      r = encode(B, E, tol);
    }
    ST.built = { src: strands.length, used: list.length, bundles: B.length, reps: r.nr, pts: +(r.np / r.nr).toFixed(1), kb: Math.round(r.d.length / 1024), ms: Date.now() - t0, note: note.join(' · ') };
    return Object.assign({ v: 1, n: B.length, d: r.d }, sliders());
  };
  S.make = make; S.env = env;

  var P0 = { build: STYLE_PATHS._afterBuildSpec, adjust: STYLE_PATHS._adjust, sig: STYLE_PATHS._sigTail, beg: FLOW_SPEC._beginApply, end: FLOW_SPEC._endApply, fringe: _fringeTrimOut };
  STYLE_PATHS._afterBuildSpec = function (spec) {
    P0.build.apply(this, arguments);
    try {
      if (!S.on || !spec || spec.shape) return;
      var cur = null; try { cur = state.specAppliedId ? getStyleSpec(state.specAppliedId) : null; } catch (e) {}
      if (cur && cur.shape) { spec.shape = Object.assign({}, cur.shape, sliders0(cur.shape)); return; }   // 형태 스타일을 입힌 채 슬라이더만 움직여 다시 등록
      if (mqOn() || state.specAppliedId) return;                            // 마네킹·다른 스타일 화면은 예전 그대로
      var m = photo(), E = env(m); if (!m || !m.strands || !E) return;
      var sh = S.build(m.strands, E); if (!sh) { console.warn(TAG + ' 가닥이 모자라 형태를 못 실음 — 숫자만'); return; }
      spec.shape = sh; console.log(S.lines()[1]);
    } catch (e) { ST.err = String(e && e.message || e); console.warn(TAG + ' 등록에 형태 싣기 실패 — 숫자만', e); }
  };
  function sliders0(sh) { return { sty: sh.sty, len: sh.len, curl: sh.curl }; }

  /* ── 입히기 ───────────────────────────────────────────────────────────── */
  var pend = null;
  function active() {
    try {
      if (!S.on || !S.apply) return null;
      var id = pend || state.specAppliedId; if (!id || typeof getStyleSpec !== 'function') return null;
      var sp = getStyleSpec(id); return sp && sp.shape && sp.shape.d ? sp.shape : null;
    } catch (e) { return null; }
  }
  S.active = active;
  function moved(s, g, sh, lenO, styO) {                                    // 슬라이더 — 등록 때 값에서 움직인 만큼만
    var cur = (state.sections && state.sections[s.sec]) || {}, base = sh.sty || {}, sty = {};
    try { sty = (styO != null ? styO : uniformStyling()) || stylingForRoot(s.pts[0]) || {}; } catch (e) {}
    try {
      var L0 = sh.len && sh.len[s.sec], L1 = typeof lenO === 'number' ? lenO : cur.length;
      if (typeof L0 === 'number' && typeof L1 === 'number' && L0 !== L1) { var r = sectionLengthRatio(s.sec, L1) / (sectionLengthRatio(s.sec, L0) || 1); if (isFinite(r) && Math.abs(r - 1) > 1e-6) g = lengthStrand3D(g, r); }
      var curl = Math.max(0, cur.curl || 0), dC = curl - ((sh.curl && sh.curl[s.sec]) || 0);
      if (dC > 1) { g = curlStrand3D(g, dC, (typeof cur.wave === 'number' ? cur.wave : 50) / 100, typeof cur.curlDir === 'number' ? cur.curlDir : 0); g = gravityDroop3D(g, dC); }
      var sw = Math.max(-100, Math.min(100, (sty.sweep || 0) - (base.sweep || 0))), same = (sty.part || 0) === (base.part || 0) && (sty.partAmt || 0) === (base.partAmt || 0), pt = same ? 0 : (sty.part || 0), pa = same ? 0 : sty.partAmt;
      if (pt || sw) { g = partStrand3D(g, pt, curl, pa); g = sweepStrand3D(g, sw, curl, pt, pa); }
      var v0 = typeof base.volume === 'number' ? base.volume : 50, v1 = typeof sty.volume === 'number' ? sty.volume : 50; if (v0 !== v1) g = volumeStrand3D(g, Math.max(0, Math.min(100, 50 + v1 - v0)), s.sec);
      var fl = (sty.flow || 0) - (base.flow || 0); if (fl) g = flowCurlStrand3D(g, fl);
      var sl = (sty.sleek || 0) - (base.sleek || 0); if (sl > 0) g = sleekStrand3D(g, sl);
    } catch (e) { if (!ST.err) ST.err = '슬라이더: ' + (e && e.message || e); }
    return g;
  }
  var envM = null, envV = null, envT = 0;
  function envNow() { var m = null; try { m = state.hair3Dneutral; } catch (e) {} var t = Date.now(); if (m !== envM || !envV || t - envT > 500) { envM = m; envV = env(m); envT = t; if (envV) envV.k = envKey(envV); } return envV; }
  STYLE_PATHS._adjust = function (s, lenO, styO) {
    var sh = active();
    if (sh && s && s.mannequin && s.pts && s.pts.length >= 2) {
      try {
        var E = envNow(), m = s._shp;
        if (E) {
          if (!m || m.d !== sh.d || m.k !== E.k || m.r !== s.pts[0]) {
            if (s._shI === undefined) s._shI = s.fringe ? (++seq % 997) * 0.618034 : 0;      // 앞머리로 내려 심은 가닥은 뿌리가 같아 번호로 가름
            m = s._shp = { d: sh.d, k: E.k, r: s.pts[0], p: make(sh, E, s.pts[0], s._shI) }; if (m.p) ST.used++; else ST.fell++;
          }
          if (m.p) return moved(s, m.p, sh, lenO, styO);
        }
      } catch (e) { if (!ST.err) console.warn(TAG + ' 입히기 실패 — 예전 경로', e); ST.err = String(e && e.message || e); }
    }
    return P0.adjust.apply(this, arguments);
  };
  _fringeTrimOut = function (st, pts) { return active() ? pts : P0.fringe.apply(this, arguments); };   // eslint-disable-line no-global-assign — 앞머리도 원본 형태 그대로
  STYLE_PATHS._sigTail = function () { var r = P0.sig.apply(this, arguments) || '', sh = active(); return sh ? r + '|shp' + sh.n + ':' + sh.d.length + ':' + S.scatter : r; };
  /* 길이 역산을 건너뜀 — 형태에 이미 길이가 들어 있음. 슬라이더는 등록 때 값으로 */
  FLOW_SPEC._beginApply = function (id) {
    var c = P0.beg.apply(this, arguments), sp = null, h = null, was = pend; try { sp = getStyleSpec(id); } catch (e) {}
    pend = id;
    if (S.on && S.apply && sp && sp.shape && sp.shape.d) { h = {}; ['tipAt', 'lenCm', 'lenFallback', 'clipperZone'].forEach(function (k) { h[k] = sp[k]; }); sp.tipAt = undefined; sp.lenCm = undefined; sp.lenFallback = sp.shape.len; sp.clipperZone = {}; ST.used = ST.fell = ST.pushed = 0; ST.err = null; }
    return { c: c, sp: sp, h: h, was: was };
  };
  FLOW_SPEC._endApply = function (x) {
    if (x.h) Object.keys(x.h).forEach(function (k) { if (x.h[k] === undefined) delete x.sp[k]; else x.sp[k] = x.h[k]; });
    pend = x.was; P0.end.call(this, x.c);
  };

  /* ── 재기 — 지금 사진의 가닥을 저장했다가 같은 뿌리에 되돌려 원본과 비교 ─── */
  S.compare = function (strands, sh, E) {
    var src = prep(strands, E), out = [], miss = 0, own = [];
    strands.forEach(function (s) { if (!s.pts || s.pts.length < 3) return; var p = make(sh, E, s.pts[0], 0); if (p) { out.push({ pts: p }); if (out.length % 5 === 0) { var a = prep([s], E)[0], b = prep([{ pts: p }], E)[0], q, t = 0; if (a && b) { var L = Math.min(a.L, b.L); for (q = 1; q <= 12; q++) t += dist(at(a.p, a.A, L * q / 12), at(b.p, b.A, L * q / 12)); own.push(t / 12); } } } else miss++; });
    var dst = prep(out, E); function key(p) { return Math.floor(p.x) + ',' + Math.floor(p.y) + ',' + Math.floor(p.z); }
    function cloud(l) { var a = []; l.forEach(function (x, n) { if (n % Math.max(1, Math.floor(l.length / 4000))) return; for (var s = 0; s <= x.L; s += 1) a.push(at(x.p, x.A, s)); }); return a; }
    function near(A, B) { var g = new Map(), r = []; B.forEach(function (p) { var k = key(p), a = g.get(k); if (!a) g.set(k, a = []); a.push(p); }); A.forEach(function (p) { var b = 9, x, y, z; for (x = -1; x <= 1; x++) for (y = -1; y <= 1; y++) for (z = -1; z <= 1; z++) { var a = g.get((Math.floor(p.x) + x) + ',' + (Math.floor(p.y) + y) + ',' + (Math.floor(p.z) + z)); if (a) for (var q = 0; q < a.length; q++) b = Math.min(b, dist(p, a[q])); } r.push(b); }); return r; }
    var a = cloud(src), b = cloud(dst), f = near(a, b), g = near(b, a);
    var over = function (r) { return +(100 * r.filter(function (v) { return v > 1; }).length / Math.max(1, r.length)).toFixed(1); };
    return { '같은 뿌리 가닥끼리 거리 중앙/90%(cm)': quant(own, 0.5).toFixed(2) + ' / ' + quant(own, 0.9).toFixed(2), 원본가닥: src.length, 되돌린가닥: dst.length, 못찾음: miss, '빠진 자리(1cm 넘음 %)': over(f), '없던 자리(1cm 넘음 %)': over(g), '거리 90%(cm)': +quant(g, 0.9).toFixed(2),
      '길이 중앙 원본/되돌림(cm)': quant(src.map(function (x) { return x.L; }), 0.5).toFixed(1) + ' / ' + quant(dst.map(function (x) { return x.L; }), 0.5).toFixed(1) };
  };
  S.selfTest = function () { var m = photo(), E = env(m); if (!m || !m.strands || !E) { console.warn(TAG + ' 3D를 먼저 만드세요'); return null; } var sh = S.build(m.strands, E); if (!sh) return null; var r = S.compare(m.strands, sh, E); console.log(S.lines()[1]); console.log(TAG + ' 되돌려 보기 ' + JSON.stringify(r)); return r; };
  S.lines = function () {
    var b = ST.built, sh = active();
    return [TAG + ' ' + (S.on ? '켜짐' : '꺼짐') + ' · 지금 걸린 형태: ' + (sh ? '다발 ' + sh.n + ' · 베낀 가닥 ' + ST.used + ' / 못 찾아 예전 경로 ' + ST.fell + ' · 두피 밖으로 민 점 ' + ST.pushed : '없음') + (ST.err ? ' · ⚠ ' + ST.err : ''),
      TAG + (b ? ' 등록 — 읽은 가닥 ' + b.src + '개(쓴 것 ' + b.used + ') → 다발 ' + b.bundles + ' · 대표 ' + b.reps + '개(평균 점 ' + b.pts + ') · ' + b.kb + 'KB · ' + b.ms + 'ms' + (b.note ? ' · 용량 맞춤: ' + b.note : '') : ' 아직 등록 없음')];
  };
  console.log(TAG + ' 설치 — 원본 머리를 등록하면 읽은 가닥을 다발 수치로 싣고, 입힐 때 걷지 않고 베낌. 끄기 SHAPE_SPEC.on=false');
  return S;
})();
