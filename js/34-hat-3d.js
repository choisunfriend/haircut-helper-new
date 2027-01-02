/* ==========================================================================
 * 34-hat-3d.js — 3D 결과 화면 전용 모자 착용 (2027-01-02)
 *
 * · 기본은 "없음". 모자를 고르면 그때만 파일을 받아 머리에 씌웁니다. 헤어·두상 원본은 안 바꿈.
 * · 모자 파일(GLB) 규격: 단위 cm · 위 = +Y · 챙(앞) = +Z · 머리통 가운데 = x,z 원점 · 바닥 = y 0
 * · 크기: 손님 두상 폭·깊이(cm)보다 작으면 그만큼만 키움(실제 크기보다 줄이지는 않음)
 * · 눌리거나 꺼진 모자: 두상보다 안쪽으로 들어온 천을 두상 밖으로 밀어 냄 → 머리가 뚫고 나오지 않음
 * · 머리카락: 모자 속에 들어가는 윗부분은 그리지 않고, 입구 둘레는 머리에 붙게 누름(아래로 갈수록 원래대로). 벗으면 그대로 돌아옴
 *
 * 새 모자 추가: HAT_CATALOG 에 { id, name, url } 한 줄. rim = 모자 입구 기울기 { back, front }(cm, 바닥에서 높이)
 * ======================================================================== */
