/* 54-lift-depth.js — lift0 가닥에 다른 사진들로 깊이 주기 (2026-11-29 · b: 실루엣 yaw 맞춤 → 같은 가닥 찾기)
 *
 * 사용자: "종이사진들을 겹쳐 구부려서 맞추고, 서로 겹치는 구간에 있는 다른 사진으로 깊이를 줘.
 *          그러면 평면으로만 되어 있던 헐의 가닥들이 깊이를 갖는 거지. 얼굴 만드는 방식처럼."
 *   (b) 사용자: "일단 사진을 실루엣으로 yaw맞춤으로 어느 정도 맞추고 같은 가닥찾기로 가서 정확도를 높이는 방향으로"
 *
 * 왜: lift0는 사진마다 가닥을 헐에 감싸 붙인 것이라 자기 사진에는 맞지만 다른 사진에서 보면 머리 밖으로 나감.
 *     깊이 찾기는 "다른 사진의 카메라가 맞다"는 전제 위에 서는데, 옆·뒤 각도가 틀린 세트가 있음
 *     (진단 1304·1307: 이음새 각도 검증 오차 right −22.8° · back은 실측 아님 live 176°).
 *
 * 하는 일
 *   ① 실루엣 yaw 맞춤 — 정면은 고정. 다른 사진(viewCal이 있는 뷰)마다 yaw를 ±yawSpan 안에서 바꿔 보며
 *      <b>다른 사진에서 온 가닥</b>을 그 사진에 비춤: 머리 영역 안 비율(P) + 머리 영역을 덮은 비율(R).
 *      실루엣 = 머리 전체를 비춘 그림자라 보이는 쪽·안 보이는 쪽 가리지 않고 모든 점이 안에 있어야 함.
 *      점수가 yawMinGain 넘게 나아지면 그 yaw를 씀 → 그 사진 가닥은 R'^T·R로 같이 돌려(자기 사진에는 그대로 맞음)
 *      viewCal[뷰].yaw도 고침(사진 대조·되쏘기가 같은 카메라를 씀).
 *   ② 같은 가닥 찾기 — 가닥 점을 자기 사진 A의 시선 따라 앞뒤로만 옮기며(깊이 후보 K개) 다른 사진 B마다 점수:
 *        · B 머리 영역 안 +1 / 밖 −1 (그 사진이 그 자리를 앞쪽에서 볼 때만 · 얼굴 SIDE_FACING과 같은 식)
 *        · B 결(방향만, 축 대칭)과 맞음 — 예전 그대로
 *        · <b>B 사진에서 올린 가닥</b>(B 사진 위에서는 정확한 자리)이 그 픽셀 근처를 <b>같은 방향(뿌리→끝)</b>으로 지나가면
 *          거리·방향 맞음만큼 더함 = "같은 가닥" 표. 결 지도는 방향의 앞뒤를 모르지만 가닥은 뿌리→끝을 알아서 더 또렷함.
 *      두피 안 벌점 · 덜 움직이는 쪽 · 최고 후보 양옆으로 포물선 보간(후보 간격보다 촘촘하게).
 *   ③ 점마다 고른 이동량을 가닥 따라 믿음 무게로 부드럽게 이어 가닥 전체에 적용(결 모양 유지).
 *
 * 자리: 13c buildHairStrandsFromPaths 끝, state.hair3D에 넣기 직전(LIFT_DEPTH.apply(strands, occProbe, yTop, CY, viewCal)).
 * (c · 11-29) 사용자: "yaw값은 일단 빼고 4,5번 강화해서" · "광택 띠는 각도 따라 달라 빼고, 가르마·컬덩어리는 촬영 동안 고정"
 *   ① 기본 꺼짐 — 실측 PnP 42°를 71.7°로(상한 30°에 닿음) 틀면서 점수는 거의 안 올랐음(P 29→33% · R 99→99%).
 *   ④ 가르마·가마: 뿌리 가까이(FR≤0.3)에서 가닥 방향이 양쪽으로 벌어지는 칸. A에서 가르마인 점은 B에서도 가르마여야.
 *   ⑤ 컬 덩어리: 17b 타래 조각 지도. A에서 조각 위인 점은 B에서도 조각 위 + 폭(cm)이 비슷해야. 광택 띠는 안 씀.
 *   같은 가닥 표(②)는 이 두 자리에서만(strandAll=false). 나머지 점은 머리 영역·결만.
 *   최고 깊이가 1.2cm 넘게 떨어진 차선보다 marginMin 넘게 낫지 않으면 안 옮김 · 이동 상한 5cm.
 *   기준선 줄: 독특한 점의 특징 일치를 안 옮김 / 아무 깊이 / 고른 깊이로 비교.
 * 끄기: LIFT_DEPTH.on=false · yaw 맞춤만 끄기 LIFT_DEPTH.yawFit=false · 같은 가닥 표만 끄기 LIFT_DEPTH.wStrand=0
 * 상태: LIFT_DEPTH.lines().join('\n') (진단 패널에도 나옴)
 */
