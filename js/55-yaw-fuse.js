/* ══════════════════════════════════════════════════════════════════
   [각도 투표] (2026-11-29 b) 옆 사진 yaw — 값을 내는 표 + 경계를 내는 사건
   ─────────────────────────────────────────────────────────────────
   사용자: "니가 모델하나 만들어 장단점 보완되게" → "90도 사진정도에서 각도를 알아낼 방법이 없어?"
     → "지금 바라보는 쪽 얼굴의 기울기나 면적 변화로 각도 차이를 가늠" → "이쪽 편에서 보이던 랜드마크들이 사라지는 각도들도 있을거잖아"
     → "틀이 좀 있어야지 … 실제 촬영하게 되면 센서각도 참조할 수 있어서 좋은 모델참고자료가 될거야"
   실측 두 세트(진단 21:01 곱슬 · 21:11 긴 웨이브):
     곱슬  left(사진 ~70°)  PnP 30.2 · 얼굴2D 못 풂 · 포즈 61.6     right(~45~50°) PnP −32.9 · 얼굴2D −45.8 · 포즈 −54.4
     웨이브 left(~55~60°) PnP 52.5 · 얼굴2D 58.7 · 포즈 56.3       right(~90°)    얼굴 감지 실패 · 포즈 −45.6(코 −49 · 귀 −39)
   → 위치(sin형) 특징은 90° 근처에서 평평해 PnP·포즈 둘 다 무너짐. 90°에서 빠르게 변하는 건 <b>정면을 향한 폭</b>(cos형)과
     <b>가려지는 순간</b>(문턱).

   값을 내는 표(잘 맞는 범위에서만 무게 1)
     pnp       Face Landmarker 470점 PnP        0~30°   30° 넘으면 작게 읽음 → 하한으로만
     face2D    눈꼬리·입꼬리 폭 ÷ 눈→턱, 정면 대비 15~65°
     pose      PoseLandmarker 3D 코·귀            30~85°  코·귀가 갈리면 무게↓ (귀를 추측해 찍음)
     near      가까운 쪽 눈 폭 단축(cos형) — 포즈 2D 눈 안쪽·바깥 끝 ÷ 눈→입 세로(각도 불변 자),
               그 사람 정면 폭 R0(정면 사진)로 r = R0·cosθ + Dz·sinθ (Dz = 눈 바깥 끝이 안쪽보다 뒤인 깊이 · 표준) 50~95°
     shoulder  어깨 폭 ÷ 눈→어깨 세로, 정면 대비 acos (몸 방향 · 앉아서 고개를 같이 돌린 사진)  30~90° · 무게 0.6
   경계를 내는 사건(가려짐 = 문턱 · 대략값 — 진단에 찍어 실제 촬영(센서각)으로 다시 맞출 것)
     faceMissing   옆 슬롯인데 Face Landmarker 실패 + 포즈가 코를 찾음        ≥ 70°
     (farEyeHidden 은 뺌 — 정사영에서 코·눈 점 순서로는 판정 불가, 콧등 옆선 윤곽이 있어야 함)
     noseAtEdge    코 끝에서 얼굴 앞쪽으로 사람 윤곽까지 거리 ÷ 눈→입 < 0.25(머리카락 칸이면 보류)  ≥ 78°
     farSideShown  그 거리가 0.8 넘고 그 사이가 머리 아닌 사람(볼·반대쪽 얼굴)            ≤ 70°
   묶기: 표의 가중 중앙값 → pnp(30° 넘음) 하한 → 사건 구간 [최대 하한, 최소 상한] 안으로 → 12°~95°
        표의 중앙값이 구간 밖이면 경고 · 표끼리 warnDeg 넘게 갈려도 경고
   한 값: getViewYawDeg(16곳)를 감싸고 FACE_ANCHOR.usePose2D를 끔 — viewCal도 같은 값.
   기록: YAW_FUSE.records — 사진마다 표·사건·센서각(있으면) — 실제 촬영이 쌓이면 문턱·Dz를 맞추는 자료.
   끄기 YAW_FUSE.on=false · 진단 YAW_FUSE.lines().join("\n")
   ══════════════════════════════════════════════════════════════════ */
