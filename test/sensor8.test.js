/* 360 세트 센서 우선 · 8장 목록 — 2026-12-08
   실행: node test/sensor8.test.js */
const { loadApp, evalIn } = require('./harness.js');
let pass = 0, fail = 0; const t = (n, c) => { c ? (pass++, console.log('  ok   ' + n)) : (fail++, console.log('  FAIL ' + n)); };
const realLog = console.log;
console.log = () => {}; console.warn = () => {};
const { ctx } = loadApp();
console.log = realLog;
const E = (s) => evalIn(ctx, s);

// 360 세트를 넣은 것처럼: 지문 맞추고 좌·우 얼굴 PnP와 센서 각도를 다르게
E(`state.shots.front='data:f';state.shots.left='data:l';state.shots.right='data:r';state.shots.back='data:b';
   state.shots360={frames:[{deg:0,url:'x'}]};
   VIEWS360.setFp=null;`);
const live0 = E(`VIEWS360.setLive()`);
E(`VIEWS360.setFp = (function(){ var s=''; VIEWS360._beforeApplySet(); return null; })();`);
// setFp는 fpNow()와 같아야 함 — _afterApplySet이 기록하는 방식 그대로
E(`VIEWS360._afterApplySet({frames:[{deg:0,url:'a',_fy:{yaw:2}},{deg:50,url:'b'},{deg:-48,url:'c'},{deg:178,url:'d'}],
     _pick:{front:{deg:0,_fy:{yaw:2}},left:{deg:50},right:{deg:-48},back:{deg:178}}}, true)`);
E(`state.shots360 = state.shots360 || {frames:[{}]};`);
E(`state.landmarks = state.landmarks || {}; state.landmarks.left = {poseYawDeg: 31}; state.landmarks.right = {poseYawDeg: -29};`);

const live = E(`VIEWS360.setLive()`);
t('세트를 넣기 전에는 센서 세트가 아님', !live0);
t('세트를 넣으면 setLive', live);
const yl = E(`getViewYawDeg('left')`), yr = E(`getViewYawDeg('right')`), yb = E(`getViewYawDeg('back')`);
realLog('       left ' + yl + ' · right ' + yr + ' · back ' + yb + ' (센서 50+2 / -48+2 / 178+2 기대)');
t('좌: 얼굴 PnP(31°)보다 센서(52°)가 먼저', Math.abs(yl - 52) < 1e-6);
t('우: 센서 −46°', Math.abs(yr + 46) < 1e-6);
t('후면: 센서 180°', Math.abs(Math.abs(yb) - 180) < 1e-6);
E(`VIEWS360.sensorFirst = false`);
const yl2 = E(`getViewYawDeg('left')`);
t('끄면(sensorFirst=false) 예전처럼 사진 각도', Math.abs(yl2 - 52) > 1);
E(`VIEWS360.sensorFirst = true`);
t('정면은 센서로 안 바꿈', E(`VIEWS360.sensorYaw('front')`) === null);
// ── 센서 튐 → 축 회전 폴백 (2026-12-08 8장) ──
E(`state.landmarks.front = {poseYawDeg: 2, posePitchDeg: 5}; state.landmarks.left = {poseYawDeg: 31}; state.landmarks.right = {poseYawDeg: -29};`);
const fake = (k, rel) => E(`AXIS_YAW.last['${k}'] = {sure:true, yawRel:${rel}, rollDeg:3, res:2, sharp:3, _f: state.landmarks.front, _v: state.landmarks['${k}']}; AXIS_YAW._dirty=false;`);
fake('left', 30);   // 축 회전 32° vs 센서 52° → 20° 차
const yj = E(`getViewYawDeg('left')`);
t('좌: 센서 52°가 축 회전 32°와 20° 차(>15°) → 축 회전', Math.abs(yj - 32) < 1e-6);
t('폴백 기록(AXIS_YAW.jump)', !!E(`AXIS_YAW.jump.left`));
fake('left', 45);   // 축 47° vs 센서 52° → 5° 차
t('좌: 차이 5°면 센서 그대로', Math.abs(E(`getViewYawDeg('left')`) - 52) < 1e-6);
fake('left', 30); E(`AXIS_YAW.last.left.sure=false`);
t('축 회전이 뚜렷하지 않으면 센서', Math.abs(E(`getViewYawDeg('left')`) - 52) < 1e-6);
E(`AXIS_YAW.sensorJumpDeg = 0`); fake('left', 30);
t('끄면(sensorJumpDeg=0) 센서', Math.abs(E(`getViewYawDeg('left')`) - 52) < 1e-6);
E(`AXIS_YAW.sensorJumpDeg = 15`);
// 얼굴 구간 밖(|센서−정면| > 60°): 센서 유지
E(`state.capturePose.left.yawDeg = 75;`); fake('left', 40);
t('얼굴 구간 밖(75°)이면 축 회전과 달라도 센서', Math.abs(E(`getViewYawDeg('left')`) - 75) < 1e-6);
E(`state.capturePose.left.yawDeg = 52;`);
// 추가 사진(v45): 얼굴 잡힘 → 방향·폴백·롤
E(`state.landmarks.v45 = {poseYawDeg: 40, posePitchDeg: 9, poseRollDeg: 7}; state.capturePose.v45 = {yawDeg: 64, pitchDeg:0, rollDeg:0, _x360:true};`);
t('추가 사진 방향 = 센서 부호(+)', E(`AXIS_YAW._test.dirOf('v45')`) === 1);
t('얼굴 잡힌 추가 사진은 축 회전 대상', E(`AXIS_YAW._test.faceView('v45')`) === true);
fake('v45', 40);   // 축 42 vs 센서 64 → 22° · |64−2|=62 > 60 → 구간 밖
t('추가 사진 62°는 얼굴 구간 밖 → 센서', Math.abs(E(`getViewYawDeg('v45')`) - 64) < 1e-6);
E(`state.capturePose.v45.yawDeg = 58;`); fake('v45', 40);
t('추가 사진 58° · 축 42° → 축 회전', Math.abs(E(`getViewYawDeg('v45')`) - 42) < 1e-6);
t('추가 사진 롤 = 대칭쌍(3°)', Math.abs(E(`getViewRollDeg('v45')`) - 3) < 1e-6);
t('추가 사진 pitch = 정면 기준 상대(9−5)', Math.abs(E(`getViewPitchDeg('v45')`) - 4) < 1e-6);
const pr = E(`JSON.stringify(VIEWS360.extraPitchRoll('v45'))`);
t('13b 추가 사진 시작 pitch·롤 = 4° · 3°', pr === JSON.stringify({ pitch: 4, roll: 3, face: true }));
E(`state.landmarks.vm135 = undefined; state.capturePose.vm135 = {yawDeg: -133, pitchDeg:0, rollDeg:0, _x360:true};`);
t('얼굴 없는 추가 사진 pitch·롤 0', E(`JSON.stringify(VIEWS360.extraPitchRoll('vm135'))`) === JSON.stringify({ pitch: 0, roll: 0, face: false }));
// 가로 중심: 목 가운데 → capCx
E(`(function(){ var w=40,h=40,mw=40,mh=60,sY=new Int16Array(w).fill(-1); for(var x=4;x<31;x++) sY[x]=6; var pm=new Uint8Array(mw*mh);
   for(var y=2;y<60;y++){ var l,r; if(y<26){l=12;r=27;} else if(y<34){l=18;r=21;} else {l=0;r=39;} for(var x=l;x<=r;x++) pm[y*mw+x]=1; }
   state.hairMasks.vm135 = {w:w,h:h,maskW:mw,maskH:mh,scalpY:sY,personMask:pm}; })()`);
