/* =====================================================================
 * 60 PART_LINE — 사진에 보이는 가르마를 3D에 그대로 (2026-12-06)
 *
 * 사용자: "이 여자는 가르마가 뚜렷하게 나오는 머리인데, 그것도 안드러났어"
 * 오프라인 대조(디버그 2057 단발 여성 · 정면 사진 정수리 띠, 가르마선 기준 사진 px별 3D 점 수):
 *   사진 밝기  …59 61 66 [82 89 78] 67 63…   ← 가르마 자리 살이 보임(폭 ≈ 6px ≈ 0.35cm)
 *   3D(전)     …943 634 [616 675 934] 1199…  ← 틈이 없음 · 가르마 근처 뿌리 가닥의 41%가 선을 건너감
 *   3D(후)     …1011 1148 [623 129 593] 1392… ← 사진과 같은 자리·폭에 틈
 *   결 방향 차(사진 대비 중앙°): 정면 6.5→7.0 · 왼 12.9→12.9 · 오른 9.8→10.2 · 뒤 6.6→6.6 / 실루엣 변화 없음(±0.1%p)
 * 가르마 판정(정면 사진만 씀):
 *   ① 정수리 띠에서 결 부호가 +→−로 갈리는 열(갈림 ≥ minSplit°)
 *   ② 위·가운데·아래 세 띠 중 2개 이상이 같은 자리(±6칸)에서 갈림  — 곱슬은 아무 데서나 갈림
 *   ③ 갈림 양쪽 결이 고름(표준편차 ≤ spreadMax 45°)                  — 곱슬 펌 77° 탈락
 *   ④ 원본 사진에서 그 자리가 둘레보다 밝음(≥ peakMin 25) = 살이 보임  — 단발 33.5 · 곱슬 15.6 · 짧은 남자 12.6
 *      원본 없으면 안 함(배지에 표시)
 *   2053 곱슬 펌·2059 짧은 남자: 가르마 없음으로 판정 · 2057: 사진 x 382px(실제 밝은 선 381px)
 * 고치는 것(정수리 위쪽·앞쪽 띠 안에서만, 뿌리 쪽 편 유지):
 *   · 가르마선 반대편으로 건너간 점 → 선에 대해 되접어 자기 편으로
 *   · 선에서 사진 틈 반폭 안쪽 점 → 틈 가장자리로
 *   · 뿌리가 틈 한가운데(반폭의 절반 안)인 가닥 → 뺌(그 자리는 살)
 * 끄기 PART_LINE.on=false
 * ===================================================================== */
