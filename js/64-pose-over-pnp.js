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
    /* (2026-12-25) 360 촬영 사진은 센서 우선 — 센서 각도가 있으면 57(센서 · 튀면 축 회전)과 59 미세조정 값을 그대로 둠 */
    try { if (typeof VIEWS360 !== 'undefined' && VIEWS360.sensorYaw && VIEWS360.sensorYaw(angle) != null) return v; } catch (e) {}
    /* (2026-12-25) 축 회전(57)이 뚜렷하면 축 회전 우선 — 포니테일 오른쪽: 축 −59.5°(×2.71) · 윤곽 −57~−60°인데 포즈 −86°가 덮어썼음. 흐릴 때만 포즈. 예전 동작 SIDE_POSE_YAW.overAxis=true */
    try { var ax = typeof AXIS_YAW !== 'undefined' && AXIS_YAW.on && AXIS_YAW.applyYaw && AXIS_YAW.last[angle];
      if (ax && ax.sure && SIDE_POSE_YAW.overAxis !== true && ax._v === state.landmarks[angle] && ax._f === state.landmarks.front) return v; } catch (e) {}
    try {
      if (typeof SIDE_POSE_YAW !== 'undefined' && SIDE_POSE_YAW.overPnp !== false && SIDE_POSE_YAW.overUsed
          && typeof SIDE_POSE_YAW.overUsed[angle] === 'number') return SIDE_POSE_YAW.overUsed[angle];
    } catch (e) {}
    return v;
  };
  try { console.log('[각도 포즈>PnP] 설치 — 옆 사진에서 포즈와 PnP가 20° 넘게 다르면 포즈 각도(360 센서가 있거나 축 회전이 뚜렷하면 그 값 우선) · 끄기 SIDE_POSE_YAW.overPnp=false'); } catch (e) {}
})();
