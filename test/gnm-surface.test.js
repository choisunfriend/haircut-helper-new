/* GNM 두상 면(65 ③) 검사 — node test/gnm-surface.test.js
   타원 대신 GNM 면을 쓰는 자리(07a·11·13a·17b·18·59·67)가 부르는 함수의 값·부호·끄기를 확인. */
const { loadApp, evalIn } = require('./harness.js');
const log = console.log; console.log = () => {};
const app = loadApp(), ctx = app.ctx;
const E = { a: 0.40, b: 0.60, c: 0.49 };
ctx.__E = E;
evalIn(ctx, 'getScalpEllipsoid = function(){ return __E; }; getDisplaySkullEllipsoid = function(){ return __E; };');
const S = evalIn(ctx, 'GNM_SKULL'), rot = evalIn(ctx, 'composeRotationZYX');
console.log = log;
let bad = 0; const ok = (c, m) => { log((c ? '  통과  ' : '  실패  ') + m); if (!c) bad++; };
const rho = (x, y, z) => Math.hypot(x / E.a, y / E.b, z / E.c);
const views = { front: 0, left: Math.PI / 2, right: -Math.PI / 2, back: Math.PI };

const k = S.surfaceK();
ok(typeof k === 'function', '표면 비를 돌려준다');
ok(Math.abs(k(0, 0, 1) - 1) < 1e-6, '얼굴 앞면은 변형 0(얼굴 이음매 유지)');
let mx = 0; for (let i = 0; i < 200; i++) { const t = i / 200 * 2 * Math.PI; mx = Math.max(mx, Math.abs(k(Math.sin(t), 0.3, Math.cos(t)) - 1)); }
ok(mx > 0.01 && mx < 0.4, '뒤쪽은 타원과 실제로 다르다(최대 ' + (mx * 100).toFixed(1) + '%)');

let worst = 0, n = 0, miss = 0, diff = 0;
for (const yaw of [0, 0.6, 1.2, Math.PI, -2]) {
  const R = rot(yaw, 0.1, 0.05), d = [R[6], R[7], R[8]];
  for (let u = -0.3; u <= 0.3; u += 0.05) for (let v = -0.4; v <= 0.4; v += 0.05) {
    const O = [u * R[0] + v * R[3], u * R[1] + v * R[4], u * R[2] + v * R[5]];
    S.surface = false; const e = S.rayFront(E, O, d); S.surface = true; const h = S.rayFront(E, O, d);
    if (!h || !e) { miss++; continue; }
    ok2(e, h);
    function ok2(e, h) {
      n++; if (Math.abs(rho(e.x, e.y, e.z) - 1) > 1e-6) bad++;
      // 다시 쏴도 같은 자리(수렴) · 법선은 단위·바깥·카메라 쪽
      const O2 = [h.x, h.y, h.z], h2 = S.rayFront(E, O2, d); worst = Math.max(worst, h2 ? Math.abs(h2.t) : 9);
      if (Math.abs(Math.hypot(h.nx, h.ny, h.nz) - 1) > 1e-6 || h.nx * h.x + h.ny * h.y + h.nz * h.z <= 0) bad++;
      diff = Math.max(diff, Math.abs(h.t - e.t));
    }
  }
}
ok(n > 500 && worst < 1e-3, '시선 교점 수렴(' + n + '개 · 최대 오차 ' + worst.toExponential(1) + ' · 못 만남 ' + miss + ')');
ok(diff > 0.002 && diff < 0.15, '타원 교점과의 깊이 차 최대 ' + diff.toFixed(3));

for (const a of Object.keys(views)) {
  const R = rot(views[a], 0, 0), f = S.lowerOutline(a); let w = 0, m = 0;
  for (let q = 0; q <= 40; q++) {              // 되쏘기(project3DPointToView)와 같은 회전으로 직접 잰 아래 윤곽과 대조
    const h = (q / 40 * 2 - 1) * (R[0] * R[0] > 0.5 ? E.a : E.c) * 0.85; let low = 0;
    for (let i = 0; i < 720; i++) for (let j = 0; j <= 90; j++) {
      const ph = Math.PI / 2 * (1 + j / 90), th = i / 360 * Math.PI, x = E.a * Math.sin(ph) * Math.sin(th), y = E.b * Math.cos(ph), z = E.c * Math.sin(ph) * Math.cos(th), kk = k(x, y, z);
      if (Math.abs((R[0] * x + R[2] * z) * kk - h) < 0.004) low = Math.max(low, -y * kk);
    }
    w = Math.max(w, Math.abs(f(h) - low)); m++;
  }
  ok(w < 0.03, a + ' 아래 윤곽 = 되쏜 두상(최대 차 ' + w.toFixed(3) + ')');
}
S.surface = false;
ok(S.surfaceK() === null && S.lowerOutline('left') === null && S.surfaceSig() === 'ell', '끄면 예전 타원 경로');
S.surface = true;
const arr = []; for (let i = 0; i < 50; i++) { const t = i / 50 * 2 * Math.PI; arr.push(Math.sin(t) * 0.9, 0.436, Math.cos(t) * 0.9); }
const P = { count: 50, array: new Float32Array(arr), setXYZ(i, x, y, z) { this.array[i * 3] = x; this.array[i * 3 + 1] = y; this.array[i * 3 + 2] = z; } };
const mesh = { geometry: { attributes: { position: P } } };
S.shapeUnitMesh(mesh); const one = Array.from(P.array); mesh.geometry.userData._surf = null; S.shapeUnitMesh(mesh);
ok(one.every((v, i) => v === P.array[i]) && one.some((v, i) => Math.abs(v - arr[i]) > 0.005), '구 메쉬 변형은 여러 번 불러도 안 겹친다');
S.surface = false; S.shapeUnitMesh(mesh); ok(P.array.every((v, i) => Math.abs(v - arr[i]) < 1e-6), '끄면 구가 원래대로');
log(bad ? '실패 ' + bad : '모두 통과'); process.exit(bad ? 1 : 0);