var PART_LINE = (function () {
  var PL = { on: true, minSplit: 30, spreadMax: 45, peakMin: 25, yMin: 0.3, zMin: -0.2, faceMin: 0.35, gapMinCm: 0.15, gapMaxCm: 0.4, last: null };
  var TAG = '[가르마]';
  function median(a) { if (!a.length) return NaN; var b = a.slice().sort(function (x, y) { return x - y; }); return b[b.length >> 1]; }
  function std(a) { if (a.length < 2) return 0; var m = 0, i; for (i = 0; i < a.length; i++) m += a[i]; m /= a.length; var v = 0; for (i = 0; i < a.length; i++) v += (a[i] - m) * (a[i] - m); return Math.sqrt(v / a.length); }

  /* 정면 사진 접근 — 앱에서는 state·RAW_STEREO, 시험에서는 PL._io로 바꿔 끼움 */
  function io() {
    if (PL._io) return PL._io;
    return {
      dir: function (ix, iy) {
        var mi = state.hairMasks && state.hairMasks.front, ori = mi && mi.orientation; if (!ori || typeof sampleOrientation !== 'function') return null;
        var mw = mi.maskW || mi.w, mh = mi.maskH || mi.h, sm = sampleOrientation(ori, ix * mw / mi.w, mw, iy * mh / mi.h);
        if (!sm || !isFinite(sm.angle) || !isFinite(sm.coherence)) return null;
        return [-sm.angle * 180 / Math.PI, sm.coherence];              // 위쪽 + (도)
      },
      gray: function (ix, iy) {
        var v = typeof RAW_STEREO !== 'undefined' && RAW_STEREO.views && RAW_STEREO.views.front; if (!v || !v.g) return NaN;
        var x = (v.ox + ix * v.ka) * v.k, y = (v.oy + iy * v.ka) * v.k;
        if (x < 0 || y < 0 || x >= v.w - 1 || y >= v.h - 1) return NaN;
        var x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, i = y0 * v.w + x0, g = v.g;
        return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fy) + (g[i + v.w] * (1 - fx) + g[i + v.w + 1] * fx) * fy;
      }
    };
  }

  PL.detect = function (cam, yTop, CY) {
    var IO = io(), cell = Math.max(1, Math.max(cam.iw, cam.ih) / 480), gw = Math.floor(cam.iw / cell), gh = Math.floor(cam.ih / cell), x, y;
    var inM = function (gx, gy) { return cam.smp.at((gx + 0.5) * cell, (gy + 0.5) * cell) > 0; };
    var top = -1; for (y = 0; y < gh && top < 0; y++) for (x = 0; x < gw; x++) if (inM(x, y)) { top = y; break; }
    if (top < 0) return { why: '정면 머리 영역 없음' };
    var A = new Float32Array(gw * gh).fill(NaN);
    for (y = top; y < Math.min(gh, top + 40); y++) for (x = 0; x < gw; x++) {
      if (!inM(x, y)) continue; var d = IO.dir((x + 0.5) * cell, (y + 0.5) * cell); if (d && d[1] > 0.5) A[y * gw + x] = d[0];
    }
    function colMed(x, r0, r1) { var v = []; for (var yy = r0; yy < r1; yy++) { var a = A[yy * gw + x]; if (a === a) v.push(a); } return v.length >= 4 ? median(v) : NaN; }
    function sideMed(cols, x0, x1) { var v = []; for (var xx = Math.max(0, x0); xx < Math.min(gw, x1); xx++) if (cols[xx] === cols[xx]) v.push(cols[xx]); return v; }
    var cols = []; for (x = 0; x < gw; x++) cols.push(colMed(x, top + 8, top + 30));
    var best = null;
    for (x = 0; x < gw; x++) {
      if (cols[x] !== cols[x]) continue;
      var L = sideMed(cols, x - 12, x), R = sideMed(cols, x + 1, x + 13); if (L.length < 6 || R.length < 6) continue;
      var sc = median(L) - median(R); if (!best || sc > best.sc) best = { sc: sc, x: x };
    }
    if (!best || best.sc < PL.minSplit) return { why: '정수리 결 갈림 ' + (best ? best.sc.toFixed(0) : 0) + '° < ' + PL.minSplit + '°' };
    var xg = best.x, agree = 0;
    [[4, 14], [14, 24], [24, 36]].forEach(function (b) {
      var c2 = []; for (var xx = 0; xx < gw; xx++) c2.push(colMed(xx, top + b[0], top + b[1]));
      var bb = -1e9;
      for (var x2 = xg - 6; x2 <= xg + 6; x2++) { var L2 = sideMed(c2, x2 - 12, x2), R2 = sideMed(c2, x2 + 1, x2 + 13); if (L2.length >= 3 && R2.length >= 3) bb = Math.max(bb, median(L2) - median(R2)); }
      if (bb > 25) agree++;
    });
    var spread = Math.max(std(sideMed(cols, xg - 12, xg)), std(sideMed(cols, xg + 1, xg + 13)));
    if (agree < 2 || spread > PL.spreadMax) return { why: '갈림이 한 줄로 안 이어짐(띠 ' + agree + '/3 · 양쪽 결 흩어짐 ' + spread.toFixed(0) + '°)' };
    /* ④ 밝은 선 — 원본 회색으로 갈림 둘레 ±6칸 */
    var ym = Math.floor((top + 19) * cell), yy0 = ym - 8, yy1 = ym + 8, prof = [], px0 = (xg - 6) * cell, px1 = (xg + 7) * cell, px;
    for (px = px0; px < px1; px += 1) { var s = 0, n = 0; for (var yy = yy0; yy < yy1; yy += 1) { var g = IO.gray(px, yy); if (g === g) { s += g; n++; } } prof.push(n ? s / n : NaN); }
    if (!prof.length || prof.some(function (v) { return v !== v; })) { FALLBACK.hit('가르마', '원본 없어 가르마 확인 못 함', '원본 사진 밝기를 못 읽음 → 가르마 손대지 않음'); return { why: '원본 밝기 없음' }; }
    var pk = 0; for (var i = 1; i < prof.length; i++) if (prof[i] > prof[pk]) pk = i;
    var base = median(prof), peak = prof[pk] - base;
    if (peak < PL.peakMin) return { why: '갈림 자리에 살이 안 보임(밝기 +' + peak.toFixed(0) + ' < ' + PL.peakMin + ')' };
    var half = base + peak / 2, l = pk, r = pk; while (l > 0 && prof[l - 1] > half) l--; while (r < prof.length - 1 && prof[r + 1] > half) r++;
    var xpx = px0 + pk, fwhmPx = r - l + 1;
    var iy = (yy0 + yy1) / 2, R3 = cam.R, lx = (xpx - cam.cx) * cam.s, ly = yTop - CY - (iy - cam.crownY) * cam.sy;
    var X = lx * R3[0] + ly * R3[3];                       // 두상 중심 깊이(0)에서의 x — 정면 카메라라 x는 깊이에 거의 안 바뀜
    return { ok: true, x: X, xpx: xpx, split: best.sc, agree: agree, spread: spread, peak: peak, fwhmPx: fwhmPx, cmPerPx: cam.s };
  };

  PL.apply = function (strands, probe, yTop, CY, E) {
    PL.last = null; if (!PL.on || !probe || !probe.cams || !E) return;
    var cam = null; probe.cams.forEach(function (c) { if (c.angle === 'front') cam = c; });
    if (!cam) { PL.last = { why: '정면 사진 없음' }; return; }
    var d = PL.detect(cam, yTop, CY); PL.last = d;
    if (!d.ok) { console.log(TAG + ' 안 함 — ' + d.why + ' (끄기 PART_LINE.on=false)'); return; }
    var cmU = (typeof modelCmPerUnit === 'function' ? modelCmPerUnit() : 19.3) || 19.3;
    var gapCm = Math.max(PL.gapMinCm, Math.min(PL.gapMaxCm, d.fwhmPx * d.cmPerPx * cmU * 0.7));   // 사진 틈 폭(반높이 너비)의 0.7배를 반폭으로
    var Rc = cam.R, g = gapCm / cmU, xp = d.x, yLim = CY + PL.yMin * E.b, zLim = PL.zMin * E.c;
    var st = { near: 0, cross: 0, gapPts: 0, drop: 0 }, keep = [];
    for (var k = 0; k < strands.length; k++) {
      var S = strands[k], P = S.pts, r = P && P[0];
      if (!r || !(r.y > yLim && r.z > zLim)) { keep.push(S); continue; }
      st.near++; var side = (r.x - xp) >= 0 ? 1 : -1;
      if (Math.abs(r.x - xp) < g * 0.5) { st.drop++; continue; }
      var crossed = false;
      for (var i = 1; i < P.length; i++) {
        var p = P[i]; if (!(p.y > yLim && p.z > zLim)) continue;
        var off = p.x - xp;
        if (off * side < 0) { off = -off; crossed = true; }
        if (Math.abs(off) < g) {        // 틈은 정면 사진이 마주 보는 자리에서만(정수리 윤곽 끝은 사진에서도 틈이 안 보임)
          var nx = p.x / (E.a * E.a), ny = (p.y - CY) / (E.b * E.b), nz = p.z / (E.c * E.c), nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
          if ((nx * Rc[6] + ny * Rc[7] + nz * Rc[8]) / nl > PL.faceMin) { off = side * g; st.gapPts++; }
        }
        p.x = xp + off;
      }
      if (crossed) st.cross++;
      keep.push(S);
    }
    strands.length = 0; for (k = 0; k < keep.length; k++) strands.push(keep[k]);
    st.gapCm = gapCm; d.st = st;
    console.log(TAG + ' 사진 정면 가르마 x ' + d.xpx.toFixed(0) + 'px(3D x ' + (xp * cmU).toFixed(1) + 'cm) · 결 갈림 ' + d.split.toFixed(0) + '° · 띠 ' + d.agree + '/3 · 양쪽 결 흩어짐 ' + d.spread.toFixed(0) + '° · 살 밝기 +' + d.peak.toFixed(0) +
      ' → 틈 반폭 ' + gapCm.toFixed(2) + 'cm · 정수리 앞쪽 뿌리 가닥 ' + st.near + ' 중 선 건너간 가닥 ' + st.cross + ' 자기 편으로 · 틈 안 점 ' + st.gapPts + ' 틈 가장자리로 · 틈 한가운데 뿌리 ' + st.drop + ' 뺌 (끄기 PART_LINE.on=false)');
  };
  if (typeof window !== 'undefined') window.PART_LINE = PL;
  return PL;
})();
