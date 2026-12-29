/* 360° 촬영 — 링은 한 바퀴 + 30°에서 꽉 차고, 끝낸 뒤 0° = 360°를 확인한다 (2026-12-29)
   05를 통째로 올려 [시작] → 방위 센서로 회전 → [끝내기]를 그대로 누른다(카메라·얼굴 인식만 가짜).
   실행: node test/ring390.test.js */
const fs = require('fs'), path = require('path'), vm = require('vm');
let pass = 0, fail = 0;
const t = (n, c, x) => { c ? (pass++, console.log('  ok   ' + n)) : (fail++, console.log('  FAIL ' + n + (x !== undefined ? ' — ' + JSON.stringify(x) : ''))); };
const wrap = d => ((d + 180) % 360 + 360) % 360 - 180;

/* dirn: 도는 방향 · scale: 센서가 실제보다 더/덜 도는 배율 · blind: 돌아온 정면에서 얼굴을 못 찾음 */
function rig({ dirn = 1, scale = 1, blind = false, over } = {}) {
  let clock = 1000, raf = null, truth = 0, n = 0; const on = {}, all = [], toasts = [], sets = [];
  const el = () => {
    const kids = {}, e = { style: { cssText: '' }, dataset: {}, children: [], textContent: '', innerHTML: '', width: 0, height: 0, h: {},
      appendChild(c) { this.children.push(c); this.firstChild = this.children[0]; c.parentNode = this; return c; }, removeChild(c) { c.parentNode = null; }, remove() {},
      addEventListener(k, f) { this.h[k] = f; }, removeEventListener() {}, setAttribute() {}, getAttribute() { return null; },
      querySelector(q) { return kids[q] || (kids[q] = el()); }, querySelectorAll() { return []; }, clientWidth: 360, clientHeight: 640, videoWidth: 640, videoHeight: 360, readyState: 4,
      getContext() { return { drawImage() {}, putImageData() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }), createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }; },
      toDataURL() { return 'data:' + (++n); }, play() { return Promise.resolve(); }, pause() {}, getBoundingClientRect: () => ({ width: 360, height: 640, left: 0, top: 0 }) };
    e.firstChild = el.deep ? null : (el.deep = 1, el()); el.deep = 0; all.push(e); return e;
  };
  const quiet = () => {};
  const ctx = { console: { log: quiet, warn: quiet, error: quiet }, Math, JSON, Promise, Object, Array, isFinite, parseInt, parseFloat, isNaN, Uint8ClampedArray, Uint8Array, Float32Array, Int16Array, Int32Array, Uint16Array, Float64Array, RegExp, Error, String, Number, Set, Map,
    Date: class extends Date { static now() { return clock; } }, performance: { now: () => clock },
    setTimeout: () => 0, clearTimeout: quiet, setInterval: () => 0, clearInterval: quiet, requestAnimationFrame: f => { raf = f; return 1; }, cancelAnimationFrame: () => { raf = null; },
    location: { search: '?pc360=0' }, navigator: { mediaDevices: { getUserMedia: () => new Promise(quiet), enumerateDevices: () => Promise.resolve([]) }, userAgent: 'test' }, localStorage: { getItem: () => null, setItem: quiet, removeItem: quiet },
    document: { body: el(), createElement: el, getElementById: () => null, querySelector: () => null, addEventListener: quiet, readyState: 'loading' },
    addEventListener: (k, f) => { on[k] = f; }, removeEventListener: quiet, showToast: m => toasts.push(m), state: {},
    detectPoseOnCanvas: () => { const y = -wrap(dirn * truth); return Math.abs(y) > 60 || (blind && truth > 200) ? null : { yawDeg: y, pitchDeg: 0 }; } };
  ctx.window = ctx; ctx.SHOT360 = Object.assign({ hd: false, burst: false, noise: false, shake: false, shutter: 0, mainLens: false }, over);
  vm.createContext(ctx);
  const src = fs.readFileSync(path.join(__dirname, '..', 'js', '05-capture-nav.js'), 'utf8');
  const a = src.indexOf('var SHOT360 = (function'), b = src.indexOf('\n})();', a);
  vm.runInContext(src.slice(a, b + 6), ctx, { filename: '05-SHOT360' });
  const Q = ctx.SHOT360; Q.applySet = s => { sets.push(s); return Promise.resolve(true); }; Q.saveSet = () => Promise.resolve();
  Q.open();
  const btn = l => all.filter(e => e.textContent === l && e.h.click)[0];
  const start = btn('시작');
  Q.cam.ok = true;
  const turn = to => { for (; truth <= to; truth += 0.5) { clock += 40; on.deviceorientation && on.deviceorientation({ alpha: ((-dirn * truth * scale) % 360 + 360) % 360, beta: 90, gamma: 0 }); const f = raf; raf = null; f && f(); } };
  start.h.click(); on.deviceorientation({ alpha: 0, beta: 90, gamma: 0 });
  const svg = () => all.map(e => e.innerHTML).filter(h => /<text x="50"/.test(h)).pop() || '';
  const says = () => all.map(e => e.textContent).filter(x => /다 찍었어요|한 바퀴 도세요|조금 더 도세요|너무 빨라요/.test(x)).pop() || '';
  const shown = re => toasts.concat(all.map(e => e.textContent)).some(x => re.test(x));
  return { turn, svg, says, shown, sets, press: () => start.h.click(), wait: ms => { clock += ms; }, flush: () => new Promise(r => setImmediate(r)) };
}
(async () => {
  for (const dirn of [1, -1]) {
    const r = rig({ dirn }), d = dirn > 0 ? '+방향' : '−방향';
    r.turn(330); t(d + ' 330°: 예전엔 다 찼던 자리 — 아직 안 참', !/다 찍었어요/.test(r.says()) && /16\/17/.test(r.svg()), [r.says(), r.svg().slice(-260)]);
    r.turn(360); t(d + ' 360°: 남은 각도 안내', /조금 더 도세요 — 남은 각도 30°/.test(r.says()), r.says());
    r.press(); t(d + ' 덜 찼을 때 [끝내기] 한 번 → 안 끝나고 안내', !r.sets.length && r.shown(/30° 남았어요/));
    r.turn(388); t(d + ' 388°: 아직', !/다 찍었어요/.test(r.says()), r.says());
    r.turn(391); t(d + ' 390°: 링이 꽉 참', /다 찍었어요/.test(r.says()) && /17\/17/.test(r.svg()) && !/stroke="#C98A4B" stroke-width="5"/.test(r.svg()), r.says());
    r.press(); await r.flush();
    const s = r.sets[0], c = s && s.close;
    t(d + ' 0° = 360° 일치', !!c && c.ok && Math.abs(c.diff) <= 2, c);
    t(d + ' 결과를 화면에 알림', r.shown(/0° = 360° 일치 확인/));
    t(d + ' 한 바퀴 맞춤이 돎 · 정면 1장', !!s.loop && s.frames.filter(f => f.front).length === 1);
    const s30 = s.frames.filter(f => !f.strip && Math.abs(Math.abs(f.deg) - 30) < 8);
    t(d + ' 겹친 구간이 앞에서 찍은 30° 칸을 안 덮음', s30.length === 2 && Math.abs(s30[0].time - s30[1].time) > 20000, s30.map(f => [f.deg, f.time]));
  }
  let r = rig({ scale: 1.1 }); r.turn(375); r.press(); await r.flush();
  t('센서가 36° 더 돈 촬영 → 어긋남으로 알림', r.sets[0] && !r.sets[0].close.ok && r.sets[0].close.why === 'diff' && Math.abs(r.sets[0].close.diff - 36) < 4, r.sets[0] && r.sets[0].close);
  r = rig({ blind: true }); r.turn(391); r.press(); await r.flush();
  t('돌아온 정면을 못 찾음 → 일치라고 하지 않음', r.sets[0].close.ok === false && r.sets[0].close.why === 'no-return', r.sets[0].close);
  r = rig(); r.turn(300); r.press(); r.wait(1000); r.press(); await r.flush();
  t('두 번 누르면 덜 찬 채로도 끝남', r.sets.length === 1 && !r.sets[0].close.ok);
  r = rig({ over: { overDeg: null } }); r.turn(330);
  t('overDeg=null → 예전 그대로(330°에 다 참)', /다 찍었어요/.test(r.says()) && /16\/16/.test(r.svg()), r.says());
  console.log('통과 ' + pass + ' / ' + (pass + fail)); process.exit(fail ? 1 : 0);
})();
