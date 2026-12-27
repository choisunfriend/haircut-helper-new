/* 54 다수결 빈 공간 — 그 점을 보는 사진만 투표하는지. 실행: node test/lift-vote.test.js
   두상 = 반지름 1 구 · 카메라는 수평 직교투영 · 사진 200×200(1단위 = 40px, 가운데 100,100) */
const fs = require('fs'), path = require('path');
global.window = global; global.FALLBACK = { err(w, e) { throw e || new Error(w); } };
global.state = { hairMasks: {} }; global.modelCmPerUnit = () => 10;
global.getScalpEllipsoid = () => ({ a: 1, b: 1, c: 1 });
const log = console.log; console.log = () => {};
(0, eval)(fs.readFileSync(path.join(__dirname, '..', 'js', '54-lift-depth.js'), 'utf8'));
console.log = log;
let fail = 0; const t = (n, c) => { log((c ? '  ok   ' : '  FAIL ') + n); if (!c) fail++; };

const HAIR = 2, SKIN = 1, BG = 0;
/* 사진 전체가 한 종류 — 점이 어디 찍히든 그 픽셀 */
function cam(angle, yawDeg, kind, o) {
  const y = yawDeg * Math.PI / 180, c = Math.cos(y), s = Math.sin(y);
  return Object.assign({ angle, R: [c, 0, -s, 0, 1, 0, s, 0, c], cx: 100, s: 1 / 40, sy: 1 / 40, crownY: 100, iw: 200, ih: 200, pmW: 200, pmH: 200,
    smp: { at: () => kind === HAIR ? 1 : 0 }, pm: new Uint8Array(200 * 200).fill(kind === BG ? 0 : 1) }, o || {});
}
/* 뒤통수(z = −1.3 언저리) 가닥 · 다른 규칙은 끄고 다수결만 */
function run(cams, opt) {
  Object.assign(LIFT_DEPTH, { oppose: false, vote: true, voteSeenOnly: true, voteMin: 2, skinFacing: 9, carveMarginCm: 1 }, opt || {});
  const pts = []; for (let i = 0; i < 6; i++) pts.push({ x: 0.02 * i, y: 0.1 - 0.05 * i, z: -1.3 });
  console.log = () => {}; const S = [{ srcAngle: 'src', pts }];
  try { LIFT_DEPTH.apply(S, { cams: [cam('src', 180, HAIR)].concat(cams) }, 0, 0, null); } finally { console.log = log; }
  return { cut: LIFT_DEPTH.stats.carve.vote, blind: LIFT_DEPTH.stats.carve.blind, bg: LIFT_DEPTH.stats.carve.bg, lines: LIFT_DEPTH.lines().join('\n') };
}
const L = cam('left', 40, SKIN), Rr = cam('right', -40, SKIN);
let r = run([L, Rr]);
t('뒤통수 점이 얼굴에 가려진 두 옆 사진은 기권 → 안 잘림', r.cut === 0 && r.blind > 0);
t('  예전 방식(voteSeenOnly=false)이면 잘렸음', run([L, Rr], { voteSeenOnly: false }).cut === 1);
t('그 점을 마주 보는 두 사진이 머리 아님 → 잘림', run([cam('b1', 150, SKIN), cam('b2', -150, SKIN)]).cut === 1);
t('보는 사진 하나 + 가려진 사진 하나 = 한 표뿐 → 안 잘림', run([cam('b1', 150, SKIN), L]).cut === 0);
t('빈 표 둘 : 찬 표 둘 → 안 잘림', run([cam('b1', 150, SKIN), cam('b2', -150, SKIN), cam('b3', 170, HAIR), cam('b4', -170, HAIR)]).cut === 0);
/* 배경 틈 */
const gap = (n, y) => cam(n, y, BG);
r = run([gap('left', 40), gap('right', -40)], { carveMarginCm: 60 });   // 여유를 크게 해 bg 규칙을 '모름'으로
t('안 향해도 배경이면 시선이 뚫림 → 투표(포니테일 틈)', r.bg === 0 && r.cut === 1 && r.blind === 0);
t('안 향하고 사람 윤곽도 없는 사진 → 기권', run([cam('left', 40, BG, { pm: null }), cam('right', -40, BG, { pm: null })]).cut === 0);
t('사진 밖에 찍히면 기권', run([cam('b1', 150, SKIN, { cx: 900 }), cam('b2', -150, SKIN)]).cut === 0);
t('진단 줄에 기권 수', /못 보는 사진 기권 \d+표/.test(r.lines));
log(fail ? '실패 ' + fail : '전부 통과'); process.exit(fail ? 1 : 0);
