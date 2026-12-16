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
    //   투과형 안경은 검정을 못 그림(빛을 안 쏘면 뒤 풍경이 비침). 보이는 건 픽셀이 내는 빛뿐.
    //   ① 바탕 검정(= 비침) ② 모델 윤곽을 따라 회색 띠(좁은 무대) — 머리 모양을 잡아 줌
    //   ③ 모델 픽셀 중 어두운 곳만 밝기를 들어 올림: Y' = Y + shadow·(1-Y)^4, 색은 같은 비율로 곱해 색상·채도 유지.
    //      검은 머리는 빛을 내며(갈색은 갈색으로) 결의 명암 차가 커지고, 빨강·피부처럼 밝은 색은 거의 그대로.
    //      band = 띠 두께(폭 대비) · stageGray = 띠 밝기 · shadow = 들어 올림 세기(0~0.4)
    profiles: {
      glasses: { size: 600, w: 400, h: 600, square: true, bg: '#000', band: 0.012, stageGray: 0.45, shadow: 0.25, vbps: 1200000 },   // (2026-12-15 배포본) 세로 400×600 · 띠 0.012 · 들어 올림 0.25
      tv:      { maxH: 1080, vbps: 3000000 },
      chat:    { maxH: 960 }
    },
    last: null,
    // 확인 창 — 링크에 &agentdebug=1 이 있으면(또는 AGENT_RESULT.debug=true) 만든 영상·그림을 화면에 띄우고 형식·크기·시간·보낸 결과를 글로 보여 줌.
    //   아이폰처럼 콘솔을 못 보는 기기에서 확인용. 손님 링크엔 없음.
    debug: /[?&]agentdebug=1(&|$)/.test(location.search)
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
    if (P.square) {                            // 정해진 틀(w×h, 없으면 size 정사각형) 안에 화면 전체를 맞춰 넣음(잘라내지 않음 — 남는 곳은 검정 = 안경에서 투명)
      w = P.w || P.size; h = P.h || P.size;    // (2026-12-15 배포본) 글래스 모드(66)가 extra 로 w·h 를 넘김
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
    var band = null, tone = null;
    if (P.shadow) {                                  // 모델만 따로 그려 밝기 곡선을 먹인 뒤 얹음(바탕·띠는 그대로)
      var tcv = document.createElement('canvas'); tcv.width = w; tcv.height = h;
      var gain = new Float32Array(256);              // 밝기(0~255) → 곱할 배수
      for (var v = 0; v < 256; v++) { var y = Math.max(v, 1) / 255, y2 = Math.min(1, y + P.shadow * Math.pow(1 - y, 4)); gain[v] = y2 / y; }
      tone = { cv: tcv, cx: tcv.getContext('2d', { willReadFrequently: true }), gain: gain };
    }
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
      if (tone) {
        tone.cx.clearRect(0, 0, w, h); tone.cx.drawImage(src, dx, dy, dw, dh);
        var id = tone.cx.getImageData(dx, dy, dw, dh), d = id.data, G = tone.gain;
        for (var p = 0; p < d.length; p += 4) {
          if (!d[p + 3]) continue;
          var gk = G[(d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8];
          d[p] = d[p] * gk; d[p + 1] = d[p + 1] * gk; d[p + 2] = d[p + 2] * gk;   // Uint8Clamped 라 255 넘으면 잘림
        }
        tone.cx.putImageData(id, dx, dy);
        cx.drawImage(tone.cv, 0, 0);
      } else cx.drawImage(src, dx, dy, dw, dh);       // 같은 작업 안에서 옮겨야 함(preserveDrawingBuffer 없음)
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

  /* ── 확인 창 ─────────────────────────────────────────────────── */
  function showDebug(out, card, clip) {
    try {
      var old = document.getElementById('agentResultDebug'); if (old && old.parentNode) old.parentNode.removeChild(old);
      var box = document.createElement('div');
      box.id = 'agentResultDebug';
      box.style.cssText = 'position:fixed;left:8px;right:8px;bottom:8px;z-index:2147483600;max-height:80vh;overflow:auto;padding:10px;border-radius:12px;'
        + 'background:rgba(20,16,13,.96);color:#f3eadf;font:12px/1.5 -apple-system,system-ui,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4)';
      var media = null, url = null;
      if (clip && clip.blob && clip.blob.size) {
        url = URL.createObjectURL(clip.blob);
        media = document.createElement('video');
        media.src = url; media.muted = true; media.loop = true; media.autoplay = true; media.playsInline = true;
        media.setAttribute('playsinline', ''); media.setAttribute('muted', '');
        try { media.play(); } catch (e) {}
      } else if (card) {
        url = URL.createObjectURL(card);
        media = document.createElement('img'); media.src = url;
      }
      if (media) { media.style.cssText = 'display:block;width:min(240px,60vw);margin:0 auto 8px;border-radius:8px;background:#000'; box.appendChild(media); }
      var t = document.createElement('div');
      var lines = [
        '[에이전트 결과 확인] 보낼 곳: ' + (out.dt || '-'),
        '크기: ' + (out.size ? out.size.w + '×' + out.size.h : '-'),
        '그림: ' + (out.cardKB || 0) + 'KB',
        '영상: ' + (out.clipKB || 0) + 'KB · ' + (out.clipType || '-') + (out.clipSec ? ' · ' + out.clipSec + '초' : ''),
        '걸린 시간: ' + (out.ms || '-') + 'ms',
        '보냄: ' + (out.sent ? '예' : '아니오') + (out.error ? ' · ' + out.error : ''),
        'MediaRecorder: ' + (W.MediaRecorder ? '있음' : '없음') + ' · mp4 지원: ' + (W.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('video/mp4') ? '예' : '아니오'),
        '기기: ' + navigator.userAgent.replace(/^Mozilla\/5\.0 /, '').slice(0, 90)
      ];
      t.textContent = lines.join('\n'); t.style.whiteSpace = 'pre-wrap';
      box.appendChild(t);
      var x = document.createElement('button');
      x.type = 'button'; x.textContent = '닫기';
      x.style.cssText = 'margin-top:8px;border:0;border-radius:8px;padding:6px 12px;background:#e9d8c3;color:#2a211a;font:600 12px system-ui';
      x.onclick = function () { if (url) try { URL.revokeObjectURL(url); } catch (e) {} if (box.parentNode) box.parentNode.removeChild(box); };
      box.appendChild(x);
      document.body.appendChild(box);
      if (media && media.tagName === 'VIDEO') media.addEventListener('loadedmetadata', function () {
        if (isFinite(media.duration)) t.textContent = t.textContent.replace(/(영상: [^\n]*)/, '$1 · 재생 길이 ' + media.duration.toFixed(2) + '초');
      });
    } catch (e) { console.warn(TAG + ' 확인 창 실패', e); }
  }

  /* ── 한 번에: 묻기 → 그리기 → 올리기 ───────────────────────────────── */
  /* (2026-12-15) 각도별 그림 — DAT 글래스용(영상 없이 그림만, 폰 밖으로 안 나감). capture 와 같은 화면 처리(배경·띠·밝기)를 씀.
     AGENT_RESULT.frames('glasses',[0,Math.PI/4,Math.PI/2,Math.PI]) → {w,h,blobs:[JPEG…]} */
  /* (2026-12-15) 글래스 모드(66)용 — 같은 화면 처리로 계속 그릴 수 있는 캔버스. extra 로 크기 등 덮어씀 */
  R.maker = function (dt, extra) {
    var m = m3(); if (!m) return null;
    return makeStage(m, Object.assign(profileFor(dt || 'glasses'), extra || {}));
  };
  R.frames = async function (dt, angles) {
    var m = m3(); if (!m) return null;
    var r0 = m.headGroup.rotation.y, out = [], mk;
    try {
      mk = makeStage(m, profileFor(dt || 'glasses'));
      angles = angles && angles.length ? angles : [0];
      for (var i = 0; i < angles.length; i++) { mk.draw(angles[i]); out.push(await toJpeg(mk.cv)); }
    } finally {
      try { m.headGroup.rotation.y = r0; if (typeof GPU_DIET !== 'undefined' && GPU_DIET.markDirty) GPU_DIET.markDirty(); } catch (e) {}
    }
    return { w: mk.w, h: mk.h, blobs: out };
  };

  R.capture = async function (job) {
    if (!R.on || !job || !/^tj_[a-f0-9]{32}$/.test(job.id || '') || !/^[a-f0-9]{32}$/.test(job.mt || '')) return null;
    var m = m3();
    if (!m) { console.warn(TAG + ' 3D 화면이 없어 건너뜀'); return null; }
    if (!(await askCustomer())) { R.last = { job: job.id, sent: false, why: '손님이 안 보냄' }; console.log(TAG + ' 손님이 보내지 않기를 골랐습니다'); return R.last; }

    var t0 = performance.now(), rot0 = m.headGroup.rotation.y, out = { job: job.id, dt: job.dt, sent: false };
    var card = null, clip = null;
    var autoRef = null;
    try {
      // 자동 회전 끔(18 의 autoRotate 는 클로저 안이라 직접 못 바꿈 → 회전값을 매 프레임 덮어써서 같은 효과) + 그리는 동안 드래그 막기
      autoRef = m.renderer.domElement.style.pointerEvents;
      m.renderer.domElement.style.pointerEvents = 'none';
      toast(L('결과를 만드는 중… (약 ' + (R.seconds + 2) + '초)', 'Making the result… (about ' + (R.seconds + 2) + 's)'));
      await sleep(600);                                   // 옷 겹침·늘어뜨리기 같은 뒷정리가 끝나게
      var st = makeStage(m, profileFor(job.dt));
      st.draw(0);                                         // 정면
      card = await toJpeg(st.cv);
      clip = job.dt === 'chat' ? null : await recordTurn(st, 0);   // 대화창은 그림만
      out.size = { w: st.w, h: st.h };
      out.cardKB = card ? Math.round(card.size / 1024) : 0;
      out.clipKB = clip ? Math.round(clip.blob.size / 1024) : 0;
      out.clipType = clip ? clip.type : job.dt === 'chat' ? '없음(대화창은 그림만)' : '없음(이 기기는 영상 녹화를 지원하지 않음)';
      out.ms = Math.round(performance.now() - t0);        // 그리기까지 걸린 시간(보내기 전)
      if (card) out.card = await upload(job, 'card.jpg', card, 'image/jpeg');
      if (clip && clip.blob.size) out.clip = await upload(job, clip.file, clip.blob, clip.type);
      out.sent = !!(out.card || out.clip);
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
    if (R.debug) showDebug(out, card, clip);
    return out;
  };

  console.log(TAG + ' 설치 — 에이전트 링크로 입혀 본 3D를 그림(+안경·TV면 4초 영상)으로 만들어 에이전트가 정한 곳으로 보냄(쇼핑몰은 저장 없이 넘김) · 끄기 AGENT_RESULT.on=false');
  return R;
})();
