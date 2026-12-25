/* 전체 가닥 저장(63) — 등록 → 보관 → (앱 다시 켬) → 다른 두상에 입히기를 실제 앱 코드로.
   실행: node test/shape-spec.test.js            합성 머리
         node test/shape-spec.test.js 파일.gydbg.gz …   실제 디버그 파일에 그려진 가닥 */
const { loadApp, evalIn } = require('./harness.js'), fs = require('fs'), zlib = require('zlib');
const L0 = console.log; console.log = console.warn = () => {};
let bad = 0; const ok = (c, m) => { L0((c ? '  ok   ' : '  FAIL ') + m); if (!c) bad++; };
const disk = new Map(), ls = new Map();
function boot() {
  const app = loadApp(), ctx = app.ctx, G = s => evalIn(ctx, s);
  Object.assign(ctx, { CompressionStream, DecompressionStream, Blob, Response });
  const S = G('SHAPE_SPEC'); S.db = { get: async k => disk.get(k), put: async (k, v) => { disk.set(k, v); }, del: async k => { disk.delete(k); } };
  ctx.localStorage.setItem = (k, v) => ls.set(k, v); ctx.localStorage.getItem = k => ls.has(k) ? ls.get(k) : null;
  ctx.MANNEQUIN = G('MANNEQUIN');   // node vm은 먼저 읽힌 02의 typeof MANNEQUIN을 계속 undefined로 봄(브라우저는 아님)
  G('BODY_OUT').on = false; return { ctx, G, S, st: G('state') };
}
let E0; const heads = c => { c.getScalpEllipsoid = () => ({ ...E0 }); c.getHeadEllipsoid = () => ({ a: E0.a * 1.12, b: E0.b * 1.12, c: E0.c * 1.12 }); };
const CY = .15, SEC = ['crown', 'front', 'temple', 'side', 'occipital', 'nape'];
function synth(curl) { const a = []; for (let i = 0; i < 6000; i++) { const y = 1 - 1.6 * (i + .5) / 6000, r = Math.sqrt(1 - y * y), t = i * 2.399963, f = i % 2 ? 1 : 1.4, p = []; for (let k = 0; k < 40; k++) p.push({ x: r * Math.cos(t) * .42 * f + curl * .05 * Math.cos(k * .8), y: CY + y * .56 * f - k * .03, z: r * Math.sin(t) * .5 * f + curl * .05 * Math.sin(k * .8) }); a.push({ pts: p, sec: SEC[i % 6], srcAngle: 'front', color: '#3a2a20' }); } return { E: { a: .42, b: .56, c: .5 }, yTop: .71, strands: a }; }
function dump(f) { const d = zlib.gunzipSync(fs.readFileSync(f)), n = d.readUInt32LE(7), h = JSON.parse(d.subarray(11, 11 + n)), b = 11 + n, g = k => { const p = h.parts.find(p => p.name === k), u = new Uint8Array(d.subarray(b + p.off, b + p.off + p.len)); return p.type === 'Int16Array' ? new Int16Array(u.buffer) : p.type === 'Uint16Array' ? new Uint16Array(u.buffer) : u; };
  const c = g('draw.cnt'), P = g('draw.pts'), s = g('draw.sec'); let o = 0; return { E: { a: h.env.a, b: h.env.b, c: h.env.c }, yTop: h.env.yTop, strands: Array.from(c, (m, i) => { const p = []; for (let k = 0; k < m; k++, o += 3) p.push({ x: P[o] / h.qs, y: P[o + 1] / h.qs, z: P[o + 2] / h.qs }); return { pts: p, sec: h.order[s[i]] || 'crown', srcAngle: 'front', color: '#222' }; }) }; }
