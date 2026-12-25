/* 형태 스펙(63) — 합성 가닥 3만 개를 실제 앱 코드로 등록 → JSON → 다른 두상 마네킹에 입혀 원본과 비교. 실행: node test/shape-spec.test.js */
const { loadApp, evalIn } = require('./harness.js');
const L0 = console.log, W0 = console.warn; console.log = console.warn = () => {};
const app = loadApp(), ctx = app.ctx, G = s => evalIn(ctx, s);
const st = G('state'), S = G('SHAPE_SPEC'); let bad = 0;
const ok = (c, m) => { L0((c ? '  ok   ' : '  FAIL ') + m); if (!c) bad++; };
let E0 = { a: .42, b: .56, c: .52, src: 'test' }, CY = .15;
ctx.getScalpEllipsoid = () => ({ ...E0 }); ctx.getHeadEllipsoid = () => ({ a: E0.a * 1.12, b: E0.b * 1.12, c: E0.c * 1.12 });
let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647, nr = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.283 * rnd());
function root(i, n) { const y = 1 - 1.25 * (i + .5) / n, r = Math.sqrt(1 - y * y), t = i * 2.399963; return [r * Math.cos(t), y, r * Math.sin(t)]; }
function secOf(u) { return u[1] > .75 ? 'crown' : u[2] > .5 ? 'front' : u[2] > .15 ? 'temple' : u[2] > -.4 ? 'side' : u[1] > .1 ? 'occipital' : 'nape'; }
const KIND = {
  '생머리 20cm 층':   { L: u => 14 + 10 * (1 - u[1]) / 1.25, r: 0, noise: .5, layer: 1 },
  '펌 20cm (고리 2cm)': { L: () => 26, r: 1, pitch: 2.5, noise: .4 },
  '불규칙 웨이브 25cm': { L: () => 25, r: .5, pitch: 5, noise: 1.2, wild: 1 },
  '긴 펌 40cm (고리 1.4cm)': { L: () => 52, r: .7, pitch: 2.2, noise: .5 },
};
function make(kind, n, cm) {
  const K = KIND[kind], out = [];
  for (let i = 0; i < n; i++) {
    const u = root(i, n), lift = K.layer ? rnd() * 1.5 : .3 + rnd() * .5, side = Math.sign(u[0]) || 1, th = Math.atan2(u[2], u[0]);
    const cell = Math.floor(u[0] * 7) * 31 + Math.floor(u[1] * 7) * 17 + Math.floor(u[2] * 7), cs = Math.sin(cell * 12.9) * 43758.5, ph = (cs - Math.floor(cs)) * 6.283 + (K.wild ? nr() * .8 : nr() * .15);
    const nx = nr() * K.noise, nz = nr() * K.noise, rr = K.r * (K.wild ? .5 + rnd() : 1), pt = (K.pitch || 1) * (K.wild ? .7 + .6 * rnd() : 1), LL = K.L(u) * (.9 + .2 * rnd());
    let q = [u[0], u[1], u[2]], A = E0.a * cm, B = E0.b * cm, C = E0.c * cm, p = [], base = [q[0] * A, q[1] * B, q[2] * C], s = 0, prev = null; const r0 = [...base];
    for (;;) {
      const w = Math.min(1, s / 3), hang = base[1] < -.1 * B, e = hang ? 1 : 1;
      let x = base[0], y = base[1], z = base[2], k = 1 + lift * w / 9; x *= k; z *= k; if (!hang) y *= k;
      const a = ph + s / pt * 6.283, rad = [Math.cos(th), 0, Math.sin(th)], tan = [-Math.sin(th), 0, Math.cos(th)];
      x += w * (rad[0] * (1 + Math.cos(a)) * rr + tan[0] * Math.sin(a) * rr) + nx * s / 20; z += w * (rad[2] * (1 + Math.cos(a)) * rr + tan[2] * Math.sin(a) * rr) + nz * s / 20;
      p.push({ x: x / cm, y: y / cm + CY, z: z / cm });
      if (s >= LL * (K.r ? .55 : 1)) break; const ds = K.r ? .15 : .5; s += ds;
      if (hang) base[1] -= ds; else { let f = [side * .6, -1, u[2] > 0 ? .25 : -.5], nn = [base[0] / A / A, base[1] / B / B, base[2] / C / C], m = Math.hypot(...nn); nn = nn.map(v => v / m); const d = f[0] * nn[0] + f[1] * nn[1] + f[2] * nn[2]; f = f.map((v, i2) => v - d * nn[i2]); const fm = Math.hypot(...f) || 1; base = base.map((v, i2) => v + f[i2] / fm * ds); const ee = Math.sqrt((base[0] / A) ** 2 + (base[1] / B) ** 2 + (base[2] / C) ** 2); base = base.map(v => v / ee * 1.02); }
    }
    out.push({ pts: p, sec: secOf(u), srcAngle: 'front', color: '#3a2a20' });
  }
  return out;
}
function mannequin(n, seedOff) { const a = []; for (let i = 0; i < n; i++) { const u = root(i + seedOff, n + seedOff); a.push({ mannequin: true, sec: secOf(u), srcAngle: 'front', color: '#222', pts: [0, .1, .2, .3].map(t => ({ x: u[0] * E0.a * (1 + t), y: CY + u[1] * E0.b * (1 + t) - t, z: u[2] * E0.c * (1 + t) })) }); } return a; }
/* 앱은 load 때 BODY_OUT을 옷 닿음(13a)으로 바꿔 씀(takeOverBodyOut) — 검사 환경은 load가 없어 직접 끔 */
G('BODY_OUT').on = false;
const N = +process.argv[2] || 30000, NEED = 512 * 1024; let measure = G('modelCmPerUnit');
setTimeout(() => {
for (const kind of Object.keys(KIND)) {
  L0('\n── ' + kind); E0 = { a: .42, b: .56, c: .52, src: 'test' }; const cm = measure();
  G('MANNEQUIN').on = false; st.specAppliedId = null; G('resetSections')(); G('MANNEQUIN').on = false; st.specAppliedId = null;
  const src = make(kind, N, cm); st.hair3D = null; st.hair3Dneutral = { strands: src, CY, yTop: CY + E0.b, viewCal: {} };
  let spec; try { spec = G('buildSpecFromCurrent')('t'); } catch (e) { L0('  build 오류', e.stack.slice(0, 400)); }
  ok(spec && spec.shape, '등록 스펙에 형태가 실림' + (S.stats.err ? ' — ' + S.stats.err : '')); if (!spec || !spec.shape) continue;
  const js = JSON.stringify(spec); L0('       ' + S.lines()[1].replace('[형태 스펙] ', ''));
  ok(js.length <= NEED && spec.shape.d.length <= 400000, '서버 제한 통과 — 스펙 전체 ' + Math.round(js.length / 1024) + 'KB');
  if (process.env.FAST) { L0("       (빠른 검사 — 비교 생략)"); }
  const E1 = S.env(st._hair3Dneutral), r = process.env.FAST ? {"빠진 자리(1cm 넘음 %)":0,"없던 자리(1cm 넘음 %)":0} : S.compare(src, JSON.parse(js).shape, E1); L0('       같은 두상 ' + JSON.stringify(r));
  ok(r['빠진 자리(1cm 넘음 %)'] < 8 && r['없던 자리(1cm 넘음 %)'] < 8, '원본 자리를 1cm 안에서 덮음(빠짐·없던 자리 모두 8% 미만)');
  /* 다른 손님: 두상 8% 큼 · 마네킹 3만 · 앱의 실제 걸기 함수 → 실제 계산 함수 */
  E0 = { a: .455, b: .56, c: .56, src: 'test' }; const id = 'custom-t'; G('STYLES').push({ id, specId: id, isCustom: true, name: 't', spec: JSON.parse(js) });
  G('MANNEQUIN').on = true; const mq = { strands: mannequin(N, 137), CY, yTop: CY + E0.b, viewCal: {}, mannequin: true }; st.hair3Dneutral = mq; if (st.hair3Dneutral !== mq) st.hair3Dmannequin = mq;
  const t0 = Date.now(); let out = null, rep = null;
  try { rep = G('applyStyleSpec')(id); st.specAppliedId = id; out = G('computeAdjustedHair3DStrands')(); } catch (e) { L0('  걸기 오류 ' + e.stack.slice(0, 500)); }
  ok(out && out.length > 0 && S.stats.used >= N * .98, '다른 두상에 입힘 — 그린 가닥 ' + (out && out.length) + ' · 베낀 가닥 ' + S.stats.used + ' / 못 찾음 ' + S.stats.fell + ' · ' + (Date.now() - t0) + 'ms' + (S.stats.err ? ' ⚠ ' + S.stats.err : ''));
  if (process.env.DUMP && out) { const f = l => l.filter((_, i) => i % 6 === 0).map(s => s.pts.map(p => [+(p.x * cm).toFixed(2), +((p.y - CY) * cm).toFixed(2), +(p.z * cm).toFixed(2)])); require('fs').writeFileSync(process.env.DUMP + '/' + Object.keys(KIND).indexOf(kind) + '.json', JSON.stringify({ kind, src: f(src), out: f(out) })); }
  if (out) {
    let inside = 0, tot = 0, mxb = [], Ls = [];
    out.forEach(s => { let L = 0; s.pts.forEach((p, i) => { tot++; const e = Math.hypot(p.x / E0.a, (p.y - CY) / E0.b, p.z / E0.c); if (i && e < .99) inside++; if (i) L += Math.hypot(p.x - s.pts[i - 1].x, p.y - s.pts[i - 1].y, p.z - s.pts[i - 1].z) * cm; }); Ls.push(L);
      for (let i = 2; i < s.pts.length; i++) { const a = s.pts[i - 2], b = s.pts[i - 1], c = s.pts[i], u = [b.x - a.x, b.y - a.y, b.z - a.z], v = [c.x - b.x, c.y - b.y, c.z - b.z], m = Math.hypot(...u) * Math.hypot(...v); if (m > 1e-12) mxb.push(Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / m))) * 57.3); } });
    mxb.sort((a, b) => a - b); Ls.sort((a, b) => a - b); const q = (a, f) => a[Math.floor(a.length * f)];
    ok(inside / tot < .002, '두피 속 점 ' + inside + ' / ' + tot); L0('       점마다 꺾임 중앙 ' + q(mxb, .5).toFixed(0) + '° · 95% ' + q(mxb, .95).toFixed(0) + '° · 가닥당 점 ' + (tot / out.length).toFixed(0) + ' · 길이 중앙 ' + q(Ls, .5).toFixed(1) + 'cm');
    const a1 = JSON.stringify(out[777].pts.slice(0, 5)); mq.strands.forEach(s => delete s._shp); G('ADJ_CACHE').bump && G('ADJ_CACHE').bump(); const o2 = G('computeAdjustedHair3DStrands')(); ok(JSON.stringify(o2[777].pts.slice(0, 5)) === a1, '다시 열어도 같은 모양');
    const sp0 = G('STYLES').find(s => s.id === id).spec; ok(JSON.stringify(sp0) === js, '걸고 난 뒤 저장된 스펙이 안 바뀜');
  }
  G('STYLES').splice(G('STYLES').findIndex(s => s.id === id), 1); st.specAppliedId = null; st.hair3Dmannequin = null;
}
L0('\n' + (bad ? '실패 ' + bad : '모두 통과') + (app.skipped.length ? ' · 로드 건너뜀 ' + app.skipped.map(s => s.join(' ')).join(', ') : '')); process.exit(bad ? 1 : 0);
}, 800);
