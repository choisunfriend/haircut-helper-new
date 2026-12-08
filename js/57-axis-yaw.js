/* ══════════════════════════════════════════════════════════════════
   [축·각도] (2026-12-05) 고개를 바로 세우고(롤) → 정면 얼굴 입체를 돌려 옆 사진에 맞춰 각도(yaw)
   ─────────────────────────────────────────────────────────────────
   사용자: "먼저 기울어져 있는 고개를 정수리가 위로 가도록 카메라를 새로 맞춰야겠지. 그러고 나서 회전을 하는 것도 시험해봐."
           "실측과 회전각도 두개가 지금 정확하다는 거지? 두개를 적용하고, 일단 나머지는 기록만"
   원리: 수직축으로 고개를 돌리면(정사영) 같은 점은 모든 사진에서 같은 높이 · 좌우 대칭 쌍(눈꼬리·입꼬리·눈썹)은 수평.
     ① 롤 = 그 쌍들의 선이 수평이 되게(사진마다 · 머리카락 실루엣은 쏠림 때문에 안 씀 — 오프라인 1540 정면 18° 엉터리)
     ② 높이 = 같은 점끼리 y_옆 = k·y_정면 + b (배율·세로 — 기록만)
     ③ 각도 = 정면 얼굴(랜드마크 x, z)을 θ만큼 돌려 옆 사진 x에 맞춤: x_옆 = k(cosθ·X + sinθ·Z) + o
        카메라 쪽에 보이는 얼굴 반쪽 + 가운데선만 씀(반대쪽 점은 미디어파이프가 표준 얼굴로 추측한 값)
   오프라인(디버그 1700·1702): 왼 47°/오 −52° (PnP 42/−44) · 왼 38.5°/오 −38° (PnP 30/−33) · 12° 밖 최소 어긋남이 최적의 1.8~2배(꼭대기 뚜렷)
   적용: 롤 = getViewRollDeg · 각도 = getViewYawDeg(투표·이음새보다 먼저) — 뚜렷할 때만. 아니면 PnP 실측 그대로(투표 최댓값 안 씀)
   끄기 AXIS_YAW.on=false · 롤만 끄기 AXIS_YAW.applyRoll=false · 각도만 AXIS_YAW.applyYaw=false · 다시 보기 AXIS_YAW.lines().join("\n")
   ══════════════════════════════════════════════════════════════════ */
