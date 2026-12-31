/* ==========================================================================
 * 65-gnm-skull.js — 두상 모양을 GNM(구글 3D 머리 모델) 통계로 (2026-12-25)
 *
 * 왜: 두상은 타원체 하나였고 비율도 고정(폭 = 얼굴×1.07 · 깊이 = 폭×1.20 · 눈→정수리 = 눈→턱).
 *   사람 머리는 뒤통수 위가 더 나오고 목덜미로 가며 들어감 — 타원체로는 못 그림.
 * 무엇:
 *   ① 비율(ratios) — 손님 얼굴의 폭/길이 비로 두개골 폭·높이·깊이를 정함. 12b getScalpEllipsoid가 부름(리프트·뿌리·저장이 모두 이 값을 씀)
 *   ② 굴곡(k 표) — 방향마다 "GNM 반지름 ÷ 타원체 반지름". <b>3D로 그릴 때만</b>: 두상 구(12a)와 다 만든 헤어 좌표에 같은 변형을 걺.
 *      헤어는 두피에서만 움직이고 바깥 윤곽은 제자리(사진 실루엣 보존). 가닥 자료·저장·2D 화면은 안 바뀜.
 *      얼굴 사진이 붙는 앞면은 변형 0(얼굴과 두상 이음매 그대로). 사진 머리가 두피에 바짝 붙은 자리는 그 안쪽까지만 나옴(maxK).
 * 잰 값: GNM으로 만든 머리 60개(표 만들 때 안 쓴 것) — 머리가 나는 자리의 오차 0.65 → 0.45cm(얼굴 비만 알 때).
 * 한계: 얼굴에 어울리는 <b>평균</b> 뒤통수. 그 손님의 뒤통수를 잰 것이 아님.
 *   ③ 표면(2026-12-31) — 실제 두상 면이 필요한 자리도 타원 대신 GNM 면: 2D 메움 두개골 경계(07a) · 2D 결과 뒤통수 컷(11) · 기준면 보기(13a) · 미니 3D(15·17b) ·
 *      2D 폴백 헤어(18) · 카메라 2차 맞춤 시작 깊이·법선(59·67). 가닥을 만드는 중간 계산(13c·14·17b 등)은 타원 좌표 그대로 — 다 만든 뒤 ②가 한 번에 옮기므로 거기도 바꾸면 두 번 걸림.
 * 끄기: GNM_SKULL.surface=false(③) · GNM_SKULL.on=false(전부) · GNM_SKULL.ratio=false(①) · GNM_SKULL.shape=false(②) · 상태 GNM_SKULL.lines().join('\n')
 * 표의 출처: Google GNM Head v4.0 (Apache License 2.0, https://github.com/google/GNM) 에서 뽑은 통계. 원본 모델은 안 실음.
 * ========================================================================== */
