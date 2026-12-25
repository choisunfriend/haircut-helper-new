/* ==========================================================================
 * 63-shape-spec.js — [전체 가닥] 등록할 때 보이는 가닥을 하나도 빼지 않고 저장하고, 입힐 때 그대로 옮겨 그림 (2026-12-25)
 *
 * 왜: 12-24판은 10가닥쯤을 다발로 묶어 대표 하나를 저장하고, 마네킹 뿌리마다 복사해 무작위로 흩었음 → 산발(이웃 각도 7° → 21°).
 *   사용자: "인위적으로 다발의 대표가닥을 적용하고 복사한 다음에 흩어서 생기는 문제. 내가 추구하던 방향과 전혀 달라. 전체가닥을 다 저장"
 *   → 대표 · 복사 · 흩어짐 · 마네킹 뿌리 고르기를 모두 없앰.
 *
 * 저장: 가닥마다 휘는 곳의 점만(tolCm 안) → qCm 단위 정수 → 앞 점과의 차이 → gzip.
 *   잰 값(12-25): 생머리 24,580가닥 약 550KB · 짧은 펌 26,379가닥 약 800KB · 원본과의 차이 99%의 점이 0.06cm 안.
 *   · 가닥 데이터는 기기의 IndexedDB(gyeol-strand-store) · 스타일(localStorage)에는 spec.shape = { v:2, id, n, … } 표만
 *   · 스타일을 지우면 가닥 데이터도 지움 · 스타일 JSON 내보내기에는 가닥까지 같이 담고, 불러오면 다시 보관함으로
 * 입힐 때: 등록 때 두상 → 손님 두상의 폭·높이·깊이 비율로만 옮김. "마네킹 모델" 자리에 이 가닥을 통째로 끼워
 *   색·숱·빗질·지우기·3D 화면은 원래 코드가 그대로 처리. 슬라이더는 "등록 때 값에서 움직인 만큼만".
 * 가닥 데이터가 이 기기에 없으면(살롱 업로드 등) 예전처럼 숫자(cm)로 입힘. 12-24판(shape.v 1 · 대표 다발)도 숫자로 입힘 → 다시 등록할 것.
 * 끄기: SHAPE_SPEC.on=false · SHAPE_SPEC.apply=false(입히기만) · 상태 SHAPE_SPEC.lines().join('\n') · 재기 SHAPE_SPEC.selfTest()
 * 자리: 맨 끝(17b·24·36·37·47·62 다음).
 * ========================================================================== */
