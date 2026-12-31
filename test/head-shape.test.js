/* 69 HEAD_SHAPE — 앞이 좁고 뒤가 넓은 가짜 머리(정답을 앎)를 네 방향에서 찍어 되만들기. 실행 node test/head-shape.test.js */
const fs = require('fs'), path = require('path'), vm = require('vm');
const log = console.log; console.log = () => {}; global.window = global;
vm.runInThisContext(fs.readFileSync(path.join(__dirname, '..', 'js', '69-head-shape.js'), 'utf8')); console.log = log;
const H = global.HEAD_SHAPE, D = Math.PI / 180, mul = H._t.mul, rotD = H._t.rotD, W = 420, S = 0.005, YT = 0.62;
let taper = 0.32;
const truth = (x, y, z) => { const l = Math.hypot(x, y, z); x /= l; y /= l; z /= l; const a = 0.44 * (1 - taper * z); return 1 / Math.sqrt(x * x / (a * a) + y * y / 0.38 + z * z / 0.25); };   // 앞(+z)으로 갈수록 좁음
function shoot(name, yaw) {
  const R = rotD(yaw, 0, 0), m = new Uint8Array(W * W);
  for (let el = -20; el <= 90; el += 0.5) for (let az = -180; az < 180; az += 0.5) { const c = Math.cos(el * D), x = c * Math.sin(az * D), y = Math.sin(el * D), z = c * Math.cos(az * D), r = truth(x, y, z); if (Math.abs(az) < 55 && el < 25) continue; const X = Math.round(W / 2 + (R[0] * x + R[1] * y + R[2] * z) * r / S), Y = Math.round(160 - (R[3] * x + R[4] * y + R[5] * z) * r / S); for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) m[(Y + j) * W + X + i] = 1; }
  return { name, iw: W, ih: W, cam: { R, cx: W / 2, crownY: 160 - YT / S, s: S, sy: S }, smp: { at: (x, y) => { x |= 0; y |= 0; return x < 0 || y < 0 || x >= W || y >= W ? 0 : m[y * W + x]; } } };
}
let bad = 0; const ok = (c, t) => { log((c ? '  통과  ' : '  실패  ') + t); if (!c) bad++; };
const list = [shoot('front', 0), shoot('left', 48), shoot('right', -48), shoot('back', 180)], B = H.build(list, YT, 0); H.cur = B;
/* 중심에서 앞·뒤로 같은 거리(z = ±0.25, 약 4.8cm)만큼 떨어진 곳의 폭. 맨 앞·맨 뒤 끝점은 90° 옆모습 없이는 안 찍히므로 기준으로 안 씀 */
const wz = (f, z0) => { let lo = 1e9, hi = -1e9; for (let el = 5; el < 85; el += 2) for (let az = 0; az < 360; az += 2) { const c = Math.cos(el * D), x = c * Math.sin(az * D), y = Math.sin(el * D), z = c * Math.cos(az * D), r = f(x, y, z); if (Math.abs(z * r - z0) < 0.02) { lo = Math.min(lo, x * r); hi = Math.max(hi, x * r); } } return hi - lo; };
const ratio = f => wz(f, -0.25) / wz(f, 0.25), mine = (x, y, z) => H.reach(x, y, z), make = t => { taper = t; H.cur = H.build([shoot('front', 0), shoot('left', 48), shoot('right', -48), shoot('back', 180)], YT, 0); return [ratio(mine), ratio(truth)]; };
const near = (t, name) => { const [g, w] = make(t); ok(Math.abs(g - w) < 0.2 && (Math.abs(w - 1) < 0.05 || (g - 1) * (w - 1) > 0), name + ' — 뒤폭/앞폭 ' + g.toFixed(2) + ' (정답 ' + w.toFixed(2) + ')'); };
near(0, '앞뒤 폭이 같은 머리'); near(-0.2, '앞이 넓은 머리'); near(0.32, '뒤가 넓고 앞이 좁은 머리');
{ taper = 0.32; const L8 = [['front', 0], ['v45', 45], ['left', 90], ['v135', 135], ['back', 180], ['vm135', -135], ['right', -90], ['vm45', -45]].map(q => shoot(q[0], q[1])); H.cur = H.build(L8, YT, 0); const g = ratio(mine), w = ratio(truth); let zz = [0, 0]; for (const [k, f] of [[0, mine], [1, truth]]) zz[k] = f(0, 0.17, -0.98);
  ok(Math.abs(g - w) < 0.12, '360 여덟 장 — 뒤폭/앞폭 ' + g.toFixed(2) + ' (정답 ' + w.toFixed(2) + ')'); ok(Math.abs(zz[0] - zz[1]) * 19 < 0.8, '360: 90° 옆모습이 있으면 뒤통수 깊이도 맞음 — ' + (zz[0] * 19).toFixed(1) + 'cm (정답 ' + (zz[1] * 19).toFixed(1) + ')'); make(0.32); }
for (const turn of [0, 20, -20]) { taper = 0.32; const L = [['front', 0], ['left', 48], ['right', -48], ['back', 180]].map(q => shoot(q[0], q[1])); L.forEach(v => { v.cam.R = mul(v.cam.R, rotD(-turn, 0, 0)); }); const a = H.axis(H.build(L, YT, 0)); ok(Math.abs(a.deg - (a.deg * turn < 0 ? -turn : turn)) <= 6 && Math.abs(Math.abs(a.deg) - Math.abs(turn)) <= 6, '헐 중심선 — 통째로 ' + turn + '° 돌리면 ' + a.deg + '° (뚜렷함 ' + a.sharp.toFixed(1) + ')'); }
make(0.32);
const e = []; for (let el = 0; el < 80; el += 8) for (let az = -180; az < 180; az += 10) { const c = Math.cos(el * D), x = c * Math.sin(az * D), y = Math.sin(el * D), z = c * Math.cos(az * D); e.push(Math.abs(H.reach(x, y, z) - truth(x, y, z)) * 19); } e.sort((a, b) => a - b);
ok(e[e.length >> 1] < 0.7, '겉면 오차 중앙 ' + e[e.length >> 1].toFixed(2) + 'cm < 0.7');
const z = H.depth(list[0].cam.R, 0, 0.3); ok(z && Math.abs(z.z - (() => { let t = 1; while (t > 0 && Math.hypot(0.3, t) > truth(0, 0.3, t)) t -= 0.002; return t; })()) * 19 < 1.5, '정면 시선 깊이가 겉면과 맞음');
process.exit(bad ? 1 : 0);
