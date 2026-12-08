/* ==========================================================================
 * 61-eval8.js — 4장 vs 8장 비교 리포트 (2026-12-08 8장)
 *
 * 사용자: "07b에 이미 있는 뷰별 실루엣 IoU 계산을 꺼내, 4장 세트(VIEWS360.on=false) vs 8장 세트(VIEWS360.on=true)의
 *          뷰별 IoU와 59 global8 고리 닫힘 결과(p2p 통과율, 제외된 뷰, ANALYSIS_TIME 소요 시간)를 eval/report.md로 정리"
 *
 * 쓰는 법(360 세트로 분석을 마친 뒤, 콘솔에서):  EVAL8.run()   → 끝나면 report.md 내려받기 + EVAL8.last.md
 *   ① VIEWS360.on=false로 중립 3D 다시 만들기 → PHOTO_CHECK.run()(07b 원본 대조)으로 뷰별 겹침(IoU)·넘침·빔
 *   ② VIEWS360.on=true로 다시 → 같은 대조 + 59 전체맞춤(고리 닫기·사진끼리 p2p·뺀 사진) + 57 센서↔축 회전 + 분석 시간
 *   ③ 원래 설정으로 되돌리고 한 번 더 만듦
 * ⚠ VIEWS360.on=false면 센서 우선(VIEWS360.sensorYaw)도 같이 꺼짐 — 4장 쪽은 예전(사진 각도) 카메라입니다.
 *   대조는 같은 기준 4장(front·left·right·back)끼리 비교해야 공정 — 표의 "기준 4장 평균"이 그 값.
 * 이 파일은 계산을 바꾸지 않습니다(재기만). 끄기: 부르지 않으면 아무것도 안 함
 * ========================================================================== */
