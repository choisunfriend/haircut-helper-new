/* ==========================================================================
 * 29-hairpin-3d.js — 3D 결과 화면 전용 헤어핀 착용
 *
 * · 기본은 "없음" → 스타일 완성본 그대로. 핀을 고르면 그때만 머리 위에 얹습니다.
 * · 3D 결과 화면(STEP 5/5)에서만 나옵니다. 조정·결과 2D 화면은 건드리지 않습니다.
 * · 핀 = 상품 사진에서 배경을 지운 PNG를 얇은 판에 입혀 머리 표면 곡률대로 휘어 붙임.
 * · 위치: 처음엔 귀 위 옆머리(착용샷처럼). 핀을 잡고 끌면 옮겨짐. 크기는 실제 길이(cm) → 모델 단위로 환산.
 *
 * 새 핀 추가: HAIRPIN_CATALOG 에 { id, name, img, lengthCm } 한 줄 + assets/pins/에 배경 없는 PNG
 * ======================================================================== */
(function () {
  'use strict';
  var G = window;
  if (typeof THREE === 'undefined') return;

  var CATALOG = G.HAIRPIN_CATALOG = [
    { id: 'none', name: 'None' },
    { id: 'pearl', name: 'Pearl', img: 'assets/pins/pearl.png', lengthCm: 7.0 },
    { id: 'butterfly', name: 'Butterfly', img: 'assets/pins/butterfly.png', lengthCm: 6.0 }
  ];
  var HP = G.HAIRPIN = {
    id: 'none',
    side: 1,          // +1 = 화면 오른쪽(착용자 왼쪽), -1 = 반대쪽
    up: 0.38,         // 귀 위 높이 (옆 방향 대비 위쪽 성분)
    fwd: 0.15,        // 약간 앞쪽
    tilt: 0.35,       // 핀 기울기(앞쪽이 올라가게)
    liftCm: 0.15,     // 머리 표면에서 띄우는 높이(파묻힘 방지)
    size: 1,          // (2027-01-01) 1 = 실제 길이(cm) 그대로. 11-24에는 작아 보여 1.6이었음
    drag: true,       // (2027-01-01) 핀을 잡고 끌면 머리 표면을 따라 움직임. 끄기 HAIRPIN.drag=false
    grabPx: 22,       // 핀에서 이만큼 떨어져 눌러도 잡힘(손가락용 · 마우스는 절반)
    minY: -0.45,      // 이보다 아래(목)로는 안 내려감
    dir: null,        // 핀 자리 — 머리 중심에서 본 방향. null = 기본 자리(위 side·up·fwd)
    along: null       // 핀 길이 방향
  };

  var texCache = {};
  function loadTex(url, cb) {
    if (texCache[url]) return cb(texCache[url]);
    new THREE.TextureLoader().load(url, function (t) {
      t.anisotropy = 4;
      texCache[url] = t; cb(t);
    }, undefined, function () { console.warn('[헤어핀] 이미지 로드 실패', url); cb(null); });
  }

  function v3(x, y, z) { return new THREE.Vector3(x, y, z); }
  function m3() { return typeof model3D !== 'undefined' && model3D && model3D.headGroup ? model3D : null; }
  function dirty() { try { GPU_DIET.markDirty(); } catch (e) {} }   // 18 GPU 다이어트가 "안 바뀜"으로 보고 건너뛰지 않게

  function headCenter(pos) {
    var M = state.hair3Dneutral, cy = M && isFinite(M.CY) ? M.CY : 0, zs = [];
    var E = null; try { E = getHeadEllipsoid(); } catch (e) {}
    var b = E ? E.b : 1;
    for (var i = 0; i < pos.count; i += 7) if (pos.getY(i) > cy + 0.5 * b) zs.push(pos.getZ(i));
    zs.sort(function (a, c) { return a - c; });
    return v3(0, cy, zs.length ? zs[zs.length >> 1] : 0);
  }

  /* ── 머리 겉면 표: 중심에서 본 방향 → 겉면까지 거리 ─────────────────────
   * 헤어 가닥과 살(두상·얼굴) 중 더 바깥쪽. 끄는 동안 수십만 점을 매번 훑지 않으려고 한 번만 만들어 둠.
   * 칸은 위도 5°, 경도는 정수리로 갈수록 적게 나눔(칸 넓이가 비슷하게). */
  var ROWS = 36, NC = [], OFF = [], CELLS = 0;
  for (var ri = 0; ri < ROWS; ri++) { NC[ri] = Math.max(4, Math.round(72 * Math.sin((ri + 0.5) * Math.PI / ROWS))); OFF[ri] = CELLS; CELLS += NC[ri]; }
  function cellOf(x, y, z, L) {
    var r = Math.min(ROWS - 1, Math.floor(Math.acos(Math.max(-1, Math.min(1, y / L))) / Math.PI * ROWS));
    return OFF[r] + Math.min(NC[r] - 1, Math.floor((Math.atan2(z, x) / (2 * Math.PI) + 0.5) * NC[r]));
  }
  function cellDir(r, c) {
    var th = (r + 0.5) * Math.PI / ROWS, ph = ((c + 0.5) / NC[r] - 0.5) * 2 * Math.PI;
    return v3(Math.sin(th) * Math.cos(ph), Math.cos(th), Math.sin(th) * Math.sin(ph));
  }
  function rowAt(T, r, ph) {
    r = Math.max(0, Math.min(ROWS - 1, r));
    var n = NC[r], f = (ph / (2 * Math.PI) + 0.5) * n - 0.5, c = Math.floor(f), k = f - c;
    return T[OFF[r] + (c + n) % n] * (1 - k) + T[OFF[r] + (c + 1) % n] * k;
  }
  function radiusAt(S, d) {                    // d = 길이 1
    var f = Math.acos(Math.max(-1, Math.min(1, d.y))) / Math.PI * ROWS - 0.5, r = Math.floor(f), k = f - r, ph = Math.atan2(d.z, d.x);
    return rowAt(S.T, r, ph) * (1 - k) + rowAt(S.T, r + 1, ph) * k;
  }
  var surf = null;
  function getSurface(hair) {
    var pos = hair.geometry.attributes.position, key = hair.geometry.uuid + ':' + pos.version + ':' + pos.count;
    if (surf && surf.key === key) return surf;
    var C = headCenter(pos), E = null; try { E = getHeadEllipsoid(); } catch (e) {}
    var b = E ? E.b : 1, far = 2.2 * b, bins = [], skinT = new Float32Array(CELLS), i, x, y, z, L;
    for (i = 0; i < CELLS; i++) bins.push([]);
    for (i = 0; i < pos.count; i += 2) {
      x = pos.getX(i) - C.x; y = pos.getY(i) - C.y; z = pos.getZ(i) - C.z; L = Math.sqrt(x * x + y * y + z * z);
      if (L > 1e-6 && L < far) bins[cellOf(x, y, z, L)].push(L);
    }
    hair.updateWorldMatrix(true, false);
    var inv = hair.matrixWorld.clone().invert(), q = v3(0, 0, 0), M = new THREE.Matrix4();
    (function walk(o) {
      if (!o.visible || o.name === 'hairpin' || o === hair) return;
      if (o.isMesh && o.geometry && o.geometry.attributes.position) {
        o.updateWorldMatrix(true, false); M.multiplyMatrices(inv, o.matrixWorld);
        var P = o.geometry.attributes.position;
        for (var j = 0; j < P.count; j++) {
          q.fromBufferAttribute(P, j).applyMatrix4(M).sub(C); var l = q.length();
          if (l > 1e-6 && l < 1.5 * b && q.y > -1.05 * b) { var k = cellOf(q.x, q.y, q.z, l); if (l > skinT[k]) skinT[k] = l; }
        }
      }
      o.children.forEach(walk);
    })(m3().headGroup);
    var T = new Float32Array(CELLS);
    for (i = 0; i < CELLS; i++) {
      var a = bins[i], h = 0;
      if (a.length >= 6) { a.sort(function (p, s) { return p - s; }); h = a[Math.floor(a.length * 0.9)]; }   // 삐친 몇 가닥은 겉면으로 안 봄
      T[i] = Math.max(h, skinT[i]);
    }
    // 빈 칸은 이웃으로 채우고, 한 번 고르게
    for (var pass = 0; pass < 14; pass++) {
      var U = T.slice(), empty = 0;
      for (var r = 0; r < ROWS; r++) for (var c = 0; c < NC[r]; c++) {
        var id = OFF[r] + c; if (T[id] > 0) continue;
        var s = 0, n = 0, d = cellDir(r, c);
        [[0, 1], [0, -1], [1, 0], [-1, 0]].forEach(function (o) {
          var r2 = Math.max(0, Math.min(ROWS - 1, r + o[0])), ph = Math.atan2(d.z, d.x) + o[1] * 2 * Math.PI / NC[r];
          var v = T[OFF[r2] + ((Math.floor((ph / (2 * Math.PI) + 0.5) * NC[r2]) % NC[r2]) + NC[r2]) % NC[r2]];
          if (v > 0) { s += v; n++; }
        });
        if (n) U[id] = s / n; else empty++;
      }
      T = U; if (!empty) break;
    }
    for (i = 0; i < CELLS; i++) if (!(T[i] > 0)) T[i] = b;
    var B = T.slice(), max = 0;
    for (r = 0; r < ROWS; r++) for (c = 0; c < NC[r]; c++) {
      var ph0 = ((c + 0.5) / NC[r] - 0.5) * 2 * Math.PI, w = 2 * Math.PI / NC[r];
      var v0 = (2 * T[OFF[r] + c] + rowAt(T, r, ph0 - w) + rowAt(T, r, ph0 + w) + rowAt(T, r - 1, ph0) + rowAt(T, r + 1, ph0)) / 6;
      B[OFF[r] + c] = v0; if (v0 > max) max = v0;
    }
    return (surf = { key: key, C: C, T: B, max: max });
  }

  function removePin(parent) {
    var old = parent && parent.getObjectByName('hairpin');
    if (!old) return;
    old.parent.remove(old);
    old.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
    dirty();
  }

  function defaultPose() {
    HP.dir = v3(HP.side, HP.up, HP.fwd).normalize();
    HP.along = v3(0, HP.tilt, 1).multiplyScalar(-HP.side);   // 어느 쪽에 꽂아도 그림 위쪽이 위로 오게
  }

  /* 핀 모양: 길이 방향으로만 머리 곡률만큼 살짝 휜 판. 핀 밑의 가장 높은 곳에 얹음 */
  function shapePin(mesh, S) {
    var d = HP.dir, u = mesh.userData, C = S.C, e = 0.06;
    function at(dir) { dir.normalize(); return dir.clone().multiplyScalar(radiusAt(S, dir)); }
    // 그 자리 겉면의 기울기
    var t = HP.along.clone().sub(d.clone().multiplyScalar(HP.along.dot(d)));
    if (t.lengthSq() < 1e-8) t = Math.abs(d.y) < 0.9 ? v3(0, 1, 0).sub(d.clone().multiplyScalar(d.y)) : v3(1, 0, 0);
    t.normalize(); HP.along = t.clone();
    var b = v3(0, 0, 0).crossVectors(d, t);
    function off(p, k) { return at(d.clone().add(p.clone().multiplyScalar(k))); }
    var N = v3(0, 0, 0).crossVectors(off(t, e * 2).sub(off(t, -e * 2)), off(b, e * 2).sub(off(b, -e * 2))).normalize();
    if (N.dot(d) < 0) N.negate();
    N.lerp(d, 0.35).normalize();               // 머리카락 결의 울퉁불퉁함에 핀이 덜컥거리지 않게
    t.sub(N.clone().multiplyScalar(t.dot(N))).normalize(); b.crossVectors(N, t);
    var p0 = at(d.clone()), q = v3(0, 0, 0), smp = [], i, j;
    for (i = -3; i <= 3; i++) for (j = -1; j <= 1; j++) {
      var x = i / 6 * u.len, y = j / 2 * u.wid * 0.8;
      q.copy(p0).add(t.clone().multiplyScalar(x)).add(b.clone().multiplyScalar(y));
      var l = q.length(); smp.push([x, radiusAt(S, q.clone().normalize()) - l]);
    }
    var mx = 0, mh = 0, a = 0, c = 0; smp.forEach(function (s) { mx += s[0] * s[0]; mh += s[1]; }); mx /= smp.length; mh /= smp.length;
    smp.forEach(function (s) { var z = s[0] * s[0] - mx; a += z * (s[1] - mh); c += z * z; });
    var k = Math.max(-u.cm / 10, Math.min(0, c > 0 ? a / c : 0)), up = -1e9;
    smp.forEach(function (s) { up = Math.max(up, s[1] - k * s[0] * s[0]); });
    up = Math.min(up, mh - k * mx + 0.5 / u.cm) + HP.liftCm / u.cm;
    var P = mesh.geometry.attributes.position, F = u.flat;
    for (i = 0; i < P.count; i++) {
      var fx = F[i * 2], h = up + k * fx * fx;
      q.copy(C).add(p0).add(t.clone().multiplyScalar(fx)).add(b.clone().multiplyScalar(F[i * 2 + 1])).add(N.clone().multiplyScalar(h));
      P.setXYZ(i, q.x, q.y, q.z);
    }
    P.needsUpdate = true; mesh.geometry.computeVertexNormals(); mesh.geometry.computeBoundingSphere();
    u.normal = N; dirty();
  }

  function placePin() {
    var m = m3(); if (!m) return;
    removePin(m.headGroup);
    var item = CATALOG.find(function (c) { return c.id === HP.id; });
    if (!item || !item.img) return;
    loadTex(item.img, function (tex) {
      m = m3();
      if (!tex || HP.id !== item.id || !m) return;
      removePin(m.headGroup);
      var hair = m.headGroup.getObjectByName('adjustedHair');   // 그림을 받는 사이 헤어가 바뀌었을 수 있어 여기서 찾음
      if (!hair || !hair.geometry || !hair.geometry.attributes.position) { console.warn('[헤어핀] 3D 헤어가 없어 핀을 붙이지 않음'); return; }
      if (!HP.dir || !HP.along) defaultPose();
      var cmPer = (typeof modelCmPerUnit === 'function' && modelCmPerUnit()) || 19.33;
      var len = item.lengthCm * (HP.size || 1) / cmPer;
      var aspect = tex.image && tex.image.width ? tex.image.width / tex.image.height : 3, wid = len / aspect;
      var geo = new THREE.PlaneGeometry(len, wid, 24, 4), P = geo.attributes.position, flat = [];
      for (var i = 0; i < P.count; i++) flat.push(P.getX(i), P.getY(i));
      // 반투명으로 그리면 얼굴 사진 면과 겹칠 때 색이 섞여 어두워짐 → 불투명(오려 내기)으로
      var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, metalness: 0 }));
      mesh.name = 'hairpin'; mesh.renderOrder = 2; mesh.frustumCulled = false;
      mesh.userData = { len: len, wid: wid, flat: flat, cm: cmPer };
      shapePin(mesh, getSurface(hair));
      hair.add(mesh);
    });
  }
  HP.place = placePin;

  /* ── 핀 끌어서 옮기기 (2027-01-01) ──────────────────────────────────
   * 핀을 누르고 끌면 핀이 머리 표면을 따라 움직이고, 핀이 아닌 곳을 끌면 예전처럼 머리가 돌아감.
   * 캔버스의 회전 손잡이(18)보다 먼저 받으려고 부모(#model3dViewport)에서 capture로 들음. */
  function pinMesh() { var m = m3(); return m ? m.headGroup.getObjectByName('hairpin') : null; }
  function pinDist(pin, e) {                   // 누른 자리에서 핀까지 화면 거리(px). 핀이 머리 뒤쪽이면 null
    var m = m3(), r = m.renderer.domElement.getBoundingClientRect(), W4 = pin.matrixWorld, P = pin.geometry.attributes.position, q = v3(0, 0, 0), best = 1e9;
    pin.updateWorldMatrix(true, false); m.camera.updateMatrixWorld();
    var mid = pin.geometry.boundingSphere.center.clone().applyMatrix4(W4), n = pin.userData.normal.clone().transformDirection(W4);
    if (n.dot(m.camera.position.clone().sub(mid)) <= 0) return null;
    for (var i = 0; i < P.count; i++) {
      q.fromBufferAttribute(P, i).applyMatrix4(W4).project(m.camera);
      best = Math.min(best, Math.hypot(r.left + (q.x + 1) / 2 * r.width - e.clientX, r.top + (1 - q.y) / 2 * r.height - e.clientY));
    }
    return best;
  }
  /* 화면 자리 → 머리 표면 방향. 머리 밖을 가리키면 가장 가까운 가장자리 */
  function pick(S, hair, cx, cy) {
    var m = m3(), r = m.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    hair.updateWorldMatrix(true, false); m.camera.updateMatrixWorld();
    ray.setFromCamera({ x: (cx - r.left) / r.width * 2 - 1, y: 1 - (cy - r.top) / r.height * 2 }, m.camera);
    var R = ray.ray.applyMatrix4(hair.matrixWorld.clone().invert()), o = R.origin.sub(S.C), d = R.direction.normalize();
    var mid = -o.dot(d), p = v3(0, 0, 0), step = S.max / 60;
    function gap(s) { p.copy(d).multiplyScalar(s).add(o); var l = p.length(); return l - radiusAt(S, p.clone().divideScalar(l || 1)); }
    var best = mid, bg = 1e9;
    for (var s = mid - S.max * 1.05; s <= mid + step; s += step) {
      var g = gap(s);
      if (g <= 0) { var lo = s - step, hi = s; for (var i = 0; i < 10; i++) { var c = (lo + hi) / 2; if (gap(c) > 0) lo = c; else hi = c; } best = hi; break; }
      if (g < bg) { bg = g; best = s; }
    }
    gap(best); p.normalize();
    if (p.y < HP.minY) { var k = Math.sqrt((1 - HP.minY * HP.minY) / Math.max(1e-6, p.x * p.x + p.z * p.z)); p.set(p.x * k, HP.minY, p.z * k); }
    return p.clone();
  }
  function bindDrag(vp) {
    if (vp.__pinDrag) return; vp.__pinDrag = true;
    var on = null;
    function canvasOf(e) { var m = m3(); return m && e.target === m.renderer.domElement ? e.target : null; }
    function near(e) {
      if (!HP.drag || !canvasOf(e)) return null;
      var pin = pinMesh(); if (!pin) return null;
      var d = pinDist(pin, e); return d !== null && d <= (e.pointerType === 'mouse' ? HP.grabPx / 2 : HP.grabPx) ? pin : null;
    }
    vp.addEventListener('pointerdown', function (e) {
      if (on) { e.stopPropagation(); e.preventDefault(); return; }     // 핀을 옮기는 중 다른 손가락은 무시
      if (e.button || e.shiftKey) return;
      var pin = near(e); if (!pin) return;
      e.stopPropagation(); e.preventDefault();
      // 누른 자리와 핀 가운데의 차이를 기억 — 잡는 순간 핀이 튀지 않게
      var m = m3(), r = m.renderer.domElement.getBoundingClientRect();
      var q = pin.geometry.boundingSphere.center.clone().applyMatrix4(pin.matrixWorld).project(m.camera);
      on = { id: e.pointerId, dx: r.left + (q.x + 1) / 2 * r.width - e.clientX, dy: r.top + (1 - q.y) / 2 * r.height - e.clientY, el: e.target };
      try { e.target.setPointerCapture(e.pointerId); } catch (x) {}
      e.target.style.cursor = 'grabbing';
    }, true);
    vp.addEventListener('pointermove', function (e) {
      if (!on) { if (e.pointerType === 'mouse' && !e.buttons && canvasOf(e)) e.target.style.cursor = near(e) ? 'grab' : ''; return; }
      e.stopPropagation(); if (e.pointerId !== on.id) return;
      var m = m3(), pin = pinMesh(), hair = m && m.headGroup.getObjectByName('adjustedHair');
      if (!pin || !hair) return;
      var S = getSurface(hair);
      HP.dir = pick(S, hair, e.clientX + on.dx, e.clientY + on.dy);
      shapePin(pin, S);
    }, true);
    function end(e) { if (!on || e.pointerId !== on.id) return; on.el.style.cursor = ''; on = null; }
    window.addEventListener('pointerup', end, true);
    window.addEventListener('pointercancel', end, true);
  }
  function flipSide() {                        // 반대쪽 같은 자리로
    HP.side = -HP.side;
    if (!HP.dir || !HP.along) return;
    HP.dir.x = -HP.dir.x; HP.along.set(HP.along.x, -HP.along.y, -HP.along.z);
  }
  function turnPin() { if (HP.dir && HP.along) HP.along.applyAxisAngle(HP.dir, Math.PI / 6); }

  /* ── 진단: 사진 경계 보기 ("Seams" 버튼) ─────────────────────────────
   * 가닥마다 어느 사진(정면·좌·우·후면)에서 왔는지 색으로 칠해 따로 그립니다.
   * 두피가 한 줄로 드러나는 자리가 색이 바뀌는 경계와 겹치는지 보려는 것 — 고침이 아니라 확인용.
   * 정면=빨강 · 좌=초록 · 우=파랑 · 후면=노랑 */
  HP.seams = false;
  var VIEW_RGB = { front: [0.95, 0.25, 0.2], left: [0.2, 0.85, 0.3], right: [0.25, 0.45, 1.0], back: [1.0, 0.85, 0.15] };
  function removeByName(root, name) {
    var o = root && root.getObjectByName(name);
    if (!o) return;
    o.parent.remove(o);
    if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose();
  }
  function showSeams() {
    if (typeof model3D === 'undefined' || !model3D || !model3D.headGroup) return;
    var hair = model3D.headGroup.getObjectByName('adjustedHair');
    removeByName(model3D.headGroup, 'seamView');
    if (hair) hair.visible = !HP.seams;
    if (!HP.seams || !hair || typeof computeAdjustedHair3DStrands !== 'function') return;
    var list = computeAdjustedHair3DStrands();
    if (!list || !list.length) return;
    var P = [], C = [];
    for (var k = 0; k < list.length; k++) {
      var pts = list[k].pts, ang = list[k].srcAngle || (pts && pts[0] && typeof viewOfRoot === 'function' ? viewOfRoot(pts[0]) : 'front');
      var c = VIEW_RGB[ang] || [0.6, 0.6, 0.6];
      if (!pts) continue;
      for (var i = 1; i < pts.length; i++) {
        P.push(pts[i - 1].x, pts[i - 1].y, pts[i - 1].z, pts[i].x, pts[i].y, pts[i].z);
        C.push(c[0], c[1], c[2], c[0], c[1], c[2]);
      }
    }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    var o = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
    o.name = 'seamView';
    o.position.copy(hair.position); o.rotation.copy(hair.rotation); o.scale.copy(hair.scale);
    hair.parent.add(o);
  }
  HP.showSeams = showSeams;

  /* 진단: 뿌리 점만 보기 ("Roots") — 갈라진 줄에 뿌리가 없는지(심기 문제), 뿌리는 있는데 가닥이 벌어지는지(흐름 문제) 구분 */
  HP.roots = false;
  function showRoots() {
    if (typeof model3D === 'undefined' || !model3D || !model3D.headGroup) return;
    removeByName(model3D.headGroup, 'rootView');
    var hair = model3D.headGroup.getObjectByName('adjustedHair');
    if (!HP.roots || !hair) return;
    var M = state.hair3Dneutral;
    if (!M || !M.strands) return;
    var P = [];
    for (var k = 0; k < M.strands.length; k++) { var q = M.strands[k].pts && M.strands[k].pts[0]; if (q) P.push(q.x, q.y, q.z); }
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    var o = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffe14a, size: 2.5, sizeAttenuation: false, depthTest: true }));
    o.name = 'rootView';
    o.position.copy(hair.position); o.rotation.copy(hair.rotation); o.scale.copy(hair.scale);
    hair.parent.add(o);
    hair.visible = false;
  }
  HP.showRoots = showRoots;


  /* ── 3D 화면 UI: 핀 고르기 + 좌/우 ─────────────────────────────────── */
  function buildUI() {
    var vp = document.getElementById('model3dViewport');
    if (!vp || document.getElementById('hairpinBar')) return;
    var bar = document.createElement('div');
    bar.id = 'hairpinBar';
    bar.style.cssText = 'position:absolute;left:8px;top:60px;z-index:5;display:flex;gap:6px;flex-wrap:wrap;align-items:center;' +
      'font:600 12px/1 system-ui,sans-serif';
    function chip(label, on, fn) {
      var b = document.createElement('button');
      b.type = 'button'; b.textContent = label;
      b.style.cssText = 'padding:7px 10px;border-radius:999px;border:1px solid rgba(0,0,0,.18);cursor:pointer;' +
        (on ? 'background:#D4924A;color:#1b1206;border-color:#D4924A;' : 'background:rgba(20,16,12,.72);color:#f3eadf;');
      b.onclick = fn; return b;
    }
    function render() {
      bar.innerHTML = '';
      var lab = document.createElement('span');
      lab.textContent = 'Hair pin'; lab.style.cssText = 'color:#f3eadf;background:rgba(20,16,12,.72);padding:7px 8px;border-radius:6px;';
      bar.appendChild(lab);
      CATALOG.forEach(function (c) {
        bar.appendChild(chip(c.name, HP.id === c.id, function () { HP.id = c.id; render(); placePin(); }));
      });
      if (HP.id !== 'none') {
        bar.appendChild(chip(HP.side > 0 ? 'Side ◐' : 'Side ◑', false, function () { flipSide(); render(); placePin(); }));
        bar.appendChild(chip('Turn ↻', false, function () { turnPin(); placePin(); }));
        bar.appendChild(chip('Reset', false, function () { HP.dir = HP.along = null; placePin(); }));
      }
      bar.appendChild(chip(HP.seams ? 'Seams ✓' : 'Seams', HP.seams, function () { HP.seams = !HP.seams; render(); showSeams(); }));
      bar.appendChild(chip(HP.roots ? 'Roots ✓' : 'Roots', HP.roots, function () { HP.roots = !HP.roots; render(); showSeams(); showRoots(); }));
    }
    render();
    vp.appendChild(bar);
    bindDrag(vp);
  }

  // 3D 화면을 만들 때마다(헤드그룹이 비워짐) 다시 붙임
  var setup = G.setupModel3DScreenBase;   // 바깥 setupModel3DScreen(18)은 폰 다이어트 단계 — 헤어핀은 원래 화면 만들기에 붙음
  if (typeof setup === 'function') {
    G.setupModel3DScreenBase = function () {
      buildUI();
      var r = setup.apply(this, arguments);
      var after = function () {
        try { showSeams(); } catch (e) { console.warn('[경계보기] 실패', e); }
        try { placePin(); } catch (e) { console.warn('[헤어핀] 붙이기 실패', e); }
      };
      if (r && typeof r.then === 'function') r.then(after, after); else after();
      return r;
    };
  }
})();