var LIFT_DEPTH = (function () {
  'use strict';
  var W = window, TAG = '[깊이 주기]';
  var D = Object.assign({
    on: true,
    spanCm: 8.5,       // 시선 위 앞뒤로 찾는 범위(±)
    K: 33,             // 깊이 후보 수
    stride: 2,         // 점 간격(2 = 하나 건너 계산 · 사이는 이어 메움)
    cols: 400,         // 사진 격자 가로 칸 수(마스크·결·가닥을 미리 칸으로 구움)
    wOrient: 0.5, wSkull: 3.0, wMove: 0.15,
    faceMin: 0.15, faceFull: 0.45,   // 그 사진이 그 자리를 보는 정도(0.15 미만 기권 · 0.45부터 온전히)
    smoothR: 6, minConfFrac: 0.05,
    skullK: 0.97,
    /* ① 실루엣 yaw 맞춤 */
    yawFit: false, yawSpan: 30, yawStep: 2, yawFine: 0.5, yawMinGain: 0.006, yawPrior: 0.0006,   // 점수/도
    yawSampleS: 3, yawSampleP: 3, recallCols: 50, wRecall: 0.5,
    /* ② 같은 가닥 */
    wStrand: 0.8, strandSigmaCells: 1.5,
    strandAll: false,  // (11-29c) false = 아무 가닥이나 짝짓지 않고 가르마·컬 덩어리 자리에서만 같은 가닥 표
    /* ④ 공통 지점 — 가르마·가마(뿌리 가까이에서 결이 양쪽으로 갈라지는 선) */
    wPart: 1.2, partR: 5, partMin: 0.35, partRootFr: 0.3,
    /* ⑤ 독특한 자리 — 컬 덩어리(타래 조각: 밝은 겉면 · 촬영 동안 고정) */
    /* ⑧ 원본 무늬(58 RAW_STEREO) — 키우기·다듬기 전 원본 픽셀 조각 NCC · 한 깊이에서만 맞을 때만 씀 */
    wRaw: 1,   /* (2026-12-06c) 다시 켬 — 조각을 36px로 키우고(58) 옆 카메라를 머리 무늬로 2차 맞춤(59)한 뒤 · 탐색 범위 끝(앞뒤 2칸)에 걸린 꼭대기는 버림
                 12-06b 기록: 10px 조각·1차 카메라에선 꼭대기가 범위 끝(뒤 6~9cm)에 몰려 껐었음. 끄기 LIFT_DEPTH.wRaw=0 */
    wClump: 0.8, clumpMinN: 15, clumpWidthTol: 0.5, clumpMissPen: 0.4,
    /* 애매하면 안 옮김 — 최고 깊이가 떨어진 차선보다 이만큼 나아야(점수) · 차선은 sepCm 넘게 떨어진 후보 */
    marginMin: 0.6, sepCm: 1.2,          // (11-29e) 0.25 → 0.6 — 정확도 쪽
    uniqFrac: 0.15,    // 특징이 맞는 깊이 후보가 이 비율(≈5개/33) 넘거나 두 군데 이상이면 유일하지 않음
    minBaseDeg: 35,    // 짝짓기는 각도 차가 이보다 큰 사진끼리만(30°면 깊이 오차 ×2 · 45°면 ×1.4 — sin 반비례)
    outCm: 1.0,        // 자기 카메라 쪽(바깥)으로는 이만큼까지만
    minVotePts: 3,     // 가닥을 옮기려면 확신 있는 점이 이만큼
    validate: true,    // 원본 대조 방식 검증 — 다른 사진 머리 영역 밖으로 더 나간 가닥은 되돌림
    skinFacing: 0.3,   // ⑦ 살이 보이는 자리 — 그 사진 쪽을 이만큼 향한 두개골 밖 점만 판정
    maxMoveCm: 5,     // 가닥 점 이동 상한
    /* ⑥ 경계(visual hull) — 사용자: "그 바탕이 경계값 · 묶음머리 같은 돌출이 아니면 밖으로 나오는 가닥이 없어야"
       · 어느 다른 사진에서든 사람 윤곽 밖(배경) = 빈 공간 → 그 점부터 끝까지 자름(가려짐과 무관하게 확실)
       · 턱 아래(lowY×두피 세로반축 아래)는 다른 사진 중 하나라도 머리로 봐야 남김(짧은 머리 목 뒤 덩어리 · 옷을 머리로 읽은 뒤 사진) */
    /* (2026-12-06) 턱 아래 규칙은 그 자리를 <b>마주 보는</b> 다른 사진이 있을 때만 — 뒤통수 아래 가운데는 뒤 사진만 보는데
       예전엔 사진 안에 들어오기만 하면(옆 사진이 등을 진 채로도) 표를 셌다 → 아무도 "머리"라 안 해서 잘림.
       디버그 2134(단발): 뒤 사진에서 턱 높이 위 빔 0% · 아래 빔 18%(직사각형) / 2130·2132: 아래 98% */
    carve: true, carveMarginCm: 1.0, carveRun: 2, lowY: -0.45, minKeepPts: 3,
    /* (2026-12-06d) 마주 보는 두 사진이 모두 '머리 아님'(배경·옷·살)이면 빈 공간 — 높이·향함 상관없이
       디버그 1415·1452(펌): 아래 띠(y −0.3~0) 점 11%가 정면·뒤 둘 다 머리 밖(옷·어깨 위) · 그중 83%가 가닥 끝 30% · |x| 12.5cm
       = 옆 사진(±36~40°)에서 뒤쪽 볼륨으로 보인 가닥 끝이 엉뚱한 깊이에 놓임. 머리가 거기 있었다면 앞이든 뒤든 한쪽엔 보였어야 함.
       예전 규칙들은 놓침: 살 규칙은 턱(lowY) 아래에서 꺼지고 · 턱 아래 규칙은 옆 사진 하나라도 머리로 보면 남김. 끄기 LIFT_DEPTH.oppose=false */
    oppose: true, opposeDot: -0.5,
    /* (2026-12-19) 다수결 — 사용자: "양쪽 옆사진에서 떨어져 있는 걸로 봤을 거란 말야.. 영역 안인지 밖인지 판단할 때 다수결로"
       포니테일과 뒤통수 사이 좁은 틈(옆 사진에서 배경)이 남던 것: bg 판정이 둘레 1cm 전부 배경이어야 해서 틈이 1~2cm면 늘 '모름'.
       점마다 그 점이 사진 안에 드는 사진들이 표를 냄 — 빈 표: 그 자리가 머리 아님(둘레 voteMarginCm) + 두개골 밖 ·
       찬 표: 그 점 쪽을 향한(faceMin) 사진이 머리로 봄. 빈 표가 voteMin 이상이고 찬 표보다 많으면 빈 공간.
       (머리 픽셀은 앞에 다른 머리가 가려도 머리라 '있다'의 증거가 약하고, 배경은 '없다'의 확실한 증거 — 그래서 찬 표는 향한 사진만 셈)
       끄기 LIFT_DEPTH.vote=false
       (2026-12-27) 투표 자격 — 사용자: "얼굴 등에 막히든 안보이는 자리이든 해당점을 보지 못하는 사진은 참여하지 않는 다수결로"
       예전엔 빈 표에 자격 검사가 없어, 반대쪽 점이 얼굴·목·옷에 가려진 사진도 그 살 픽셀을 보고 "머리 아님"이라 표를 냈음.
       이제 두 표 모두 그 점을 <b>보는</b> 사진만(13b 전원 일치의 11-03t 규칙과 같은 기준 — 두상·몸통 크기 어림 없이 사진으로):
         · 사진 밖 → 기권
         · 그 점 쪽을 향함(faceMin) → 투표
         · 안 향함 + 배경(사람 윤곽 밖 — 시선 위에 아무것도 없음) → 보임, 빈 표
         · 안 향함 + 얼굴·살·옷·머리 → 그 뒤가 안 보임, 기권 (사람 윤곽이 없는 사진도 기권)
       예전 방식 LIFT_DEPTH.voteSeenOnly=false */
    vote: true, voteMarginCm: 0.4, voteMin: 2, voteSeenOnly: true
  }, W.LIFT_DEPTH || {});
  D.stats = null;

  /* 사진 한 장 → 칸 격자(머리 안 · 결 각 · 또렷함) */
  function bakeCam(c) {
    var mi = state.hairMasks && state.hairMasks[c.angle], ori = mi && mi.orientation;
    var cols = D.cols, cell = c.iw / cols, gw = cols, gh = Math.max(1, Math.ceil(c.ih / cell));
    var M = new Uint8Array(gw * gh), A = new Float32Array(gw * gh), K = new Float32Array(gw * gh);
    var mw = mi ? (mi.maskW || mi.w) : 0, kx = mi ? mw / mi.w : 0, ky = mi ? (mi.maskH || mi.h) / mi.h : 0;
    var canOri = !!(ori && typeof sampleOrientation === 'function');
    for (var y = 0; y < gh; y++) for (var x = 0; x < gw; x++) {
      var ix = (x + 0.5) * cell, iy = (y + 0.5) * cell, id = y * gw + x;
      if (!(c.smp.at(ix, iy) > 0)) continue;
      M[id] = 1;
      if (canOri) {
        var sm = null; try { sm = sampleOrientation(ori, ix * kx, mw, iy * ky); } catch (e) { sm = null; }
        if (sm && isFinite(sm.angle) && isFinite(sm.coherence)) { A[id] = -sm.angle; K[id] = sm.coherence; }   // 위가 +
      }
    }
    var o = { smp: c.smp, pm: c.pm || null, pmW: c.pmW || 0, pmH: c.pmH || 0, angle: c.angle, R: c.R.slice(), cx: c.cx, s: c.s, sy: c.sy, crownY: c.crownY, cell: cell, gw: gw, gh: gh, M: M, A: A, K: K, ori: canOri, iw: c.iw, ih: c.ih };
    setR(o, o.R);
    return o;
  }
  function setR(o, R) { o.R = R; o.vx = R[6]; o.vy = R[7]; o.vz = R[8]; }   // 카메라 쪽 방향(모델 좌표)

  /* 모델 점 → 그 사진 픽셀 (13b makeHairOccupancyProbe와 같은 식) */
  function proj(c, R, px, wy, pz, yTop, CY, out) {
    var lx = R[0] * px + R[1] * wy + R[2] * pz, ly = R[3] * px + R[4] * wy + R[5] * pz;
    out[0] = lx / c.s + c.cx; out[1] = c.crownY + (yTop - (ly + CY)) / c.sy;
  }

  /* ── ① 실루엣 yaw 맞춤 ─────────────────────────────────────────────── */
  function silScore(c, R, pts, yTop, CY, tmp, hitC, rc) {
    var n = pts.length / 3, inside = 0, i, q = [0, 0];
    hitC.fill(0);
    var cw = rc.cw, ch = rc.ch, cc = rc.cell;
    for (i = 0; i < n; i++) {
      proj(c, R, pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2], yTop, CY, q);
      var gx = (q[0] / c.cell) | 0, gy = (q[1] / c.cell) | 0;
      if (q[0] < 0 || q[1] < 0 || gx >= c.gw || gy >= c.gh || !c.M[gy * c.gw + gx]) continue;
      inside++;
      var hx = (q[0] / cc) | 0, hy = (q[1] / cc) | 0; if (hx < cw && hy < ch) hitC[hy * cw + hx] = 1;
    }
    var hit = 0; for (i = 0; i < rc.mask.length; i++) if (rc.mask[i] && hitC[i]) hit++;
    var P = n ? inside / n : 0, Rr = rc.tot ? hit / rc.tot : 0;
    return { P: P, R: Rr, sc: P + D.wRecall * Rr };
  }
  function coarseMask(c) {
    var cw = D.recallCols, cell = c.iw / cw, ch = Math.max(1, Math.ceil(c.ih / cell)), mask = new Uint8Array(cw * ch), tot = 0;
    for (var y = 0; y < c.gh; y++) for (var x = 0; x < c.gw; x++) if (c.M[y * c.gw + x]) {
      var hx = (((x + 0.5) * c.cell) / cell) | 0, hy = (((y + 0.5) * c.cell) / cell) | 0;
      if (hx < cw && hy < ch && !mask[hy * cw + hx]) { mask[hy * cw + hx] = 1; tot++; }
    }
    return { cw: cw, ch: ch, cell: cell, mask: mask, tot: tot };
  }
  function samplePts(strands, notAngle, CY) {
    var a = [];
    for (var si = 0; si < strands.length; si += D.yawSampleS) {
      var s = strands[si], P = s && s.pts; if (!P || s.srcAngle === notAngle) continue;
      for (var j = 0; j < P.length; j += D.yawSampleP) a.push(P[j].x, P[j].y - CY, P[j].z);
    }
    return new Float32Array(a);
  }
  function fitYaws(strands, cams, viewCal, yTop, CY, st, probeCams) {
    st.yaw = [];
    if (!D.yawFit || !viewCal || typeof composeRotationZYX !== 'function') return;
    var k = Math.PI / 180;
    var order = cams.filter(function (c) { return c.angle !== 'front' && viewCal[c.angle]; });
    order.sort(function (a, b) { return (a.angle === 'back') - (b.angle === 'back'); });   // 뒤(실측 없음)는 마지막
    order.forEach(function (c) {
      var vc = viewCal[c.angle], pts = samplePts(strands, c.angle, CY);
      if (pts.length < 300) { st.yaw.push({ v: c.angle, why: '다른 사진 가닥 부족' }); return; }
      var rc = coarseMask(c), hitC = new Uint8Array(rc.cw * rc.ch);
      function at(dDeg) {
        var R = composeRotationZYX(vc.yaw + dDeg * k, vc.pitch, vc.roll), r = silScore(c, R, pts, yTop, CY, null, hitC, rc);
        r.sc -= D.yawPrior * Math.abs(dDeg); r.R3 = R; r.d = dDeg; return r;
      }
      var base = at(0), best = base, d;
      for (d = -D.yawSpan; d <= D.yawSpan + 1e-9; d += D.yawStep) { var r = at(d); if (r.sc > best.sc) best = r; }
      var c0 = best.d;
      for (d = c0 - D.yawStep; d <= c0 + D.yawStep + 1e-9; d += D.yawFine) { var r2 = at(d); if (r2.sc > best.sc) best = r2; }
      var rec = { v: c.angle, from: +(vc.yaw / k).toFixed(1), d: +best.d.toFixed(1), P0: +base.P.toFixed(3), P1: +best.P.toFixed(3), R0: +base.R.toFixed(3), R1: +best.R.toFixed(3), gain: +(best.sc - base.sc).toFixed(4), used: false };
      if (best.d !== 0 && best.sc - base.sc > D.yawMinGain) {
        var R0 = composeRotationZYX(vc.yaw, vc.pitch, vc.roll), R1 = best.R3;
        /* 그 사진 가닥: p' = R1^T · R0 · p (자기 사진에는 그대로 맞음) */
        var Mx = new Array(9), i, j, q;
        for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) { var sum = 0; for (q = 0; q < 3; q++) sum += R1[q * 3 + i] * R0[q * 3 + j]; Mx[i * 3 + j] = sum; }
        var nS = 0;
        for (var si = 0; si < strands.length; si++) {
          var s = strands[si]; if (!s || !s.pts || s.srcAngle !== c.angle) continue;
          s.pts = s.pts.map(function (o) {
            var x = o.x, y = o.y - CY, z = o.z;
            return Object.assign({}, o, { x: Mx[0] * x + Mx[1] * y + Mx[2] * z, y: Mx[3] * x + Mx[4] * y + Mx[5] * z + CY, z: Mx[6] * x + Mx[7] * y + Mx[8] * z });
          });
          nS++;
        }
        vc.yaw += best.d * k;
        setR(c, R1);
        (probeCams || []).forEach(function (pc) { if (pc && pc.angle === c.angle) pc.R = R1.slice(); });   // 뒤에 쓰는 점유 프로브도 같은 카메라
        rec.used = true; rec.strands = nS;
      }
      st.yaw.push(rec);
    });
  }

  /* ── ② 같은 가닥 격자: 사진 B에서 올린 가닥을 B 사진 칸에 굽기(칸마다 가운데에 가장 가까운 점 · 뿌리→끝 방향) ── */
  function bakeStrands(c, strands, yTop, CY) {
    var N = c.gw * c.gh, PX = new Float32Array(N), PY = new Float32Array(N), TX = new Float32Array(N), TY = new Float32Array(N), DD = new Float32Array(N).fill(1e9), HAS = new Uint8Array(N), FR = new Float32Array(N), q = [0, 0], cnt = 0;
    for (var si = 0; si < strands.length; si++) {
      var s = strands[si], P = s && s.pts; if (!P || P.length < 2 || s.srcAngle !== c.angle) continue;
      for (var j = 0; j < P.length; j++) {
        var p = P[j], pa = P[Math.max(0, j - 1)], pb = P[Math.min(P.length - 1, j + 1)];
        proj(c, c.R, p.x, p.y - CY, p.z, yTop, CY, q);
        var gx = (q[0] / c.cell) | 0, gy = (q[1] / c.cell) | 0; if (q[0] < 0 || q[1] < 0 || gx >= c.gw || gy >= c.gh) continue;
        var id = gy * c.gw + gx, dx = q[0] - (gx + 0.5) * c.cell, dy = q[1] - (gy + 0.5) * c.cell, dd = dx * dx + dy * dy;
        if (dd >= DD[id]) continue;
        var R = c.R, tx = pb.x - pa.x, ty = pb.y - pa.y, tz = pb.z - pa.z;
        var ex = (R[0] * tx + R[1] * ty + R[2] * tz) / c.s, ey = (R[3] * tx + R[4] * ty + R[5] * tz) / c.sy, el = Math.hypot(ex, ey);
        if (!(el > 1e-9)) continue;
        if (!HAS[id]) cnt++;
        DD[id] = dd; PX[id] = q[0]; PY[id] = q[1]; TX[id] = ex / el; TY[id] = ey / el; HAS[id] = 1; FR[id] = j / (P.length - 1);
      }
    }
    c.st = { PX: PX, PY: PY, TX: TX, TY: TY, HAS: HAS, FR: FR, n: cnt };
    bakePart(c);
  }

  /* ── ④ 가르마·가마 지도: 뿌리 가까운 칸에서 가닥 방향(뿌리→끝)이 양쪽으로 벌어지는 정도(발산) ──
     사진 위 +y 관례: div = ∂TX/∂x + ∂TY/∂(위). 끝이 벌어지는 자리(끝 갈라짐)는 FR(뿌리→끝 비율)로 뺌. */
  function bakePart(c) {
    var S = c.st, gw = c.gw, gh = c.gh, r = D.partR, PT = new Float32Array(gw * gh), n = 0;
    /* 가르마 가운데는 가닥이 없는 틈이라 칸 자체는 비어 있음 — 양쪽으로 1..r칸 안에서 제일 가까운 뿌리 가까운 가닥을 찾음 */
    function near(id, step, k0) { for (var k = 1; k <= r; k++) { var q = id + step * k; if (q >= 0 && q < gw * gh && S.HAS[q] && S.FR[q] <= D.partRootFr) return q; } return -1; }
    for (var y = r; y < gh - r; y++) for (var x = r; x < gw - r; x++) {
      var id = y * gw + x; if (!c.M[id] || (S.HAS[id] && S.FR[id] > D.partRootFr)) continue;
      var l = near(id, -1), rr = near(id, 1), up = near(id, -gw), dn = near(id, gw), dv = 0, m = 0;
      if (l >= 0 && rr >= 0) { dv += S.TX[rr] - S.TX[l]; m++; }
      if (up >= 0 && dn >= 0) { dv += S.TY[up] - S.TY[dn]; m++; }
      if (!m) continue;
      var v = (dv / m) / 1.2; if (v < D.partMin) continue;
      PT[id] = v > 1 ? 1 : v; n++;
    }
    c.part = PT; c.partN = n;
  }
  function partAt(c, gx, gy) {   // 3×3 최댓값
    var b = 0; for (var yy = Math.max(0, gy - 1); yy <= Math.min(c.gh - 1, gy + 1); yy++) for (var xx = Math.max(0, gx - 1); xx <= Math.min(c.gw - 1, gx + 1); xx++) { var v = c.part[yy * c.gw + xx]; if (v > b) b = v; }
    return b;
  }

  /* ── ⑤ 컬 덩어리 지도: 17b clumpsFor(뷰) — 마스크 픽셀 → 조각 번호 · 조각 폭(cm) ── */
  function bakeClump(c, cm) {
    c.cl = null;
    try {
      var cl = (typeof REGROW !== 'undefined' && REGROW.clumpsFor) ? REGROW.clumpsFor(c.angle) : null, mi = state.hairMasks && state.hairMasks[c.angle];
      if (!cl || !mi || !cl.lab || cl.n < D.clumpMinN) return;
      var kx = cl.W / (mi.w || cl.W), ky = cl.H / (mi.h || cl.H), cmPx = c.s * cm / (kx || 1);
      c.cl = { lab: cl.lab, W: cl.W, H: cl.H, kx: kx, ky: ky, wid: cl.wid, cmPx: cmPx, n: cl.n };
    } catch (e) { c.cl = null; }
  }
  function clumpAt(c, ix, iy) {  // → 조각 폭(cm) · 0 = 조각 아님
    var C = c.cl; if (!C) return -1;
    var lx = Math.floor(ix * C.kx), ly = Math.floor(iy * C.ky); if (lx < 0 || ly < 0 || lx >= C.W || ly >= C.H) return 0;
    var lb = C.lab[ly * C.W + lx]; return lb > 0 ? (C.wid[lb] || 1) * C.cmPx : 0;
  }

  function apply(strands, probe, yTop, CY, viewCal) {
    if (!D.on || !strands || !strands.length || !probe || !probe.cams || probe.cams.length < 2) return strands;
    var t0 = performance.now();
    var E = null; try { E = getScalpEllipsoid(); } catch(e){FALLBACK.err('54:248',e)}
    if (!E || !(E.a > 0)) return strands;
    var cm = 19; try { cm = modelCmPerUnit() || 19; } catch(e){FALLBACK.err('54:250',e)}
    var cams = probe.cams.filter(function (c) { return c && c.smp && c.iw > 0 && c.ih > 0 && c.s > 0 && c.sy > 0; }).map(bakeCam);
    var st = { strands: strands.length, moved: 0, skipped: 0, noSrc: 0, pts: 0, sumAbs: 0, maxAbs: 0, perView: {}, matchPts: 0, evalPts: 0, matchStrands: 0 };
    /* ① */
    var tY = performance.now();
    try { fitYaws(strands, cams, viewCal, yTop, CY, st, probe.cams); } catch (e) { console.warn(TAG + ' yaw 맞춤 실패 — 그대로', e); st.yaw = st.yaw || []; }
    st.yawMs = Math.round(performance.now() - tY);
    /* ② 준비 */
    var useStrand = D.wStrand > 0;
    cams.forEach(function (c) { bakeStrands(c, strands, yTop, CY); bakeClump(c, cm); });   // 가르마 지도가 가닥 격자에서 나와서 늘 굽음
    st.partCells = {}; st.clumpViews = []; cams.forEach(function (c) { st.partCells[c.angle] = c.partN; if (c.cl) st.clumpViews.push(c.angle + ' ' + c.cl.n); });
    st.dPts = 0; st.dPart = 0; st.dClump = 0; st.amb = 0; st.f0 = 0; st.fB = 0; st.fR = 0; st.fN = 0; st.capped = 0;
    var sepK = 0, q2 = [0, 0], rnd = 12345;
    var byName = {}; cams.forEach(function (c, i) { byName[c.angle] = i; });
    var K = D.K, span = D.spanCm / cm, ts = new Float32Array(K), dt = 2 * span / (K - 1);
    for (var k = 0; k < K; k++) ts[k] = -span + dt * k;
    sepK = Math.max(1, Math.ceil((D.sepCm / cm) / dt)); var k0 = K >> 1, capU = D.maxMoveCm / cm;
    var fk = new Float32Array(K), fu = new Float32Array(K);
    var ia2 = 1 / (E.a * E.a), ib2 = 1 / (E.b * E.b), ic2 = 1 / (E.c * E.c), sk2 = D.skullK * D.skullK;
    var sc = new Float32Array(K), smk = new Float32Array(K), usk = new Float32Array(K);
    
    /* (11-29e) 사용자: "가닥맞춤은 애매함 기준을 정확도 높게 · 유일한 자리만 특징으로 · 검증은 원본대조로 · 바깥 경계·얼굴은 세그멘테이션 투표로"
       곱슬 세트(진단 15:30): 가르마 칸 front 3876(곧은 머리 350) · 컬 조각 132~208 → 아무 깊이에나 우연히 맞아 점마다 앞뒤 5cm 무작위 이동 → 앞뒤 버섯 + 깊이 지그재그(가짜 컬) */
    var outU = D.outCm / cm, uniqK = Math.max(1, Math.round(D.uniqFrac * K)), cosBase = Math.cos(D.minBaseDeg * Math.PI / 180);
    var baseS = new Float32Array(K), vP = new Float32Array(K), vC = new Float32Array(K), vS = new Float32Array(K);
    var hP = new Uint8Array(K), hC = new Uint8Array(K), hS = new Uint8Array(K), bad = new Uint8Array(K);
    var vR = new Float32Array(K), hR = new Uint8Array(K);
    var RS = (D.wRaw > 0 && typeof RAW_STEREO !== 'undefined') ? RAW_STEREO.begin(cams, yTop, CY) : null;
    var yLowU = D.lowY * E.b;
    var cmU0 = cm; cams.forEach(function (c) { c.bgR = Math.max(1, Math.round(D.carveMarginCm / (c.s * cmU0) * (c.pmW / c.iw || 1))); });
    cams.forEach(function (c) { c.pairOK = {}; cams.forEach(function (b) { c.pairOK[b.angle] = (c.vx * b.vx + c.vy * b.vy + c.vz * b.vz) <= cosBase; }); });
    st.uniq = { P: 0, C: 0, S: 0, notP: 0, notC: 0, notS: 0 }; st.noFeat = 0; st.emptyK = 0; st.outK = 0; st.votePts = 0; st.reverted = 0;
    var before = D.validate ? overflow(strands, cams, byName, yTop, CY, E) : null;
    var keepPts = D.validate ? new Array(strands.length) : null;
    function uniqHits(h) {   // 맞는 후보가 한 덩어리(폭 ≤ 2·sepK)로만 · uniqK개 이하
      var lo = -1, hi = -1, cnt = 0; for (var kk = 0; kk < K; kk++) if (h[kk] && !bad[kk]) { cnt++; if (lo < 0) lo = kk; hi = kk; }
      return cnt > 0 && cnt <= uniqK && hi - lo <= 2 * sepK;
    }
    for (var si = 0; si < strands.length; si++) {
      var s = strands[si], P = s && s.pts; if (!P || P.length < 2) continue;
      var ai = byName[s.srcAngle]; if (ai == null) { st.noSrc++; continue; }
      var A = cams[ai], n = P.length, votes = [], mPts = 0, ePts = 0;
      for (var j = 0; j < n; j += D.stride) {
        var p = P[j], pa = P[Math.max(0, j - 1)], pb = P[Math.min(n - 1, j + 1)];
        var tx = pb.x - pa.x, ty = pb.y - pa.y, tz = pb.z - pa.z;
        proj(A, A.R, p.x, p.y - CY, p.z, yTop, CY, q2);
        var agx = (q2[0] / A.cell) | 0, agy = (q2[1] / A.cell) | 0, inA = q2[0] >= 0 && q2[1] >= 0 && agx < A.gw && agy < A.gh;
        var pA = inA && D.wPart > 0 ? partAt(A, agx, agy) : 0, wA = inA && D.wClump > 0 ? clumpAt(A, q2[0], q2[1]) : -1;
        var dA = Math.max(pA, wA > 0 ? 1 : 0); if (dA > 0) { st.dPts++; if (pA > 0) st.dPart++; if (wA > 0) st.dClump++; }
        var PR = null;   // ⑧ 원본 조각(이 점 · 기준 사진 A)
        if (RS && inA) { var wy0 = p.y - CY; PR = RAW_STEREO.patchA(A, p.x, wy0, p.z, p.x * ia2, wy0 * ib2, p.z * ic2, yTop, CY); }
        var U = 0;
        for (k = 0; k < K; k++) {
          var t = ts[k], px = p.x + t * A.vx, py = p.y + t * A.vy, pz = p.z + t * A.vz, wy = py - CY;
          var nx = px * ia2, ny = wy * ib2, nz = pz * ic2, nl = Math.hypot(nx, ny, nz) || 1;
          var score = 0, used = 0, sP = 0, uP = 0, sC = 0, uC = 0, sS = 0, uS = 0, sR = 0, uR = 0;
          bad[k] = t > outU ? 1 : 0;                       // 바깥으로(자기 카메라 쪽) outCm 넘게는 안 감 — lift0가 이미 헐 겉면
          if (bad[k]) st.outK++;
          for (var ci = 0; ci < cams.length && !bad[k]; ci++) {
            if (ci === ai) continue;
            var c = cams[ci], R = c.R;
            var lx = R[0] * px + R[1] * wy + R[2] * pz, ly = R[3] * px + R[4] * wy + R[5] * pz;
            var ix = lx / c.s + c.cx, iy = c.crownY + (yTop - (ly + CY)) / c.sy;
            if (emptyAt(c, px, wy, pz, ix, iy, nx, ny, nz, nl, E, yLowU)) { bad[k] = 1; st.emptyK++; break; }   // 세그멘테이션: 그 사진이 거기를 비었다고 봄
            var face = (nx * c.vx + ny * c.vy + nz * c.vz) / nl;
            var vis = (face - D.faceMin) / (D.faceFull - D.faceMin); if (vis <= 0) continue; if (vis > 1) vis = 1;
            var gx = (ix / c.cell) | 0, gy = (iy / c.cell) | 0, v;
            if (ix < 0 || iy < 0 || gx >= c.gw || gy >= c.gh || !c.M[gy * c.gw + gx]) v = -1;
            else {
              v = 1;
              var dlx = R[0] * tx + R[1] * ty + R[2] * tz, dly = R[3] * tx + R[4] * ty + R[5] * tz;
              var ex = dlx / c.s, ey = dly / c.sy, el = Math.hypot(ex, ey);
              if (c.ori && el > 1e-9) { var id = gy * c.gw + gx, coh = c.K[id]; if (coh > 0) { var cs = Math.cos(c.A[id] - Math.atan2(ey, ex)); v += D.wOrient * coh * (2 * cs * cs - 1); } }
              if (A.pairOK[c.angle]) {                     // 각도 차가 minBaseDeg 넘는 사진만 짝짓기
                if (PR) { var ncR = RAW_STEREO.ncc(PR, A, c, px, wy, pz, yTop, CY); if (ncR === ncR) { var wR2 = vis * Math.min(1, PR.sd / 12); sR += wR2 * ncR; uR += vis * (ncR > RAW_STEREO.hit ? 1 : 0); } }
                if (pA > 0) { var pb2 = partAt(c, gx, gy); sP += vis * pA * (2 * pb2 - 1); uP += vis * (pb2 > 0.5 ? 1 : 0); }
                if (wA > 0 && c.cl) { var wB = clumpAt(c, ix, iy), cm2 = wB > 0 ? Math.exp(-Math.abs(Math.log(wA / wB)) / D.clumpWidthTol) : 0; sC += vis * (wB > 0 ? cm2 : -D.clumpMissPen); uC += vis * (cm2 > 0.6 ? 1 : 0); }
                if (useStrand && c.st && el > 1e-9 && (D.strandAll || dA > 0)) {
                  var S = c.st, bd = 1e18, bi = -1, xx, yy;
                  for (yy = Math.max(0, gy - 1); yy <= Math.min(c.gh - 1, gy + 1); yy++) for (xx = Math.max(0, gx - 1); xx <= Math.min(c.gw - 1, gx + 1); xx++) { var id2 = yy * c.gw + xx; if (!S.HAS[id2]) continue; var ddx = S.PX[id2] - ix, ddy = S.PY[id2] - iy, d2 = ddx * ddx + ddy * ddy; if (d2 < bd) { bd = d2; bi = id2; } }
                  if (bi >= 0) { var sg = D.strandSigmaCells * c.cell, cpol = (S.TX[bi] * ex + S.TY[bi] * ey) / el; if (cpol > 0) { var m = Math.exp(-bd / (sg * sg)) * cpol; sS += vis * m; uS += vis * (m > 0.6 ? 1 : 0); } }
                }
              }
            }
            score += vis * v; used += vis;
          }
          if ((px * px) * ia2 + (wy * wy) * ib2 + (pz * pz) * ic2 < sk2) score -= D.wSkull;
          score -= D.wMove * Math.abs(t) * used;
          vR[k] = sR; hR[k] = uR >= 0.5 ? 1 : 0;
          baseS[k] = score; vP[k] = sP; vC[k] = sC; vS[k] = sS; hP[k] = uP >= 0.5 ? 1 : 0; hC[k] = uC >= 0.5 ? 1 : 0; hS[k] = uS >= 0.5 ? 1 : 0;
          usk[k] = used; if (used > U) U = used;
        }
        if (U <= 0.2) continue;
        /* 유일한 자리만 특징으로 — 맞는 깊이가 여러 곳이면 그 특징은 이 점에서 안 씀 */
        var okP = pA > 0 && uniqHits(hP), okC = wA > 0 && uniqHits(hC), okS = useStrand && dA > 0 && uniqHits(hS);
        if (pA > 0) { if (okP) st.uniq.P++; else st.uniq.notP++; }
        if (wA > 0) { if (okC) st.uniq.C++; else st.uniq.notC++; }
        if (useStrand && dA > 0) { if (okS) st.uniq.S++; else st.uniq.notS++; }
        var okR = !!PR && uniqHits(hR);
        if (okR) { var kR = -1, vRm = -1e9; for (k = 0; k < K; k++) if (!bad[k] && vR[k] > vRm) { vRm = vR[k]; kR = k; } if (kR <= 1 || kR >= K - 2) okR = false; }   // 범위 끝 꼭대기 = 치우침
        if (PR) { if (okR) RS.uniq++; else RS.notUniq++; }
        if (!okP && !okC && !okS && !okR) { st.noFeat++; continue; }   // 머리 영역·결만으로는 안 옮김
        var best = -1e9, bestK = -1;
        for (k = 0; k < K; k++) { if (bad[k]) { sc[k] = -1e9; continue; } sc[k] = baseS[k] + (okP ? D.wPart * vP[k] : 0) + (okC ? D.wClump * vC[k] : 0) + (okS ? D.wStrand * vS[k] : 0) + (okR ? D.wRaw * vR[k] : 0); if (sc[k] > best) { best = sc[k]; bestK = k; } }
        if (bestK < 0) continue;
        var tBest = ts[bestK];
        if (bestK > 0 && bestK < K - 1 && !bad[bestK - 1] && !bad[bestK + 1]) { var y0 = sc[bestK - 1], y1 = sc[bestK], y2 = sc[bestK + 1], den = y0 - 2 * y1 + y2; if (den < -1e-9) tBest += Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)) * dt; }
        var second = -1e9; for (k = 0; k < K; k++) if (!bad[k] && Math.abs(k - bestK) > sepK && sc[k] > second) second = sc[k];
        var margin = best - second;
        if (margin < D.marginMin) { st.amb++; continue; }
        votes.push(tBest, Math.min(3, margin)); st.votePts++;
        ePts++; if ((okP && hP[bestK]) || (okC && hC[bestK]) || (okS && hS[bestK]) || (okR && hR[bestK])) mPts++;
      }
      st.evalPts += ePts; st.matchPts += mPts; if (ePts && mPts >= 0.3 * ePts) st.matchStrands++;
      /* 가닥마다 이동량 하나 — 표의 가중 중앙값(점마다 다르게 옮기면 깊이 지그재그 = 가짜 컬) */
      if (votes.length / 2 < D.minVotePts) { st.skipped++; continue; }
      var idx = []; for (var vi = 0; vi < votes.length; vi += 2) idx.push(vi);
      idx.sort(function (a2, b2) { return votes[a2] - votes[b2]; });
      var wt = 0; idx.forEach(function (vi2) { wt += votes[vi2 + 1]; });
      var acc2 = 0, dd = 0; for (var ii = 0; ii < idx.length; ii++) { acc2 += votes[idx[ii] + 1]; if (acc2 >= wt / 2) { dd = votes[idx[ii]]; break; } }
      if (dd > outU) dd = outU; if (dd < -capU) { dd = -capU; st.capped++; }
      if (keepPts) keepPts[si] = P;
      var np = new Array(n);
      for (j = 0; j < n; j++) { var o = P[j]; np[j] = Object.assign({}, o, { x: o.x + dd * A.vx, y: o.y + dd * A.vy, z: o.z + dd * A.vz }); }
      s.pts = np; st.moved++;
      var ad = Math.abs(dd) * cm; st.sumAbs += ad * n; st.pts += n; if (ad > st.maxAbs) st.maxAbs = ad;
      var pv = st.perView[s.srcAngle] || (st.perView[s.srcAngle] = { moved: 0, sum: 0, n: 0 });
      pv.moved++; pv.sum += dd * cm; pv.n++;
    }
    /* 검증(원본 대조 방식) — 옮긴 가닥이 자기 말고 다른 사진 머리 영역 밖으로 더 나가면 되돌림 */
    if (keepPts) {
      for (si = 0; si < strands.length; si++) {
        if (!keepPts[si] || !strands[si]) continue;
        var s2 = strands[si], a0 = byName[s2.srcAngle];
        if (outCount(keepPts[si], cams, a0, yTop, CY, E) < outCount(s2.pts, cams, a0, yTop, CY, E)) { s2.pts = keepPts[si]; st.reverted++; st.moved--; }
      }
      st.before = before; st.after = overflow(strands, cams, byName, yTop, CY, E);
    }
    /* ⑥ 경계로 깎기 — 옮긴 뒤 모든 가닥 */
    if (D.carve) { var tc = performance.now(); try { carve(strands, cams, byName, yTop, CY, E, st); } catch (eC) { console.warn(TAG + ' 경계 깎기 실패', eC); } st.carveMs = Math.round(performance.now() - tc); }
    cams.forEach(function (c) { c.st = null; c.part = null; c.cl = null; });
    st.ms = Math.round(performance.now() - t0);
    D.stats = st;
    D.lines().forEach(function (l) { console.log(l); });
    try { if (typeof RAW_STEREO !== 'undefined' && D.wRaw > 0) RAW_STEREO.lines().forEach(function (l) { console.log(l); }); } catch(eR){FALLBACK.err('54:394',eR)}
    return strands;
  }

  function bgAt(c, ix, iy) {   // 사람 윤곽 밖(배경)인가 · 둘레 carveMarginCm 안이 모두 배경이어야(카메라 오차·가장자리 잡음)
    if (!c.pm) return false;
    var kx = c.pmW / c.iw, ky = c.pmH / c.ih, mx = Math.floor(ix * kx), my = Math.floor(iy * ky), r = c.bgR;
    if (mx < r || my < r || mx >= c.pmW - r || my >= c.pmH - r) return false;
    for (var yy = my - r; yy <= my + r; yy++) for (var xx = mx - r; xx <= mx + r; xx++) if (c.pm[yy * c.pmW + xx] === 1) return false;
    return true;
  }
  /* 세그멘테이션 빈 공간 — 'bg': 사람 윤곽 밖 · 'skin': 사람인데 머리 아님(얼굴·귀·목 살이 보임) + 두개골 밖 + 그 사진 쪽을 향함
     = 거기 머리가 있었다면 그 살을 가렸어야 함(얼굴 보임 규칙 ⑦ · 앞머리가 이마 앞에 뜨는 것) */
  function emptyAt(c, px, wy, pz, ix, iy, nx, ny, nz, nl, E, yLowU) {
    if (ix < 0 || iy < 0 || ix >= c.iw || iy >= c.ih) return '';
    if (bgAt(c, ix, iy)) return 'bg';
    if (!c.pm || wy < yLowU) return '';
    if ((px * px) / (E.a * E.a) + (wy * wy) / (E.b * E.b) + (pz * pz) / (E.c * E.c) < 1.02) return '';
    if ((nx * c.vx + ny * c.vy + nz * c.vz) / nl < D.skinFacing) return '';
    var kx = c.pmW / c.iw, ky = c.pmH / c.ih, mx = Math.floor(ix * kx), my = Math.floor(iy * ky);
    if (mx < 0 || my < 0 || mx >= c.pmW || my >= c.pmH || c.pm[my * c.pmW + mx] !== 1) return '';
    var r = c.bgR / kx;   // 같은 여유(1cm)를 사진 px로 — 둘레 네 점까지 머리 아님이어야
    if (c.smp.at(ix, iy) > 0 || c.smp.at(ix - r, iy) > 0 || c.smp.at(ix + r, iy) > 0 || c.smp.at(ix, iy - r) > 0 || c.smp.at(ix, iy + r) > 0) return '';
    return 'skin';
  }
  /* 그 사진 그 자리가 머리 아님(둘레 1cm 네 점까지) — 사진 밖이면 모름(false) */
  function notHairAt(c, ix, iy) {
    if (ix < 0 || iy < 0 || ix >= c.iw || iy >= c.ih) return false;
    var r = (c.bgR || 1) * (c.iw / (c.pmW || c.iw));
    return !(c.smp.at(ix, iy) > 0 || c.smp.at(ix - r, iy) > 0 || c.smp.at(ix + r, iy) > 0 || c.smp.at(ix, iy - r) > 0 || c.smp.at(ix, iy + r) > 0);
  }
  function outCount(P, cams, ai, yTop, CY, E) {   // 가닥 점이 다른 사진(그 사진을 향한 점만) 머리 영역 밖에 떨어진 수
    var q = [0, 0], n = 0, ia2 = 1 / (E.a * E.a), ib2 = 1 / (E.b * E.b), ic2 = 1 / (E.c * E.c);
    for (var j = 0; j < P.length; j += 2) {
      var p = P[j], wy = p.y - CY, nx = p.x * ia2, ny = wy * ib2, nz = p.z * ic2, nl = Math.hypot(nx, ny, nz) || 1;
      for (var ci = 0; ci < cams.length; ci++) {
        if (ci === ai) continue; var c = cams[ci];
        if ((nx * c.vx + ny * c.vy + nz * c.vz) / nl < 0.15) continue;
        proj(c, c.R, p.x, wy, p.z, yTop, CY, q);
        var gx = (q[0] / c.cell) | 0, gy = (q[1] / c.cell) | 0;
        if (q[0] < 0 || q[1] < 0 || gx >= c.gw || gy >= c.gh || !c.M[gy * c.gw + gx]) n++;
      }
    }
    return n;
  }
  function overflow(strands, cams, byName, yTop, CY, E) {   // 사진별 넘침 % — 원본 대조처럼(다른 사진에서 온 가닥 · 그 사진을 향한 점)
    var q = [0, 0], out = {}, ia2 = 1 / (E.a * E.a), ib2 = 1 / (E.b * E.b), ic2 = 1 / (E.c * E.c);
    cams.forEach(function (c) { out[c.angle] = [0, 0]; });
    for (var si = 0; si < strands.length; si += 3) {
      var s = strands[si], P = s && s.pts; if (!P) continue; var ai = byName[s.srcAngle];
      for (var j = 0; j < P.length; j += 3) {
        var p = P[j], wy = p.y - CY, nx = p.x * ia2, ny = wy * ib2, nz = p.z * ic2, nl = Math.hypot(nx, ny, nz) || 1;
        for (var ci = 0; ci < cams.length; ci++) {
          if (ci === ai) continue; var c = cams[ci];
          if ((nx * c.vx + ny * c.vy + nz * c.vz) / nl < 0.15) continue;
          proj(c, c.R, p.x, wy, p.z, yTop, CY, q);
          var gx = (q[0] / c.cell) | 0, gy = (q[1] / c.cell) | 0, o = out[c.angle]; o[1]++;
          if (q[0] < 0 || q[1] < 0 || gx >= c.gw || gy >= c.gh || !c.M[gy * c.gw + gx]) o[0]++;
        }
      }
    }
    var r = {}; Object.keys(out).forEach(function (k) { r[k] = out[k][1] ? 100 * out[k][0] / out[k][1] : 0; }); return r;
  }
  function carve(strands, cams, byName, yTop, CY, E, st) {
    var cmU = 19; try { cmU = modelCmPerUnit() || 19; } catch(e){FALLBACK.err('54:458',e)}
    cams.forEach(function (c) { c.bgR = Math.max(1, Math.round(D.carveMarginCm / (c.s * cmU) * (c.pmW / c.iw))); });   // 1cm = 몇 마스크 px
    /* (11-29 f) 턱 아래 규칙은 옆 사진 각도가 확실할 때만 — 긴 웨이브(진단 21:11): right 90° 사진을 43°로 읽은 채 8319가닥을 자름 → 뒤 빔 12.4% */
    /* (12-05) 확실함 판정은 투표가 아니라 축(57) — 축이 뚜렷한 쪽만 믿음 · 축이 꺼졌거나 없으면 끔 */
    var axSure = function (s) { try { return typeof AXIS_YAW !== 'undefined' && AXIS_YAW.on && !!(AXIS_YAW.last[s] && AXIS_YAW.last[s].sure); } catch (e) { return false; } };
    var lowOK = axSure('left') && axSure('right');
    st.lowSkipped = !lowOK;
    var carved = D.carved = [];
    var q = [0, 0], yLow = lowOK ? D.lowY * E.b : -1e9, cutS = 0, dropS = 0, cutP = 0, why = { bg: 0, low: 0, skin: 0, oppose: 0, vote: 0 }, per = {};
    var vR = {}; cams.forEach(function (c) { vR[c.angle] = Math.max(0.5, (D.voteMarginCm || 0.4) / (c.s * cmU)); });   // 여유를 사진 px로
    var voteEmpty = function (c, ix, iy) {   // 그 자리(둘레 여유)가 머리 아님 — 사진 밖이면 모름
      if (ix < 0 || iy < 0 || ix >= c.iw || iy >= c.ih) return false;
      var r = vR[c.angle];
      return !(c.smp.at(ix, iy) > 0 || c.smp.at(ix - r, iy) > 0 || c.smp.at(ix + r, iy) > 0 || c.smp.at(ix, iy - r) > 0 || c.smp.at(ix, iy + r) > 0);
    };
    /* 그 점을 안 향한 사진이라도 시선이 뚫려 있나 — 그 자리와 둘레 네 점이 모두 배경(사람 윤곽 밖) */
    var isBg = function (c, x, y) {
      var mx = Math.floor(x * c.pmW / c.iw), my = Math.floor(y * c.pmH / c.ih);
      return mx < 0 || my < 0 || mx >= c.pmW || my >= c.pmH || c.pm[my * c.pmW + mx] !== 1;
    };
    var clearSight = function (c, ix, iy) {
      if (!c.pm) return false;
      var r = vR[c.angle];
      return isBg(c, ix, iy) && isBg(c, ix - r, iy) && isBg(c, ix + r, iy) && isBg(c, ix, iy - r) && isBg(c, ix, iy + r);
    };
    var blindN = 0;
    for (var si = 0; si < strands.length; si++) {
      var s = strands[si], P = s && s.pts; if (!P || P.length < 2) continue;
      var ai = byName[s.srcAngle], cutAt = -1, reason = '', run = 0, runStart = -1, runWhy = '', runV = '';
      for (var j = 1; j < P.length && cutAt < 0; j++) {
        var p = P[j], wy = p.y - CY, low = wy < yLow, inImg = 0, faceV = 0, hairV = 0, bgV = '', emptyV = 0, nhList = D.oppose ? [] : null;
        var nx = p.x / (E.a * E.a), ny = wy / (E.b * E.b), nz = p.z / (E.c * E.c), nl = Math.hypot(nx, ny, nz) || 1;
        var outSkull = (p.x * p.x) / (E.a * E.a) + (wy * wy) / (E.b * E.b) + (p.z * p.z) / (E.c * E.c) >= 1.02, vEmpty = 0;
        for (var ci = 0; ci < cams.length; ci++) {
          if (ci === ai) continue;
          var c = cams[ci];
          proj(c, c.R, p.x, wy, p.z, yTop, CY, q);
          if (q[0] < 0 || q[1] < 0 || q[0] >= c.iw || q[1] >= c.ih) continue;
          inImg++;
          var facing = (nx * c.vx + ny * c.vy + nz * c.vz) / nl > D.faceMin;   // 그 자리를 앞쪽에서 봄 — 빈 표·찬 표 같은 자격
          if (D.vote && outSkull && voteEmpty(c, q[0], q[1])) {
            if (!D.voteSeenOnly || facing || clearSight(c, q[0], q[1])) vEmpty++; else blindN++;   // 못 보는 사진은 기권
          }
          if (nhList && notHairAt(c, q[0], q[1])) nhList.push(c);
          var em = emptyAt(c, p.x, wy, p.z, q[0], q[1], nx, ny, nz, nl, E, D.lowY * E.b);
          if (em) { emptyV++; if (em === 'bg') bgV = bgV || c.angle; continue; }
          if (facing) { faceV++; if (c.smp.at(q[0], q[1]) > 0) hairV++; }   // 그 자리를 앞쪽에서 보고 머리라고 한 표
        }
        /* 투표: 비었다는 표가 머리라는 표 이상이면 빈 공간 */
        var bad = (emptyV > 0 && emptyV >= hairV) ? (bgV ? 'bg' : 'skin') : (low && faceV > 0 && hairV === 0 ? 'low' : '');
        if (!bad && D.vote && vEmpty >= (D.voteMin || 2) && vEmpty > hairV) bad = 'vote';
        if (!bad && nhList && nhList.length >= 2) {
          for (var a1 = 0; a1 < nhList.length && !bad; a1++) for (var a2 = a1 + 1; a2 < nhList.length; a2++) {
            var A1 = nhList[a1], A2 = nhList[a2];
            if (A1.vx * A2.vx + A1.vy * A2.vy + A1.vz * A2.vz < D.opposeDot) { bad = 'oppose'; break; }
          }
        }
        if (bad) { if (!run) { runStart = j; runWhy = bad; runV = bgV; } run++; if (run >= D.carveRun) { cutAt = runStart; reason = runWhy; if (runV) per[runV] = (per[runV] || 0) + 1; } }
        else run = 0;
      }
      if (cutAt < 0) continue;
      why[reason]++; cutP += P.length - cutAt;
      if (carved.length < 6000) carved.push({ pts: P.slice(Math.max(0, cutAt - 1)), why: reason, src: s.srcAngle });   // 진단: 깎인 조각(디버그 파일 carved.*)
      if (cutAt < D.minKeepPts) { strands[si] = null; dropS++; } else { s.pts = P.slice(0, cutAt); cutS++; }
    }
    if (dropS) { var k = 0; for (var i = 0; i < strands.length; i++) if (strands[i]) strands[k++] = strands[i]; strands.length = k; }
    st.carve = { cut: cutS, drop: dropS, pts: cutP, bg: why.bg, low: why.low, skin: why.skin, oppose: why.oppose, vote: why.vote, blind: blindN, per: per };
  }

  D.apply = function (strands, probe, yTop, CY, viewCal) { try { return apply(strands, probe, yTop, CY, viewCal); } catch (e) { FALLBACK.err('54 깊이 맞춤(LIFT_DEPTH) → 깊이 안 맞춘 lift0 그대로', e); return strands; } };
  D.lines = function () {
    var s = D.stats; if (!s) return [TAG + ' ' + (D.on ? '켜짐' : '꺼짐') + ' — 아직 안 돌았음'];
    var L = [TAG + ' ' + (D.on ? '켜짐' : '꺼짐') + ' — 옮김 ' + s.moved + '/' + s.strands + ' · 그대로 ' + s.skipped + '(다른 사진이 거의 못 봄) · 점당 평균 ' + (s.pts ? (s.sumAbs / s.pts).toFixed(1) : 0) + 'cm(최대 ' + s.maxAbs.toFixed(1) + ') · ' + s.ms + 'ms · ' +
      Object.keys(s.perView).map(function (k) { var v = s.perView[k]; return k + ' ' + v.moved + '가닥 ' + (v.sum / Math.max(1, v.n)).toFixed(1) + 'cm'; }).join(' · ') + ' (− = 그 사진 카메라에서 멀어짐)'];
    L.push('  ① 실루엣 yaw 맞춤' + (D.yawFit ? '(±' + D.yawSpan + '° · ' + (s.yawMs || 0) + 'ms · 정면 고정 · 머리 안 P / 덮음 R)' : ' 꺼짐') + (s.yaw && s.yaw.length ? ' — ' + s.yaw.map(function (y) {
      if (y.why) return y.v + ' ' + y.why;
      return y.v + ' ' + y.from + '°' + (y.used ? '→' + (y.from + y.d).toFixed(1) + '°(' + (y.d > 0 ? '+' : '') + y.d + '° · 가닥 ' + y.strands + ' 같이 돌림)' : ' 그대로(최선 ' + (y.d > 0 ? '+' : '') + y.d + '° · 나아짐 ' + y.gain + ')') +
        ' P ' + Math.round(y.P0 * 100) + '→' + Math.round(y.P1 * 100) + '% R ' + Math.round(y.R0 * 100) + '→' + Math.round(y.R1 * 100) + '%';
    }).join(' · ') : ''));
    L.push('  ② 같은 가닥 찾기' + (D.wStrand > 0 ? ' — 고른 깊이에서 다른 사진 가닥과 같은 방향으로 겹친 점 ' + (s.evalPts ? Math.round(100 * s.matchPts / s.evalPts) : 0) + '% (' + s.matchPts + '/' + s.evalPts + ') · 짝 찾은 가닥(점 30% 이상) ' + s.matchStrands + ' · 무게 ' + D.wStrand + ' (끄기 LIFT_DEPTH.wStrand=0)' : ' 꺼짐'));
    L.push('  ④ 가르마·가마' + (D.wPart > 0 ? ' — 칸 ' + Object.keys(s.partCells || {}).map(function (k) { return k + ' ' + s.partCells[k]; }).join(' · ') + ' · 이 자리 점 ' + (s.dPart || 0) + ' (끄기 LIFT_DEPTH.wPart=0)' : ' 꺼짐'));
    L.push('  ⑤ 컬 덩어리' + (D.wClump > 0 ? ' — 조각 지도 ' + ((s.clumpViews && s.clumpViews.length) ? s.clumpViews.join(' · ') : '없음(곧은 머리이거나 ' + D.clumpMinN + '개 미만)') + ' · 이 자리 점 ' + (s.dClump || 0) + ' (끄기 LIFT_DEPTH.wClump=0)' : ' 꺼짐'));
    if (s.uniq) L.push('  유일한 자리만 특징으로 — 가르마 ' + s.uniq.P + '/' + (s.uniq.P + s.uniq.notP) + ' · 컬 덩어리 ' + s.uniq.C + '/' + (s.uniq.C + s.uniq.notC) + ' · 같은 가닥 ' + s.uniq.S + '/' + (s.uniq.S + s.uniq.notS) + ' (맞는 깊이가 여러 곳이면 버림 · 짝짓기는 각도 차 ' + D.minBaseDeg + '° 넘는 사진끼리) · 특징 없어 안 옮긴 점 ' + (s.noFeat || 0) + ' · 애매해서(차 < ' + D.marginMin + ') ' + (s.amb || 0) + ' · 표 낸 점 ' + (s.votePts || 0));
    L.push('  세그멘테이션으로 뺀 깊이 후보 ' + (s.emptyK || 0) + '(배경·살 보임) · 바깥 ' + D.outCm + 'cm 넘어 뺀 후보 ' + (s.outK || 0) + ' · 가닥마다 이동량 하나(가중 중앙값) · 뒤로 ' + D.maxMoveCm + 'cm 상한 걸린 가닥 ' + (s.capped || 0));
    if (s.before) L.push('  검증(원본 대조 방식 · 다른 사진 머리 영역 밖 %) — ' + Object.keys(s.before).map(function (k) { return k + ' ' + s.before[k].toFixed(1) + '→' + s.after[k].toFixed(1); }).join(' · ') + ' · 더 나가서 되돌린 가닥 ' + (s.reverted || 0) + ' (끄기 LIFT_DEPTH.validate=false)');
    if (s.carve) L.push('  ⑥ 경계(visual hull)로 깎기 — 자른 가닥 ' + s.carve.cut + ' · 통째로 뺀 가닥 ' + s.carve.drop + ' · 지운 점 ' + s.carve.pts + ' · 이유: 다른 사진에서 배경 ' + s.carve.bg + '(' + Object.keys(s.carve.per).map(function (k) { return k + ' ' + s.carve.per[k]; }).join(' · ') + ') / 살이 보이는 자리 앞(얼굴·귀) ' + s.carve.skin + ' / 마주 보는 두 사진 모두 머리 아님 ' + (D.oppose ? s.carve.oppose : '꺼짐') + ' / 다수결 빈 공간 ' + (D.vote ? (s.carve.vote || 0) + '(여유 ' + D.voteMarginCm + 'cm · ' + D.voteMin + '표 이상 · ' + (D.voteSeenOnly ? '그 점을 못 보는 사진 기권 ' + (s.carve.blind || 0) + '표' : '못 보는 사진도 투표') + ' · 끄기 LIFT_DEPTH.vote=false)' : '꺼짐') + ' / 턱 아래인데 어느 사진도 머리로 안 봄 ' + (s.lowSkipped ? '꺼둠(옆 사진 각도가 불확실 — [축·각도] 뚜렷하지 않음)' : s.carve.low) + ' · ' + (s.carveMs || 0) + 'ms (끄기 LIFT_DEPTH.carve=false · 턱 아래 규칙만 LIFT_DEPTH.lowY=-9)');
    return L;
  };
  console.log(TAG + ' 설치 — ① yaw 맞춤 기본 꺼짐(PnP 그대로) → ② 자기 사진 시선 따라 앞뒤로만 옮기며 다른 사진의 머리 영역·결·같은 가닥에 맞춤 · 끄기 LIFT_DEPTH.on=false');
  return D;
})();
