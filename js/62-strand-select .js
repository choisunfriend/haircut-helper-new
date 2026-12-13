// ============================================================================
// 62-strand-select.js (2026-12-08) — 「가닥 선택」 붓으로 가닥 골라 조정하기
// ============================================================================
// · 섹션별 조정 → 가닥 선택 조정으로 바꾸는 첫 단계
// · 조정 화면 아래 패널의 섹션 칩 줄 · 좌/우/정면/후면 전환만 감추고(길이·펌 등 조정 컨트롤은 그대로)
//   그 위에 「가닥 선택하기」 「선택 해제」 「↶ 되돌리기」 「붓 굵기」를 둠
// · 선택하기를 켜면 한 손가락(마우스) 끌기 = 붓질 → 붓 원 안을 지나는 가닥이 선택됨(노랗게 표시)
//   두 손가락은 예전처럼 이동·확대 · 붓질 한 번 = 되돌리기 한 칸
// · 선택된 가닥: STRAND_SELECT.selected() (지금 계산된 가닥 중 선택된 것 배열)
//                STRAND_SELECT.isSelected(strand) — 이후 길이·볼륨 조정 단계에서 씀
// · 가닥 열쇠는 쪽집게(36)와 같은 방법(뿌리 위치 + 해시) — 빗질해도 뿌리는 안 움직임
// · 끄기: STRAND_SELECT.enabled = false  (감춘 섹션 UI 되살리기: STRAND_SELECT.showLegacy(true))
// ============================================================================
var STRAND_SELECT = (function () {
  'use strict';
  var S = { enabled: true, on: false, brush: 24, minBrush: 6, maxBrush: 80, maxUndo: 100,
            keys: new Set(), history: [], model: null };

  function L(ko, en) { try { return typeof uiLang !== 'undefined' && uiLang === 'en' ? en : ko; } catch (e) { return ko; } }
  function toast(t) { try { if (typeof showToast === 'function') showToast(t); } catch (e) { /* 무시 */ } }
  function scr() { try { return currentScreen; } catch (e) { return ''; } }
  function m3() { try { return model3D && model3D.initialized ? model3D : null; } catch (e) { return null; } }

  // ---- 가닥 열쇠(쪽집게와 같은 규칙) ---------------------------------------------------------
  function rootKey(s) {
    var p = s && s.pts && s.pts[0];
    if (!p) return null;
    return 'r' + Math.round(p.x * 1e4) + ',' + Math.round(p.y * 1e4) + ',' + Math.round(p.z * 1e4);
  }
  function keyOf(s) { return (s && typeof s.h === 'number') ? 'h' + s.h : rootKey(s); }
  function isSelected(s) { var k = keyOf(s); return !!(k && S.keys.has(k)); }
  function checkModel() {
    var m = null;
    try { m = state._hair3Dneutral || null; } catch (e) { m = null; }
    if (m !== S.model) { var had = S.model; S.model = m; S.keys.clear(); S.history.length = 0; if (had && S.groups && S.groups.length) { console.log('[가닥 선택·조정] 3D 머리가 새로 만들어져 선택 조정 묶음 ' + S.groups.length + '개를 비움'); S.groups.length = 0; } sync(); }
  }
  function strandsNow() {
    try { return computeAdjustedHair3DStrands() || []; } catch (e) { return []; }
  }

  // ---- 화면 투영 -----------------------------------------------------------------------------
  function hairObject(m) {
    var found = null;
    m.headGroup.traverse(function (o) { if (!found && (o.isLineSegments || o.isLine) && o.geometry) found = o; });
    return found || m.headGroup;
  }
  function projector() {
    var m = m3(); if (!m) return null;
    var cam = m.camera, rect = m.renderer.domElement.getBoundingClientRect();
    m.scene.updateMatrixWorld(true); cam.updateMatrixWorld(true);
    var M = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)
      .multiply(hairObject(m).matrixWorld).elements;
    var vis = depthVisible(m, rect);
    // 두상 앞뒤 판정(깊이 판정이 안 될 때도 걸림): 두상 가운데→점 방향이 카메라 쪽이 아니면 뒤쪽 머리
    var obj = hairObject(m), inv = new THREE.Matrix4().copy(obj.matrixWorld).invert ? new THREE.Matrix4().copy(obj.matrixWorld).invert() : new THREE.Matrix4().getInverse(obj.matrixWorld);
    var camL = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld).applyMatrix4(inv);
    var cy = 0; try { var hm = state._hair3Dneutral || state.hair3Dmannequin; if (hm && typeof hm.CY === 'number') cy = hm.CY; else if (typeof SCALP_CENTER_Y !== 'undefined') cy = SCALP_CENTER_Y; } catch (e) { /* 무시 */ }
    S._dbg = { depth: !!vis, center: cy };
    return function (p) {
      if (S.occlude) {
        var ox = p.x, oy = p.y - cy, oz = p.z;
        if (ox * (camL.x - p.x) + oy * (camL.y - p.y) + oz * (camL.z - p.z) < S.facingMin * Math.sqrt(ox * ox + oy * oy + oz * oz) * Math.hypot(camL.x - p.x, camL.y - p.y, camL.z - p.z)) return null;
      }   // → 화면(client) 좌표 · 얼굴·두상·앞 가닥에 가려진 점은 null
      var w = M[3] * p.x + M[7] * p.y + M[11] * p.z + M[15];
      if (!(w > 1e-6)) return null;
      var x = rect.left + ((M[0] * p.x + M[4] * p.y + M[8] * p.z + M[12]) / w * 0.5 + 0.5) * rect.width,
          y = rect.top + (1 - ((M[1] * p.x + M[5] * p.y + M[9] * p.z + M[13]) / w * 0.5 + 0.5)) * rect.height,
          d = (M[2] * p.x + M[6] * p.y + M[10] * p.z + M[14]) / w * 0.5 + 0.5;
      if (vis && !vis(x, y, d)) return null;
      return [x, y];
    };
  }

  // ---- 가림 판정: 지금 장면을 깊이만 한 번 그려 읽음(얼굴·두상·몸 메쉬 + 앞쪽 가닥) ----------
  //   점의 깊이가 그 화소의 가장 앞 깊이보다 S.depthEps 넘게 뒤면 가려진 것 → 선택·표시 안 함
  //   (예전: 가림을 안 봐서 뒤통수 가닥이 얼굴 위로 비쳐 선택되고 노랗게 덮였음)
  S.occlude = true; S.depthEps = 0.002; S.facingMin = 0.05; S.depthScale = 0.5;
  var DEPTH = { sig: '', buf: null, w: 0, h: 0, rt: null, mat: null };
  function depthVisible(m, rect) {
    if (!S.occlude || typeof THREE === 'undefined' || !THREE.WebGLRenderTarget) return null;
    try {
      var cam = m.camera, R = m.renderer;
      var w = Math.max(16, Math.round(rect.width * S.depthScale)), h = Math.max(16, Math.round(rect.height * S.depthScale));
      var sig = S.ver + '|' + w + 'x' + h + '|' + cam.matrixWorld.elements.join(',') + '|' + cam.projectionMatrix.elements.join(',') +
                '|' + m.headGroup.matrixWorld.elements.join(',') + '|' + (state._hair3Dneutral ? 1 : 0);
      if (sig !== DEPTH.sig || !DEPTH.buf) {
        if (!DEPTH.rt || DEPTH.w !== w || DEPTH.h !== h) {
          if (DEPTH.rt) DEPTH.rt.dispose();
          DEPTH.rt = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, format: THREE.RGBAFormat, type: THREE.UnsignedByteType });
          DEPTH.buf = new Uint8Array(w * h * 4); DEPTH.w = w; DEPTH.h = h;
        }
        if (!DEPTH.mat) DEPTH.mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
        var prevRT = R.getRenderTarget(), prevOv = m.scene.overrideMaterial, prevBg = m.scene.background,
            prevCol = new THREE.Color(), prevA = R.getClearAlpha();
        R.getClearColor(prevCol);
        m.scene.overrideMaterial = DEPTH.mat; m.scene.background = null;
        R.setRenderTarget(DEPTH.rt); R.setClearColor(0xffffff, 1); R.clear(true, true, true);
        R.render(m.scene, cam);
        R.readRenderTargetPixels(DEPTH.rt, 0, 0, w, h, DEPTH.buf);
        R.setRenderTarget(prevRT); m.scene.overrideMaterial = prevOv; m.scene.background = prevBg; R.setClearColor(prevCol, prevA);
        DEPTH.sig = sig;
      }
      var buf = DEPTH.buf, W = DEPTH.w, H = DEPTH.h, eps = S.depthEps,
          f0 = (255 / 256) / 16777216, f1 = (255 / 256) / 65536, f2 = (255 / 256) / 256, f3 = 255 / 256;
      return function (cx, cy, d) {
        var px = Math.floor((cx - rect.left) / rect.width * W), py = Math.floor((1 - (cy - rect.top) / rect.height) * H);
        if (px < 0 || py < 0 || px >= W || py >= H) return true;
        // 1px 이웃 중 가장 뒤 깊이와 비교 — 가닥 자기 자신·옆 가닥 선이 자기를 가리지 않게
        var best = 0;
        for (var oy = -1; oy <= 1; oy++) for (var ox = -1; ox <= 1; ox++) {
          var qx = px + ox, qy = py + oy; if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
          var i = (qy * W + qx) * 4;
          var z = (buf[i] * f0 + buf[i + 1] * f1 + buf[i + 2] * f2 + buf[i + 3] * f3) / 255;   // three unpackRGBAToDepth
          if (z > best) best = z;
        }
        return d <= best + eps;
      };
    } catch (e) { S._depthErr = String(e && e.message || e); return null; }
  }
  function segDist2(px, py, ax, ay, bx, by) {
    var dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy, t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    var qx = ax + t * dx - px, qy = ay + t * dy - py;
    return qx * qx + qy * qy;
  }

  // ---- 붓질 ----------------------------------------------------------------------------------
  // 붓질 시작 때 모든 가닥을 한 번 투영해 둠(붓질 중엔 카메라가 안 움직임)
  var stroke = null;
  function beginStroke(e) {
    checkModel();
    var P = projector(); if (!P) return null;
    var list = strandsNow(), proj = [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i], k = keyOf(s); if (!k || !s.pts || s.pts.length < 2) continue;
      var line = [], xmin = Infinity, ymin = Infinity, xmax = -Infinity, ymax = -Infinity;
      for (var j = 0; j < s.pts.length; j++) {
        var q = P(s.pts[j]); line.push(q);
        if (q) { if (q[0] < xmin) xmin = q[0]; if (q[0] > xmax) xmax = q[0]; if (q[1] < ymin) ymin = q[1]; if (q[1] > ymax) ymax = q[1]; }
      }
      proj.push({ k: k, line: line, bb: [xmin, ymin, xmax, ymax] });
    }
    return { id: e.pointerId, x: e.clientX, y: e.clientY, type: e.pointerType, proj: proj, added: [], last: null };
  }
  function paintAt(x, y) {
    if (!stroke) return;
    var r = S.brush, r2 = r * r, added = false;
    // 빠르게 끌어도 빈틈 없게 지난 점과 사이를 메움
    var pts = [[x, y]];
    if (stroke.last) {
      var dx = x - stroke.last[0], dy = y - stroke.last[1], n = Math.floor(Math.hypot(dx, dy) / (r * 0.5));
      for (var t = 1; t < n; t++) pts.push([stroke.last[0] + dx * t / n, stroke.last[1] + dy * t / n]);
    }
    stroke.last = [x, y];
    for (var i = 0; i < stroke.proj.length; i++) {
      var p = stroke.proj[i];
      if (S.keys.has(p.k)) continue;
      var hit = false;
      for (var c = 0; c < pts.length && !hit; c++) {
        var cx = pts[c][0], cy = pts[c][1];
        if (cx < p.bb[0] - r || cx > p.bb[2] + r || cy < p.bb[1] - r || cy > p.bb[3] + r) continue;
        for (var j = 1; j < p.line.length; j++) {
          var a = p.line[j - 1], b = p.line[j];
          if (a && b && segDist2(cx, cy, a[0], a[1], b[0], b[1]) <= r2) { hit = true; break; }
        }
      }
      if (hit) { S.keys.add(p.k); stroke.added.push(p.k); added = true; }
    }
    if (added) { S.ver++; sync(); }
  }
  function endStroke() {
    if (!stroke) return;
    if (stroke.added.length) {
      S.history.push(stroke.added);
      if (S.history.length > S.maxUndo) S.history.shift();
    }
    stroke = null;
    sync();
  }

  // ---- 되돌리기 · 해제 -----------------------------------------------------------------------
  S.ver = 0;
  function undo() {
    var h = S.history.pop(); if (!h) return;
    h.forEach(function (k) { S.keys.delete(k); });
    S.ver++; sync();
  }
  function clearAll() {
    if (!S.keys.size) return;
    // 해제 = 지금 묶음 확정(값을 바꿨으면 그 가닥에 남음) → 새 빈 묶음 · 되돌리기 목록도 비움
    if (S.adjust && changed(S.cur.p)) S.groups.push({ id: S.cur.id, keys: new Set(S.keys), p: S.cur.p, v: S.cur.v });
    S.keys.clear(); S.history.length = 0;
    S.cur = newGroup(S.keys); lastP = JSON.stringify(S.cur.p);
    S.ver++; sync();
  }

  // ---- 선택 표시(겹친 캔버스) ----------------------------------------------------------------
  var hl = null, cursor = null, raf = 0;
  function ensureOverlay() {
    if (!hl) {
      hl = document.createElement('canvas');
      hl.id = 'strandSelectHL';
      hl.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:58;display:none;';
      document.body.appendChild(hl);
    }
    if (!cursor) {
      cursor = document.createElement('div');
      cursor.id = 'strandSelectCursor';
      cursor.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:61;display:none;border-radius:50%;' +
        'border:2px solid rgba(255,255,255,.7);box-shadow:0 0 0 1px rgba(0,0,0,.45),inset 0 0 0 1px rgba(0,0,0,.35);background:rgba(255,255,255,.08);';
      document.body.appendChild(cursor);
    }
  }
  function placeCursor(x, y) {
    ensureOverlay();
    var d = S.brush * 2;
    cursor.style.width = d + 'px'; cursor.style.height = d + 'px';
    cursor.style.left = (x - S.brush) + 'px'; cursor.style.top = (y - S.brush) + 'px';
    cursor.style.display = 'block';
  }
  function hideCursor() { if (cursor) cursor.style.display = 'none'; }
  var lastSig = '';
  function draw() {
    raf = 0;
    ensureOverlay();
    var m = m3();
    if (!S.enabled || scr() !== 'adjust' || !m || !S.keys.size) { hl.style.display = 'none'; lastSig = ''; loop(); return; }
    var P = projector(); if (!P) { hl.style.display = 'none'; loop(); return; }
    var dpr = window.devicePixelRatio || 1, W = window.innerWidth, H = window.innerHeight;
    if (hl.width !== Math.round(W * dpr) || hl.height !== Math.round(H * dpr)) {
      hl.width = Math.round(W * dpr); hl.height = Math.round(H * dpr); hl.style.width = W + 'px'; hl.style.height = H + 'px';
    }
    var g = hl.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    var rect = m.renderer.domElement.getBoundingClientRect();
    g.save(); g.beginPath(); g.rect(rect.left, rect.top, rect.width, rect.height); g.clip();
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1.6;
    g.beginPath();
    var list = strandsNow();
    for (var i = 0; i < list.length; i++) {
      if (!isSelected(list[i])) continue;
      var pts = list[i].pts, pen = false;
      for (var j = 0; j < pts.length; j++) {
        var q = P(pts[j]);
        if (!q) { pen = false; continue; }
        if (pen) g.lineTo(q[0], q[1]); else { g.moveTo(q[0], q[1]); pen = true; }
      }
    }
    g.stroke(); g.restore();
    hl.style.display = 'block';
    loop();
  }
  // 회전·확대 따라 다시 그림 — 카메라/선택이 바뀔 때만 실제로 그림
  function loop() {
    if (raf) return;
    raf = requestAnimationFrame(function () {
      raf = 0;
      var m = m3(), sig = '';
      if (m && S.keys.size && scr() === 'adjust') {
        var e = m.camera.matrixWorld.elements, h = m.headGroup.matrixWorld.elements, r = m.renderer.domElement.getBoundingClientRect();
        sig = S.ver + '|' + e.join(',') + '|' + h.join(',') + '|' + r.left + ',' + r.top + ',' + r.width + ',' + r.height + '|' + (state._hair3Dneutral ? 1 : 0);
      }
      if (sig !== lastSig) { lastSig = sig; draw(); } else loop();
    });
  }

  // ---- 붓 입력(쪽집게와 같은 방식으로 3D 회전을 가로챔) --------------------------------------
  function onCanvas(e) { var m = m3(); return !!(m && e.target === m.renderer.domElement); }
  function active() { return S.enabled && S.on && scr() === 'adjust'; }
  var replaying = false;
  document.addEventListener('pointerdown', function (e) {
    if (replaying || !active() || !onCanvas(e)) return;
    if (stroke) {
      // 두 번째 손가락 → 붓질 취소하고 두 손가락 이동·확대로 넘김
      var first = stroke; stroke.added.forEach(function (k) { S.keys.delete(k); }); stroke = null; S.ver++; sync(); hideCursor();
      try {
        replaying = true;
        e.target.dispatchEvent(new PointerEvent('pointerdown', { pointerId: first.id, clientX: first.x, clientY: first.y, bubbles: true, isPrimary: true, button: 0, pointerType: first.type || 'touch' }));
      } catch (er) { /* 무시 */ } finally { replaying = false; }
      return;
    }
    if (e.button !== 0) return;
    e.stopPropagation(); e.preventDefault();
    stroke = beginStroke(e);
    if (!stroke) return;
    placeCursor(e.clientX, e.clientY);
    paintAt(e.clientX, e.clientY);
  }, true);
  document.addEventListener('pointermove', function (e) {
    if (!active()) { hideCursor(); return; }
    if (stroke && e.pointerId === stroke.id) {
      e.stopPropagation(); e.preventDefault();
      placeCursor(e.clientX, e.clientY);
      paintAt(e.clientX, e.clientY);
      return;
    }
    if (!stroke && e.pointerType === 'mouse') { if (onCanvas(e)) placeCursor(e.clientX, e.clientY); else hideCursor(); }
  }, true);
  function finish(e) {
    if (!stroke || e.pointerId !== stroke.id) return;
    e.stopPropagation();
    endStroke();
    if (e.pointerType !== 'mouse') hideCursor();
  }
  window.addEventListener('pointerup', finish, true);
  window.addEventListener('pointercancel', finish, true);

  // ---- 툴바 ----------------------------------------------------------------------------------
  var ui = {};
  function sync() {
    if (ui.sel) {
      ui.sel.textContent = S.on ? L('가닥 선택 중 ✓', 'Selecting ✓') : L('가닥 선택하기', 'Select strands');
      ui.sel.classList.toggle('btn-primary', S.on);
      ui.sel.classList.toggle('btn-ghost', !S.on);
    }
    if (ui.all) ui.all.textContent = L('전체 선택', 'Select all');
    if (ui.clear) ui.clear.disabled = !S.keys.size;
    if (ui.undo) ui.undo.disabled = !S.history.length;
    if (ui.count) ui.count.textContent = (S.keys.size ? L('선택 ' + S.keys.size + '가닥 · 아래 커트·펌 조정이 이 가닥에 적용돼요', S.keys.size + ' strands selected · adjustments below apply to them') : L('선택 없음 · 가닥을 고르면 아래 조정이 그 가닥에만 들어가요', 'Nothing selected · pick strands to adjust them')) + (S.groups && S.groups.length ? L(' · 조정 묶음 ' + S.groups.length + '개', ' · ' + S.groups.length + ' adjusted sets') : '');
    if (typeof syncPanel === 'function' && S.cur) syncPanel();
    if (ui.label) ui.label.textContent = L('붓 굵기', 'Brush size');
    if (ui.val) ui.val.textContent = S.brush * 2 + 'px';
    if (ui.clear) ui.clear.textContent = L('선택 해제', 'Clear');
    if (ui.undo) ui.undo.textContent = L('↶ 되돌리기', '↶ Undo');
    loop();
  }
  function toggle(v) {
    S.on = v == null ? !S.on : !!v;
    if (S.on) {
      try { if (typeof COMB3D !== 'undefined' && COMB3D.on) COMB3D.toggle(false); } catch (e) { /* 무시 */ }
      try { if (typeof ERASE_STRAND !== 'undefined' && ERASE_STRAND.on) ERASE_STRAND.toggle(false); } catch (e) { /* 무시 */ }
      toast(L('한 손가락으로 머리 위를 칠하면 가닥이 선택돼요 · 두 손가락은 이동·확대', 'Paint over the hair with one finger to select · two fingers move / zoom'));
    } else { hideCursor(); }
    try { var c = m3() && m3().renderer.domElement; if (c) c.style.cursor = S.on ? 'none' : ''; } catch (e) { /* 무시 */ }
    sync();
  }
  // 다른 도구(빗질·쪽집게)를 켜면 선택 붓은 꺼짐
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest && e.target.closest('#comb3dBtn,#eraseStrandBtn');
    if (t && S.on) setTimeout(function () { toggle(false); }, 0);
    if (e.target && e.target.closest && e.target.closest('#langToggle')) setTimeout(sync, 0);
  }, true);

  // 감출 예전 섹션 UI
  // 섹션 칩 줄 · 좌/우/정면/후면 전환만 감춤 — 길이·펌 등 조정 컨트롤(#gyControls)은 그대로
  var LEGACY = ['#screen-adjust #angleSwitch', '#screen-adjust #gySectionBar', '#screen-adjust #gyModeBtn'];   // gyModeBtn = 23 섹션별/통합 단추
  function showLegacy(v) {
    var st = document.getElementById('strandSelectLegacyCss');
    if (v) { if (st) st.remove(); return; }
    if (st) return;
    st = document.createElement('style');
    st.id = 'strandSelectLegacyCss';
    st.textContent = LEGACY.join(',') + '{display:none !important;}' +
      '#strandSelectBar{display:flex;flex-direction:column;gap:10px;}' +
      '#strandSelectBar .ss-row{display:flex;gap:8px;}' +
      '#strandSelectBar .ss-row .btn{flex:1;font-size:13px;padding:10px;}' +
      '#strandSelectBar .ss-row .btn:disabled{opacity:.4;}' +
      '#strandSelectBar .ss-brush{display:flex;align-items:center;gap:10px;font-size:12px;}' +
      '#strandSelectBar .ss-brush input{flex:1;accent-color:#ffffff;}' +
      '#strandSelectBar .ss-dot{flex-shrink:0;border-radius:50%;background:rgba(255,255,255,.6);}' +
      '#strandSelectBar .ss-count{font-size:11px;opacity:.7;text-align:center;}';
    document.head.appendChild(st);
  }
  // 전체 선택 — 지금 모델의 모든 가닥을 한 번에 등록(되돌리기 한 묶음)
  function selectAll() {
    checkModel();
    var list = strandsNow() || [], added = [];
    for (var i = 0; i < list.length; i++) {
      var k = keyOf(list[i]);
      if (k == null || S.keys.has(k)) continue;
      S.keys.add(k); added.push(k);
    }
    if (added.length) {
      S.history.push(added);
      if (S.history.length > S.maxUndo) S.history.shift();
      S.ver++;
    }
    sync();
  }
  function mount() {
    var host = document.querySelector('#screen-adjust .adjust-controls');
    if (!host || document.getElementById('strandSelectBar')) return;
    showLegacy(false);
    var bar = document.createElement('div');
    bar.id = 'strandSelectBar';
    bar.innerHTML =
      '<div class="ss-row" style="display:flex;gap:6px;">' +
      '<button type="button" class="btn btn-ghost" id="ssSelectBtn" style="flex:1;font-size:14px;padding:12px;"></button>' +
      '<button type="button" class="btn btn-ghost" id="ssSelectAllBtn" style="font-size:14px;padding:12px;"></button>' +
      '</div>' +
      '<div class="ss-row">' +
        '<button type="button" class="btn btn-ghost" id="ssClearBtn"></button>' +
        '<button type="button" class="btn btn-ghost" id="ssUndoBtn"></button>' +
      '</div>' +
      '<div class="ss-brush"><span id="ssBrushLabel"></span>' +
        '<input type="range" id="ssBrush" min="' + S.minBrush + '" max="' + S.maxBrush + '" step="1" value="' + S.brush + '">' +
        '<span class="ss-dot" id="ssBrushDot"></span><span id="ssBrushVal" style="min-width:40px;text-align:right;"></span></div>' +
      '<div class="ss-count" id="ssCount"></div>';
    host.insertBefore(bar, host.firstChild);
    ui.sel = bar.querySelector('#ssSelectBtn'); ui.clear = bar.querySelector('#ssClearBtn');
    ui.undo = bar.querySelector('#ssUndoBtn'); ui.label = bar.querySelector('#ssBrushLabel');
    ui.val = bar.querySelector('#ssBrushVal'); ui.count = bar.querySelector('#ssCount');
    var range = bar.querySelector('#ssBrush'), dot = bar.querySelector('#ssBrushDot');
    function setDot() { var d = Math.max(4, Math.min(28, S.brush * 0.6)); dot.style.width = d + 'px'; dot.style.height = d + 'px'; }
    range.addEventListener('input', function () { S.brush = +range.value; setDot(); sync(); });
    ui.all = bar.querySelector('#ssSelectAllBtn');
    ui.sel.addEventListener('click', function () { toggle(); });
    ui.all.addEventListener('click', selectAll);
    ui.clear.addEventListener('click', clearAll);
    ui.undo.addEventListener('click', undo);
    setDot(); sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();


  // ===========================================================================================
  // ---- 선택 가닥 조정 (2026-12-08) — 사용자: "가닥선택하기 하고 나서 커트 펌 등의 조정이 그 선택가닥에 연결되어야 돼"
  //   · 가닥이 선택돼 있으면 아래 조정 패널(#gyControls)이 '선택 가닥'(가짜 섹션 sel)을 가리킴 → 슬라이더 값이 선택 묶음에 저장
  //   · 지금 엔진(lift0 · 17b computeAdjustedHair3DStrands)은 섹션 조정을 그리지 않으므로, 선택 묶음 값은 여기서 가닥에 직접 적용:
  //       길이(lengthStrand3D · 섹션과 같은 sectionLengthRatio) · 숱(가닥 해시로 솎음) · 컬 세기/웨이브 폭/컬 방향(curlStrand3D) · 컬러
  //     엘리베이션·텍스처·커팅라인·기법은 예전 엔진(다시 기르기) 연산이라 이 패널에서 감춤
  //   · 「선택 해제」 = 지금 묶음을 확정(조정한 값은 그 가닥에 남음) · 새로 칠하면 새 묶음
  //     같은 가닥이 여러 묶음에 들면 나중 묶음이 이김(지금 묶음은 값을 바꿨을 때만)
  //   · 끄기 STRAND_SELECT.adjust = false · 확정 묶음 전부 지우기 STRAND_SELECT.clearAdjust()
  // ===========================================================================================
  S.adjust = true;
  var DEF = { length: 50, density: 100, curl: 0, wave: 50, curlDir: 0, color: null };
  S.SUPPORTED = ['length', 'density', 'curl', 'wave', 'curlDir', 'color'];
  var gid = 0;
  function newGroup(keys) { return { id: ++gid, keys: keys || new Set(), p: Object.assign({}, DEF), v: 0 }; }
  S.groups = [];                 // 확정된 묶음
  S.cur = newGroup(S.keys);      // 지금 칠하는 묶음 — keys는 S.keys 그 자체
  function changed(p) { for (var k in DEF) if (p[k] !== DEF[k] && !(p[k] == null && DEF[k] == null)) return true; return false; }
  S.err = [];
  function logErr(where, e) { var m = where + ': ' + (e && e.message || e); if (S.err.length < 50) S.err.push(m); try { FALLBACK.err('62 선택 가닥 조정 ' + where, e); } catch (x) { console.warn('[가닥 선택]', m); } }

  // 가짜 섹션 'sel' — 조정 패널이 그대로 그리게
  try {
    if (typeof SECTIONS !== 'undefined' && !SECTIONS.sel) {
      SECTIONS.sel = Object.assign({}, SECTIONS.crown || {}, { id: 'sel', label: '선택 가닥', labelEn: 'SELECTED', desc: '붓으로 고른 가닥',
        visibleIn: ['front', 'left', 'right', 'back'], params: ['length', 'curl'], defaults: Object.assign({ technique: 'uniform', elevation: 0, texture: 0 }, DEF) });
    }
    if (typeof state !== 'undefined' && state.sections) state.sections.sel = S.cur.p;
  } catch (e) { logErr('섹션 등록', e); }
  // 이 패널에서 안 먹는 손잡이는 감춤(무반응 슬라이더 금지)
  try {
    if (typeof gyParamAppliesTo === 'function') {
      var _ap = gyParamAppliesTo;
      gyParamAppliesTo = function (pm, secId) { if (secId === 'sel') return S.SUPPORTED.indexOf(pm.key) >= 0; return _ap.apply(this, arguments); }; // eslint-disable-line no-global-assign
    }
    if (typeof gyBuildTechniqueSelect === 'function') {
      var _ts = gyBuildTechniqueSelect;
      gyBuildTechniqueSelect = function (secId) { if (secId === 'sel') return document.createElement('span'); return _ts.apply(this, arguments); }; // eslint-disable-line no-global-assign
    }
    /* 23 섹션 통합 모드(state.gyAllMode)가 켜져 있으면 buildGyControls가 '모든 섹션 평균' 패널을 그려서
       선택 가닥 슬라이더가 안 나왔음(로그: gyrange-sel-length 없음) — 'sel'일 때는 통합 모드를 잠깐 끄고 섹션별 패널로 그림 */
    if (typeof buildGyControls === 'function') {
      var _bgc = buildGyControls;
      var selBuild = function () {
        if (typeof state !== 'undefined' && state.activePanelSection === 'sel') {
          var was = state.gyAllMode; state.gyAllMode = false;
          try { return _bgc.apply(this, arguments); } finally { state.gyAllMode = was; }
        }
        return _bgc.apply(this, arguments);
      };
      window.buildGyControls = selBuild; buildGyControls = selBuild; // eslint-disable-line no-global-assign
    }
    if (typeof gyBuildRecipeNote === 'function') {
      var _rn = gyBuildRecipeNote;
      gyBuildRecipeNote = function (secId) { if (secId === 'sel') return document.createElement('span'); return _rn.apply(this, arguments); }; // eslint-disable-line no-global-assign
    }
    /* (2026-12-13) 선택 가닥 염색 — 06의 컬러 칸은 늘 gyColorEditor('all')(머리 전체 범위)로 그려서,
       선택 중에 색을 골라도 sel 묶음(S.cur.p.color)엔 안 들어가고 SECTION_ORDER 섹션 색만 바뀌었음
       → 전체 염색이 되거나, 3D 다시 그리기가 안 불려 아예 안 보임. 'sel'일 땐 범위를 'sel'로 그림.
       gyApplyDye('sel')는 state.sections.sel(= S.cur.p)에 색을 쓰고, 아래 값 살피기가 3D를 다시 그림 */
    if (typeof gyBuildColorBody === 'function' && typeof gyColorEditor === 'function') {
      var _cb = gyBuildColorBody;
      gyBuildColorBody = function (body, secId, sec) { // eslint-disable-line no-global-assign
        if (secId !== 'sel') return _cb.apply(this, arguments);
        var cur = (sec && sec.color) || null;
        var hint = document.createElement('div'); hint.className = 'gy-ctrl-hint';
        hint.textContent = L('고른 가닥에만 염색돼요', 'Dye applies to selected strands only');
        body.appendChild(hint);
        body.appendChild(gyColorEditor('sel', cur));
        if (cur) {
          var clr = document.createElement('button'); clr.type = 'button'; clr.className = 'btn btn-ghost';
          clr.textContent = L('선택 가닥 염색 해제', 'Remove dye on selection'); clr.style.cssText = 'margin-top:6px;';
          clr.onclick = function () { gyClearDye('sel'); };
          body.appendChild(clr);
        }
      };
    } else logErr('컬러 칸 연결', new Error('gyBuildColorBody/gyColorEditor 없음'));
  } catch (e) { logErr('패널 손잡이 거르기', e); }

  // 패널을 '선택 가닥'으로 / 되돌리기
  var prevPanel = null;
  function syncPanel() {
    try {
      if (typeof state === 'undefined' || !state.sections) return;
      state.sections.sel = S.cur.p;
      var want = S.adjust && S.keys.size > 0;
      if (want && state.activePanelSection !== 'sel') {
        prevPanel = state.activePanelSection; state.activePanelSection = 'sel';
        if (typeof buildGyPanel === 'function') buildGyPanel();
        var ok = !!document.getElementById('gyrange-sel-length');
        console.log('[가닥 선택·조정] 조정 패널 → 선택 가닥(' + S.keys.size + '가닥)' + (ok ? '' : ' ⚠ 길이 슬라이더가 안 그려짐'));
        if (!ok) logErr('패널', new Error('선택 가닥 슬라이더(gyrange-sel-length) 없음'));
      }
      else if (!want && state.activePanelSection === 'sel') { state.activePanelSection = prevPanel && prevPanel !== 'sel' ? prevPanel : 'crown'; if (typeof buildGyPanel === 'function') buildGyPanel(); console.log('[가닥 선택·조정] 조정 패널 → ' + state.activePanelSection + '(선택 없음)'); }
    } catch (e) { logErr('패널 바꾸기', e); }
  }

  // 슬라이더 입력을 직접 받음 — 선택이 있으면 어느 섹션 이름으로 들어와도 선택 묶음에 씀(패널이 다른 섹션으로 돌아가 있던 경우 포함)
  function onSelChange(key, val, how) {
    if (typeof state !== 'undefined' && state.sections) state.sections.sel = S.cur.p;
    S.cur.v++; S.ver++; lastP = JSON.stringify(S.cur.p);
    chLog(key, val, how); refresh3D(); sync();
  }
  var chT = 0;
  function chLog(key, val, how) { var t = Date.now(); if (t - chT < 400) return; chT = t; console.log('[가닥 선택·조정] ' + key + ' = ' + val + ' (' + how + ') · 선택 ' + S.keys.size + '가닥'); }
  try {
    if (typeof onGySlider === 'function') {
      var _ogs = onGySlider;
      onGySlider = function (secId, key, val) { // eslint-disable-line no-global-assign
        if (S.adjust && S.keys.size && secId !== 'sel') {
          console.warn('[가닥 선택·조정] ⚠ 선택 중인데 슬라이더가 ' + secId + ' 섹션으로 들어옴 → 선택 가닥으로 돌림');
          syncPanel(); secId = 'sel';
        }
        var r = _ogs.call(this, secId, key, val);
        if (secId === 'sel') onSelChange(key, val, '슬라이더');
        return r;
      };
    } else logErr('슬라이더 연결', new Error('onGySlider 없음'));
  } catch (e) { logErr('슬라이더 연결', e); }

  function groupFor(st) {
    var k = keyOf(st); if (!k) return null;
    if (S.cur.keys.has(k) && changed(S.cur.p)) return S.cur;
    for (var i = S.groups.length - 1; i >= 0; i--) if (S.groups[i].keys.has(k)) return S.groups[i];
    return null;
  }
  var cache = new WeakMap(), stat = { n: 0, cut: 0, len: 0, curl: 0, color: 0, fail: 0 };
  function adjustOne(st, g) {
    var sig = g.id + ':' + g.v, hit = cache.get(st);
    if (hit && hit.sig === sig) { if (hit.f) for (var fk in hit.f) stat[fk] += hit.f[fk]; return hit.out; }
    var s0 = { cut: stat.cut, len: stat.len, curl: stat.curl, color: stat.color };
    var done = function (o) { var f = {}; for (var k in s0) if (stat[k] !== s0[k]) f[k] = stat[k] - s0[k]; cache.set(st, { sig: sig, out: o, f: f }); return o; };
    var p = g.p, out = st, pts = st.pts;
    try {
      if (typeof p.density === 'number' && p.density < 100) {
        var h = typeof st._ch === 'number' ? st._ch : (typeof _cutHash01 === 'function' ? _cutHash01(st) : 0);
        if (h > Math.max(0, p.density) / 100) { stat.cut++; return done(null); }
      }
      if (typeof p.length === 'number' && p.length !== DEF.length && typeof lengthStrand3D === 'function') {
        var ratio = (typeof sectionLengthRatio === 'function') ? sectionLengthRatio('sel', p.length) : 1;
        var q = lengthStrand3D(pts, ratio); if (q && q.length >= 2) { pts = q; stat.len++; }
      }
      if (typeof p.curl === 'number' && p.curl > 0 && typeof curlStrand3D === 'function') {
        var c = curlStrand3D(pts, p.curl, (typeof p.wave === 'number' ? p.wave : 50) / 100, typeof p.curlDir === 'number' ? p.curlDir : 0);
        if (c && c.length >= 2) { pts = c; stat.curl++; }
      }
      if (pts !== st.pts || p.color) {
        out = Object.assign({}, st, { pts: pts });
        if (p.color) { out.color = p.color; out.dye = p.color; out.colors = null; stat.color++; }
      }
    } catch (e) { stat.fail++; logErr('가닥 조정', e); out = st; }
    return done(out);
  }
  if (typeof computeAdjustedHair3DStrands === 'function') {
    var _cah = computeAdjustedHair3DStrands;
    computeAdjustedHair3DStrands = function () { // eslint-disable-line no-global-assign
      var out = _cah.apply(this, arguments);
      try {
        if (!S.enabled || !S.adjust || !Array.isArray(out) || (!S.groups.length && !changed(S.cur.p))) { if (S._wantLog) { S._wantLog = false; console.log('[가닥 선택·조정] 계산 — 바꾼 값 없음(기본값: 길이 50 · 숱 100 · 컬 0)'); } return out; }
        checkModel();
        stat = { n: 0, cut: 0, len: 0, curl: 0, color: 0, fail: 0 };
        var res = [];
        for (var i = 0; i < out.length; i++) {
          var g = groupFor(out[i]); if (!g) { res.push(out[i]); continue; }
          stat.n++; var a = adjustOne(out[i], g); if (a) res.push(a);
        }
        S.lastStat = stat; S._calls = (S._calls || 0) + 1;
        if (S._wantLog) {
          S._wantLog = false;
          if (!stat.n) console.warn('[가닥 선택·조정] ⚠ 조정할 가닥 0 — 그려지는 가닥과 선택 열쇠가 안 맞음 · 선택 ' + S.keys.size + ' · 그려지는 ' + out.length);
          else console.log('[가닥 선택·조정] 계산 — 조정 가닥 ' + stat.n + '/' + out.length + ' (길이 ' + stat.len + ' · 컬 ' + stat.curl + ' · 숱으로 뺌 ' + stat.cut + ' · 색 ' + stat.color + (stat.fail ? ' · ⚠ 실패 ' + stat.fail : '') + ') · 값 ' + JSON.stringify(S.cur.p));
        }
        return res;
      } catch (e) { logErr('계산 감싸기', e); return out; }
    };
  }
  if (typeof adjFilterSig === 'function') {
    var _afs = adjFilterSig;
    adjFilterSig = function () { var s = _afs.apply(this, arguments); return (S.groups.length || changed(S.cur.p)) ? s + '|ss' + adjSig() : s; }; // eslint-disable-line no-global-assign
  }
  function adjSig() { return S.groups.map(function (g) { return g.id + ':' + g.v; }).join(',') + '|' + S.cur.id + ':' + S.cur.v + ':' + S.cur.keys.size; }

  // 슬라이더·색이 sel 값을 바꿨는지 살핌 → 판 번호 올리고 3D 다시
  var lastP = '';
  setInterval(function () {
    try {
      if (scr() !== 'adjust') return;
      var ps = JSON.stringify(S.cur.p);
      if (ps !== lastP) {
        var first = lastP === ''; lastP = ps; if (first) return;
        S.cur.v++; S.ver++; chLog('?', ps, '값 살피기');
        if (S.keys.size || S.groups.length) refresh3D();
        sync();
      }
    } catch (e) { logErr('값 살피기', e); }
  }, 150);
  var rt = 0;
  function refresh3D() {
    if (rt) return;
    rt = setTimeout(function () {
      rt = 0;
      try { if (typeof ADJUST3D !== 'undefined' && ADJUST3D.on && scr() === 'adjust') ADJUST3D.refresh(); } catch (e) { logErr('3D 다시 그리기', e); }
      try { if (scr() === 'model3d' && typeof setupModel3DScreen === 'function') setupModel3DScreen(); } catch (e) { /* 무시 */ }
      S._wantLog = true;   // 다음 계산 때 결과를 찍음(계산은 3D가 다시 만들 때 불림)
      setTimeout(function () { if (S._wantLog) { S._wantLog = false; console.warn('[가닥 선택·조정] ⚠ 3D를 다시 그리라고 했는데 1.5초 안에 가닥 계산이 안 불림 — 조정 3D(ADJUST3D)가 꺼졌거나 다른 화면'); } }, 1500);
    }, 60);
  }
  S.clearAdjust = function () { S.groups.length = 0; S.cur.p = Object.assign({}, DEF); S.cur.v++; S.ver++; syncPanel(); if (typeof buildGyPanel === 'function' && state.activePanelSection === 'sel') buildGyPanel(); refresh3D(); sync(); };
  S.adjustReport = function () {
    return ['확정 묶음 ' + S.groups.length + '개: ' + S.groups.map(function (g) { return g.keys.size + '가닥 ' + JSON.stringify(g.p); }).join(' / '),
            '지금 묶음: ' + S.cur.keys.size + '가닥 ' + JSON.stringify(S.cur.p) + (changed(S.cur.p) ? '' : ' (아직 안 바꿈)'),
            '마지막 계산: ' + JSON.stringify(S.lastStat || null),
            S.err.length ? '⚠ 오류: ' + S.err.join(' / ') : '오류 없음'];
  };

  // ---- 바깥에서 쓰는 것 ----------------------------------------------------------------------
  S.toggle = toggle; S.selectAll = selectAll; S.undo = undo; S.clear = clearAll; S.isSelected = isSelected; S.showLegacy = showLegacy;
  S.setBrush = function (px) { S.brush = Math.max(S.minBrush, Math.min(S.maxBrush, px | 0)); var r = document.getElementById('ssBrush'); if (r) r.value = S.brush; sync(); };
  S.status = function () { return { depth: S._dbg && S._dbg.depth, center: S._dbg && S._dbg.center, err: S._depthErr || null, occlude: S.occlude }; };
  S.selected = function () { checkModel(); return S.keys.size ? strandsNow().filter(isSelected) : []; };
  return S;
})();