var GNM_SKULL = (function () {
  'use strict';
  var W = window, TAG = '[GNM 두상]';
  var D = {"q0":0.6587,"a":[1.0579,-0.438],"b":[0.95,0.7937],"c":[1.3184,-1.4],"np":24,"nt":25,"phMax":2.2,"k":[997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,997,993,993,993,993,994,994,994,995,995,996,997,998,998,999,1000,1001,1001,1002,1003,1003,1004,1004,1004,1004,1005,994,994,994,995,995,996,996,997,999,1000,1001,1003,1005,1006,1008,1010,1011,1012,1013,1014,1015,1015,1015,1016,1016,1000,1000,1000,1000,1000,1001,1002,1003,1005,1007,1009,1012,1015,1018,1021,1023,1025,1026,1027,1028,1028,1028,1028,1028,1028,1007,1007,1007,1008,1008,1009,1010,1012,1014,1016,1019,1023,1027,1032,1036,1039,1042,1043,1043,1043,1042,1041,1040,1040,1040,1016,1016,1016,1017,1018,1019,1020,1022,1024,1027,1030,1035,1041,1048,1055,1059,1061,1061,1060,1058,1056,1053,1051,1049,1049,1027,1027,1026,1027,1028,1029,1031,1032,1033,1037,1041,1046,1053,1061,1069,1074,1077,1078,1076,1072,1068,1063,1059,1056,1055,1038,1037,1037,1038,1039,1040,1040,1041,1042,1045,1049,1056,1064,1072,1081,1087,1091,1091,1088,1083,1077,1070,1064,1060,1059,1049,1048,1049,1049,1050,1049,1047,1047,1048,1051,1055,1061,1070,1079,1089,1096,1100,1100,1097,1091,1083,1074,1066,1061,1059,1053,1053,1055,1057,1056,1053,1051,1049,1050,1052,1056,1061,1070,1080,1090,1099,1104,1105,1101,1095,1086,1076,1066,1059,1057,1049,1051,1055,1057,1053,1049,1047,1046,1047,1048,1051,1055,1063,1074,1086,1095,1101,1103,1100,1094,1086,1074,1063,1055,1052,1039,1042,1048,1048,1044,1041,1038,1039,1041,1038,1039,1042,1050,1062,1075,1086,1093,1096,1095,1090,1082,1070,1058,1048,1045,1029,1034,1039,1038,1036,1034,1030,1030,1029,1022,1020,1024,1034,1047,1060,1072,1082,1086,1086,1082,1074,1063,1051,1041,1038,1026,1034,1041,1039,1036,1029,1020,1016,1013,1005,1001,1005,1016,1030,1044,1057,1068,1074,1075,1071,1064,1053,1042,1032,1029,1019,1028,1040,1050,1053,1033,1011,1001,997,990,987,990,1001,1015,1028,1042,1054,1061,1062,1059,1052,1042,1030,1022,1018,998,990,999,1037,1057,1041,1009,995,989,982,978,980,990,1003,1016,1028,1041,1048,1049,1046,1038,1028,1017,1009,1006,986,921,929,1021,1028,1023,1008,998,991,982,974,975,984,996,1006,1018,1029,1036,1036,1030,1022,1012,1002,994,992,1033,917,929,987,995,998,1012,1010,1001,989,976,975,992,1012,1010,1009,1019,1023,1020,1013,1005,994,985,977,975,1131,988,945,987,1012,1027,1038,1031,1017,1003,981,973,988,1004,1020,1004,1008,1008,1003,995,986,975,966,959,957,1239,1074,998,1023,1061,1080,1073,1051,1031,1013,986,971,986,1000,1015,1000,998,993,986,977,968,957,947,940,938,1236,1156,1051,1086,1105,1110,1096,1066,1039,1020,995,982,984,1003,1021,995,987,978,968,959,950,940,930,922,919,1177,1132,1089,1132,1141,1130,1110,1077,1048,1028,1009,994,993,1000,1008,989,977,964,952,943,934,925,915,906,903,1244,1211,1160,1166,1168,1152,1127,1092,1064,1043,1022,1002,997,996,995,980,967,953,940,930,922,914,906,898,894,1295,1261,1199,1204,1197,1177,1152,1120,1090,1064,1039,1022,1006,984,985,975,963,948,936,927,920,915,909,903,900]};
  var S = Object.assign({
    on: true, ratio: true, shape: true, surface: true,
    trust: 0.65,          // 얼굴 비를 얼마나 믿을지(랜드마크 오차 몫을 뺌) · 0 = 평균 머리
    qMin: 0.56, qMax: 0.76,
    photo: true, photoTrust: 0.8, photoMax: 0.12, photoSmooth: 5,
    gap: 0.012,           // 두상이 사진 머리 겉면보다 최소 이만큼 안쪽(반지름 비)
    outDefault: 1.35      // 헤어 변형이 0이 되는 반지름 비 — 머리 자료가 없는 방향
  }, W.GNM_SKULL || {});
  var ST = S.stats = { q: null, ratios: null, kMax: null, limited: 0, hairMs: 0, moved: 0, err: null };
  var NT = 48, NP = 30, PMAX = Math.PI;      // 손님별 표(방향 48×30)

  /* ① 얼굴 반폭·눈→턱(cm) → 두개골 비 { a, b, c } : a·c는 얼굴 반폭의 배수, b는 눈→턱의 배수 */
  S.ratios = function (faceHalfCm, eyeChinCm) {
    if (!S.on || !S.ratio || !(faceHalfCm > 0 && eyeChinCm > 0)) return null;
    var q = Math.max(S.qMin, Math.min(S.qMax, faceHalfCm / eyeChinCm)), d = (q - D.q0) * S.trust;
    ST.q = q;
    return (ST.ratios = { a: D.a[0] + D.a[1] * d, b: D.b[0] + D.b[1] * d, c: D.c[0] + D.c[1] * d, q: q });
  };

  function ss(a, b, x) { var t = (x - a) / (b - a); t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); }
  /* 원래 표 — nx,ny,nz = 단위 방향 */
  function rawK(th, ph) {
    th = Math.abs(th);
    var u = th / Math.PI * (D.nt - 1), v = Math.min(ph, D.phMax) / D.phMax * (D.np - 1);
    var i = Math.min(D.nt - 2, u | 0), j = Math.min(D.np - 2, v | 0), fu = u - i, fv = v - j, n = D.nt, K = D.k;
    var k = ((K[j * n + i] * (1 - fu) + K[j * n + i + 1] * fu) * (1 - fv) + (K[(j + 1) * n + i] * (1 - fu) + K[(j + 1) * n + i + 1] * fu) * fv) / 1000;
    return 1 + (k - 1) * (1 - ss(D.phMax, 2.9, ph));      // 목 안쪽은 원래대로
  }
  /* 얼굴 사진이 붙는 앞면 = 0 · 머리가 나는 쪽 = 1. e* = 타원체로 나눈 방향 성분 */
  function hairSide(ey, ez) { return 1 - (1 - ss(0.50, 1.0, ey)) * (1 - ss(0.35, -0.45, ez)); }

  /* 방향 칸마다 반지름 비의 95% 값(겉면) — pos: 좌표 배열, step: 솎기 */
  function outer(each, E) {
    var H = 40, bins = new Uint32Array(NT * NP * H), cnt = new Uint32Array(NT * NP), out = new Float32Array(NT * NP);
    each(function (x, y, z) {
      y -= E.CY; var r = Math.sqrt(x * x + y * y + z * z); if (!(r > 1e-6)) return;
      var rho = Math.sqrt(x * x / (E.a * E.a) + y * y / (E.b * E.b) + z * z / (E.c * E.c)); if (rho > 2) return;
      var i = Math.floor((Math.atan2(x, z) / (2 * Math.PI) + 1) * NT + 0.5) % NT, j = Math.min(NP - 1, Math.acos(Math.max(-1, Math.min(1, y / r))) / PMAX * (NP - 1) + 0.5 | 0);
      var b = Math.max(0, Math.min(H - 1, (rho - 0.8) / 1.2 * H | 0)); bins[(j * NT + i) * H + b]++; cnt[j * NT + i]++;
    });
    for (var c = 0; c < out.length; c++) {
      if (cnt[c] < 12) { out[c] = 0; continue; }
      var need = cnt[c] * 0.95, s = 0, b = 0; for (; b < H; b++) { s += bins[c * H + b]; if (s >= need) break; }
      out[c] = 0.8 + (b + 1) / H * 1.2;
    }
    return out;
  }
  function blur(A) {
    var B = new Float32Array(A.length);
    for (var j = 0; j < NP; j++) for (var i = 0; i < NT; i++) {
      var s = 0, w = 0;
      for (var dj = -1; dj <= 1; dj++) for (var di = -1; di <= 1; di++) {
        var jj = Math.max(0, Math.min(NP - 1, j + dj)), g = (di ? 1 : 2) * (dj ? 1 : 2); s += g * A[jj * NT + (i + di + NT) % NT]; w += g;
      }
      B[j * NT + i] = s / w;
    }
    return B;
  }
  function look(A, th, ph) {
    var u = (th / (2 * Math.PI) + 1) * NT, v = ph / PMAX * (NP - 1), i = Math.floor(u), j = Math.min(NP - 2, v | 0), fu = u - i, fv = v - j;
    i = i % NT; var i2 = (i + 1) % NT, p = j * NT, q = p + NT;
    return (A[p + i] * (1 - fu) + A[p + i2] * fu) * (1 - fv) + (A[q + i] * (1 - fu) + A[q + i2] * fu) * fv;
  }

  var cache = null;
  function env() {
    var e = getDisplaySkullEllipsoid(); if (!e || !(e.a > 0 && e.b > 0 && e.c > 0)) return null;
    return { a: e.a, b: e.b, c: e.c, CY: typeof SCALP_CENTER_Y !== 'undefined' && isFinite(SCALP_CENTER_Y) ? +SCALP_CENTER_Y : 0.15 };
  }
  /* (2026-12-31) 사용자: "직모 형태는 두상형태를 반영하지, 펌도 대체적인 윤곽은 두상형태를 반영하고"
     크기는 GNM(얼굴 자) 그대로 두고, <b>위에서 본 모양</b>(앞이 좁고 뒤가 넓은 정도)만 사진으로 이은 머리카락 겉면(69)에서 가져옴.
     높이마다 한 바퀴 평균으로 나눠서 씀 → 윗머리가 길고 옆이 짧은 것 같은 길이 차는 두상에 안 들어감. 좌우는 평균(가르마·쏠림은 두상이 아님) · 크게 부드럽게 · ±photoMax 안.
     끄기 GNM_SKULL.photo=false */
  function photoShape(E, K0) {
    if (!S.photo || typeof HEAD_SHAPE === 'undefined' || !HEAD_SHAPE.cur) return null;
    var A = new Float32Array(NT * NP).fill(1), i, j, n;
    for (j = 0; j < NP; j++) {
      var p = j / (NP - 1) * PMAX, el = 90 - p * 180 / Math.PI; if (el < -12 || el > 78) continue; var row = [], m = 0;
      for (i = 0; i < NT; i++) { var t = i / NT * 2 * Math.PI, y = Math.cos(p), z = Math.sin(p) * Math.cos(t), x = Math.sin(p) * Math.sin(t), r = K0[j * NT + i] / Math.sqrt(x * x / (E.a * E.a) + y * y / (E.b * E.b) + z * z / (E.c * E.c)), h = HEAD_SHAPE.reach(x, y, z); if (!(h > 0)) { row = null; break; } row.push(h / r); m += h / r; }
      if (!row) continue; m /= NT; for (i = 0; i < NT; i++) A[j * NT + i] = (row[i] + row[(NT - i) % NT]) / 2 / m;
    }
    for (n = 0; n < S.photoSmooth; n++) A = blur(A);
    for (i = 0; i < A.length; i++) A[i] = 1 + Math.max(-S.photoMax, Math.min(S.photoMax, S.photoTrust * (A[i] - 1)));
    return A;
  }
  /* 손님별 굴곡 표 — 같은 손님·같은 두상이면 다시 안 만듦 */
  function table() {
    var E = env(); if (!E) return null;
    var ph = null; try { ph = state._hair3Dneutral; } catch (e) {}
    if (ph && (ph.mannequin || !ph.strands)) ph = null;
    var key = E.a.toFixed(5) + E.b.toFixed(5) + E.c.toFixed(5) + S.gap + (typeof HEAD_SHAPE !== 'undefined' && HEAD_SHAPE.cur ? 'hs' + HEAD_SHAPE.ver : '');
    if (cache && cache.key === key && cache.ph === ph) return cache;
    var K = new Float32Array(NT * NP), lim = 0, O = null, i, j;
    if (ph) O = outer(function (f) { for (var s = 0; s < ph.strands.length; s++) { var p = ph.strands[s].pts; if (p) for (var q = 0; q < p.length; q++) f(p[q].x, p[q].y, p[q].z); } }, E);
    var K0 = new Float32Array(NT * NP).fill(1);
    for (j = 0; j < NP; j++) for (i = 0; i < NT; i++) K0[j * NT + i] = rawK((i > NT / 2 ? i - NT : i) / NT * 2 * Math.PI, j / (NP - 1) * PMAX);
    var PS = photoShape(E, K0); ST.photo = PS ? [PS[Math.round(0.42 * (NP - 1)) * NT], PS[Math.round(0.42 * (NP - 1)) * NT + NT / 4], PS[Math.round(0.42 * (NP - 1)) * NT + Math.round(0.39 * NT)], PS[Math.round(0.42 * (NP - 1)) * NT + NT / 2]] : null;
    for (j = 0; j < NP; j++) for (i = 0; i < NT; i++) {
      var t = (i > NT / 2 ? i - NT : i) / NT * 2 * Math.PI, p = j / (NP - 1) * PMAX;
      var y = Math.cos(p), z = Math.sin(p) * Math.cos(t), x = Math.sin(p) * Math.sin(t), r = 1 / Math.sqrt(x * x / (E.a * E.a) + y * y / (E.b * E.b) + z * z / (E.c * E.c));
      var k = 1 + (rawK(t, p) * (PS ? PS[j * NT + i] : 1) - 1) * hairSide(y * r / E.b, z * r / E.c), o = O ? O[j * NT + i] : 0;
      if (o && k > 1 && k > o - S.gap) { k = Math.max(1, o - S.gap); lim++; }     // 사진이 본 머리 겉면보다 두상이 나올 수는 없음
      if (typeof HEAD_SHAPE !== 'undefined' && HEAD_SHAPE.cur) {   // (2026-12-31) 손님 사진으로 이은 두상(69)보다 밖으로 못 나옴 — 앞이 좁은 머리에서 두상이 머리카락을 뚫지 않게
        var hr = HEAD_SHAPE.reach(x, y, z) / r - S.gap - 0.01; if (y > -0.2 && k > hr) { k = Math.max(0.6, hr); lim++; } }
      K[j * NT + i] = k;
    }
    K = blur(K);
    var mx = 0; for (j = 0; j < K.length; j++) mx = Math.max(mx, Math.abs(K[j] - 1));
    ST.kMax = mx; ST.limited = lim;
    return (cache = { key: key, ph: ph, E: E, K: K });
  }
  S.kAt = function (x, y, z, C) {
    var r = Math.sqrt(x * x + y * y + z * z); if (!(r > 1e-6)) return 1;
    var h = hairSide(y / Math.sqrt(x * x / (C.E.a * C.E.a) + y * y / (C.E.b * C.E.b) + z * z / (C.E.c * C.E.c)) / C.E.b, z / Math.sqrt(x * x / (C.E.a * C.E.a) + y * y / (C.E.b * C.E.b) + z * z / (C.E.c * C.E.c)) / C.E.c);
    return h > 0 ? 1 + (look(C.K, Math.atan2(x, z), Math.acos(Math.max(-1, Math.min(1, y / r)))) - 1) * Math.min(1, h * 4) : 1;
  };

  /* ② 두상 구 — 단위 구 좌표(배율 a·b·c는 메쉬 scale). 12a buildProceduralHead가 부름 */
  S.shapeHead = function (geo) {
    if (!S.on || !S.shape) return;
    try {
      var C = table(), P = geo && geo.attributes.position; if (!C || !P) return;
      for (var i = 0; i < P.count; i++) {
        var x = P.getX(i), y = P.getY(i), z = P.getZ(i), k = S.kAt(x * C.E.a, y * C.E.b, z * C.E.c, C);
        P.setXYZ(i, x * k, y * k, z * k);
      }
      P.needsUpdate = true; geo.computeVertexNormals();
      console.log(TAG + ' ' + S.lines().join(' · '));
    } catch (e) { ST.err = String(e && e.message || e); console.warn(TAG + ' 두상 모양 실패 — 타원체 그대로', e); }
  };
  /* ② 다 만든 헤어 물체 — 두피(비 1)는 k로, 겉면은 제자리, 사이는 고르게 */
  S.shapeHair = function (obj) {
    if (!S.on || !S.shape || !obj || typeof obj.traverse !== 'function') return obj;
    var t0 = Date.now(), moved = 0;
    try {
      var C = table(); if (!C) return obj;
      var E = C.E, geos = [];
      obj.traverse(function (o) { var g = o.geometry; if (g && g.attributes && g.attributes.position && !(g.userData && g.userData._gnm)) geos.push(g); });
      if (!geos.length) return obj;
      var O = outer(function (f) { geos.forEach(function (g) { var a = g.attributes.position.array, st = Math.max(1, Math.floor(a.length / 3 / 300000)) * 3; for (var i = 0; i + 2 < a.length; i += st) f(a[i], a[i + 1], a[i + 2]); }); }, E);
      for (var c = 0; c < O.length; c++) O[c] = O[c] ? Math.max(O[c], C.K[c] + 0.02) : S.outDefault;
      O = blur(O);
      geos.forEach(function (g) {
        var at = g.attributes.position, a = at.array;
        for (var i = 0; i + 2 < a.length; i += 3) {
          var x = a[i], y = a[i + 1] - E.CY, z = a[i + 2], rho = Math.sqrt(x * x / (E.a * E.a) + y * y / (E.b * E.b) + z * z / (E.c * E.c));
          if (!(rho > 1e-6) || rho > 2) continue;
          var k = S.kAt(x, y, z, C); if (Math.abs(k - 1) < 1e-4) continue;
          var ou = Math.max(look(O, Math.atan2(x, z), Math.acos(Math.max(-1, Math.min(1, y / Math.sqrt(x * x + y * y + z * z))))), k + 0.02, 1.02);
          if (rho >= ou) continue;
          if (k < 1 && rho <= 1) {   // 안으로 들어간 두상: 뿌리만 두상까지 따라가고, 13c가 이미 더 안쪽에 올린 점은 그대로
            if (rho <= k) continue; var m1 = k / rho; a[i] = x * m1; a[i + 1] = y * m1 + E.CY; a[i + 2] = z * m1; moved++; continue;
          }
          var m = rho <= 1 ? k : (k + (rho - 1) / (ou - 1) * (ou - k)) / rho;
          a[i] = x * m; a[i + 1] = y * m + E.CY; a[i + 2] = z * m; moved++;
        }
        at.needsUpdate = true; g.userData = g.userData || {}; g.userData._gnm = 1;
        if (g.boundingSphere) g.computeBoundingSphere(); if (g.boundingBox) g.computeBoundingBox();
      });
    } catch (e) { ST.err = String(e && e.message || e); console.warn(TAG + ' 헤어 맞춤 실패', e); }
    ST.moved = moved; ST.hairMs = Date.now() - t0;
    return obj;
  };
  if (typeof buildAdjustedHair3DObject === 'function') {
    var f0 = buildAdjustedHair3DObject;
    buildAdjustedHair3DObject = function () { return S.shapeHair(f0.apply(this, arguments)); }; // eslint-disable-line no-global-assign
  }

  S.lines = function () {
    var r = ST.ratios, out = [S.on ? '켜짐' : '꺼짐'];
    if (r) out.push('얼굴 폭/길이 ' + r.q.toFixed(3) + '(평균 ' + D.q0 + ')', '폭 = 얼굴×' + r.a.toFixed(3) + ' · 눈→정수리 = 눈→턱×' + r.b.toFixed(3) + ' · 깊이 = 폭×' + (r.c / r.a).toFixed(3));
    if (ST.kMax != null) out.push('굴곡 최대 ' + (ST.kMax * 100).toFixed(1) + '% · 사진 머리에 맞춰 줄인 칸 ' + ST.limited);
    if (ST.photo) out.push('사진 모양 반영 앞 ' + ST.photo.map(function (v) { return (v >= 1 ? '+' : '') + ((v - 1) * 100).toFixed(0) + '%'; }).join(' · 옆 ').replace(/ · 옆 ([^·]*) · 옆 ([^·]*)$/, ' · 뒤모서리 $1 · 뒤 $2'));
    if (ST.moved) out.push('헤어 점 ' + ST.moved + '개 · ' + ST.hairMs + 'ms');
    if (ST.err) out.push('오류 ' + ST.err);
    return out;
  };
  S.table = table;

  /* ③ 타원 대신 GNM 면을 쓰는 자리용 (2026-12-31) */
  function surfOn() { return !!(S.on && S.shape && S.surface); }
  /* 두상 중심에서 (x,y,z) 쪽으로 "GNM 면 ÷ 타원면" 비를 돌려주는 함수 · 꺼짐·실패면 null(= 타원 그대로) */
  S.surfaceK = function () {
    if (!surfOn()) return null;
    try { var C = table(); return C ? function (x, y, z) { return S.kAt(x, y, z, C); } : null; }
    catch (e) { ST.err = String(e && e.message || e); return null; }
  };
  /* 캐시 서명용 — 매 프레임 불려도 되게 표를 만들지 않음 */
  S.surfaceSig = function () { return surfOn() ? 'gnm' + S.gap + (typeof HEAD_SHAPE !== 'undefined' && HEAD_SHAPE.cur ? 'hs' + HEAD_SHAPE.ver : '') : 'ell'; };

  /* 단위 구 메쉬(배율 a·b·c는 메쉬 scale)를 지금 손님 GNM 면으로. 처음 좌표를 갖고 있어 여러 번 불러도 안 겹침 */
  S.shapeUnitMesh = function (mesh) {
    var geo = mesh && mesh.geometry, P = geo && geo.attributes && geo.attributes.position; if (!P) return mesh;
    try {
      var C = surfOn() ? table() : null, u = geo.userData = geo.userData || {}, key = C ? C : 'ell';
      if (u._unit && u._surf === key) return mesh;
      if (!u._unit) u._unit = new Float32Array(P.array);
      for (var i = 0; i < P.count; i++) {
        var x = u._unit[i * 3], y = u._unit[i * 3 + 1], z = u._unit[i * 3 + 2], k = C ? S.kAt(x * C.E.a, y * C.E.b, z * C.E.c, C) : 1;
        P.setXYZ(i, x * k, y * k, z * k);
      }
      P.needsUpdate = true; u._surf = key;
      if (geo.boundingSphere) geo.computeBoundingSphere();
    } catch (e) { ST.err = String(e && e.message || e); }
    return mesh;
  };

  /* 카메라를 맞추는 중에는 손님 3D 머리가 아직 없으므로(또는 지난 손님 것) 손님별 사진 보정 없는 GNM 표를 씀 */
  var base = null;
  function baseTable(E) {
    var key = E.a + ',' + E.b + ',' + E.c; if (base && base.key === key) return base;
    var C = { key: key, E: { a: E.a, b: E.b, c: E.c }, K: null }, K = new Float32Array(NT * NP);
    for (var j = 0; j < NP; j++) for (var i = 0; i < NT; i++) {
      var t = (i > NT / 2 ? i - NT : i) / NT * 2 * Math.PI, p = j / (NP - 1) * PMAX, y = Math.cos(p), z = Math.sin(p) * Math.cos(t), x = Math.sin(p) * Math.sin(t);
      var r = 1 / Math.sqrt(x * x / (E.a * E.a) + y * y / (E.b * E.b) + z * z / (E.c * E.c));
      K[j * NT + i] = 1 + (rawK(t, p) - 1) * hairSide(y * r / E.b, z * r / E.c);
    }
    C.K = blur(K); return (base = C);
  }
  /* 시선 O + t·d (두상 중심 기준)와 두상 면의 카메라 쪽 교점 → { t, x, y, z, nx, ny, nz } · 안 만나면 null. 꺼져 있으면 타원 교점과 같음 */
  S.rayFront = function (E, O, d) {
    var ia = 1 / (E.a * E.a), ib = 1 / (E.b * E.b), ic = 1 / (E.c * E.c), C = surfOn() ? baseTable(E) : null;
    var A = d[0] * d[0] * ia + d[1] * d[1] * ib + d[2] * d[2] * ic, B = 2 * (O[0] * d[0] * ia + O[1] * d[1] * ib + O[2] * d[2] * ic), Q = O[0] * O[0] * ia + O[1] * O[1] * ib + O[2] * O[2] * ic;
    var k = 1, t = 0, x, y, z, n, D;
    for (n = 0; n < (C ? 12 : 1); n++) {
      D = B * B - 4 * A * (Q - k * k); if (D < 0) return null;
      var t1 = (-B + Math.sqrt(D)) / (2 * A), done = n && Math.abs(t1 - t) < 1e-6; t = t1;
      x = O[0] + t * d[0]; y = O[1] + t * d[1]; z = O[2] + t * d[2];
      if (done || !C) break; k = S.kAt(x, y, z, C);
    }
    var nx = x * ia, ny = y * ib, nz = z * ic;
    if (C) {      // 법선 = (타원 반지름 비 ÷ k)의 기울기
      var h = E.a * 0.02, F = function (X, Y, Z) { return Math.sqrt(X * X * ia + Y * Y * ib + Z * Z * ic) / S.kAt(X, Y, Z, C); };
      nx = F(x + h, y, z) - F(x - h, y, z); ny = F(x, y + h, z) - F(x, y - h, z); nz = F(x, y, z + h) - F(x, y, z - h);
    }
    var nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
    return { t: t, x: x, y: y, z: z, nx: nx / nl, ny: ny / nl, nz: nz / nl };
  };

  /* 그 뷰에서 본 두상 아래 윤곽: f(가로) = 중심에서 아래로 내려간 양(모델 단위, 0 이상). 꺼짐·실패면 null.
     가로는 화면 오른쪽 +. 뷰 방향은 11번이 쓰던 대로 정면·정측면·후면 축. */
  S.lowerOutline = function (angle) {
    if (!surfOn()) return null;
    try {
      var C = table(); if (!C) return null;
      var memo = C.low || (C.low = {}); if (memo[angle]) return memo[angle];
      var ux = angle === 'back' ? -1 : (angle === 'left' || angle === 'right') ? 0 : 1, uz = angle === 'left' ? 1 : angle === 'right' ? -1 : 0;
      var NL = 144, NA = 60, NB = 96, th, ph, i, j, P = [], lo = Infinity, hi = -Infinity;
      for (j = 0; j <= NA; j++) for (i = 0; i <= NL; i++) {
        ph = Math.PI / 2 * (1 + j / NA); th = i / NL * 2 * Math.PI;
        var x = C.E.a * Math.sin(ph) * Math.sin(th), y = C.E.b * Math.cos(ph), z = C.E.c * Math.sin(ph) * Math.cos(th), k = S.kAt(x, y, z, C), h = (x * ux + z * uz) * k;
        P.push([h, Math.max(0, -y * k)]); if (h < lo) lo = h; if (h > hi) hi = h;
      }
      if (!(hi > lo)) return null;
      var G = new Float32Array(NB + 1), w = (hi - lo) / NB;
      var edge = function (p, q) {          // 격자 변을 따라 칸마다 가장 아래 값
        var a = p[0] <= q[0] ? p : q, b = a === p ? q : p, s = Math.ceil((a[0] - lo) / w - 1e-6), e = Math.floor((b[0] - lo) / w + 1e-6), g, v;
        for (g = Math.max(0, s); g <= Math.min(NB, e); g++) { v = b[0] - a[0] > 1e-9 ? a[1] + (b[1] - a[1]) * Math.max(0, Math.min(1, (lo + g * w - a[0]) / (b[0] - a[0]))) : Math.max(a[1], b[1]); if (v > G[g]) G[g] = v; }
      };
      for (j = 0; j <= NA; j++) for (i = 0; i <= NL; i++) { var c = j * (NL + 1) + i; if (i < NL) edge(P[c], P[c + 1]); if (j < NA) edge(P[c], P[c + NL + 1]); }
      return (memo[angle] = function (h) { var g = Math.max(0, Math.min(NB, (h - lo) / w)), q = Math.min(NB - 1, g | 0); return G[q] + (G[q + 1] - G[q]) * (g - q); });
    } catch (e) { ST.err = String(e && e.message || e); return null; }
  };
  return S;
})();