(function () {
  'use strict';
  var G = window;
  if (typeof THREE === 'undefined') return;
  var TAG = '[모자]';

  var CATALOG = G.HAT_CATALOG = [   // 화면 이름 옆 (For try-on) = 착용 확인용. 안쪽·상세 사진은 쇼핑몰에서
    { id: 'none', name: 'None' },
    { id: 'cap_test', name: 'Cap (For try-on)', url: 'assets/hats/cap_test.glb?v=20270102', rim: { back: 0.8, front: 5.2, zBack: -7, zFront: 10 } }
  ];
  var HT = G.HAT = {
    id: 'none',
    topGapCm: 1.0,      // 정수리와 모자 꼭대기 사이
    sideGapCm: 0.5,     // 두상 옆·앞뒤 여유
    clothCm: 0.45,      // 밀어 낼 때 두상 표면에서 겉천까지
    liningCm: 0.2,      //                          안감까지
    pressCm: 7, pressGapCm: 0.25,   // 입구 아래 이 길이에 걸쳐 눌림이 풀림 · 입구에서 두상과 머리카락 겉면 사이
    hairInCm: 0.6,      // 모자 입구 안쪽으로 이만큼까지는 머리카락을 남김(입구에 빈틈이 안 보이게)
    headWMin: 13.8, headWMax: 18.5, headWStd: 15.8,   // 두상 폭(cm)으로 믿는 범위와 표준값
    upCm: 0, yaw: 0, tilt: 0, size: 1,   // 손으로 맞추는 값 — 높이(cm) · 좌우 돌리기(°, 180 = 챙 뒤로) · 앞뒤 기울기(°, + = 챙이 위로)
    loaderUrl: 'https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/loaders/GLTFLoader.js'
  };

  function m3() { return typeof model3D !== 'undefined' && model3D && model3D.headGroup ? model3D : null; }
  function dirty() { try { GPU_DIET.markDirty(); } catch (e) {} }
  function item() { return CATALOG.find(function (c) { return c.id === HT.id; }); }

  var loaderP = null, files = {};
  function loader() {
    if (THREE.GLTFLoader) return Promise.resolve();
    return loaderP || (loaderP = new Promise(function (ok, no) {
      var s = document.createElement('script'); s.src = HT.loaderUrl; s.onload = ok;
      s.onerror = function () { loaderP = null; s.remove(); no(new Error('GLTFLoader를 못 받음')); };
      document.head.appendChild(s);
    }));
  }
  function load(url) {
    return files[url] || (files[url] = loader().then(function () {
      return new Promise(function (ok, no) { new THREE.GLTFLoader().load(url, ok, undefined, no); });
    }).then(function (g) {
      var mesh = null; g.scene.updateMatrixWorld(true);
      g.scene.traverse(function (o) { if (o.isMesh && !mesh) mesh = o; });
      if (!mesh) throw new Error('모자 파일에 모양이 없음');
      var geo = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld), map = mesh.material.map || null;
      if (map) { map.encoding = THREE.LinearEncoding; map.anisotropy = 4; map.needsUpdate = true; }   // 이 앱의 다른 그림(옷·핀)과 같은 밝기 기준
      return { geo: geo, map: map, color: mesh.material.color };
    }).catch(function (e) { delete files[url]; throw e; }));
  }

  /* 두상 겉면 표: 가운데에서 본 방향(5°칸) → 거리. 두상·귀가 아니라 두피면(skullEllipsoid)과 얼굴만 봄 */
  var NR = 36, NC = 72;
  function skullTable(hg, C) {
    var T = new Float32Array(NR * NC), q = new THREE.Vector3(), inv = new THREE.Matrix4(), M = new THREE.Matrix4(), box = new THREE.Box3();
    hg.updateMatrixWorld(true); inv.copy(hg.matrixWorld).invert();
    function add(o, face) {
      var P = o.geometry.attributes.position; M.multiplyMatrices(inv, o.matrixWorld);
      for (var i = 0; i < P.count; i++) {
        q.fromBufferAttribute(P, i).applyMatrix4(M); if (!face) box.expandByPoint(q); q.sub(C); var L = q.length(); if (!(L > 1e-6)) continue;
        if (face && q.y < 0) continue;
        var r = Math.min(NR - 1, Math.floor(Math.acos(Math.max(-1, Math.min(1, q.y / L))) / Math.PI * NR)), c = Math.floor((Math.atan2(q.z, q.x) / (2 * Math.PI) + 0.5) * NC) % NC;
        if (L > T[r * NC + c]) T[r * NC + c] = L;
      }
    }
    var skull = hg.getObjectByName('skullEllipsoid'); if (!skull) return null;
    add(skull, false);
    hg.traverse(function (o) { if (o.isMesh && o !== skull && /face/i.test(o.name || '')) add(o, true); });
    for (var pass = 0; pass < 12; pass++) {                // 빈 칸은 이웃으로
      var U = T.slice(), left = 0;
      for (var r = 0; r < NR; r++) for (var c = 0; c < NC; c++) {
        if (T[r * NC + c] > 0) continue;
        var s = 0, n = 0; [[0, 1], [0, -1], [1, 0], [-1, 0]].forEach(function (d) { var v = T[Math.max(0, Math.min(NR - 1, r + d[0])) * NC + (c + d[1] + NC) % NC]; if (v > 0) { s += v; n++; } });
        if (n) U[r * NC + c] = s / n; else left++;
      }
      T = U; if (!left) break;
    }
    return { T: T, box: box, at: function (x, y, z, L) {
      var f = Math.max(0, Math.min(NR - 1.001, Math.acos(Math.max(-1, Math.min(1, y / L))) / Math.PI * NR - 0.5)), g = (Math.atan2(z, x) / (2 * Math.PI) + 0.5) * NC - 0.5 + NC;
      var r0 = Math.floor(f), c0 = Math.floor(g), a = f - r0, b = g - c0;
      function t(r, c) { return T[Math.min(NR - 1, r) * NC + c % NC]; }
      return (t(r0, c0) * (1 - b) + t(r0, c0 + 1) * b) * (1 - a) + (t(r0 + 1, c0) * (1 - b) + t(r0 + 1, c0 + 1) * b) * a;
    } };
  }

  /* 머리카락: 모자 입구보다 위쪽 선분을 한 점으로 접어 안 보이게. 원래 자리는 따로 간직 */
  function restoreHair() {
    var m = m3(), h = m && m.headGroup.getObjectByName('adjustedHair'), k = h && h.userData.hatKeep;
    if (!k) return;
    if (k.geo === h.geometry && k.attr === h.geometry.attributes.position) { k.attr.array.set(k.pos); k.attr.needsUpdate = true; }
    h.userData.hatKeep = null;
  }
  function tuckHair(above, press) {
    var h = m3().headGroup.getObjectByName('adjustedHair'); if (!h || !h.geometry || !h.geometry.attributes.position) return 0;
    var A = h.geometry.attributes.position, a = A.array, n = 0, i;
    if (A.isInterleavedBufferAttribute) return 0;
    h.userData.hatKeep = { geo: h.geometry, attr: A, pos: a.slice() };
    if (h.isLineSegments) {
      for (i = 0; i + 5 < A.count * 3; i += 6) {
        var p = above(a[i], a[i + 1], a[i + 2]), q = above(a[i + 3], a[i + 4], a[i + 5]);
        if (p && q) { a[i + 3] = a[i]; a[i + 4] = a[i + 1]; a[i + 5] = a[i + 2]; n++; }
      }
    } else if (h.isMesh) {                                 // 땋은 머리처럼 면으로 된 헤어: 삼각형 단위
      var I = h.geometry.index, cnt = I ? I.count : A.count, src = h.userData.hatKeep.pos, hit = new Uint8Array(A.count);
      for (i = 0; i < A.count; i++) hit[i] = above(src[i * 3], src[i * 3 + 1], src[i * 3 + 2]) ? 1 : 0;
      for (i = 0; i + 2 < cnt; i += 3) { var x = I ? I.getX(i) : i, y = I ? I.getX(i + 1) : i + 1, z = I ? I.getX(i + 2) : i + 2; if (hit[x] && hit[y] && hit[z]) { [y, z].forEach(function (v) { a[v * 3] = a[x * 3]; a[v * 3 + 1] = a[x * 3 + 1]; a[v * 3 + 2] = a[x * 3 + 2]; }); n++; } }
    }
    for (i = 0; i < A.count; i++) press(a, i * 3);          // 모자 입구 둘레는 눌러서 모자 밖으로 안 나오게
    A.needsUpdate = true; return n;
  }

  function remove() {
    restoreHair();
    var m = m3(), o = m && m.headGroup.getObjectByName('hat3d');
    if (o) { o.parent.remove(o); o.geometry.dispose(); o.material.dispose(); }   // 그림(map)은 다시 쓰므로 둠
    dirty();
  }

  function fit(src, it) {
    var hg = m3().headGroup, skull = hg.getObjectByName('skullEllipsoid'); if (!skull) { console.warn(TAG + ' 두상이 없어 씌우지 않음'); return; }
    var cm = (typeof modelCmPerUnit === 'function' && modelCmPerUnit()) || 19.33, C = skull.position.clone(), S = skullTable(hg, C), w0 = (S.box.max.x - S.box.min.x) * cm, cmFix = false;
    if (w0 < HT.headWMin || w0 > HT.headWMax) { cm *= HT.headWStd / w0; cmFix = true; }   // 사진이 없거나 자가 어긋나 사람 머리 폭이 아니면 표준 폭으로 봄
    var P0 = src.geo.attributes.position, N0 = src.geo.attributes.normal, rim = it.rim || { back: 1, front: 1, zBack: -8, zFront: 8 }, i;
    function rimY(z) { return rim.back + (z - rim.zBack) / (rim.zFront - rim.zBack) * (rim.front - rim.back); }
    // 머리통(챙 제외) 크기: 입구 바로 위 높이에서 잼
    var bx = [1e9, -1e9], bz = [1e9, -1e9], top = -1e9;
    for (i = 0; i < P0.count; i++) {
      var x = P0.getX(i), y = P0.getY(i), z = P0.getZ(i); top = Math.max(top, y);
      if (y > 6.5) { bx[0] = Math.min(bx[0], x); bx[1] = Math.max(bx[1], x); bz[0] = Math.min(bz[0], z); bz[1] = Math.max(bz[1], z); }
    }
    var sb = S.box, headW = (sb.max.x - sb.min.x) * cm, headD = (sb.max.z - sb.min.z) * cm;
    var wide = [1e9, -1e9]; for (i = 0; i < P0.count; i++) if (P0.getZ(i) < 6) { wide[0] = Math.min(wide[0], P0.getX(i)); wide[1] = Math.max(wide[1], P0.getX(i)); }
    var k = Math.max(1, (headW + 2 * HT.sideGapCm) / (wide[1] - wide[0])) * HT.size;
    var s = k / cm, oy = sb.max.y + (HT.topGapCm + HT.upCm) / cm - top * s, ox = C.x - (wide[0] + wide[1]) / 2 * s, oz = (sb.max.z + sb.min.z) / 2 - (bz[0] + bz[1]) / 2 * s;
    // 놓을 자리: 두상 가운데를 축으로 돌림(좌우 yaw → 앞뒤 tilt)
    var ya = HT.yaw * Math.PI / 180, ti = -HT.tilt * Math.PI / 180, cyw = Math.cos(ya), syw = Math.sin(ya), ct = Math.cos(ti), st = Math.sin(ti), az = (sb.max.z + sb.min.z) / 2;
    function put(x, y, z) { var X = x * s + ox - C.x, Y = y * s + oy - C.y, Z = z * s + oz - az, Y2 = Y * ct - Z * st, Z2 = Y * st + Z * ct; return [C.x + X * cyw + Z2 * syw, C.y + Y2, az - X * syw + Z2 * cyw]; }
    function back(x, y, z) { var X = x - C.x, Z = z - az, X1 = X * cyw - Z * syw, Z1 = X * syw + Z * cyw, Y = y - C.y; return [(X1 + C.x - ox) / s, (Y * ct + Z1 * st + C.y - oy) / s, (-Y * st + Z1 * ct + az - oz) / s]; }
    var geo = src.geo.clone(), P = geo.attributes.position, Nn = geo.attributes.normal, soft = 0.5 / cm, moved = 0, most = 0;
    for (i = 0; i < P.count; i++) {
      var v = put(P0.getX(i), P0.getY(i), P0.getZ(i)), X = v[0], Y = v[1], Z = v[2], dx = X - C.x, dy = Y - C.y, dz = Z - C.z, L = Math.hypot(dx, dy, dz) || 1e-6, out = true;
      if (N0) { var nx = N0.getX(i), ny = N0.getY(i), nz = N0.getZ(i), n2 = ny * st + nz * ct; ny = ny * ct - nz * st; var wx = nx * cyw + n2 * syw, wz = -nx * syw + n2 * cyw; Nn.setXYZ(i, wx, ny, wz); out = wx * dx + ny * dy + wz * dz > 0; }
      var need = S.at(dx, dy, dz, L) + (out ? HT.clothCm : HT.liningCm) / cm, d = L - need;
      if (d < soft) {                                     // 부드러운 최댓값 — 밀린 곳과 안 밀린 곳 사이에 각이 안 지게
        var w = d <= -soft ? need : need + (d + soft) * (d + soft) / (4 * soft), f = w / L; if (f > 1) { moved++; most = Math.max(most, (w - L) * cm); X = C.x + dx * f; Y = C.y + dy * f; Z = C.z + dz * f; }
      }
      P.setXYZ(i, X, Y, Z);
    }
    if (Nn) Nn.needsUpdate = true;
    P.needsUpdate = true; geo.computeBoundingSphere(); geo.computeBoundingBox();
    var mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: src.map, color: src.map ? 0xffffff : src.color, side: THREE.DoubleSide, roughness: 0.85, metalness: 0 }));
    mesh.name = 'hat3d'; mesh.renderOrder = 1; hg.add(mesh);
    var hidden = tuckHair(function (x, y, z) { var l = back(x, y, z); return l[1] > rimY(l[2]) + HT.hairInCm / k; }, function (a, j) {
      var dx = a[j] - C.x, dz = a[j + 2] - C.z, r = Math.hypot(dx, dz); if (r < 1e-6) return;
      var l = back(a[j], a[j + 1], a[j + 2]), t = (Math.max(0, rimY(l[2]) - 2) - l[1]) * k / HT.pressCm; if (t >= 1) return; if (t < 0) t = 0;
      var e = t * t * (3 - 2 * t), R = S.at(dx, 0, dz, r) + HT.pressGapCm / cm, up = Math.max(0, a[j + 1] - C.y), lim = Math.max(0.5 * R, Math.sqrt(Math.max(0, R * R - up * up))); if (r <= lim) return;   // 위로 갈수록 좁아지는 두상 둘레
      var f = (lim + (r - lim) * e) / r; a[j] = C.x + dx * f; a[j + 2] = C.z + dz * f;
    });
    HT.pivot = { y: C.y, z: az, cm: cm };
    HT.last = { scale: +k.toFixed(3), headW: +headW.toFixed(1), headD: +headD.toFixed(1), pushedPct: Math.round(moved / P.count * 100), pushedMaxCm: +most.toFixed(1), hairHidden: hidden };
    console.log(TAG + ' 씌움 — ' + it.name + ' · 두상 ' + HT.last.headW + '×' + HT.last.headD + 'cm' + (cmFix ? '(표준 폭으로 봄)' : '') + ' · 모자 ×' + HT.last.scale + ' · 밀어 낸 점 ' + HT.last.pushedPct + '%(최대 ' + HT.last.pushedMaxCm + 'cm) · 숨긴 머리 선분 ' + hidden);
    dirty();
  }

  function repin() { try { if (G.HAIRPIN && HAIRPIN.id !== 'none' && HAIRPIN.place) HAIRPIN.place(); } catch (e) {} }   // 머리카락·모자가 바뀌었으니 핀 자리를 다시 잼
  var turn = 0;
  function place() {
    var my = ++turn, it = item(); if (!m3()) return Promise.resolve();
    if (!it || !it.url) { remove(); repin(); return Promise.resolve(); }
    return load(it.url).then(function (src) { if (my !== turn || !m3()) return; remove(); fit(src, it); repin(); })
      .catch(function (e) { console.warn(TAG + ' 못 씌움', e); });
  }
  function zero() { HT.upCm = HT.yaw = HT.tilt = 0; HT.size = 1; }
  HT.place = place;
  HT.has = function (id) { return CATALOG.some(function (c) { return c.id === id; }); };
  HT.wear = function (id) { if (!HT.has(id)) return Promise.resolve(false); if (HT.id !== id) { zero(); moving = false; } HT.id = id; render(); return place(); };
  HT.remove = function () { return HT.wear('none'); };

  /* ── 착용 창구: 「맵에서 고르기」(35)·입어 보기 링크(61)가 부름. 헤어는 건드리지 않음 ── */
  G.WEAR = {
    fromMap: function (w) {
      if (!w || typeof w !== 'object') return false; var id = String(w.id || '');
      if (w.kind === 'hat' && HT.has(id)) { HT.wear(id); return true; }
      if (w.kind === 'pin' && G.HAIRPIN && HAIRPIN.wear && HAIRPIN.wear(id)) { render(); return true; }
      return false;
    },
    render: function () { render(); }
  };

  /* ── 위쪽 줄: 착용한 물건이 있을 때만 나옴 (옮기기·돌리기·벗기) ── */
  var bar = null, moving = false;
  function L(ko, en) { try { return typeof uiLang !== 'undefined' && uiLang === 'en' ? en : ko; } catch (e) { return ko; } }
  function chip(label, title, on, fn) {
    var b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title; b.setAttribute('aria-label', title);
    b.style.cssText = 'flex:none;min-width:34px;padding:9px 10px;border-radius:999px;border:1px solid rgba(0,0,0,.18);cursor:pointer;font:inherit;' + (on ? 'background:#D4924A;color:#1b1206;border-color:#D4924A;' : 'background:rgba(20,16,12,.72);color:#f3eadf;');
    b.onclick = fn; return b;
  }
  function row(name, chips) {
    var r = document.createElement('div'); r.style.cssText = 'display:flex;gap:5px;align-items:center;overflow-x:auto;scrollbar-width:none;max-width:100%;touch-action:pan-x;pointer-events:auto;width:fit-content';
    var t = document.createElement('span'); t.textContent = name; t.style.cssText = 'flex:none;color:#f3eadf;background:rgba(20,16,12,.72);padding:9px 10px;border-radius:6px;'; r.appendChild(t);
    chips.forEach(function (c) { r.appendChild(c); }); bar.appendChild(r);
  }
  function render() {
    if (!bar) return; bar.innerHTML = '';
    var io = document.getElementById('styleIoBar3D'); bar.style.right = (io && io.offsetWidth ? io.offsetWidth + 16 : 8) + 'px';   // 오른쪽 내보내기 단추와 안 겹치게
    if (HT.id !== 'none') {
      var go = function (fn) { return function () { fn(); render(); place(); }; };
      row(L('모자', 'Hat'), [
        chip('✕', L('벗기', 'Take off'), false, function () { HT.remove(); }),
        chip(L('옮기기', 'Move'), L('켜고 화면을 끌면 모자가 움직임: 위아래 = 높이, 좌우 = 돌리기', 'Drag to move the hat: up/down = height, sideways = turn'), moving, function () { moving = !moving; render(); }),
        chip('▲', L('위로', 'Up'), false, go(function () { HT.upCm = Math.min(5, HT.upCm + 0.5); })),
        chip('▼', L('아래로', 'Down'), false, go(function () { HT.upCm = Math.max(-5, HT.upCm - 0.5); })),
        chip('↺', L('왼쪽으로 돌리기', 'Turn left'), false, go(function () { HT.yaw = norm(HT.yaw - 15); })),
        chip('↻', L('오른쪽으로 돌리기', 'Turn right'), false, go(function () { HT.yaw = norm(HT.yaw + 15); })),
        chip('⤒', L('챙 들기', 'Tilt brim up'), false, go(function () { HT.tilt = Math.min(25, HT.tilt + 5); })),
        chip('⤓', L('챙 내리기', 'Tilt brim down'), false, go(function () { HT.tilt = Math.max(-15, HT.tilt - 5); })),
        chip(L('처음대로', 'Reset'), L('처음 자리로', 'Reset position'), false, go(zero))
      ]);
    }
    var hp = G.HAIRPIN;
    if (hp && hp.id !== 'none' && hp.turn) row(L('핀', 'Pin'), [
      chip('✕', L('빼기', 'Take off'), false, function () { hp.wear('none'); render(); }),
      chip('⇄', L('반대쪽으로', 'Other side'), false, hp.flip), chip('↻', L('돌리기', 'Turn'), false, hp.turn),
      chip(L('처음대로', 'Reset'), L('처음 자리로', 'Reset position'), false, hp.reset)
    ]);
  }
  function norm(a) { a = ((a + 180) % 360 + 360) % 360 - 180; return a; }
  function buildUI() {
    var vp = document.getElementById('model3dViewport'); if (!vp) return;
    if (!document.getElementById('wearBar')) {
      bar = document.createElement('div'); bar.id = 'wearBar';
      bar.style.cssText = 'position:absolute;left:8px;right:8px;top:60px;z-index:5;display:flex;flex-direction:column;gap:6px;font:600 12px/1 system-ui,sans-serif;pointer-events:none';
      var st = document.createElement('style'); st.textContent = '#wearBar button{pointer-events:auto}'; document.head.appendChild(st);
      vp.appendChild(bar); bindMove(vp);
    }
    render();
  }

  /* 「옮기기」가 켜져 있으면 화면 끌기 = 모자 움직이기. 끄는 동안은 모양째 옮기기만 하고, 놓을 때 한 번 제대로 맞춤 */
  function bindMove(vp) {
    var on = null;
    vp.addEventListener('pointerdown', function (e) {
      var m = m3(); if (on) { e.stopPropagation(); return; }
      if (!moving || HT.id === 'none' || !m || e.target !== m.renderer.domElement || e.button) return;
      var pin = m.headGroup.getObjectByName('hairpin'); if (pin && e.defaultPrevented) return;
      var o = m.headGroup.getObjectByName('hat3d'); if (!o) return;
      e.stopPropagation(); e.preventDefault(); on = { id: e.pointerId, x: e.clientX, y: e.clientY, up: HT.upCm, yaw: HT.yaw, o: o };
      try { e.target.setPointerCapture(e.pointerId); } catch (x) {}
    }, true);
    vp.addEventListener('pointermove', function (e) {
      if (!on) return; e.stopPropagation(); if (e.pointerId !== on.id) return;
      HT.upCm = Math.max(-5, Math.min(5, on.up + (on.y - e.clientY) * 0.05)); HT.yaw = norm(on.yaw + (e.clientX - on.x) * 0.5);
      var q = HT.pivot, a = (HT.yaw - on.yaw) * Math.PI / 180; if (!q) return;
      on.o.rotation.y = a; on.o.position.set(-q.z * Math.sin(a), (HT.upCm - on.up) / q.cm, q.z * (1 - Math.cos(a))); dirty();
    }, true);
    function end(e) { if (!on || e.pointerId !== on.id) return; on = null; place(); }
    window.addEventListener('pointerup', end, true); window.addEventListener('pointercancel', end, true);
  }

  // 3D 화면을 새로 만들 때마다 다시 씌움. 얼굴은 늦게 붙으므로 그때 한 번 더 맞춤
  var setup = G.setupModel3DScreenBase;
  if (typeof setup === 'function') {
    G.setupModel3DScreenBase = function () {
      buildUI();
      var r = setup.apply(this, arguments);
      function after() {
        if (HT.id === 'none') return;
        place().then(function () {
          var m = m3(), n = m && m.headGroup.children.length;
          [700, 2500].forEach(function (t) { setTimeout(function () { var q = m3(); if (q && HT.id !== 'none' && q.headGroup.children.length !== n) { n = q.headGroup.children.length; place(); } }, t); });
        });
      }
      if (r && typeof r.then === 'function') r.then(after, after); else after();
      return r;
    };
  }
  console.log(TAG + ' 준비 — 3D 결과 화면 「맵에서 고르기」로 착용 · HAT.wear("cap_test") · HAT.remove()');
})();