const YAW_FUSE = {
  on: true,
  steer: false,         // (12-05) 각도는 축(57)→PnP만. 투표는 기록만 — true면 예전처럼 FACE_ANCHOR·3D 진입 대기에 관여
  pnpTrust: 30, minDeg: 12, maxDeg: 95, warnDeg: 12, face2DTol: 6,
  eyeDz: 0.25,          // 눈 바깥 끝 − 안쪽 깊이(뒤) ÷ 눈→입 세로 · 표준(≈1.2cm / 4.8cm)
  rule: 'max',          // (c) 얼굴 기반 표(pnp·face2D·pose)는 틀릴 때 늘 작게 읽음 → 최댓값 · 'median'이면 예전
  poseGapMax: 12,       // 코·귀 yaw가 이보다 갈리면 pose는 후보에서 뺌
  ev: { faceMissing: 75, farEyeHidden: 40, noseEdgeLo: 78, noseEdgeR: 0.25, farShownHi: 70, farShownR: 0.8 },
  pose: {}, last: {}, records: {}, _k: {}
};
(function(){
  const D = r => r * 180 / Math.PI, R = d => d * Math.PI / 180;
  const sgnOf = a => a === 'left' ? 1 : a === 'right' ? -1 : 0;
  function rangeW(a, lo, hi, soft){ if(a >= lo && a <= hi) return 1; const d = a < lo ? lo - a : a - hi; return Math.max(0.15, 1 - 0.85 * d / soft); }
  function shotOf(a){ try{ return (typeof _sidePoseShot === 'function') ? _sidePoseShot(a) : (state.shots && state.shots[a]); }catch(e){ return null; } }
  const loadImg = src => new Promise(res => { if(!src){ res(null); return; } const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });

  /* 포즈 모델로 한 장 재기 — 2D(원본 정규화) · 3D · 확대 사진(마스크) 좌표로 옮길 변환까지 */
  YAW_FUSE.measure = async function(angle){
    try{
      const shot = shotOf(angle); if(!shot) return null;
      const have = YAW_FUSE.pose[angle]; if(have && have.shot === shot) return have;
      if(typeof ensurePoseLandmarker !== 'function') return null;
      await ensurePoseLandmarker();
      if(typeof poseLandmarkerState === 'undefined' || poseLandmarkerState !== 'ready' || !posePoseLandmarker) return null;
      const img = await loadImg(shot); if(!img || shotOf(angle) !== shot) return null;
      let r = null; try{ r = posePoseLandmarker.detect(img); }catch(e){ r = null; }
      const lm = r && r.landmarks && r.landmarks[0], w = r && r.worldLandmarks && r.worldLandmarks[0];
      /* 확대 사진 좌표: zoomed px = (원본 px − ox) / k · 원본 px = 정규화 × 원본(src) 폭 */
      let toZ = null;
      try{
        const xf = state._zoomXform && state._zoomXform[angle], cur = state.shots && state.shots[angle];
        if(xf && xf.url === cur){
          const [srcIm, zIm] = await Promise.all([loadImg(xf.src), loadImg(cur)]);
          if(srcIm && zIm){ const SW = srcIm.naturalWidth, SH = srcIm.naturalHeight, ZW = zIm.naturalWidth, ZH = zIm.naturalHeight;
            toZ = p => ({ x: (p.x * SW - xf.ox) / xf.k / ZW, y: (p.y * SH - xf.oy) / xf.k / ZH }); }
        } else if(cur === shot) toZ = p => ({ x: p.x, y: p.y });
      }catch(e){ toZ = null; }
      const rec = { shot, lm: lm ? lm.map(p => ({ x: p.x, y: p.y, v: p.visibility })) : null, w: w || null, toZ, iw: img.naturalWidth, ih: img.naturalHeight };
      YAW_FUSE.pose[angle] = rec;
      return rec;
    }catch(e){ return null; }
  };
  function poseRec(a){ const r = YAW_FUSE.pose[a]; return (r && r.lm && r.shot === shotOf(a)) ? r : null; }

  /* 2D 자: 눈→입 세로 · 이 사진 픽셀 비(가로 = 정규화×iw, 세로 = 정규화×ih) */
  function geo(rec){
    const P = i => ({ x: rec.lm[i].x * rec.iw, y: rec.lm[i].y * rec.ih, v: rec.lm[i].v });
    const nose = P(0), eL = [P(1), P(2), P(3)], eR = [P(4), P(5), P(6)], earL = P(7), earR = P(8), mL = P(9), mR = P(10), sL = P(11), sR = P(12);
    const eyeY = (eL[1].y + eR[1].y) / 2, mouthY = (mL.y + mR.y) / 2, V = mouthY - eyeY;
    return { P, nose, eL, eR, earL, earR, mL, mR, sL, sR, eyeY, V, shY: (sL.y + sR.y) / 2 };
  }
  /* 가까운/먼 쪽 — 코가 향한 쪽(f)의 반대에 있는 눈이 가까운 쪽(뒤쪽에 찍힘) */
  function sides(g){
    const earMidX = (g.earL.x + g.earR.x) / 2, f = Math.sign(g.nose.x - earMidX) || 1;
    const backL = -f * (g.eL[1].x - g.nose.x), backR = -f * (g.eR[1].x - g.nose.x);
    const nearIsL = backL > backR;
    return { f, near: nearIsL ? g.eL : g.eR, far: nearIsL ? g.eR : g.eL, nearIsL };
  }

  function votesFor(angle, pnpDeg){
    const sg = sgnOf(angle), V = [], E = [];
    /* pnp */
    if(typeof pnpDeg === 'number' && isFinite(pnpDeg) && Math.sign(pnpDeg) === sg){
      const a = Math.abs(pnpDeg), w = a <= YAW_FUSE.pnpTrust ? 1 : Math.max(0.25, 1 - (a - YAW_FUSE.pnpTrust) / 20);
      V.push({ src: 'pnp', deg: a, w, note: a > YAW_FUSE.pnpTrust ? '하한' : '' });
    }
    /* face2D */
    try{
      const lm = state.landmarks && state.landmarks[angle], fr = state.landmarks && state.landmarks.front;
      const F = lm && (lm.face2D || (typeof face2DOf === 'function' ? face2DOf(angle) : null));
      const Ff = fr && (fr.face2D || (typeof face2DOf === 'function' ? face2DOf('front') : null));
      if(F && Ff && F.eyeChin > 0 && Ff.eyeChin > 0 && Ff.eyeW > 0 && Ff.mouthW > 0){
        const ce = (F.eyeW / F.eyeChin) / (Ff.eyeW / Ff.eyeChin), cm = (F.mouthW / F.eyeChin) / (Ff.mouthW / Ff.eyeChin);
        const yE = D(Math.acos(Math.min(1, ce))), yM = D(Math.acos(Math.min(1, cm))), a = (yE + yM) / 2;
        let w = rangeW(a, 15, 65, 20);
        if(Math.abs(yE - yM) > YAW_FUSE.face2DTol) w *= 0.5;
        if(Math.abs(yE - yM) > 2 * YAW_FUSE.face2DTol) w = 0;
        if(w > 0) V.push({ src: 'face2D', deg: a, w, note: '눈 ' + yE.toFixed(1) + ' · 입 ' + yM.toFixed(1) });
      }
    }catch(e){FALLBACK.err('55:111',e)}
    /* pose 3D 코·귀 */
    let poseM = null;
    try{
      const m = (typeof _sidePoseRec === 'function') ? _sidePoseRec(angle) : null;
      const rec = poseRec(angle);
      poseM = m || (rec && rec.w && typeof SIDE_POSE_YAW !== 'undefined' ? SIDE_POSE_YAW.fromWorld(rec.w, rec.lm.map(p => ({ visibility: p.v }))) : null);
      if(poseM && Math.sign(poseM.deg) === sg){
        const a = Math.abs(poseM.deg);
        let w = rangeW(a, 30, 85, 25) * Math.max(0.2, Math.min(1, poseM.vis || 0));
        if(poseM.yEar != null){ const gp = Math.abs(poseM.yEar - poseM.yNose); w *= gp <= 6 ? 1 : gp <= YAW_FUSE.poseGapMax ? 0.5 : 0; } else w *= 0.5;
        V.push({ src: 'pose', deg: a, w, note: '코 ' + poseM.yNose.toFixed(1) + (poseM.yEar != null ? ' · 귀 ' + poseM.yEar.toFixed(1) : '') });
      }
    }catch(e){FALLBACK.err('55:124',e)}
    /* 포즈 2D 기반 — near · shoulder · 사건 */
    const rec = poseRec(angle), rf = poseRec('front');
    if(rec){
      const g = geo(rec), sd = sides(g);
      if(g.V > 2){
        /* near: 가까운 쪽 눈 폭 단축 */
        try{
          if(rf){
            const gf = geo(rf); if(gf.V > 2){
              const sdF = sd.nearIsL ? gf.eL : gf.eR, R0 = Math.abs(sdF[2].x - sdF[0].x) / gf.V;
              const r = Math.abs(sd.near[2].x - sd.near[0].x) / g.V, Dz = YAW_FUSE.eyeDz;
              let best = 0, be = 1e9; for(let t = 0; t <= 100; t += 0.5){ const e = Math.abs(R0 * Math.cos(R(t)) + Dz * Math.sin(R(t)) - r); if(e < be){ be = e; best = t; } }
              const faceGone = !(state.landmarks && state.landmarks[angle] && typeof state.landmarks[angle].poseYawDeg === 'number');
              if(R0 > 0.05){
                /* (c) 얼굴이 보이는 사진에서는 크게 부풀려 읽음(실측: 57°→92 · 48°→81) — 얼굴 감지 실패 때만 표 */
                const w = faceGone ? rangeW(best, 50, 95, 25) * 0.8 * (be < 0.05 ? 1 : 0.5) : 0;
                V.push({ src: 'near', deg: best, w, note: '눈폭 ' + r.toFixed(2) + ' (정면 ' + R0.toFixed(2) + ')' });
              }
            }
          }
        }catch(e){FALLBACK.err('55:145',e)}
        /* shoulder */
        try{
          if(rf){
            const gf = geo(rf), h = g.shY - g.eyeY, hf = gf.shY - gf.eyeY;
            if(h > 2 && hf > 2){
              const S = Math.abs(g.sL.x - g.sR.x) / h, S0 = Math.abs(gf.sL.x - gf.sR.x) / hf;
              /* (c) 기록만 — 고개만 돌리고 몸은 정면인 사진(남자 세트 0°·13° vs 실제 ~43°)에서 못 씀 */
              if(S0 > 0.2){ const a = D(Math.acos(Math.min(1, S / S0))); V.push({ src: 'shoulder', deg: a, w: 0, note: '폭비 ' + (S / S0).toFixed(2) + ' · 기록만' }); }
            }
          }
        }catch(e){FALLBACK.err('55:156',e)}
        /* (뺌) 먼 쪽 눈이 콧등 뒤 — 정사영에서 코 끝·눈 점의 앞뒤 순서만으로는 판정이 안 됨(콧등 옆선 윤곽이 필요) ·
           포즈 모델 점으로는 틀린 경계를 내므로 넣지 않음. 얼굴 윤곽(세그) 기반으로 다시 만들 자리. */
        /* 사건: 코 끝 ~ 사람 윤곽(확대 사진 마스크) */
        try{
          const mi = state.hairMasks && state.hairMasks[angle];
          if(mi && mi.personMask && mi.maskW && rec.toZ){
            const z = rec.toZ(rec.lm[0]), zE = rec.toZ(rec.lm[2]), zM = rec.toZ(rec.lm[9]);
            const W = mi.maskW, H = mi.maskH, nx = z.x * W, ny = z.y * H, Vm = Math.abs(zM.y - zE.y) * H;
            if(Vm > 3 && nx >= 0 && ny >= 0 && nx < W && ny < H){
              let gap = 0, hair = 0, n;
              for(n = 1; n < W * 0.3; n++){
                const x = Math.round(nx + sd.f * n), y = Math.round(ny); if(x < 0 || x >= W) break;
                const k = y * W + x; if(!mi.personMask[k]) break;
                if(mi.reasonMask && mi.reasonMask[k] === 1) hair++;
                gap = n;
              }
              const rr = gap / Vm;
              /* (c) 코 끝 윤곽은 기록만 — 45~57° 사진에서도 0.05~0.25가 나와 세 장을 78°로 밀어 올렸음(문턱 미조정) */
              if(hair < 0.3 * gap && rr < YAW_FUSE.ev.noseEdgeR) E.push({ ev: 'noseAtEdge', note: '거리/자 ' + rr.toFixed(2) + ' · 기록만' });
              else if(hair === 0 && rr > YAW_FUSE.ev.farShownR) E.push({ ev: 'farSideShown', hi: YAW_FUSE.ev.farShownHi, w: 0.5, note: '거리/자 ' + rr.toFixed(2) });
              else E.push({ ev: 'noseGap', note: '거리/자 ' + rr.toFixed(2) + (hair ? ' · 머리 ' + hair + 'px(보류)' : '') });
            }
          }
        }catch(e){FALLBACK.err('55:180',e)}
      }
      /* 사건: 얼굴 감지 실패 */
      const lmF = state.landmarks && state.landmarks[angle];
      if(!(lmF && typeof lmF.poseYawDeg === 'number') && rec.lm[0] && (rec.lm[0].v == null || rec.lm[0].v > 0.5)) E.push({ ev: 'faceMissing', lo: YAW_FUSE.ev.faceMissing, w: 0.7 });
    }
    return { V, E, poseM };
  }
  function wMedian(V){
    const s = V.filter(v => v.w > 0).sort((p, q) => p.deg - q.deg), W = s.reduce((t, v) => t + v.w, 0);
    if(!s.length || !(W > 0)) return null;
    let acc = 0; for(const v of s){ acc += v.w; if(acc >= W / 2) return v.deg; }
    return s[s.length - 1].deg;
  }
  YAW_FUSE.fuse = function(angle, pnpDeg){
    const sg = sgnOf(angle); if(!sg) return null;
    const { V, E } = votesFor(angle, pnpDeg);
    if(!V.length && !E.length) return null;
    let lo = 0, hi = 180;
    E.forEach(e => { if(e.lo != null && (e.w || 0) >= 0.5) lo = Math.max(lo, e.lo); if(e.hi != null && (e.w || 0) >= 0.5) hi = Math.min(hi, e.hi); });
    const conflict = lo > hi; if(conflict){ const m = (lo + hi) / 2; lo = hi = m; }
    let med = wMedian(V), a = med;
    if(YAW_FUSE.rule === 'max'){
      const C = V.filter(v => v.w >= 0.3);    // 후보: 무게 있는 표(pnp 하한도 후보 — 최댓값이니 같은 뜻)
      if(C.length) a = Math.max(...C.map(v => v.deg));
    }
    if(a == null) a = lo > 0 ? lo + 8 : null;        // 표가 없으면 하한 조금 위(사건만으로)
    if(a == null) return null;
    const p = V.find(v => v.src === 'pnp'), lift = !!(p && p.deg > YAW_FUSE.pnpTrust && a < p.deg);
    if(lift) a = p.deg;
    const outside = a < lo || a > hi;
    if(a < lo) a = lo; if(a > hi) a = hi;
    a = Math.max(YAW_FUSE.minDeg, Math.min(YAW_FUSE.maxDeg, a));
    const strong = V.filter(v => v.w >= 0.3);
    const spread = strong.length > 1 ? Math.max(...strong.map(v => v.deg)) - Math.min(...strong.map(v => v.deg)) : 0;
    let sensor = null; try{ const cp = typeof getCapturePose === 'function' ? getCapturePose(angle) : null; if(cp) sensor = cp.yawDeg; }catch(e){FALLBACK.err('55:215',e)}
    const r = { deg: sg * a, votes: V, events: E, lo, hi, med, spread, outside, conflict, lift, pnp: pnpDeg, sensor,
                warn: spread > YAW_FUSE.warnDeg || outside || conflict };
    YAW_FUSE.last[angle] = r;
    YAW_FUSE.records[angle] = { at: Date.now(), deg: r.deg, votes: V.map(v => ({ src: v.src, deg: v.deg, w: +v.w.toFixed(2) })), events: E.map(e => ({ ev: e.ev, lo: e.lo, hi: e.hi, note: e.note })), sensor };
    const key = r.deg.toFixed(1) + '|' + V.map(v => v.src + v.deg.toFixed(0)).join(',') + '|' + E.map(e => e.ev).join(',');
    if(YAW_FUSE._k[angle] !== key){ YAW_FUSE._k[angle] = key; try{ console.log(lineOf(angle, r)); }catch(e){FALLBACK.err('55:221',e)} }
    return r;
  };
  function lineOf(a, r){
    const sg = sgnOf(a);
    return '[각도 투표] ' + a + ' → <b>' + r.deg.toFixed(1) + '°</b>'
      + ' · 표 ' + (r.votes.length ? r.votes.map(v => v.src + ' ' + (sg * v.deg).toFixed(1) + '°×' + v.w.toFixed(2) + (v.note ? '(' + v.note + ')' : '')).join(' · ') : '없음')
      + ' · 사건 ' + (r.events.length ? r.events.map(e => e.ev + (e.lo != null ? ' ≥' + e.lo : '') + (e.hi != null ? ' ≤' + e.hi : '') + (e.note ? '(' + e.note + ')' : '')).join(' · ') : '없음')
      + ' · 구간 ' + r.lo + '~' + r.hi + '°' + (r.lift ? ' · pnp 하한' : '') + (r.outside ? ' · 표 중앙값 ' + (r.med == null ? '-' : r.med.toFixed(1)) + '°가 구간 밖 → 안으로' : '')
      + ' · 갈림 ' + r.spread.toFixed(0) + '°' + (r.sensor != null ? ' · 센서 ' + r.sensor.toFixed(1) + '°' : '')
      + (r.warn ? ' ⚠ ' + (r.conflict ? '사건끼리 모순 ' : '') + (r.outside ? '표와 사건이 어긋남 ' : '') + (r.spread > YAW_FUSE.warnDeg ? '표끼리 ' + YAW_FUSE.warnDeg + '° 넘게 갈림 ' : '') + '— 다시 찍기 권함' : '')
      + ' (끄기 YAW_FUSE.on=false)';
  }
  YAW_FUSE.lines = function(){
    const L = ['[각도 투표] ' + (YAW_FUSE.on ? '켜짐' : '꺼짐') + ' — 규칙 ' + YAW_FUSE.rule + '(얼굴 기반 표는 늘 작게 읽어 최댓값) · 표: pnp · face2D(눈·입 맞을 때) · pose(코·귀 ' + YAW_FUSE.poseGapMax + '° 안) · near(얼굴 감지 실패 때만) | 사건: faceMissing ≥' + YAW_FUSE.ev.faceMissing + ' · farSideShown ≤' + YAW_FUSE.ev.farShownHi + ' | 기록만: shoulder · noseAtEdge'];
    ['left', 'right'].forEach(a => { const r = YAW_FUSE.last[a]; L.push('  ' + (r ? lineOf(a, r).replace('[각도 투표] ', '') : a + ' 아직 안 잼')); });
    L.push('  포즈 2D: ' + ['front', 'left', 'right'].map(a => a + (poseRec(a) ? ' ✓' + (YAW_FUSE.pose[a].toZ ? '' : '(마스크 좌표 없음)') : ' 없음')).join(' · ') + ' — 기록 YAW_FUSE.records (실제 촬영 센서각과 대조해 문턱·eyeDz 맞추기)');
    return L;
  };
  YAW_FUSE.sure = function(angle){ const r = YAW_FUSE.last[angle]; return !!(r && !r.warn); };

  /* 한 값 — getViewYawDeg 감싸기 · viewCal도 이 값 */
  if(typeof getViewYawDeg === 'function'){
    const orig = getViewYawDeg;
    window.getViewYawDeg = function(angle){
      const raw = orig(angle);
      if(!YAW_FUSE.on || (angle !== 'left' && angle !== 'right')) return raw;
      try{ const sy = (typeof VIEW_SEAM !== 'undefined' && VIEW_SEAM.cam && VIEW_SEAM.cam[angle]) ? VIEW_SEAM.yawFor(angle) : null; if(sy != null) return sy; }catch(e){FALLBACK.err('55:248',e)}   // (2026-12-05) 이음새로 카메라를 바꿨으면 그 값(viewCal과 한 값)
      let pnp = null; try{ const s = getViewPoseSource(angle); if(s.tier === 'pnp') pnp = s.lm.poseYawDeg; }catch(e){FALLBACK.err('55:249',e)}
      const r = YAW_FUSE.fuse(angle, pnp);
      return (r && isFinite(r.deg)) ? r.deg : raw;
    };
  }
  try{ if(typeof FACE_ANCHOR !== 'undefined' && YAW_FUSE.on && YAW_FUSE.steer) FACE_ANCHOR.usePose2D = false; }catch(e){FALLBACK.err('55:254',e)}
  /* 포즈 모델 — 정면·옆 사진마다 잼(얼굴이 있어도) */
  try{
    if(typeof SIDE_POSE_YAW !== 'undefined'){
      const af = SIDE_POSE_YAW.afterFace;
      SIDE_POSE_YAW.afterFace = async function(angle){
        if(YAW_FUSE.on && (angle === 'left' || angle === 'right')){
          try{ await SIDE_POSE_YAW.measure(angle); }catch(e){FALLBACK.err('55:261',e)}
          try{ await YAW_FUSE.measure(angle); await YAW_FUSE.measure('front'); }catch(e){FALLBACK.err('55:262',e)}
        }
        return af(angle);
      };
    }
  }catch(e){FALLBACK.err('55:267',e)}
  /* 보관된 분석으로 바로 갈 때도 — 3D 들어가기 전에 한 번 더 */
  YAW_FUSE.ensureAll = async function(){ for(const a of ['front', 'left', 'right']){ try{ await YAW_FUSE.measure(a); if(a !== 'front' && typeof SIDE_POSE_YAW !== 'undefined') await SIDE_POSE_YAW.measure(a); }catch(e){FALLBACK.err('55:269',e)} } };
  try{
    if(typeof buildNeutralHair3D === 'function'){
      const bn = buildNeutralHair3D;
      const ready = () => ['front', 'left', 'right'].every(a => !(state.shots && state.shots[a]) || poseRec(a));
      window.buildNeutralHair3D = function(){   // 콜백 방식 그대로 — 포즈가 다 재져 있으면 바로, 아니면 잰 뒤에
        const self = this, args = arguments;
        if(!YAW_FUSE.on || !YAW_FUSE.steer || ready()) return bn.apply(self, args);
        YAW_FUSE.ensureAll().then(() => bn.apply(self, args), () => bn.apply(self, args));
      };
    }
  }catch(e){FALLBACK.err('55:280',e)}
  try{
    if(typeof posePanelLines === 'function'){
      const pl = posePanelLines;
      window.posePanelLines = function(){ const o = pl(); try{ YAW_FUSE.lines().forEach(l => o.push(l)); }catch(e){FALLBACK.err('55:284',e)} return o; };
    }
  }catch(e){FALLBACK.err('55:286',e)}
  try{ console.log('[각도 투표] 설치(c) — 얼굴 기반 표(pnp·얼굴2D·포즈) 최댓값 · 얼굴 감지 실패면 ≥75°와 가까운 눈 단축 · 어깨·코 끝 윤곽은 기록만 · 기록만(각도는 축→PnP · 예전 YAW_FUSE.steer=true) · 끄기 YAW_FUSE.on=false'); }catch(e){FALLBACK.err('55:287',e)}
})();