const m1 = E(`JSON.stringify((function(){ var m=VIEWS360._measure(state.hairMasks.vm135); return {neck:m&&m.neckCx, cap:m&&m.capCx}; })())`);
console.log('       목/모자 중심 ' + m1);
const cxN = E(`VIEWS360.extraCx('vm135', {yaw:-2.3,pitch:0,roll:0}, 0.01, null)`);
t('얼굴 없는 추가 사진: 목 가운데(19.5px · capCx 17) 사용', cxN && cxN.src.indexOf('목') === 0 && Math.abs(cxN.cx - 19.5) < 0.6);
E(`state.hairMasks.vm135.personMask = null;`);
const cxC = E(`VIEWS360.extraCx('vm135', {yaw:-2.3,pitch:0,roll:0}, 0.01, null)`);
t('사람 윤곽 없으면 capCx 폴백', cxC && cxC.src.indexOf('capCx') === 0);
// BODY_SEG_WAIT.fillKey: 모델 없음 → 시간 초과 false (대기 상한 짧게)
E(`BODY_SEG_WAIT.waitMs = 50; state.hairMasks.vm90 = {w:10,h:10}; state.shots.vm90 = 'data:x'; VIEWS360.full8 = true;`);
t('추가 사진도 사람 윤곽 채울 대상(missing)', E(`BODY_SEG_WAIT.fillKey`) != null);
t('세트가 아닌 사진이면 liftKeys 비어 있음', E(`VIEWS360.liftKeys().length`) === 0);
(async () => {
  const t0 = Date.now(); const ok = await E(`BODY_SEG_WAIT.fillKey('vm90')`); const dt = Date.now() - t0;
  t('모델이 안 오면 상한 안에 false(폴백 진행) — ' + dt + 'ms', ok === false && dt < 2000);
  const t1 = Date.now(); await E(`BODY_SEG_WAIT.fillKey('vm90')`);
  t('한 번 포기하면 다음 사진은 안 기다림', Date.now() - t1 < 40);
  t('실패 목록에 기록', E(`BODY_SEG_WAIT.stats.failed.indexOf('vm90') >= 0`));
  t('MASK_CACHE가 추가 사진 추출을 감쌈', E(`!!VIEWS360.extractOne._mc`));
  t('forgetExtras 있음', E(`typeof MASK_CACHE.forgetExtras`) === 'function');
realLog('통과 ' + pass + ' / ' + (pass + fail));
process.exit(fail ? 1 : 0);
})();