var SHAPE_SPEC = (function () {
  'use strict';
  var W = window, TAG = '[전체 가닥]';
  var S = Object.assign({
    on: true, apply: true,
    tolCm: 0.05, qCm: 0.05,   // 점 줄이기 허용 오차 · 좌표 단위 (0.1로 하면 나란한 생머리가 한 줄로 겹쳐 틈이 보임)
    spanCm: 1,                // 풀 때 긴 마디를 이 길이로 나눔(사진 색 · 가림 판정이 점마다라서)
    keepDecoded: 2            // 풀어 둔 스타일 수
  }, W.SHAPE_SPEC || {});
  var ST = S.stats = { built: null, drawn: 0, loadMs: 0, err: null };
  var VIEWS = ['front', 'left', 'right', 'back'];
  var RAW = {}, DEC = {}, LRU = [], SAVED = {}, LOST = {}, LOADING = {};

  function L(ko, en) { try { return typeof uiLang !== 'undefined' && uiLang === 'en' ? en : ko; } catch (e) { return ko; } }
  function toast(t) { try { if (typeof showToast === 'function') showToast(t); } catch (e) {} }
  function bump() { try { ADJ_CACHE.bump(); } catch (e) {} }
  function env(m) {
    var E = null; try { E = getScalpEllipsoid(); } catch (e) {}
    if (!E || !(E.a > 0 && E.b > 0 && E.c > 0)) return null;
    var cm = 0; try { cm = modelCmPerUnit(); } catch (e) {}
    return { a: E.a, b: E.b, c: E.c, CY: m && isFinite(m.CY) ? +m.CY : (typeof SCALP_CENTER_Y !== 'undefined' ? +SCALP_CENTER_Y : 0.15), cm: cm > 0 ? cm : 16.4 };
  }

  /* ── 점 줄이기(RDP) — P: [x,y,z,…] cm · 남길 점 번호 ─────────────────────── */
  function thin(P, n, tol) {
    var keep = new Uint8Array(n), st = [0, n - 1], t2 = tol * tol, out = [], i; keep[0] = keep[n - 1] = 1;
    while (st.length) {
      var b = st.pop(), a = st.pop(); if (b - a < 2) continue;
      var ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2], vx = P[b * 3] - ax, vy = P[b * 3 + 1] - ay, vz = P[b * 3 + 2] - az, vv = vx * vx + vy * vy + vz * vz, mx = t2, mi = -1;
      for (i = a + 1; i < b; i++) {
        var wx = P[i * 3] - ax, wy = P[i * 3 + 1] - ay, wz = P[i * 3 + 2] - az, u = vv > 0 ? (wx * vx + wy * vy + wz * vz) / vv : 0; u = u < 0 ? 0 : u > 1 ? 1 : u;
        var dx = wx - u * vx, dy = wy - u * vy, dz = wz - u * vz, d = dx * dx + dy * dy + dz * dz; if (d > mx) { mx = d; mi = i; }
      }
      if (mi > 0) { keep[mi] = 1; st.push(a, mi, mi, b); }
    }
    for (i = 0; i < n; i++) if (keep[i]) out.push(i);
    return out;
  }

  /* ── 싣기 — 'GYF1' + 머리말 길이(uint32) + 머리말(JSON) + 묶음(개수 · 섹션 · 사진 · 뿌리 xyz · 차이 xyz) ── */
  function Bytes(cap) { this.a = new Uint8Array(cap || 65536); this.n = 0; }
  Bytes.prototype.u8 = function (v) { if (this.n >= this.a.length) { var b = new Uint8Array(this.a.length * 2); b.set(this.a); this.a = b; } this.a[this.n++] = v; };
  Bytes.prototype.vu = function (v) { while (v > 127) { this.u8((v & 127) | 128); v = Math.floor(v / 128); } this.u8(v); };
  Bytes.prototype.vi = function (v) { this.vu(v >= 0 ? v * 2 : -v * 2 - 1); };
  Bytes.prototype.done = function () { return this.a.subarray(0, this.n); };
  function spread(v) { var r = 0, b; for (b = 0; b < 8; b++) r += ((v >> b) & 1) * Math.pow(8, b); return r; }
  function encode(strands, E) {
    var q = S.qCm, items = [], secs = [], i, j, k, src = 0;
    for (i = 0; i < strands.length; i++) {
      var s = strands[i], p = s && s.pts; if (!p || p.length < 2) continue; src += p.length;
      var P = new Float64Array(p.length * 3), n = 0;
      for (j = 0; j < p.length; j++) { var x = p[j].x * E.cm, y = (p[j].y - E.CY) * E.cm, z = p[j].z * E.cm; if (!isFinite(x + y + z)) continue; P[n * 3] = x; P[n * 3 + 1] = y; P[n * 3 + 2] = z; n++; }
      if (n < 2) continue;
      var kp = thin(P, n, S.tolCm), Q = new Int32Array(kp.length * 3);
      for (j = 0; j < kp.length; j++) for (k = 0; k < 3; k++) Q[j * 3 + k] = Math.round(P[kp[j] * 3 + k] / q);
      var sec = s.sec || 'crown', si = secs.indexOf(sec); if (si < 0) si = secs.push(sec) - 1;
      var vi = VIEWS.indexOf(s.srcAngle), c = [0, 1, 2].map(function (w) { return Math.max(0, Math.min(255, Math.floor(Q[w] * q / 0.4) + 128)); });
      items.push({ Q: Q, sec: si, view: vi < 0 ? 255 : vi, key: spread(c[0]) + 2 * spread(c[1]) + 4 * spread(c[2]) });
    }
    items.sort(function (a, b) { return a.key - b.key; });                  // 가까운 뿌리끼리 — 압축이 잘 되게
    var cnt = new Bytes(), sb = new Bytes(), vb = new Bytes(), R = [new Bytes(), new Bytes(), new Bytes()], D = [new Bytes(262144), new Bytes(262144), new Bytes(262144)], last = [0, 0, 0], np = 0;
    items.forEach(function (it) {
      var Q = it.Q, m = Q.length / 3, a, b; cnt.vu(m); sb.u8(it.sec); vb.u8(it.view); np += m;
      for (b = 0; b < 3; b++) { R[b].vi(Q[b] - last[b]); last[b] = Q[b]; for (a = 1; a < m; a++) D[b].vi(Q[a * 3 + b] - Q[a * 3 - 3 + b]); }
    });
    var parts = [cnt, sb, vb].concat(R, D).map(function (b) { return b.done(); });
    var H = new TextEncoder().encode(JSON.stringify({ q: q, ax: [E.a * E.cm, E.b * E.cm, E.c * E.cm], n: items.length, pts: np, secs: secs, len: parts.map(function (b) { return b.length; }) }));
    var tot = 8 + H.length; parts.forEach(function (b) { tot += b.length; });
    var out = new Uint8Array(tot), o = 8 + H.length; out.set([71, 89, 70, 49]); new DataView(out.buffer).setUint32(4, H.length, true); out.set(H, 8);
    parts.forEach(function (b) { out.set(b, o); o += b.length; });
    return { raw: out, n: items.length, pts: np, src: src };
  }
  /* 풀기 — 두상 반지름으로 나눈 좌표(Float32) */
  function decode(raw) {
    if (!raw || raw.length < 12 || raw[0] !== 71 || raw[1] !== 89 || raw[2] !== 70 || raw[3] !== 49) throw new Error('가닥 데이터 형식이 아님');
    var hl = new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(4, true), H = JSON.parse(new TextDecoder().decode(raw.subarray(8, 8 + hl)));
    var o = 8 + hl, at = H.len.map(function (l) { var s = o; o += l; return s; }); if (o > raw.length) throw new Error('가닥 데이터가 잘림');
    function rd(k) { var i = at[k]; return function () { var v = 0, m = 1, b; do { b = raw[i++]; v += (b & 127) * m; m *= 128; } while (b & 128); return v; }; }
    function rs(k) { var u = rd(k); return function () { var v = u(); return v % 2 ? -(v + 1) / 2 : v / 2; }; }
    var cnt = rd(0), R = [rs(3), rs(4), rs(5)], D = [rs(6), rs(7), rs(8)], N = H.n, C = new Uint32Array(N), P = new Float32Array(H.pts * 3), last = [0, 0, 0], f = H.ax.map(function (v) { return H.q / v; }), w = 0, i, j, k;
    for (i = 0; i < N; i++) {
      var m = C[i] = cnt(); if ((w + m) * 3 > P.length) throw new Error('가닥 데이터의 점 수가 안 맞음');
      for (k = 0; k < 3; k++) { var v = last[k] += R[k](); P[w * 3 + k] = v * f[k]; for (j = 1; j < m; j++) { v += D[k](); P[(w + j) * 3 + k] = v * f[k]; } }
      w += m;
    }
    return { n: N, cnt: C, P: P, ax: H.ax, secs: H.secs, sec: raw.subarray(at[1], at[1] + N), view: raw.subarray(at[2], at[2] + N) };
  }
  function hashOf(b) { var h = 2166136261, g = 5381, i; for (i = 0; i < b.length; i++) { h = Math.imul(h ^ b[i], 16777619); g = (Math.imul(g, 33) + b[i]) | 0; } return 'f' + (h >>> 0).toString(36) + (g >>> 0).toString(36) + b.length.toString(36); }
  S.encode = encode; S.decode = decode; S.env = env;

  /* ── 압축 · 보관함(IndexedDB) ─────────────────────────────────────────── */
  function pipe(b, T) { return new Response(new Blob([b]).stream().pipeThrough(new T('gzip'))).arrayBuffer().then(function (a) { return new Uint8Array(a); }); }
  S.pack = function (raw) { return typeof CompressionStream === 'function' ? pipe(raw, CompressionStream) : Promise.resolve(raw); };
  S.unpack = function (b) { b = b instanceof Uint8Array ? b : new Uint8Array(b); return b[0] === 31 && b[1] === 139 ? pipe(b, DecompressionStream) : Promise.resolve(b); };
  function tx(mode, fn) {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('gyeol-strand-store', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('strands'); };
      r.onerror = function () { rej(r.error); };
      r.onsuccess = function () {
        var db = r.result, t, q; try { t = db.transaction('strands', mode); q = fn(t.objectStore('strands')); } catch (e) { db.close(); rej(e); return; }
        t.oncomplete = function () { db.close(); res(q && q.result); }; t.onerror = t.onabort = function () { db.close(); rej(t.error || new Error('저장 취소됨')); };
      };
    });
  }
  S.db = {
    get: function (k) { return tx('readonly', function (s) { return s.get(k); }); },
    put: function (k, v) { return tx('readwrite', function (s) { return s.put(v, k); }); },
    del: function (k) { return tx('readwrite', function (s) { return s.delete(k); }); }
  };
  function touch(id) { var i = LRU.indexOf(id); if (i >= 0) LRU.splice(i, 1); LRU.push(id); while (LRU.length > S.keepDecoded) { var o = LRU.shift(); delete DEC[o]; if (SAVED[o]) delete RAW[o]; } }
  function dec(id) { if (!DEC[id] && RAW[id]) DEC[id] = decode(RAW[id]); if (DEC[id] && LRU[LRU.length - 1] !== id) touch(id); return DEC[id] || null; }
  S.load = function (id) {                                                  // → true(준비됨) / false(이 기기에 없음)
    if (DEC[id] || RAW[id]) return Promise.resolve(true);
    if (LOADING[id]) return LOADING[id];
    var t0 = Date.now();
    return LOADING[id] = Promise.resolve().then(function () { return S.db.get(id); }).then(function (b) { return b ? S.unpack(b) : null; }).then(function (raw) {
      if (!raw) { LOST[id] = 1; return false; }
      decode(raw); RAW[id] = raw; SAVED[id] = 1; delete LOST[id]; ST.loadMs = Date.now() - t0; return true;
    }).catch(function (e) { LOST[id] = 1; ST.err = '불러오기: ' + (e && e.message || e); console.warn(TAG + ' 가닥 데이터를 못 읽음', e); return false; })
      .then(function (ok) { delete LOADING[id]; return ok; });
  };
  function store(id) {
    if (SAVED[id] || !RAW[id]) return Promise.resolve(!!SAVED[id]);
    return S.pack(RAW[id]).then(function (z) { return Promise.resolve(S.db.put(id, z)).then(function () { SAVED[id] = 1; console.log(TAG + ' 기기에 저장 — ' + id + ' · ' + Math.round(z.length / 1024) + 'KB'); return true; }); })
      .catch(function (e) { ST.err = '저장: ' + (e && e.message || e); console.warn(TAG + ' 가닥 데이터를 기기에 저장하지 못함', e); toast(L('가닥 데이터를 기기에 저장하지 못했어요 — 앱을 닫으면 이 스타일은 숫자로만 남아요', 'Could not save the hair strands on this device')); return false; });
  }
  S.store = store;

  /* ── 등록 ─────────────────────────────────────────────────────────────── */
  function sliders() {
    var o = { sty: {}, len: {}, curl: {} };
    try { o.sty = Object.assign({}, uniformStyling() || {}); } catch (e) {}
    try { Object.keys(state.sections || {}).forEach(function (k) { var c = state.sections[k]; if (c && k !== 'sel') { if (typeof c.length === 'number') o.len[k] = c.length; o.curl[k] = c.curl || 0; } }); } catch (e) {}
    return o;
  }
  S.build = function (strands, E) {
    var t0 = Date.now(), r = encode(strands, E); if (r.n < 20) return null;
    var id = hashOf(r.raw); RAW[id] = r.raw; delete LOST[id];
    ST.built = { id: id, n: r.n, of: strands.length, src: r.src, pts: r.pts, ms: Date.now() - t0 };
    return Object.assign({ v: 2, id: id, n: r.n }, sliders());
  };
  var fresh = false;                                                        // 방금 만든 스펙이 전체 가닥 — 37 다듬기 명령은 이미 가닥에 들어 있으므로 안 붙임
  var P0 = { build: STYLE_PATHS._afterBuildSpec, adjust: STYLE_PATHS._adjust, sig: STYLE_PATHS._sigTail, beg: FLOW_SPEC._beginApply, end: FLOW_SPEC._endApply, fringe: _fringeTrimOut, mask: STRAND_BUDGET.maskFor };
  STYLE_PATHS._afterBuildSpec = function (spec) {
    P0.build.apply(this, arguments); fresh = false;
    try {
      if (!S.on || !spec || spec.shape) return;
      var full = active(), mq = false; try { mq = !!MANNEQUIN.on; } catch (e) {}
      if (!full && (mq || state.specAppliedId)) return;                     // 마네킹 · 숫자 스타일 화면은 예전 그대로
      var m = state.hair3Dneutral, E = env(m), list = m && E ? computeAdjustedHair3DStrands() : null;     // 지금 보이는 가닥(지우기 · 선택 조정 · 슬라이더까지)
      if (!list || !list.length) return;
      var sh = S.build(list, E); if (!sh) { console.warn(TAG + ' 가닥이 모자라 못 실음 — 숫자만'); return; }
      spec.shape = sh; fresh = true; console.log(S.lines()[1]);
    } catch (e) { ST.err = '등록: ' + (e && e.message || e); console.warn(TAG + ' 등록에 가닥 싣기 실패 — 숫자만', e); }
  };
  if (typeof GROOM_RECIPE !== 'undefined' && GROOM_RECIPE.capture) { var cap0 = GROOM_RECIPE.capture; GROOM_RECIPE.capture = function () { return fresh ? null : cap0.apply(this, arguments); }; }

  function refs() { var o = {}; try { STYLES.forEach(function (s) { var h = s && s.isCustom && s.spec && s.spec.shape; if (h && h.v === 2 && h.id) o[h.id] = 1; }); } catch (e) {} return o; }
  function b64(b) { var s = '', i; for (i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
  function unb64(t) { var s = atob(t), b = new Uint8Array(s.length), i; for (i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b; }
  /* 불러온 JSON에 담겨 온 가닥 → 보관함으로(스타일 저장소에는 표만 남김) */
  function absorb() {
    try { STYLES.forEach(function (s) { var h = s && s.isCustom && s.spec && s.spec.shape; if (!h || h.v !== 2 || typeof h.d !== 'string') return;
      var d = h.d, id = h.id; delete h.d; if (RAW[id] || DEC[id]) return;
      delete LOST[id]; LOADING[id] = Promise.resolve().then(function () { return S.unpack(unb64(d)); }).then(function (raw) { decode(raw); RAW[id] = raw; return store(id).then(function () { return true; }); })
        .catch(function (e) { LOST[id] = 1; ST.err = '불러온 파일: ' + (e && e.message || e); console.warn(TAG + ' 파일에 담긴 가닥을 못 읽음', e); return false; }).then(function (ok) { delete LOADING[id]; return ok; });
    }); } catch (e) { ST.err = String(e && e.message || e); }
  }
  var had = refs(), save0 = saveCustomStylesToStorage;
  saveCustomStylesToStorage = function () { // eslint-disable-line no-global-assign
    absorb(); var r = save0.apply(this, arguments), now = refs(); fresh = false;
    Object.keys(now).forEach(function (id) { if (!LOADING[id]) store(id); });
    Object.keys(had).forEach(function (id) { if (!now[id]) { delete RAW[id]; delete DEC[id]; delete SAVED[id]; Promise.resolve().then(function () { return S.db.del(id); }).catch(function () {}); } });   // 지운 스타일
    had = now; return r;
  };
  if (typeof loadCustomStylesFromStorage === 'function') { var load0 = loadCustomStylesFromStorage; loadCustomStylesFromStorage = function () { var r = load0.apply(this, arguments); had = Object.assign(had, refs()); return r; }; } // eslint-disable-line no-global-assign

  /* 스타일 JSON 내보내기 — 가닥까지 한 파일에 */
  if (typeof STYLE_IO !== 'undefined' && STYLE_IO.exportJson) {
    STYLE_IO.maxJsonBytes = Math.max(STYLE_IO.maxJsonBytes || 0, 16 * 1024 * 1024);
    var exp0 = STYLE_IO.exportJson;
    STYLE_IO.exportJson = function () {
      var st = null, self = this, args = arguments; try { st = state.selectedStyle; if (!(st && st.isCustom)) st = STYLES.find(function (s) { return s.isCustom && (s.specId === state.specAppliedId || s.id === state.specAppliedId); }); } catch (e) {}
      var h = st && st.isCustom && st.spec && st.spec.shape; if (!h || h.v !== 2) return exp0.apply(self, args);
      S.load(h.id).then(function (ok) { if (ok && !RAW[h.id]) return S.db.get(h.id).then(S.unpack).then(S.pack); return ok ? S.pack(RAW[h.id]) : null; }).then(function (z) {
        if (z) h.d = b64(z); else toast(L('이 기기에 가닥 데이터가 없어 숫자만 내보내요', 'Strands are not on this device — exporting numbers only'));
        try { exp0.apply(self, args); } finally { delete h.d; }
      }).catch(function (e) { delete h.d; console.warn(TAG + ' 내보내기 실패', e); toast(L('스타일을 내보내지 못했어요', 'Could not export the style')); });
      return true;
    };
  }

  /* ── 입히기 ───────────────────────────────────────────────────────────── */
  var pend = null;
  function shapeOf(id) { try { var sp = id && typeof getStyleSpec === 'function' ? getStyleSpec(id) : null, h = sp && sp.shape; return h && h.v === 2 && h.id ? h : null; } catch (e) { return null; } }
  function active() { if (!S.on || !S.apply) return null; var h = null; try { h = shapeOf(pend || state.specAppliedId); } catch (e) {} return h && (DEC[h.id] || RAW[h.id]) ? h : null; }
  S.active = active;

  /* 이 손님 두상에 옮긴 가닥 */
  function place(D, E, colorOf) {
    var out = new Array(D.n), w = 0, i, j, k, ax = E.a * E.cm, ay = E.b * E.cm, az = E.c * E.cm;
    for (i = 0; i < D.n; i++) {
      var pts = [], m = D.cnt[i], P = D.P, px = 0, py = 0, pz = 0;
      for (j = 0; j < m; j++, w++) {
        var x = P[w * 3], y = P[w * 3 + 1], z = P[w * 3 + 2];
        if (j) { var d = Math.hypot((x - px) * ax, (y - py) * ay, (z - pz) * az), n = Math.min(60, Math.ceil(d / S.spanCm)); for (k = 1; k < n; k++) pts.push({ x: (px + (x - px) * k / n) * E.a, y: E.CY + (py + (y - py) * k / n) * E.b, z: (pz + (z - pz) * k / n) * E.c }); }
        pts.push({ x: x * E.a, y: E.CY + y * E.b, z: z * E.c }); px = x; py = y; pz = z;
      }
      var sec = D.secs[D.sec[i]] || 'crown';
      out[i] = { pts: pts, sec: sec, srcAngle: VIEWS[D.view[i]] || 'front', color: colorOf(sec), colors: null, mannequin: true, _full: true };
    }
    return out;
  }
  S.place = place;
  var memo = new WeakMap();
  function fullModel(m) {
    var h = active(); if (!h || !m || !m.strands || m._fullId) return m;
    var E = env(m); if (!E) return m;
    var key = [h.id, E.a, E.b, E.c, E.CY].join(), hit = memo.get(m); if (hit && hit.key === key) return hit.m;
    try {
      var col = {}, any = null, i, s; for (i = 0; i < m.strands.length; i++) { s = m.strands[i]; if (s.color) { any = any || s.color; if (!col[s.sec]) col[s.sec] = s.color; } }
      var list = place(dec(h.id), E, function (k) { return col[k] || any || '#1a1a1a'; }), f = Object.assign({}, m, { strands: list, mannequin: true, _fullId: h.id });
      ST.drawn = list.length; memo.set(m, { key: key, m: f }); return f;
    } catch (e) { ST.err = '입히기: ' + (e && e.message || e); LOST[h.id] = 1; delete RAW[h.id]; delete DEC[h.id]; console.warn(TAG + ' 입히기 실패 — 숫자로', e); return m; }
  }
  var PD = Object.getOwnPropertyDescriptor(state, 'hair3Dneutral');
  if (PD && PD.get) Object.defineProperty(state, 'hair3Dneutral', { enumerable: true, configurable: true, get: function () { return fullModel(PD.get.call(this)); }, set: function (v) { PD.set.call(this, v); } });
  else console.warn(TAG + ' hair3Dneutral 접근자를 못 찾음 — 입히기가 안 됨');

  function moved(s, sh, lenO, styO) {                                       // 슬라이더 — 등록 때 값에서 움직인 만큼만
    var g = s.pts, cur = (state.sections && state.sections[s.sec]) || {}, base = sh.sty || {}, sty = {};
    try { sty = (styO != null ? styO : uniformStyling()) || stylingForRoot(s.pts[0]) || {}; } catch (e) {}
    try {
      var L0 = sh.len && sh.len[s.sec], L1 = typeof lenO === 'number' ? lenO : cur.length;
      if (typeof L0 === 'number' && typeof L1 === 'number' && L0 !== L1) { var r = sectionLengthRatio(s.sec, L1) / (sectionLengthRatio(s.sec, L0) || 1); if (isFinite(r) && Math.abs(r - 1) > 1e-6) g = lengthStrand3D(g, r); }
      var curl = Math.max(0, cur.curl || 0), dC = curl - ((sh.curl && sh.curl[s.sec]) || 0);
      if (dC > 1) { g = curlStrand3D(g, dC, (typeof cur.wave === 'number' ? cur.wave : 50) / 100, typeof cur.curlDir === 'number' ? cur.curlDir : 0); g = gravityDroop3D(g, dC); }
      var sw = Math.max(-100, Math.min(100, (sty.sweep || 0) - (base.sweep || 0))), same = (sty.part || 0) === (base.part || 0) && (sty.partAmt || 0) === (base.partAmt || 0), pt = same ? 0 : (sty.part || 0), pa = same ? 0 : sty.partAmt;
      if (pt || sw) { g = partStrand3D(g, pt, curl, pa); g = sweepStrand3D(g, sw, curl, pt, pa); }
      var v0 = typeof base.volume === 'number' ? base.volume : 50, v1 = typeof sty.volume === 'number' ? sty.volume : 50; if (v0 !== v1) g = volumeStrand3D(g, Math.max(0, Math.min(100, 50 + v1 - v0)), s.sec);
      var fl = (sty.flow || 0) - (base.flow || 0); if (fl) g = flowCurlStrand3D(g, fl);
      var sl = (sty.sleek || 0) - (base.sleek || 0); if (sl > 0) g = sleekStrand3D(g, sl);
    } catch (e) { if (!ST.err) ST.err = '슬라이더: ' + (e && e.message || e); }
    return g && g.length >= 2 ? g : s.pts;
  }
  STYLE_PATHS._adjust = function (s, lenO, styO) {
    if (s && s._full) { var sh = active(); return sh ? moved(s, sh, lenO, styO) : s.pts; }
    return P0.adjust.apply(this, arguments);
  };
  _fringeTrimOut = function (st, pts) { return st && st._full ? pts : P0.fringe.apply(this, arguments); };   // eslint-disable-line no-global-assign
  STRAND_BUDGET.maskFor = function (m) { return m && m._fullId ? null : P0.mask.apply(this, arguments); };    // 조정 화면에서도 전부(원본 머리와 같게)
  STYLE_PATHS._sigTail = function () { var r = P0.sig.apply(this, arguments) || '', sh = active(); return sh ? r + '|full' + sh.id : r; };
  /* 길이 역산을 건너뜀 — 가닥에 이미 길이가 들어 있음. 슬라이더는 등록 때 값으로 */
  FLOW_SPEC._beginApply = function (id) {
    var c = P0.beg.apply(this, arguments), was = pend, sp = null, h = null; pend = id; ST.err = null;
    if (active()) { sp = getStyleSpec(id); h = {}; ['tipAt', 'lenCm', 'lenFallback', 'clipperZone', 'fade'].forEach(function (k) { h[k] = sp[k]; }); sp.tipAt = undefined; sp.lenCm = undefined; sp.lenFallback = sp.shape.len; sp.clipperZone = {}; sp.fade = undefined; }   // 페이드도 이미 가닥에 들어 있음
    return { c: c, sp: sp, h: h, was: was };
  };
  FLOW_SPEC._endApply = function (x) {
    if (x.h) Object.keys(x.h).forEach(function (k) { if (x.h[k] === undefined) delete x.sp[k]; else x.sp[k] = x.h[k]; });
    pend = x.was; P0.end.call(this, x.c);
  };
  /* 가닥 데이터를 먼저 꺼낸 뒤 검 — 꺼내는 동안 다른 스타일을 고르면 그쪽이 이김 */
  var turn = 0, asr0 = applyStyleSpecAndRender;
  applyStyleSpecAndRender = function (id) { // eslint-disable-line no-global-assign
    var self = this, args = arguments, h = S.on && S.apply ? shapeOf(id) : null, my = ++turn;
    if (h && state.specAppliedId !== id && !DEC[h.id] && !RAW[h.id]) {
      if (!LOST[h.id]) {
        var tag = null; try { tag = document.getElementById('adjustStyleTag'); if (tag) tag.textContent = L('가닥 불러오는 중…', 'Loading strands…'); } catch (e) {}
        S.load(h.id).then(function () { if (my === turn) applyStyleSpecAndRender.apply(self, args); });
        return null;
      }
      console.warn(TAG + ' 이 기기에 가닥 데이터가 없음 — 숫자(cm)로 입힘'); toast(L('이 기기에 가닥 데이터가 없어 비슷한 길이로만 입혔어요', 'Strands are not on this device — applied by length only'));
    }
    var r = asr0.apply(self, args);
    try { if (MANNEQUIN.on) syncMannequinBtn(); } catch (e) {}              // 버튼 표시를 지금 상태로(걸면 OFF · 풀면 ON)
    return r;
  };

  /* ── [마네킹 초기화] 버튼 (12-25) — 사용자: "마네킨 미적용모드에서 저장된건데, 처음에 마네킨모드 on으로 시작되고 있어"
   *  전체 가닥 스타일은 마네킹 머리를 하나도 안 쓰므로 버튼을 OFF로 보임. 누르면 ON = 맨 마네킹 · 다시 누르면 OFF = 그 스타일(움직인 슬라이더 · 지운 가닥까지).
   *  (안에서는 MANNEQUIN.on을 켜 둠 — 끄면 얼굴 비키기 같은 "원본 머리" 보정이 저장한 가닥을 건드림)
   *  손님 본인 머리는 스타일 화면의 [선택 안함]. 끄기 SHAPE_SPEC.mqBtn=false */
  if (S.mqBtn === undefined) S.mqBtn = true;
  var bs0 = STYLE_PATHS.btnSync, back = null;
  STYLE_PATHS.btnSync = function () {
    if (bs0) bs0.apply(this, arguments);
    try {
      if (!S.mqBtn || !active()) return;
      var b = document.getElementById('mannequinBtn'); if (!b) return;
      b.classList.remove('on'); if (b.textContent !== '마네킹 초기화 OFF') b.textContent = '마네킹 초기화 OFF';
      b.title = '저장한 가닥 그대로 · 누르면 맨 마네킹';
    } catch (e) {}
  };
  var tog0 = toggleMannequin;
  toggleMannequin = function () { // eslint-disable-line no-global-assign
    try {
      if (S.mqBtn && active() && state.specAppliedId && ORIG_MQ.bare) {     // OFF(스타일) → ON(맨 마네킹)
        var er = null; try { er = Array.from(ERASE_STRAND.keys); } catch (e) {}
        var b = { id: state.specAppliedId, sel: state.selectedStyle, photo: state._hair3Dneutral, snap: snapshotForSpec(), curl: state._globalCurl, erase: er };
        turn++; ORIG_MQ.bare(); back = b;
        try { var t = document.getElementById('adjustStyleTag'); if (t) t.textContent = L('마네킹', 'Mannequin'); } catch (e) {}
        if (typeof buildGyPanel === 'function') buildGyPanel();
        return;
      }
      var k = back; back = null;
      if (S.mqBtn && k && MANNEQUIN.on && !state.specAppliedId && k.sel === state.selectedStyle && k.photo === state._hair3Dneutral && shapeOf(k.id)) {   // ON → OFF(그 스타일로)
        S.load(shapeOf(k.id).id).then(function () {
          if (state.specAppliedId || k.photo !== state._hair3Dneutral || k.sel !== state.selectedStyle) return;
          applyStyleSpecAndRender(k.id); if (state.specAppliedId !== k.id) return;
          state.sections = k.snap.sections; state.stylingByView = k.snap.stylingByView; if (k.snap.fade && state.fade) Object.assign(state.fade, k.snap.fade); state._globalCurl = k.curl;
          try { if (typeof bindStylingToCurrentView === 'function') bindStylingToCurrentView(); } catch (e) {}
          try { if (k.erase) k.erase.forEach(function (x) { ERASE_STRAND.keys.add(x); }); } catch (e) {}
          bump(); if (typeof buildGyPanel === 'function') buildGyPanel(); combRefresh();
        });
        return;
      }
    } catch (e) { ST.err = '마네킹 버튼: ' + (e && e.message || e); console.warn(TAG + ' 마네킹 버튼 — 예전 방식으로', e); }
    return tog0.apply(this, arguments);
  };

  /* ── 재기 — 지금 보이는 가닥을 저장했다가 풀어 원본과 비교 ─────────────── */
  S.selfTest = function (strands) {
    var m = state.hair3Dneutral, E = env(m), src = (strands || computeAdjustedHair3DStrands() || []).filter(function (s) { return s && s.pts && s.pts.length >= 2; }); if (!E || !src.length) { console.warn(TAG + ' 3D를 먼저 만드세요'); return null; }
    var r = encode(src, E), D = decode(r.raw), out = place(D, E, function () { return null; }), g = new Map(), er = [], i, j, k;
    function kk(p) { return Math.round(p.x * E.cm / 0.1) + ',' + Math.round((p.y - E.CY) * E.cm / 0.1) + ',' + Math.round(p.z * E.cm / 0.1); }
    out.forEach(function (s) { var q = kk(s.pts[0]), a = g.get(q); if (!a) g.set(q, a = []); a.push(s); });
    function far(p, Q) { var b = Infinity; for (var i = 1; i < Q.length; i++) { var a = Q[i - 1], c = Q[i], x = c.x - a.x, y = c.y - a.y, z = c.z - a.z, l = x * x + y * y + z * z, u = l > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y + (p.z - a.z) * z) / l)) : 0, d = Math.hypot(p.x - a.x - u * x, p.y - a.y - u * y, p.z - a.z - u * z); if (d < b) b = d; } return b * E.cm; }
    for (i = 0; i < src.length; i += Math.max(1, Math.floor(src.length / 1500))) {
      var p = src[i].pts, c = [], q0 = p[0], best = null; for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) for (var dz = -1; dz <= 1; dz++) { var a = g.get(kk({ x: q0.x + dx * 0.1 / E.cm, y: q0.y + dy * 0.1 / E.cm, z: q0.z + dz * 0.1 / E.cm })); if (a) c = c.concat(a); }
      for (j = 0; j < c.length; j++) { var e = []; for (k = 0; k < p.length; k++) e.push(far(p[k], c[j].pts)); var w = Math.max.apply(null, e); if (!best || w < best.w) best = { w: w, e: e }; }
      if (best) er = er.concat(best.e); else er.push(99);
    }
    er.sort(function (a, b) { return a - b; });
    var o = { 원본가닥: src.length, 푼가닥: out.length, 점: r.src + ' → ' + r.pts, '차이 중앙(cm)': +er[er.length >> 1].toFixed(3), '차이 99%(cm)': +er[Math.floor(er.length * 0.99)].toFixed(3), '차이 최대(cm)': +er[er.length - 1].toFixed(3) };
    console.log(TAG + ' 되돌려 보기 ' + JSON.stringify(o)); return o;
  };
  S.lines = function () {
    var b = ST.built, sh = active();
    return [TAG + ' ' + (S.on ? '켜짐' : '꺼짐') + ' · 지금 걸린 가닥: ' + (sh ? sh.n + '개 전부(' + sh.id + ')' : '없음') + (ST.err ? ' · ⚠ ' + ST.err : ''),
      TAG + (b ? ' 등록 — 보이는 가닥 ' + b.of + '개 → 저장 ' + b.n + '개 · 점 ' + b.src + ' → ' + b.pts + ' · ' + b.ms + 'ms' : ' 아직 등록 없음')];
  };
  console.log(TAG + ' 설치 — 등록하면 보이는 가닥을 전부 기기에 저장하고, 입힐 때 그대로 옮겨 그림. 끄기 SHAPE_SPEC.on=false');
  return S;
})();
