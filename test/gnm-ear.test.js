/* 귀(66)가 양쪽 다 두상 면(65)에 붙는지 — node test/gnm-ear.test.js
   두상은 손님 사진(69)에 맞춰 좌우가 다르게 깎이므로, 귀 테두리를 그 쪽 두상 면과 직접 견줌. */
const { loadApp, evalIn } = require('./harness.js');
const log = console.log; console.log = () => {};
const { ctx } = loadApp();
class Attr { constructor(a, n) { this.array = a; this.itemSize = n; this.count = a.length / n; } getX(i) { return this.array[i * 3]; } getY(i) { return this.array[i * 3 + 1]; } getZ(i) { return this.array[i * 3 + 2]; } setXYZ(i, x, y, z) { this.array.set([x, y, z], i * 3); } }
class Geo { constructor() { this.attributes = {}; } setAttribute(k, v) { this.attributes[k] = v; } setIndex(i) { this.index = i; } computeVertexNormals() {} computeBoundingSphere() {} }
ctx.THREE = { BufferGeometry: Geo, BufferAttribute: Attr, DoubleSide: 2, Color: class { constructor() { this.r = this.g = this.b = 1; } }, Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; this.userData = {}; } } };
ctx.__E = { a: 0.46, b: 0.68, c: 0.56 }; ctx.__cut = [1, 1];
evalIn(ctx, `getScalpEllipsoid = getDisplaySkullEllipsoid = function(){ return __E; };
  getFaceMetrics = function(){ return { heightFactor: 1, widthFactor: 0.75 }; };
  GNM_SKULL.photo = false; HEAD_SHAPE.cur = {};
  HEAD_SHAPE.reach = function(x, y, z){ return (x > 0 ? __cut[0] : __cut[1]) / Math.sqrt(x*x/(__E.a*__E.a) + y*y/(__E.b*__E.b) + z*z/(__E.c*__E.c)); };`);
const EAR = evalIn(ctx, 'GNM_EAR'), SK = evalIn(ctx, 'GNM_SKULL'), HS = evalIn(ctx, 'HEAD_SHAPE'), E = ctx.__E;
console.log = log;
const rims = evalIn(ctx, 'GNM_EAR.rim'), cm = 0.70 / 11.19;
let bad = 0;
for (const cut of [[1.5, 1.5], [0.85, 1.5], [1.5, 0.85], [0.75, 0.95]]) {
  ctx.__cut = cut; HS.ver++;
  const T = SK.table(), meshes = [];
  const head = { position: { y: 0.15 }, geometry: { attributes: { position: new Attr(new Float32Array(3), 3) } }, material: { color: { r: 1, g: 1, b: 1 }, clone() { return {}; } } };
  EAR.addTo({ add(m) { meshes.push(m); } }, head, E);
  meshes.forEach((m, q) => {
    const side = q ? -1 : 1, P = m.geometry.attributes.position; let lo = 9, hi = -9;
    rims.forEach(i => {
      const x = P.getX(i), y = P.getY(i) - 0.15, z = P.getZ(i);
      const inside = v => Math.sqrt(v * v / E.a ** 2 + y * y / E.b ** 2 + z * z / E.c ** 2) < SK.kAt(side * v, y, z, T);
      let v = 0.8; while (v > 0 && !inside(v)) v -= 0.0005;          // 바깥에서 들어오며 처음 만나는 두상 면
      const d = (side * x - v) / cm; lo = Math.min(lo, d); hi = Math.max(hi, d);
    });
    const ok = hi < 0 && lo > -1.2; if (!ok) bad++;
    log((ok ? '  통과  ' : '  실패  ') + '깎임 ' + cut + (side > 0 ? ' · +x' : ' · -x') + ' 귀 테두리와 두상 면 사이 ' + lo.toFixed(2) + ' ~ ' + hi.toFixed(2) + 'cm (+ = 떠 있음)');
  });
}
/* 머리카락이 두상에 바짝(귀 뒤) · 귀 중간 · 귀 바깥에 있을 때 귀가 납작해지지 않는지 */
for (const [name, h, want] of [['두상에 바짝', 0.1, 1], ['귀 중간', 0.8, 1], ['귀 바깥', 4, 1]]) {
  const meshes = [], head = { position: { y: 0.15 }, geometry: { attributes: { position: new Attr(new Float32Array(3), 3) } }, material: { color: { r: 1, g: 1, b: 1 }, clone() { return {}; } } };
  ctx.__cut = [1.5, 1.5]; HS.ver++; EAR.addTo({ add(m) { meshes.push(m); } }, head, E);
  const a = []; for (let y = -0.5; y < 0.2; y += 0.004) for (let z = -0.4; z < 0.2; z += 0.004) { const q = 1 - y * y / E.b ** 2 - z * z / E.c ** 2; if (q > 0) a.push(-(E.a * Math.sqrt(q) + h * cm), y + 0.15, z); }
  console.log = () => {}; EAR.fit({ traverse(f) { f({ geometry: { attributes: { position: new Attr(new Float32Array(a), 3) } } }); } }); console.log = log;
  const L = EAR.stats.L, R = EAR.stats.R, ok = L.out >= 0.75 && L.out <= want && R.out === 1; if (!ok) bad++;
  log((ok ? '  통과  ' : '  실패  ') + '-x 머리카락 ' + name + ' → 나온 정도 -x ×' + L.out.toFixed(2) + ' · +x ×' + R.out.toFixed(2));
}
log(bad ? '실패 ' + bad : '모두 통과'); process.exit(bad ? 1 : 0);
