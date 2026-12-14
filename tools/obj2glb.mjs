// tools/obj2glb.mjs (2026-12-14 diet) — 앱 내장 OBJ(+MTL·텍스처)를 glb + Draco 압축으로
//
//   npm i -D obj2gltf @gltf-transform/core @gltf-transform/functions @gltf-transform/extensions draco3dgltf
//   node tools/obj2glb.mjs assets/body_male.obj assets/fitted/male/suit3.fitted.obj ...
//   (인자 없으면 아래 DEFAULT 목록)
//
// · 결과는 같은 폴더에 같은 이름 .glb (재질·map_Kd 텍스처는 glb 안에 들어감 = 파일 하나)
// · 원본 OBJ에 법선(vn)이 없으면 glb에서도 법선을 뺀다 — 앱(21-body-base smoothInflateGeometry)이
//   "법선이 없을 때만" 위치가 같은 정점끼리 부드러운 법선을 만들기 때문. obj2gltf가 만든 법선을 두면 모양이 달라짐.
// · Draco 양자화: 위치 16비트(정점 어긋남 최대 0.03mm — 사람 키 170cm 환산) · UV 12비트 · 법선 10비트
// · 앱 쪽 로더(21-body-base _loadMeshGroup)는 glb를 읽은 뒤 삼각형 목록(non-indexed)으로 펴서
//   OBJLoader와 같은 모양으로 넘긴다 — 구멍 메우기·뒤집힌 삼각형 고치기·법선 만들기가 그대로 돈다.
import fs from 'node:fs';
import path from 'node:path';
import obj2gltf from 'obj2gltf';
import { NodeIO } from '@gltf-transform/core';
import { KHRDracoMeshCompression } from '@gltf-transform/extensions';
import { draco, dedup, prune } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';

const DEFAULT = [
  'assets/body_male.obj', 'assets/body_female.obj',
  'assets/fitted/male/suit3.fitted.obj', 'assets/fitted/male/suit_dinner_jacket.fitted.obj',
  'assets/fitted/male/male_casualsuit01.fitted.obj',
  'assets/fitted/female/fem_suit2.fitted.obj', 'assets/fitted/female/female_elegantsuit01.fitted.obj',
  'assets/fitted/female/female_casualsuit01.fitted.obj',
];
const files = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT;

const io = new NodeIO()
  .registerExtensions([KHRDracoMeshCompression])
  .registerDependencies({ 'draco3d.encoder': await draco3d.createEncoderModule(), 'draco3d.decoder': await draco3d.createDecoderModule() });

let tin = 0, tout = 0;
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  const hasVN = /^vn\s/m.test(src);
  // 사각형·다각형은 OBJLoader와 똑같이 부채꼴(0,i,i+1)로 미리 나눠 넣는다 — obj2gltf는 2D로 투영해
  // 귀 자르기로 나누면서 꼬인 사각형을 버려(슈트 재킷 13328→13275) 앱의 OBJ 경로와 삼각형이 달라졌다.
  const tri = src.replace(/^f[ \t]+(.+)$/gm, (_, rest) => {
    const v = rest.trim().split(/\s+/);
    if (v.length <= 3) return 'f ' + v.join(' ');
    const o = []; for (let i = 1; i + 1 < v.length; i++) o.push('f ' + v[0] + ' ' + v[i] + ' ' + v[i + 1]);
    return o.join('\n');
  });
  const tmp = path.join(path.dirname(f), '.__tri_' + path.basename(f));
  fs.writeFileSync(tmp, tri);
  let glb;
  try { glb = await obj2gltf(tmp, { binary: true, unlit: false, checkTransparency: false, triangleWindingOrderSanitization: false }); }
  finally { fs.unlinkSync(tmp); }
  const doc = await io.readBinary(new Uint8Array(glb));
  if (!hasVN) for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    const n = p.getAttribute('NORMAL'); if (n) { p.setAttribute('NORMAL', null); n.dispose(); }
  }
  await doc.transform(dedup(), prune(), draco({ method: 'edgebreaker', quantizePosition: 16, quantizeTexcoord: 12, quantizeNormal: 10 }));
  const out = f.replace(/\.obj$/i, '.glb');
  const bytes = await io.writeBinary(doc);
  fs.writeFileSync(out, bytes);
  const a = fs.statSync(f).size; tin += a; tout += bytes.length;
  console.log(`${(a/1024).toFixed(0).padStart(5)}K → ${(bytes.length/1024).toFixed(0).padStart(4)}K  ${out}${hasVN ? '' : ' (법선 뺌)'}`);
}
console.log(`합계 ${(tin/1048576).toFixed(2)}MB(OBJ) → ${(tout/1048576).toFixed(2)}MB(glb, 텍스처 포함)`);
