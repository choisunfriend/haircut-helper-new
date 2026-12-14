/* ==========================================================================
 * 63-agent-result.js (2026-12-14) — 에이전트가 만든 입어보기를 그린 뒤, 결과 그림·영상을 그 작업에 올림
 *
 * 흐름: 손님이 에이전트(Claude·Muse·피클 …)와 이야기하는 통로(안경·TV·대화창)를 에이전트가 알고,
 *   create_tryon 에 보낼 곳(dt)을 정함 → 손님이 폰에서 preview_url 을 엶 → 61-agent-link 가 옷·헤어를 입혀
 *   3D 화면까지 감 → 여기서 그려서 쇼핑몰 /api/agent/tryon/<job>/<file>?t=<mt> 로 보냄
 *     dt = glasses · tv : ① 정면 그림(card.jpg) ② 4초 한 바퀴 영상(clip.mp4 · 안 되면 clip.webm)
 *     dt = chat         : ① 그림만
 *   → 쇼핑몰 서버는 <b>저장하지 않고</b> 그 에이전트가 등록한 받는 주소로 바로 넘김(서명 붙여서).
 *
 * 무엇이 폰 밖으로 나가나: 그린 결과 그림·짧은 영상뿐. 사진 원본·얼굴 메쉬·아바타는 안 나감.
 *   보낼 곳은 손님이 에이전트와 이미 정했으므로 다시 묻지 않음(AGENT_RESULT.ask=true 면 물음).
 *
 * 영상은 화면 녹화가 아니라 <b>한 장씩 그려서</b> 만든다:
 *   GPU 다이어트(18)가 "안 바뀌면 안 그림·초당 30번"으로 건너뛰고, 손님이 드래그하면 화면이 흔들리기 때문.
 *   머리 묶음(headGroup)을 프레임마다 돌려 그리고 → 무대색 바탕 2D 캔버스에 옮겨 → captureStream(0).requestFrame().
 *   다 그리면 회전·자동 회전을 원래대로.
 *
 * 콘솔: AGENT_RESULT.last (마지막 결과) · AGENT_RESULT.capture({id, mt, dt}) (직접 다시 보내기 — 링크로 들어온 작업만)
 * 끄기: AGENT_RESULT.on = false
 * ========================================================================== */
