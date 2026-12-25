// trace-refs.mjs (2026-12-13 diet) — 배포 레포에서 앱이 "실제로 부르는" 로컬 파일만 골라냄
//
//   시작점(index.html)에서 출발해 아래를 따라가며 모음:
//     · HTML  : src= / href= (외부 주소·#·data: 제외)
//     · JS    : 문자열 안의 상대 경로('./assets/x.obj', 'js/49-onboarding.js', 'assets/pins/a.png' …)
//     · CSS   : url(...)  · @import
//     · OBJ   : mtllib     · MTL : map_Kd/map_Bump/bump/norm/... 텍스처
//   KEEP(아래)에 적은 경로는 참조가 안 보여도 늘 넣음 — 문자열을 조립해서 부르는 파일용 안전판
//
//   사용:  node scripts/trace-refs.mjs <배포 레포 경로> [--report]
//          → 넣을 파일 목록, 빠지는 파일(크기순), 참조는 있는데 파일이 없는 경로를 출력
//   prepare-www.mjs 가 traceRefs() 를 불러서 www/ 에 이 목록만 복사함
import fs from 'node:fs';
import path from 'node:path';

// 참조가 코드에 문자열로 안 보이는 파일 — 필요하면 여기에 추가(폴더는 끝에 / )
export const KEEP = [
  'index.html',
  'styles.css',
  'privacy_app.html',
  'licenses/GNM-LICENSE.txt',   // (2026-12-25) GNM 통계표(65·66) — Apache 2.0 고지
];

// 배포본에 절대 넣지 않는 것(참조가 보여도) — 개발·실험 페이지
export const DROP = [
  /^bodylab\.html$/,
  /^tools\//,
  /^test\//,
  /\.src\.js$/,
  /\.wasm-src\.js$/,
  /\.(md|mp4)$/i,
];

const EXT = 'png|jpe?g|webp|gif|svg|ico|json|obj|mtl|wasm|tflite|task|bin|glb|gltf|usdz|mp3|wav|woff2?|ttf|css|m?js|html';
const RE_JS_STR = new RegExp(`['"\`]((?:\\.{1,2}/)?[A-Za-z0-9_\\-./]+\\.(?:${EXT}))(?:[?#][^'"\`]*)?['"\`]`, 'g');
const RE_HTML_ATTR = /\b(?:src|href|poster|data-src)\s*=\s*["']([^"'#]+)["']/gi;
const RE_CSS_URL = /url\(\s*["']?([^"')]+)["']?\s*\)|@import\s+["']([^"']+)["']/gi;
const RE_OBJ_MTL = /^mtllib[ \t]+(.+?)[ \t]*$/gm;
const RE_MTL_TEX = /^\s*(?:map_\w+|bump|norm|disp|decal|refl)\b(?:[ \t]+-\S+(?:[ \t]+[\d.\-]+)*)*[ \t]+(.+?)[ \t]*$/gim;

const isExternal = (u) => /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(u);
const clean = (u) => u.split(/[?#]/)[0].trim();

export function traceRefs(srcDir, entries = ['index.html']) {
  const root = path.resolve(srcDir);
  const found = new Set();
  const missing = new Map(); // 경로 → 처음 부른 파일
  const queue = [];

  const add = (rel, from) => {
    if (!rel) return;
    rel = path.posix.normalize(rel.replace(/\\/g, '/')).replace(/^(\.\/)+/, '').replace(/^\/+/, '');
    if (!rel || rel.startsWith('..')) return;
    if (DROP.some((re) => re.test(rel))) return;
    const abs = path.join(root, rel);
    let st; try { st = fs.statSync(abs); } catch { if (!missing.has(rel)) missing.set(rel, from); return; }
    if (st.isDirectory()) { for (const f of fs.readdirSync(abs)) add(rel + '/' + f, from); return; }
    if (found.has(rel)) return;
    found.add(rel); queue.push(rel);
  };
  // 파일 기준 상대 경로와 앱 루트 기준 경로를 둘 다 시도(앱 JS는 페이지 기준으로 부름)
  const addRef = (raw, fromRel) => {
    if (!raw || isExternal(raw)) return;
    const u = clean(raw);
    if (!u) return;
    const fromDir = path.posix.dirname(fromRel);
    const viaFile = path.posix.join(fromDir, u);
    if (fromDir !== '.' && fs.existsSync(path.join(root, viaFile))) return add(viaFile, fromRel);
    add(u, fromRel);
  };

  for (const k of [...entries, ...KEEP]) add(k, '(KEEP)');

  while (queue.length) {
    const rel = queue.shift();
    const ext = path.extname(rel).toLowerCase();
    if (!['.html', '.js', '.mjs', '.css', '.obj', '.mtl'].includes(ext)) continue;
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    if (ext === '.html') {
      for (const m of text.matchAll(RE_HTML_ATTR)) addRef(m[1], rel);
      for (const m of text.matchAll(RE_JS_STR)) addRef(m[1], rel);    // 인라인 스크립트
      for (const m of text.matchAll(RE_CSS_URL)) addRef(m[1] || m[2], rel);
    } else if (ext === '.js' || ext === '.mjs') {
      for (const m of text.matchAll(RE_JS_STR)) addRef(m[1], rel);
    } else if (ext === '.css') {
      for (const m of text.matchAll(RE_CSS_URL)) addRef(m[1] || m[2], rel);
    } else if (ext === '.obj') {
      for (const m of text.matchAll(RE_OBJ_MTL)) addRef(m[1], rel);
    } else if (ext === '.mtl') {
      for (const m of text.matchAll(RE_MTL_TEX)) addRef(m[1], rel);
    }
  }

  // 배포 레포의 전체 파일과 비교 → 빠지는 파일
  const all = [];
  (function walk(d, pre) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === '.github' || e.name === 'node_modules') continue;
      const rel = pre ? pre + '/' + e.name : e.name;
      if (e.isDirectory()) walk(path.join(d, e.name), rel); else all.push(rel);
    }
  })(root, '');
  const size = (r) => fs.statSync(path.join(root, r)).size;
  const excluded = all.filter((r) => !found.has(r)).map((r) => [r, size(r)]).sort((a, b) => b[1] - a[1]);
  const kept = [...found].sort();
  return {
    kept,
    keptBytes: kept.reduce((s, r) => s + size(r), 0),
    excluded,
    excludedBytes: excluded.reduce((s, [, b]) => s + b, 0),
    missing: [...missing.entries()].filter(([r]) => !/^vendor\//.test(r)), // vendor/ 는 prepare-www 가 만듦
  };
}

const MB = (b) => (b / 1048576).toFixed(1) + 'MB';

if (import.meta.url === `file://${process.argv[1]}`) {
  const src = process.argv[2] || '../haircut-helper-app';
  const r = traceRefs(src);
  console.log(`넣음 ${r.kept.length}개 ${MB(r.keptBytes)}  ·  뺌 ${r.excluded.length}개 ${MB(r.excludedBytes)}`);
  if (process.argv.includes('--report')) {
    console.log('\n[넣는 파일]'); for (const k of r.kept) console.log('  ' + k);
    console.log('\n[빠지는 파일 — 큰 순서]'); for (const [k, b] of r.excluded) console.log(`  ${MB(b).padStart(7)}  ${k}`);
  }
  if (r.missing.length) {
    console.log('\n[참조는 있는데 파일이 없음 — 확인 필요]');
    for (const [k, from] of r.missing) console.log(`  ${k}   ← ${from}`);
  }
}