const wait = async (f, ms = 20000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) return false; await new Promise(r => setTimeout(r, 10)); } return true; };
const mq = n => { const a = []; for (let i = 0; i < n; i++) { const y = 1 - 1.25 * (i + .5) / n, r = Math.sqrt(1 - y * y), t = i * 2.4; a.push({ mannequin: true, sec: SEC[i % 6], srcAngle: 'front', color: '#5a3a20', pts: [0, .1, .2].map(k => ({ x: r * Math.cos(t) * E0.a, y: CY + y * E0.b - k, z: r * Math.sin(t) * E0.c })) }); } return { strands: a, CY, yTop: CY + E0.b, viewCal: {}, mannequin: true }; };
(async () => {
  const files = process.argv.slice(2), cases = files.length ? files.map(f => [f.replace(/.*\//, ''), dump(f)]) : [['생머리', synth(0)], ['펌', synth(1)]];
  for (const [name, C] of cases) {
    L0('\n── ' + name); disk.clear(); ls.clear(); E0 = C.E;
    let A = boot(); heads(A.ctx); await new Promise(r => setTimeout(r, 600));
    A.G('MANNEQUIN').on = false; A.st.specAppliedId = null; A.st.hair3D = null; A.st.hair3Dneutral = { strands: C.strands, CY, yTop: C.yTop, viewCal: {} };
    const t0 = Date.now(), spec = A.G('buildSpecFromCurrent')('t'), n0 = C.strands.filter(s => s.pts.length >= 2).length;
    ok(spec.shape && spec.shape.n === n0, '가닥을 하나도 안 뺌 ' + (spec.shape && spec.shape.n) + ' / ' + n0 + ' · ' + (Date.now() - t0) + 'ms' + (A.S.stats.err || ''));
    const r = A.S.selfTest(C.strands); ok(r['차이 99%(cm)'] < .08 && r['차이 최대(cm)'] < .15, '되돌린 차이 ' + JSON.stringify(r));
    const id = 'custom-1'; A.G('STYLES').push({ id, specId: id, isCustom: true, name: 't', spec }); A.G('saveCustomStylesToStorage')();
    ok(await wait(() => disk.has(spec.shape.id)), '기기 보관 ' + Math.round((disk.get(spec.shape.id) || []).length / 1024) + 'KB · 스타일 표 ' + Math.round(ls.get('gyeol_customStyles').length / 1024) + 'KB');
    /* 앱을 다시 켠 뒤, 다른 손님 */
    E0 = { a: C.E.a * 1.08, b: C.E.b * .95, c: C.E.c * 1.05 }; const B = boot(); heads(B.ctx); await new Promise(r => setTimeout(r, 600)); B.G('loadCustomStylesFromStorage')();
    B.G('MANNEQUIN').on = true; B.st.hair3Dneutral = { strands: C.strands.slice(0, 50), CY, yTop: CY + E0.b, viewCal: {} }; B.ctx.buildMannequinHair3D = () => mq(3000); B.st.specAppliedId = null;
    const js = JSON.stringify(B.G('STYLES').find(s => s.id === id).spec);
    B.G('applyStyleSpecAndRender')(id); ok(await wait(() => B.st.specAppliedId === id), '다시 켠 뒤 보관함에서 꺼내 걸림' + (B.S.stats.err || ''));
    let out = B.G('computeAdjustedHair3DStrands')(); ok(out && out.length === n0, '그린 가닥 ' + (out && out.length) + ' / ' + n0 + (B.S.stats.err ? ' ⚠ ' + B.S.stats.err : ''));
    const ext = (l, E) => { const m = [0, 0, 0, 0]; l.forEach(s => s.pts.forEach(p => { m[0] = Math.max(m[0], Math.abs(p.x) / E.a); m[1] = Math.max(m[1], (p.y - CY) / E.b); m[2] = Math.min(m[2], (p.y - CY) / E.b); m[3] = Math.max(m[3], Math.abs(p.z) / E.c); })); return m; };
    const e1 = ext(C.strands, C.E), e2 = ext(out, E0); ok(e1.every((v, i) => Math.abs(v - e2[i]) < .02), '두상 기준 바깥 크기가 같음 ' + e1.map(v => v.toFixed(2)) + ' → ' + e2.map(v => v.toFixed(2)));
    const len = l => l.reduce((a, s) => { for (let i = 1; i < s.pts.length; i++) a += Math.hypot(s.pts[i].x - s.pts[i - 1].x, s.pts[i].y - s.pts[i - 1].y, s.pts[i].z - s.pts[i - 1].z); return a; }, 0), l1 = len(out);
    ok(JSON.stringify(B.G('STYLES').find(s => s.id === id).spec) === js, '걸고 난 뒤 저장된 스펙이 안 바뀜');
    SEC.forEach(k => { B.st.sections[k].length = 20; }); out = B.G('computeAdjustedHair3DStrands')(); ok(len(out) < l1 * .98, '길이 슬라이더가 먹음 ' + (len(out) / l1).toFixed(2) + '배');
    B.G('applyStyleSpecAndRender')(id); ok(B.st.specAppliedId === null && B.st.hair3Dneutral.strands.length === 3000, '해제하면 원래 마네킹');
    B.G('STYLES').splice(B.G('STYLES').findIndex(s => s.id === id), 1); B.G('saveCustomStylesToStorage')(); ok(await wait(() => !disk.size, 2000), '스타일을 지우면 가닥 데이터도 지움');
  }
  L0('\n' + (bad ? '실패 ' + bad : '모두 통과')); process.exit(bad ? 1 : 0);
})().catch(e => { L0('오류 ' + e.stack); process.exit(1); });