var AGENT_RESULT = (function () {
  'use strict';
  var W = window, TAG = '[에이전트 결과]';
  var R = Object.assign({
    on: true,
    ask: false,         // 보낼 곳은 손님이 에이전트와 이미 정함 — 다시 묻지 않음(true 로 바꾸면 물음)
    seconds: 4,         // 한 바퀴 길이
    fps: 24,
    maxH: 960,          // 영상·그림 세로 최대 px (가로는 화면 비율)
    bg: '#bdb6af',      // 3D 무대 밝은 색(19-stage-backdrop 의 기본) — 영상엔 투명이 없어서 바탕을 깔아 둠
    vbps: 2500000,      // 영상 비트레이트
    // (2026-12-14) 보낼 곳마다 모양 — 안경(Meta Ray-Ban Display 600×600 HUD)은 검정 = 투명이라
    //   검정 바탕 + 정사각형에 몸 전체를 맞춰 넣고, 모델 윤곽을 따라 회색 띠(좁은 무대)를 깔아
    //   검은 머리·옷이 그 위에 보이게 함. band = 띠 두께(화면 폭 대비), stageGray = 띠 밝기(0~1)
    profiles: {
      glasses: { size: 600, square: true, bg: '#000', band: 0.03, stageGray: 0.45, vbps: 1200000 },
      tv:      { maxH: 1080, vbps: 3000000 },
      chat:    { maxH: 960 }
    },
    last: null
  }, W.AGENT_RESULT || {});

  function en() { try { return typeof uiLang !== 'undefined' && uiLang === 'en'; } catch (e) { return false; } }
  function L(ko, eng) { return en() ? eng : ko; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function toast(m) { try { if (typeof bodyToast === 'function') return bodyToast(m); if (typeof showToast === 'function') return showToast(m); } catch (e) {} }
  function shopOrigin() {
    try { return new URL(BODY_SHOP.assetBase || BODY_SHOP.pageUrl, location.href).origin; } catch (e) { return ''; }
  }
  function m3() { try { return model3D && model3D.renderer && model3D.scene && model3D.camera && model3D.headGroup ? model3D : null; } catch (e) { return null; } }
  function stageColor() {
    try { var c = getComputedStyle(model3D.container || document.body).backgroundColor; if (c && !/rgba?\(0, 0, 0, 0\)|transparent/.test(c)) return c; } catch (e) {}
    return R.bg;
  }

  /* ── 손님에게 묻기 ─────────────────────────────────────────────── */
  function askCustomer() {
    if (!R.ask) return Promise.resolve(true);
    return new Promise(function (resolve) {
      var box = document.createElement('div');
      box.id = 'agentResultAsk';
      box.style.cssText = 'position:fixed;left:12px;right:12px;bottom:16px;z-index:9999;padding:14px;border-radius:14px;'
        + 'background:rgba(34,28,22,.96);color:#f3eadf;font:500 13px/1.5 system-ui,sans-serif;box-shadow:0 10px 28px rgba(0,0,0,.35);';
      var msg = document.createElement('div');
      msg.textContent = L('입어 본 모습을 추천해 준 AI에게 보낼까요? 사진 원본은 보내지 않아요.',
        'Send this try-on to the AI that recommended it? Your photos stay on this phone.');
      var row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;margin-top:10px;justify-content:flex-end;';
      function btn(t, primary, v) {
        var b = document.createElement('button');
        b.type = 'button'; b.textContent = t;
        b.style.cssText = 'border:0;border-radius:10px;padding:9px 14px;font:600 13px system-ui,sans-serif;'
          + (primary ? 'background:#e9d8c3;color:#2a211a;' : 'background:transparent;color:#cdbfae;');
        b.onclick = function () { if (box.parentNode) box.parentNode.removeChild(box); resolve(v); };
        return b;
      }
      row.appendChild(btn(L('보내지 않기', 'Not now'), false, false));
      row.appendChild(btn(L('보내기', 'Send'), true, true));
      box.appendChild(msg); box.appendChild(row);
      document.body.appendChild(box);
    });
  }

  /* ── 그리기 ────────────────────────────────────────────────────── */
  function profileFor(dt) { return Object.assign({ maxH: R.maxH, vbps: R.vbps }, (R.profiles || {})[dt] || {}); }

  function makeStage(m, P) {
    var src = m.renderer.domElement;
    var w, h, dx = 0, dy = 0, dw, dh;
    if (P.square) {                            // 정사각형 안에 화면 전체를 맞춰 넣음(잘라내지 않음 — 남는 곳은 검정 = 안경에서 투명)
      w = h = P.size;
      var k = Math.min(w / src.width, h / src.height);
      dw = Math.round(src.width * k); dh = Math.round(src.height * k); dx = (w - dw) >> 1; dy = (h - dh) >> 1;
    } else {
      var s = Math.min(1, P.maxH / Math.max(1, src.height));
      w = Math.max(2, Math.round(src.width * s / 2) * 2); h = Math.max(2, Math.round(src.height * s / 2) * 2);   // 짝수(H.264)
      dw = w; dh = h;
    }
    var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var cx = cv.getContext('2d');
    var bg = P.bg || stageColor();
    var canFilter = 'filter' in cx;
    var band = null;
    if (P.band && canFilter) {
      var bcv = document.createElement('canvas'); bcv.width = w; bcv.height = h;
      var r = Math.max(3, Math.round(w * P.band)), off = [];
      [[r / 2, 8], [r, 16]].forEach(function (q) { for (var i = 0; i < q[1]; i++) { var a = i / q[1] * Math.PI * 2; off.push([Math.round(Math.cos(a) * q[0]), Math.round(Math.sin(a) * q[0])]); } });
      band = { cv: bcv, cx: bcv.getContext('2d'), g: Math.max(0, Math.min(1, P.stageGray || 0.45)), off: off };
    }
    function draw(rotY) {
      m.headGroup.rotation.y = rotY;
      try { if (typeof GPU_DIET !== 'undefined' && GPU_DIET.markDirty) GPU_DIET.markDirty(); } catch (e) {}
      m.renderer.render(m.scene, m.camera);
      cx.fillStyle = bg; cx.fillRect(0, 0, w, h);
      if (band) {                              // 3D 바탕이 투명(alpha)이라 모델 모양만 회색으로 한 번 칠하고(필터 1번), 사방으로 밀어 찍어 넓힌 띠 = 좁은 무대
        band.cx.clearRect(0, 0, w, h);
        band.cx.filter = 'brightness(0) invert(' + band.g + ')';
        band.cx.drawImage(src, dx, dy, dw, dh);
        band.cx.filter = 'none';
        for (var i = 0; i < band.off.length; i++) cx.drawImage(band.cv, band.off[i][0], band.off[i][1]);
      }
      cx.drawImage(src, dx, dy, dw, dh);       // 같은 작업 안에서 옮겨야 함(preserveDrawingBuffer 없음)
    }
    return { cv: cv, draw: draw, w: w, h: h, vbps: P.vbps };
  }

  function pickMime() {
    var c = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    for (var i = 0; i < c.length; i++) { try { if (W.MediaRecorder && MediaRecorder.isTypeSupported(c[i])) return c[i]; } catch (e) {} }
    return '';
  }

  async function recordTurn(st, rot0) {
    var mime = pickMime();
    if (!mime || !st.cv.captureStream) return null;
    var stream = st.cv.captureStream(0), track = stream.getVideoTracks()[0];
    var rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: st.vbps || R.vbps });
    var chunks = [];
    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    var done = new Promise(function (r) { rec.onstop = r; });
    rec.start();
    var n = Math.round(R.seconds * R.fps), dt = 1000 / R.fps, t0 = performance.now();
    for (var k = 0; k <= n; k++) {
      st.draw(rot0 + (Math.PI * 2) * (k / n));
      if (track.requestFrame) track.requestFrame();
      var wait = t0 + (k + 1) * dt - performance.now();       // 영상 시간 = 실제 시간이라 박자를 맞춰 기다림
      await sleep(Math.max(0, wait));
    }
    rec.stop();
    await done;
    try { track.stop(); } catch (e) {}
    var type = mime.split(';')[0];
    return { blob: new Blob(chunks, { type: type }), file: type === 'video/mp4' ? 'clip.mp4' : 'clip.webm', type: type };
  }

  function toJpeg(cv) {
    return new Promise(function (r) { cv.toBlob(function (b) { r(b); }, 'image/jpeg', 0.86); });
  }

  async function upload(job, file, blob, type) {
    var origin = shopOrigin();
    if (!origin) throw new Error('no shop origin');
    var r = await fetch(origin + '/api/agent/tryon/' + encodeURIComponent(job.id) + '/' + file + '?t=' + encodeURIComponent(job.mt), {
      method: 'POST', headers: { 'Content-Type': type }, body: blob, cache: 'no-store'
    });
    var j = null; try { j = await r.json(); } catch (e) {}
    if (!r.ok) throw new Error((j && j.error) || ('HTTP ' + r.status));
    return j;
  }

  /* ── 한 번에: 묻기 → 그리기 → 올리기 ───────────────────────────────── */
  R.capture = async function (job) {
    if (!R.on || !job || !/^tj_[a-f0-9]{32}$/.test(job.id || '') || !/^[a-f0-9]{32}$/.test(job.mt || '')) return null;
    var m = m3();
    if (!m) { console.warn(TAG + ' 3D 화면이 없어 건너뜀'); return null; }
    if (!(await askCustomer())) { R.last = { job: job.id, sent: false, why: '손님이 안 보냄' }; console.log(TAG + ' 손님이 보내지 않기를 골랐습니다'); return R.last; }

    var t0 = performance.now(), rot0 = m.headGroup.rotation.y, out = { job: job.id, sent: false };
    var autoRef = null;
    try {
      // 자동 회전 끔(18 의 autoRotate 는 클로저 안이라 직접 못 바꿈 → 회전값을 매 프레임 덮어써서 같은 효과) + 그리는 동안 드래그 막기
      autoRef = m.renderer.domElement.style.pointerEvents;
      m.renderer.domElement.style.pointerEvents = 'none';
      toast(L('결과를 만드는 중… (약 ' + (R.seconds + 2) + '초)', 'Making the result… (about ' + (R.seconds + 2) + 's)'));
      await sleep(600);                                   // 옷 겹침·늘어뜨리기 같은 뒷정리가 끝나게
      var st = makeStage(m, profileFor(job.dt));
      st.draw(0);                                         // 정면
      var card = await toJpeg(st.cv);
      var clip = job.dt === 'chat' ? null : await recordTurn(st, 0);   // 대화창은 그림만
      out.size = { w: st.w, h: st.h };
      out.cardKB = card ? Math.round(card.size / 1024) : 0;
      out.clipKB = clip ? Math.round(clip.blob.size / 1024) : 0;
      out.clipType = clip ? clip.type : job.dt === 'chat' ? '없음(대화창은 그림만)' : '없음(이 기기는 영상 녹화를 지원하지 않음)';
      if (card) out.card = await upload(job, 'card.jpg', card, 'image/jpeg');
      if (clip && clip.blob.size) out.clip = await upload(job, clip.file, clip.blob, clip.type);
      out.sent = !!(out.card || out.clip);
      out.ms = Math.round(performance.now() - t0);
      toast(out.sent ? L('AI에게 결과를 보냈어요', 'Sent the result to the AI') : L('결과를 보내지 못했어요', "Couldn't send the result"));
      console.log(TAG + ' → ' + job.dt + ' · 그림 ' + out.cardKB + 'KB · 영상 ' + out.clipKB + 'KB(' + out.clipType + ') · ' + st.w + '×' + st.h
        + ' · ' + out.ms + 'ms · 보냄 ' + (out.sent ? '예' : '아니오') + ' · 끄기 AGENT_RESULT.on=false');
    } catch (e) {
      out.error = String(e && e.message || e);
      console.warn(TAG + ' 실패', e);
      toast(L('결과를 보내지 못했어요', "Couldn't send the result"));
    } finally {
      try { m.headGroup.rotation.y = rot0; m.renderer.domElement.style.pointerEvents = autoRef || ''; } catch (e) {}
      try { if (typeof GPU_DIET !== 'undefined' && GPU_DIET.markDirty) GPU_DIET.markDirty(); } catch (e) {}
    }
    R.last = out;
    return out;
  };

  console.log(TAG + ' 설치 — 에이전트 링크로 입혀 본 3D를 그림(+안경·TV면 4초 영상)으로 만들어 에이전트가 정한 곳으로 보냄(쇼핑몰은 저장 없이 넘김) · 끄기 AGENT_RESULT.on=false');
  return R;
})();