var AXIS_YAW = (function () {
  'use strict';
  var W = window, TAG = '[축·각도]', D = Math.PI / 180;
  var A = Object.assign({ on: !(typeof location !== 'undefined' && /[?&]axisyaw=0\b/.test(location.search)),
    applyRoll: true, applyYaw: true, sharpMin: 1.4, maxResPx: 14, step: 0.5, last: {}, _logged: null,
    sensorFaceMaxDeg: 60, sensorJumpDeg: 15, extras: true }, W.AXIS_YAW || {});   // (2026-12-08 8장) 센서 튈 때 폴백 구간·문턱 · 추가 사진에도
  /* 방향: left = +yaw · right = −yaw. 추가 사진(^v(m)?\d+$)은 센서 각도의 부호로(없으면 PnP) */
  function isExtra(k) { return /^vm?\d+$/.test(k); }
  function dirOf(k) {
    if (k === 'left') return 1; if (k === 'right') return -1;
    try { var cp = state.capturePose && state.capturePose[k]; if (cp && isFinite(cp.yawDeg)) return cp.yawDeg >= 0 ? 1 : -1; } catch (e) {}
    try { var lm = state.landmarks && state.landmarks[k]; if (lm && isFinite(lm.poseYawDeg)) return lm.poseYawDeg >= 0 ? 1 : -1; } catch (e) {}
    return 0;
  }
  function faceView(k) { return k === 'left' || k === 'right' || (A.extras !== false && isExtra(k) && !!(state.landmarks && state.landmarks[k])); }
  var PAIRS = [[33, 263], [133, 362], [61, 291], [70, 300]];
  var MID = [1, 4, 168, 6, 197, 9, 10, 152, 0, 13, 14, 17, 199, 175];
  var SIDE_A = [33, 133, 159, 145, 61, 234, 93, 132, 58, 172, 50, 205, 187, 123, 116, 127, 162, 21, 70, 105];
  var SIDE_B = [263, 362, 386, 374, 291, 454, 323, 361, 288, 397, 280, 425, 411, 352, 345, 356, 389, 251, 300, 334];

  function pts(angle) {
    var lm = state.landmarks && state.landmarks[angle];
    if (!lm || !lm.rawLandmarks || lm.rawLandmarks.length < 468 || !(lm.imgW > 0)) return null;
    var Wd = lm.imgW, Hd = lm.imgH || lm.imgW;
    return { lm: lm, P: lm.rawLandmarks.map(function (p) { return [p.x * Wd, p.y * Hd, p.z * Wd]; }) };
  }
  function lineRoll(P) {   // 사진에서 대칭 쌍 선의 기울기(라디안 · y 아래) — 중앙값
    var a = PAIRS.map(function (q) { var t = Math.atan2(P[q[1]][1] - P[q[0]][1], P[q[1]][0] - P[q[0]][0]); if (t > Math.PI / 2) t -= Math.PI; if (t < -Math.PI / 2) t += Math.PI; return t; }).sort(function (x, y) { return x - y; });
    return { r: (a[1] + a[2]) / 2, spread: a[3] - a[0] };
  }
  function derot(P, r) {
    var cx = P[168][0], cy = P[168][1], c = Math.cos(-r), s = Math.sin(-r);
    return P.map(function (p) { return [cx + c * (p[0] - cx) - s * (p[1] - cy), cy + s * (p[0] - cx) + c * (p[1] - cy), p[2]]; });
  }
  function solve(side) {
    var f = pts('front'), v = pts(side); if (!f || !v) return null;
    var rf = lineRoll(f.P), rs = lineRoll(v.P), F = derot(f.P, rf.r), S = derot(v.P, rs.r);
    var ALL = MID.concat(SIDE_A, SIDE_B), n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    ALL.forEach(function (i) { var x = F[i][1], y = S[i][1]; n++; sx += x; sy += y; sxx += x * x; sxy += x * y; });
    var k = (n * sxy - sx * sy) / (n * sxx - sx * sx), b = (sy - k * sx) / n, hr = 0;
    ALL.forEach(function (i) { hr += Math.pow(S[i][1] - (k * F[i][1] + b), 2); });
    var cx = F[168][0], best = null;
    [SIDE_A, SIDE_B].forEach(function (set, si) {
      var idx = MID.concat(set), curve = [];
      for (var t = -90; t <= 90 + 1e-9; t += A.step) {
        var c = Math.cos(t * D), s = Math.sin(t * D), so = 0, e = 0;
        idx.forEach(function (i) { so += S[i][0] - k * (c * (F[i][0] - cx) + s * (-F[i][2])); });
        var o = so / idx.length;
        idx.forEach(function (i) { e += Math.pow(S[i][0] - k * (c * (F[i][0] - cx) + s * (-F[i][2])) - o, 2); });
        curve.push([t, Math.sqrt(e / idx.length)]);
      }
      var m = curve.reduce(function (p, q) { return q[1] < p[1] ? q : p; });
      var far = curve.filter(function (q) { return Math.abs(q[0] - m[0]) > 12; }).reduce(function (p, q) { return Math.min(p, q[1]); }, Infinity);
      var r = { yaw: m[0], res: m[1], sharp: far / Math.max(1e-6, m[1]), set: si ? 'B' : 'A', curve: curve };
      if (!best || r.res < best.res) best = r;
    });
    var dir = dirOf(side), sure = best.sharp >= A.sharpMin && best.res <= A.maxResPx && (dir > 0 ? best.yaw > 5 : dir < 0 ? best.yaw < -5 : false);
    return { side: side, rollFrontDeg: -rf.r / D, rollDeg: -rs.r / D, rollSpread: rs.spread / D, k: k, b: b, hRes: Math.sqrt(hr / n),
             yawRel: best.yaw, res: best.res, sharp: best.sharp, set: best.set, sure: sure, pnp: v.lm.poseYawDeg, pnpRoll: v.lm.poseRollDeg, key: f.lm.rawLandmarks.length + ':' + f.lm.rawLandmarks[1].x + ':' + v.lm.rawLandmarks[1].x };
  }
  function get(side) {
    var f = state.landmarks && state.landmarks.front, v = state.landmarks && state.landmarks[side];
    if (!f || !v) return null;
    var c = A.last[side];
    if (c && c._f === f && c._v === v) return c;
    var r = null; try { r = solve(side); } catch (e) { console.warn(TAG + ' 실패', e); }
    if (r) { r._f = f; r._v = v; }
    A.last[side] = r; A._dirty = true;
    return r;
  }
  function frontRoll() {
    var f = state.landmarks && state.landmarks.front; if (!f) return null;
    if (A._fr && A._fr._f === f) return A._fr.v;
    var p = pts('front'); var v = p ? -lineRoll(p.P).r / D : null; A._fr = { _f: f, v: v }; return v;
  }
  function log(prevYaw) {
    if (!A._dirty) return; A._dirty = false;
    var L = [TAG + ' 고개 바로 세우기(롤 · <b>적용</b>) → 정면 얼굴 입체를 돌려 옆 사진에 맞춘 각도(<b>적용</b> · 뚜렷할 때만) · 높이·배율은 기록만'];
    var fr = frontRoll(); if (fr != null) L.push('  front: 롤 ' + fr.toFixed(1) + '° (눈꼬리·입꼬리·눈썹 선 · PnP ' + ((state.landmarks.front.poseRollDeg || 0)).toFixed(1) + '°)');
    ['left', 'right'].forEach(function (s) {
      var r = A.last[s]; if (!r) { L.push('  ' + s + ': 얼굴 점 없음 — PnP·투표 그대로'); if (state.shots && state.shots[s]) FALLBACK.hit('각도', s + ' 축회전 yaw 못 함', '옆 사진 얼굴 점 없음 → 롤·yaw 이전 값 그대로'); return; }
      var used = r.sure && A.applyYaw;
      if (!used && A.applyYaw) FALLBACK.hit('각도', s + ' 축회전 yaw 못 정함', (r.sharp < A.sharpMin ? '꼭대기 흐림' : r.res > A.maxResPx ? '어긋남 큼 ' + r.res.toFixed(1) + 'px' : '방향 반대') + ' → PnP ' + (r.pnp != null ? r.pnp.toFixed(1) : '-') + '° 그대로');
      L.push('  ' + s + ': 롤 ' + r.rollDeg.toFixed(1) + '°(쌍끼리 차 ' + r.rollSpread.toFixed(1) + '° · PnP ' + (r.pnpRoll != null ? r.pnpRoll.toFixed(1) : '-') + '°) · 높이 맞춤 ×' + r.k.toFixed(3) + ' 남은 어긋남 ' + r.hRes.toFixed(1) + 'px(기록만)'
        + ' · <b>각도 ' + r.yawRel.toFixed(1) + '°</b>(정면 기준 · 평균 어긋남 ' + r.res.toFixed(1) + 'px · 12° 밖 최소가 ×' + r.sharp.toFixed(2) + ') · PnP ' + (r.pnp != null ? r.pnp.toFixed(1) : '-') + '°'
        + (prevYaw && prevYaw[s] != null ? ' · 투표·이음새였다면 ' + prevYaw[s].toFixed(1) + '°' : '')
        + (used ? ' → <b>적용</b>' : ' → 안 씀(' + (r.sharp < A.sharpMin ? '꼭대기 흐림' : r.res > A.maxResPx ? '어긋남 큼' : '방향 반대') + ') — PnP 실측 그대로'));
    });
    L.push('  읽는 법 — 12° 밖 최소 어긋남 ÷ 최적이 클수록 각도가 하나로 정해진 것(오프라인 1.8~2배). 끄기 AXIS_YAW.on=false · 롤만 .applyRoll=false · 각도만 .applyYaw=false');
    A._lines = L; console.log(L.join('\n'));
  }

  A.jump = {};
  function jumpLog(angle, sv, ax, r) {
    var k = sv.toFixed(1) + '|' + ax.toFixed(1);
    if (A.jump[angle] && A.jump[angle].k === k) return;
    A.jump[angle] = { k: k, sensor: sv, axis: ax, diff: sv - ax };
    try { FALLBACK.hit('각도', angle + ' 센서 튐 → 축 회전', '센서 ' + sv.toFixed(1) + '° vs 축 회전 ' + ax.toFixed(1) + '°'); } catch (e) {}
    try { console.warn('[센서 우선 → 축회전 폴백] ' + angle + ' — 센서 ' + sv.toFixed(1) + '°가 축 회전 <b>' + ax.toFixed(1) + '°</b>와 ' + Math.abs(sv - ax).toFixed(1) + '° 차이(문턱 ' + A.sensorJumpDeg + '° · 얼굴 구간 ±' + A.sensorFaceMaxDeg + '°) → 축 회전을 씀'
      + (r ? ' (어긋남 ' + r.res.toFixed(1) + 'px · 뚜렷함 ×' + r.sharp.toFixed(2) + ')' : '') + ' · 끄기 AXIS_YAW.sensorJumpDeg=0'); } catch(e){FALLBACK.err('57:jump',e)}
  }
  /* (2026-12-08 8장) 센서 각도 ↔ 사진(얼굴) 각도 비교 — 기록만(사진마다 값이 바뀔 때 한 줄) */
  A.sensorCmp = {};
  function sensorCmp(angle, sv, prev, axis) {
    var k = sv.toFixed(1) + '|' + (prev != null ? (+prev).toFixed(1) : '-') + '|' + (axis != null ? axis.toFixed(1) : '-');
    if (A.sensorCmp[angle] && A.sensorCmp[angle].k === k) return;
    A.sensorCmp[angle] = { k: k, sensor: sv, photo: prev, axis: axis };
    try { console.log('[센서 우선] ' + angle + ' — <b>센서 ' + sv.toFixed(1) + '°</b>를 씀 · 사진 각도(PnP·투표·이음새) ' + (prev != null ? (+prev).toFixed(1) + '°' : '-') + (axis != null ? ' · 얼굴 축 회전 ' + axis.toFixed(1) + '°' : '') + ' (기록만 · 사진 무늬 미세조정은 59가 얹음 · 끄기 VIEWS360.sensorFirst=false)'); } catch(e){FALLBACK.err('57:sensorLog',e)}
  }

  /* 각도 — 55 YAW_FUSE·이음새 감싸기보다 바깥(이 파일이 뒤에 실림) */
  if (typeof W.getViewYawDeg === 'function') {
    var prevY = W.getViewYawDeg;
    W.getViewYawDeg = function (angle) {
      var prev = prevY(angle);
      /* (2026-12-08 8장) 센서 우선 — 360 세트에서 온 사진(좌·우·후면·추가 사진)은 센서 각도가 1차 각도.
         사용자: "4장에서 각도 맞출 때 지금 저장사진만 써서 센서사용이 빠졌어. 센서를 우선적으로 보도록"
         예전: 01 체인이 PnP > 근사 > 촬영 시점(센서) 순이라 얼굴이 잡히면 센서를 안 봤고, 여기(축 회전)가 그 위를 덮었음.
         지금: 센서 → (그 위에) 59 헤어 2차 맞춤의 사진 무늬 미세조정. 얼굴 축 회전·PnP는 비교 기록만(A.sensorCmp).
         센서가 없는 사진(4장 직접 촬영·업로드)은 예전 그대로. 끄기 VIEWS360.sensorFirst=false */
      var sv = null; try { sv = (typeof VIEWS360 !== 'undefined' && VIEWS360.sensorYaw) ? VIEWS360.sensorYaw(angle) : null; } catch(e){FALLBACK.err('57:sensor',e)}
      /* (2026-12-08 8장) 센서가 튈 때 축 회전으로 — 사용자: "축회전이 정확한게 검증됐어 … 센서각도가 너무 튀면 축회전을 쓰도록"
         얼굴 구간(|센서 − 정면| ≤ sensorFaceMaxDeg 60°)에서 축 회전이 뚜렷(sure)하고 센서와 sensorJumpDeg(15°) 넘게 다르면 축 회전.
         90° 이상 뒤·옆은 지금처럼 센서 + 59 순차·전체맞춤. 센서가 없거나 비정상이면 아래 예전 길(축 회전 → PnP). 끄기 AXIS_YAW.sensorJumpDeg=0 */
      if (sv != null) {
        var fy0 = 0; try { fy0 = prevY('front') || 0; } catch(e){FALLBACK.err('57:sensorF',e)}
        var axisAbs = null, rr = null;
        if (A.on && faceView(angle)) {
          rr = get(angle);
          if (A._dirty && (angle === 'left' || angle === 'right')) { get(angle === 'left' ? 'right' : 'left'); log(null); }
          axisAbs = rr && rr.sure ? fy0 + rr.yawRel : null;
        }
        sensorCmp(angle, sv, prev, axisAbs);
        var inFace = Math.abs(sv - fy0) <= A.sensorFaceMaxDeg;
        if (axisAbs != null && A.applyYaw && inFace && A.sensorJumpDeg > 0 && Math.abs(sv - axisAbs) > A.sensorJumpDeg) {
          jumpLog(angle, sv, axisAbs, rr);
          return axisAbs;
        }
        if (A.jump) delete A.jump[angle];
        return sv;
      }
      if (!A.on || !faceView(angle)) return prev;
      var r = get(angle);
      if (A._dirty && !isExtra(angle)) { var pv = {}; ['left', 'right'].forEach(function (s) { try { pv[s] = prevY(s); } catch(e){FALLBACK.err('57:103',e)} }); get(angle === 'left' ? 'right' : 'left'); log(pv); }
      if (r && r.sure && A.applyYaw) { var fy = 0; try { fy = prevY('front') || 0; } catch(e){FALLBACK.err('57:104',e)} return fy + r.yawRel; }
      // 뚜렷하지 않으면 PnP 실측(사용자: "실사라서 각도는 … 찾아내면 맞아") — 투표 최댓값 안 씀
      try { var src = getViewPoseSource(angle); if (src.tier === 'pnp' && isFinite(src.lm.poseYawDeg)) return src.lm.poseYawDeg; } catch(e){FALLBACK.err('57:106',e)}
      return prev;
    };
  }
  /* 롤 — 대칭 쌍 선이 수평(카메라 롤 = −사진 속 기울기 · PnP 부호와 같음: 1700 왼 25.7 → PnP −26.6) */
  if (typeof W.getViewRollDeg === 'function') {
    var prevR = W.getViewRollDeg;
    W.getViewRollDeg = function (angle) {
      var prev = prevR(angle);
      if (!A.on || !A.applyRoll) return prev;
      if (angle === 'front') { var fr = frontRoll(); return fr != null ? fr : prev; }
      if (angle === 'left' || angle === 'right') { var r = get(angle); return r ? r.rollDeg : prev; }
      if (faceView(angle)) { var rx = get(angle); return rx && isFinite(rx.rollDeg) ? rx.rollDeg : prev; }   // (2026-12-08 8장) 얼굴 잡힌 추가 사진도 대칭쌍 수평
      return prev;
    };
  }
  A.lines = function () { return A._lines || [TAG + ' 아직 안 돌았음']; };
  A._test = { solve: solve, lineRoll: lineRoll, dirOf: dirOf, faceView: faceView };
  console.log(TAG + ' 설치 — 대칭 쌍으로 고개를 바로 세우고(롤) 정면 얼굴 입체를 돌려 옆 사진 각도를 찾음(뚜렷하면 적용 · 아니면 PnP) · 끄기 AXIS_YAW.on=false');
  return A;
})();
