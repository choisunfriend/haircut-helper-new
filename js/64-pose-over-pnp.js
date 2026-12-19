/* 64-pose-over-pnp.js (2026-12-19) — 옆 사진 각도: 포즈(코·귀)가 PnP와 크게 다르면 포즈
   01-face-landmarker의 SIDE_POSE_YAW.overPnp가 정한 각도를 57(축 회전·PnP)이 덮어쓰지 않게, 57보다 뒤에서 한 번 더 감쌉니다.
   끄기 SIDE_POSE_YAW.overPnp=false */
(function () {
  'use strict';
  var W = window;
  if (typeof W.getViewYawDeg !== 'function') return;
  var inner = W.getViewYawDeg;
  W.getViewYawDeg = function (angle) {
    var v = inner(angle);
    try {
      if (typeof SIDE_POSE_YAW !== 'undefined' && SIDE_POSE_YAW.overPnp !== false && SIDE_POSE_YAW.overUsed
          && typeof SIDE_POSE_YAW.overUsed[angle] === 'number') return SIDE_POSE_YAW.overUsed[angle];
    } catch (e) {}
    return v;
  };
  try { console.log('[각도 포즈>PnP] 설치 — 옆 사진에서 포즈와 PnP가 20° 넘게 다르면 포즈 각도 · 끄기 SIDE_POSE_YAW.overPnp=false'); } catch (e) {}
})();
