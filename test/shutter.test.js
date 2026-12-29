/* 360° 촬영 — 셔터를 요청한 뒤 실제 값을 확인하고 맞추는지 (2026-12-29)
   05의 셔터 부분을 그대로 떼어 가짜 카메라로 돌린다. 실행: node test/shutter.test.js */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const t = (n, c, x) => { c ? (pass++, console.log('  ok   ' + n)) : (fail++, console.log('  FAIL ' + n + ' — ' + JSON.stringify(x))); };
const src = fs.readFileSync(path.join(__dirname, '..', 'js', '05-capture-nav.js'), 'utf8');
const a = src.indexOf('  var shut = null, shutCv = null;'), b = src.indexOf('  function stopCam()', a);
if (a < 0 || b < 0) throw new Error('셔터 부분을 못 찾음');

/* real(요청 노출) → 실제 노출 · lag: 늦게 반영(ms) · scene: 장면 밝기(노출 250 × ISO 55에서 밝기 110이 1) */
async function rig(o = {}) {
  const S = { clock: 0, scene: 1, reqs: [], timers: [] };
  let cur = { exposureMode: 'continuous', exposureTime: 250, iso: 55 }, pend = null;
  const now = () => { if (pend && S.clock >= pend.at) { cur = pend.v; pend = null; } return cur; };
  const tr = { label: 'cam', getCapabilities: () => ({ exposureMode: ['continuous', 'manual'], exposureTime: { min: 1, max: 3000, step: .1 }, iso: { min: 50, max: 3200, step: 1 } }),
    getSettings: () => { const c = Object.assign({}, now()); if (o.hide && S.reqs.length) { delete c.exposureTime; delete c.iso; } return c; },
    applyConstraints: c => { const r = c.advanced[0]; S.reqs.push(r);
      if (o.reject && r.exposureMode === 'manual') return Promise.reject({ name: 'OverconstrainedError' });
      pend = { at: S.clock + (o.lag || 0), v: r.exposureMode === 'manual' ? { exposureMode: o.noManual ? 'continuous' : 'manual', exposureTime: (o.real || (e => e))(r.exposureTime), iso: r.iso } : { exposureMode: 'continuous', exposureTime: 250, iso: 55 } };
      return Promise.resolve(); } };
  const luma = () => { const c = now(); return Math.min(255, 110 * Math.pow(S.scene * c.exposureTime * c.iso / 13750, 1 / 2.2)); };
  const ctx = { Math, Object, Promise, Date: { now: () => S.clock }, console: { log() {}, warn() {} }, TAG: '', running: false,
    Q: { shutter: 120, shutterSlow: 60, shutterIso: 800, shutterTol: 0.15, cam: {} }, vid: { videoWidth: 3840, videoHeight: 2160, readyState: 4 },
    navigator: { mediaDevices: { enumerateDevices: () => Promise.resolve([]) } },
    document: { createElement: () => ({ getContext: () => ({ drawImage() {}, getImageData: () => ({ data: new Array(2304).fill(luma()) }) }) }) },
    setTimeout: (f, ms) => { const x = { f, at: S.clock + ms }; S.timers.push(x); return x; }, clearTimeout: x => { S.timers = S.timers.filter(y => y !== x); } };
  vm.createContext(ctx); vm.runInContext(src.slice(a, b), ctx);
  S.run = async ms => { const end = S.clock + ms; for (;;) { await new Promise(r => setImmediate(r)); S.timers.sort((p, q) => p.at - q.at); const x = S.timers[0]; if (!x || x.at > end) break; S.timers.shift(); S.clock = x.at; x.f(); } S.clock = end; };
  S.drop = () => { cur = { exposureMode: 'continuous', exposureTime: 250, iso: 55 }; pend = null; };
  S.out = () => ctx.Q.cam.shutter; S.text = () => ctx.shutText(); S.luma = luma; S.cur = now;
  ctx.shutOpen({ getVideoTracks: () => [tr] }); await S.run(6000); return S;
}
(async () => {
  let r = await rig({ lag: 600 }), o = r.out();
  t('제대로 바뀌는 기기(0.6초 늦게 반영): 실제 1/120 확인', o.state === 'manual' && o.checked && Math.abs(o.exposure - 83.3) < 1 && o.redo === 0 && /^실제 1\/120초/.test(r.text()), [o, r.text()]);
  t('  밝기 유지', Math.abs(r.luma() - 110) < 17, r.luma());
  r.drop(); await r.run(3000); o = r.out();
  t('도중에 풀리면 다시 1/120으로', r.cur().exposureMode === 'manual' && Math.abs(r.cur().exposureTime - 83.3) < 1, [r.cur(), o]);
  for (let k = 0; k < 6; k++) { r.drop(); await r.run(3000); }
  t('자꾸 풀리면 자동', /^auto:셔터가 자꾸 풀림/.test(r.out().state), r.out().state);

  r = await rig({ real: () => 125 }); o = r.out();
  t('1/80로 잡히는 기기: 실제 값 기록 + ISO를 맞춤', o.state === 'manual' && o.exposure === 125 && Math.abs(o.iso - 110) < 3 && o.asked.exposure === 83.3 && Math.abs(r.luma() - 110) < 5, [o, r.luma()]);
  const n = r.reqs.length; await r.run(20000); t('  맞춘 뒤엔 되풀이 요청 없음', r.reqs.length === n, [n, r.reqs.length]);
  r = await rig({ real: () => 40 }); o = r.out();
  t('1/250로 잡히는 기기: ISO를 올려 밝기 유지', o.exposure === 40 && Math.abs(r.luma() - 110) < 5, [o, r.luma()]);

  r = await rig({ real: () => 250 }); o = r.out();
  t('받은 척하고 1/40 그대로인 기기: 세 번 해 보고 자동', o.state === 'auto:셔터가 안 바뀜, 실제 1/40초' && r.reqs.length === 4 && r.cur().exposureMode === 'continuous', [o, r.reqs]);
  r = await rig({ noManual: true }); t('수동을 안 받는 기기: 자동', /수동 노출을 안 받음/.test(r.out().state), r.out());
  r = await rig({ reject: true }); t('거절하는 기기: 자동', /거절됨/.test(r.out().state), r.out());
  r = await rig({ hide: true }); t('값을 안 알려 주는 기기: 확인 안 됨으로 표시', r.out().checked === false && /요청 .*확인 안 됨/.test(r.text()), [r.out(), r.text()]);

  r = await rig(); r.scene = .06; await r.run(20000); o = r.out();
  t('조금 어두워짐: 1/60까지 늦추는 건 정상으로 봄', o.state === 'manual' && o.checked && o.exposure > 84 && o.exposure <= 167, o);
  r.scene = .01; await r.run(20000); t('아주 어두움: 자동', /너무 어두움/.test(r.out().state), r.out().state);
  console.log(`\n${pass} 통과 · ${fail} 실패`); process.exit(fail ? 1 : 0);
})();