var EVAL8 = (function () {
  'use strict';
  var W = window, TAG = '[4장 vs 8장]';
  var E = { last: null, running: false };
  var BASE = ['front', 'left', 'right', 'back'];
  function now() { try { return performance.now(); } catch (e) { return Date.now(); } }
  function build() { return new Promise(function (res) { var t0 = now(); try { buildNeutralHair3D(function () { res(now() - t0); }); } catch (e) { console.warn(TAG + ' 3D 만들기 실패', e); res(-1); } }); }
  function pct(x) { return x == null || !isFinite(x) ? '-' : (x * 100).toFixed(1) + '%'; }
  function check() {
    var P = W.PHOTO_CHECK; if (!P || !P.run) return { err: 'PHOTO_CHECK 없음', views: [] };
    var r = P.run(); return r ? { views: r.map(function (v) { return { angle: v.angle, iou: v.iou, over: v.overPct, under: v.underPct }; }) } : { err: (P.stats && P.stats.err) || '대조 실패', views: [] };
  }
  function mean(a) { return a.length ? a.reduce(function (s, x) { return s + x; }, 0) / a.length : null; }
  function snapshot8() {
    var F = W.HAIR_CAM_FIT || {}, V = W.VIEWS360 || {}, A = W.AXIS_YAW || {}, out = {};
    out.lifted = (V.liftKeys ? V.liftKeys() : []);
    out.drop = Object.assign({}, V.global8Drop || {});
    out.p2p = F.global ? { extra: F.global.extra, base: F.global.base } : null;
    out.loop = F.loop ? Object.keys(F.loop) : [];
    out.jump = Object.assign({}, A.jump || {});
    out.sensor = A.sensorCmp ? Object.keys(A.sensorCmp).map(function (k) { var c = A.sensorCmp[k]; return { angle: k, sensor: c.sensor, photo: c.photo, axis: c.axis }; }) : [];
    out.cxSrc = {}; try { Object.keys(V.views || {}).forEach(function (k) { var v = V.views[k]; out.cxSrc[k] = (v.cal && v.cal.cxSrc) || v.cxSrc || (v.lifted ? '13c(가닥 올림)' : '-'); }); } catch (e) {}
    out.seg = (W.BODY_SEG_WAIT && W.BODY_SEG_WAIT.stats) ? { filled: W.BODY_SEG_WAIT.stats.filled.slice(), failed: W.BODY_SEG_WAIT.stats.failed.slice(), waitedMs: W.BODY_SEG_WAIT.stats.waitedMs } : null;
    out.cache = W.MASK_CACHE && W.MASK_CACHE.stats ? { xHits: W.MASK_CACHE.stats.xHits, xMisses: W.MASK_CACHE.stats.xMisses } : null;
    try { out.time = W.ANALYSIS_TIME ? ANALYSIS_TIME.lines() : []; } catch (e) { out.time = []; }
    return out;
  }
  function md(a, b, s8, msA, msB) {
    var L = [], at = new Date();
    L.push('# 4장 vs 8장 비교 리포트', '', '- 만든 때: ' + at.toISOString(), '- 대조 대상: 07b PHOTO_CHECK (3D 결과 최종 가닥 ↔ 사진 머리 영역)', '- 4장 = `VIEWS360.on=false` (센서 우선도 꺼짐) · 8장 = `VIEWS360.on=true` (full8 · 순차 쌍 맞춤 · 전체맞춤)', '');
    L.push('## 뷰별 겹침(IoU)', '', '| 사진 | 4장 IoU | 8장 IoU | 차이 | 8장 넘침 | 8장 빔 |', '|---|---|---|---|---|---|');
    var by = {}; a.views.forEach(function (v) { (by[v.angle] = by[v.angle] || {}).a = v; }); b.views.forEach(function (v) { (by[v.angle] = by[v.angle] || {}).b = v; });
    Object.keys(by).sort(function (x, y) { var i = BASE.indexOf(x), j = BASE.indexOf(y); return (i < 0 ? 9 : i) - (j < 0 ? 9 : j) || (x < y ? -1 : 1); }).forEach(function (k) {
      var x = by[k].a, y = by[k].b, d = x && y ? (y.iou - x.iou) * 100 : null;
      L.push('| ' + k + ' | ' + pct(x && x.iou) + ' | ' + pct(y && y.iou) + ' | ' + (d == null ? '-' : (d >= 0 ? '+' : '') + d.toFixed(1) + '%p') + ' | ' + pct(y && y.over) + ' | ' + pct(y && y.under) + ' |');
    });
    var ba = mean(a.views.filter(function (v) { return BASE.indexOf(v.angle) >= 0; }).map(function (v) { return v.iou; })), bb = mean(b.views.filter(function (v) { return BASE.indexOf(v.angle) >= 0; }).map(function (v) { return v.iou; }));
    L.push('', '- **기준 4장 평균 IoU**: 4장 ' + pct(ba) + ' → 8장 ' + pct(bb) + (ba != null && bb != null ? ' (' + ((bb - ba) * 100 >= 0 ? '+' : '') + ((bb - ba) * 100).toFixed(1) + '%p)' : ''));
    L.push('- 8장 전체 평균 IoU: ' + pct(mean(b.views.map(function (v) { return v.iou; }))) + ' (' + b.views.length + '장)');
    if (a.err) L.push('- ⚠ 4장 대조: ' + a.err); if (b.err) L.push('- ⚠ 8장 대조: ' + b.err);
    L.push('', '## 8장 전체맞춤 (59 global8)', '', '- 가닥까지 올린 추가 사진: ' + (s8.lifted.length ? s8.lifted.join(', ') : '없음'), '- 고리 닫기(다른 쪽 이웃과 한 번 더) 돈 사진: ' + (s8.loop.length ? s8.loop.join(', ') : '없음'));
    if (s8.p2p) {
      var ex = Object.keys(s8.p2p.extra || {}), pass = ex.filter(function (k) { return s8.p2p.extra[k] && s8.p2p.extra[k].mean >= ((W.VIEWS360 && VIEWS360.p2pMin) || 0.9); });
      L.push('- 사진끼리(p2p) 통과율: ' + pass.length + '/' + ex.length + ' — ' + ex.map(function (k) { return k + ' ' + pct(s8.p2p.extra[k] && s8.p2p.extra[k].mean); }).join(' · '));
      L.push('- 기준 사진 최저: ' + Object.keys(s8.p2p.base || {}).map(function (k) { return k + ' ' + pct(s8.p2p.base[k].min); }).join(' · '));
    } else L.push('- 사진끼리(p2p): 안 돌았음(추가 사진이 가닥까지 안 올라감)');
    var dk = Object.keys(s8.drop); L.push('- 제외된 사진: ' + (dk.length ? dk.map(function (k) { return k + '(' + s8.drop[k] + ')'; }).join(', ') : '없음'));
    L.push('', '## 각도 (57)', '', '| 사진 | 센서 | 사진 각도 | 축 회전 | 폴백 |', '|---|---|---|---|---|');
    s8.sensor.forEach(function (c) { var j = s8.jump[c.angle]; L.push('| ' + c.angle + ' | ' + (c.sensor != null ? c.sensor.toFixed(1) + '°' : '-') + ' | ' + (c.photo != null ? (+c.photo).toFixed(1) + '°' : '-') + ' | ' + (c.axis != null ? c.axis.toFixed(1) + '°' : '-') + ' | ' + (j ? '**축 회전** (차 ' + Math.abs(j.diff).toFixed(1) + '°)' : '센서') + ' |'); });
    L.push('', '## 추가 사진 가로 중심', '');
    Object.keys(s8.cxSrc).forEach(function (k) { L.push('- ' + k + ': ' + s8.cxSrc[k]); });
    L.push('', '## 시간·재료', '', '- 중립 3D 만들기: 4장 ' + Math.round(msA) + 'ms · 8장 ' + Math.round(msB) + 'ms');
    if (s8.seg) L.push('- 사람 윤곽: 채움 ' + (s8.seg.filled.join(',') || '-') + ' · 실패/시간초과 ' + (s8.seg.failed.join(',') || '-') + ' · 직전 대기 ' + s8.seg.waitedMs + 'ms');
    if (s8.cache) L.push('- 분석 보관(추가 사진): 복원 ' + s8.cache.xHits + ' · 추출 ' + s8.cache.xMisses);
    L.push('- 분석 시간(ANALYSIS_TIME):'); (s8.time.length ? s8.time : ['  기록 없음']).forEach(function (t) { L.push('  ' + t.replace(/<\/?b>/g, '').trim()); });
    return L.join('\n') + '\n';
  }
  function download(text) {
    try { var b = new Blob([text], { type: 'text/markdown' }), u = URL.createObjectURL(b), a = document.createElement('a'); a.href = u; a.download = 'report.md'; document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(u); a.remove(); }, 1000); } catch (e) { console.warn(TAG + ' 내려받기 실패 — EVAL8.last.md를 복사하세요', e); }
  }
  E.run = function (opt) {
    opt = opt || {};
    if (E.running) return Promise.resolve(null);
    var V = W.VIEWS360; if (!V) { console.warn(TAG + ' VIEWS360 없음'); return Promise.resolve(null); }
    if (!V.setLive || !V.setLive()) console.warn(TAG + ' ⚠ 지금 4장이 360 세트에서 온 그대로가 아님 — 8장 쪽이 4장과 같게 나옵니다');
    E.running = true;
    var was = V.on, msA = 0, msB = 0, A = null, B = null, S8 = null;
    console.log(TAG + ' ① 4장(VIEWS360.on=false)로 3D 만들기…');
    V.on = false;
    return build().then(function (ms) {
      msA = ms; A = check();
      console.log(TAG + ' ② 8장(VIEWS360.on=true)로 3D 만들기…'); V.on = true; return build();
    }).then(function (ms) {
      msB = ms; B = check(); S8 = snapshot8();
      V.on = was; return was ? null : build();
    }).then(function () {
      var text = md(A, B, S8, msA, msB);
      E.last = { a: A, b: B, s8: S8, md: text }; E.running = false;
      console.log(text);
      if (opt.download !== false) download(text);
      return E.last;
    }, function (e) { V.on = was; E.running = false; console.warn(TAG + ' 실패', e); return null; });
  };
  E._md = md;
  W.EVAL8 = E;
  return E;
})();
