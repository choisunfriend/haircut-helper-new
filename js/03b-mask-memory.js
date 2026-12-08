/* ══════════════════════════════════════════════════════════
   03b-mask-memory.js — 스크래치 캔버스 풀 · 모바일 메모리 대응
   원본 index.html 6512~7832행. 클래식 스크립트이므로 로드 순서가 곧
   실행 순서다 — index.html의 <script src> 순서를 바꾸지 말 것.
   ══════════════════════════════════════════════════════════ */
/* ══════════════════════════════════════════════════════════════════
   모바일 2차 (2026-08-23) — <b>얼어붙는 건 고쳐졌고, 이번엔 메모리다</b>
   ─────────────────────────────────────────────────────────────────
   사용자(갤럭시 A15): "노트북에서는 괜찮았는데 폰에서 <b>버벅대고 다운</b>된다."
   8/22 대비 무엇이 달라졌는지부터 쟀다(205초 화면녹화, 가변프레임이라 프레임
   자체가 화면 갱신 신호 — 8/22와 같은 방법):
     · <b>3초짜리 정지가 사라졌다</b>. 최대 공백 0.52초(대부분은 화면이 안 변하는
       유휴 구간에서 녹화기가 0.5초마다 한 장 넣는 것). 8/22의 3.4~4.6초 정지는
       ADJ_CACHE·MINI3D·RENDER_MATCH로 실제로 걷혔다.
     · 대신 <b>새 낭비</b>가 보인다 — 42~63초 구간에서 화면이 <b>초당 60회</b>
       갱신되는데 미니3D 패널 픽셀 변화량이 0.04(잡음 수준)다. 22초 동안
       <b>똑같은 그림을 3,600번</b> 그렸다. 자동회전을 끈 뒤(=손가락으로 한 번
       돌린 뒤)에도 rAF 루프가 renderer.render를 계속 부르고 있다.
   그리고 "다운"은 속도가 아니라 메모리다. 진단 패널 실측:
     JS힙 141MB · 풀 59.4MB · 조정캐시 43MB
   그런데 <b>이 셋을 다 더해도 실제 사용량이 아니다</b> — 아래 memCensus 참고.

   ── 왜 계측부터인가 (작업원칙 1·2) ────────────────────────────────
   8/22에 "캔버스 카운터가 정작 위험한 것을 안 세고 있었다"를 고쳤는데,
   고친 카운터도 <b>여전히 절반만</b> 센다. CANVAS_POOL.made는 scratchCanvas와
   손으로 made++를 적어 준 자리만 세고, state.hairCanvases / baseCanvases /
   baseFillCanvases / _cleanBase / reasonCanvas 처럼 <b>뷰당 여러 장을 계속
   들고 있는</b> 캔버스는 한 장도 안 센다. 화면에 "풀 59.4MB"만 뜨니 정작 제일
   큰 덩어리를 안 보고 59MB를 깎을 궁리를 하게 된다 — 이 파일이 반복해서
   당한 "재는 자가 틀렸다"와 같은 모양이다.
   그래서 <b>깎기 전에</b> 전수 회계를 만든다. 어디가 큰지 보고 나서 깎는다.

   되돌리기: MOBILE_PERF의 각 스위치를 false로 (전부 예전 동작)
══════════════════════════════════════════════════════════════════ */
const MOBILE_PERF = {
  loopGate:     true,   // ① 안 보이는 three.js 루프는 render를 건너뛴다
  miniDirty:    true,   // ② 미니3D는 <b>바뀔 때만</b> 그린다(자동회전 중엔 매 프레임)
  sizeSkipSame: true,   // ③ 크기가 같으면 canvas.width 대입을 안 한다(백킹스토어 재할당 방지)
  probeCache:   true,   // ④ 실루엣 프로브는 중립 모델에만 의존 → 뷰별 캐시
  gateSecDist:  true,   // ⑤ 섹션분포 집계를 <b>찍을 때만</b> 계산
  trimOnLeave:  true,   // ⑥ 조정화면을 벗어나거나 탭이 숨으면 스크래치 풀을 돌려준다
  lowMem:       null,   // ⑦ null이면 자동판정(navigator.deviceMemory ≤ 4GB)
  trimDerived:  true,   // ⑧ 안 보는 뷰의 <b>파생</b> 캔버스를 반납한다(아래 trimDerivedCanvases)
};
/* ── 뷰 캔버스 만들기 스위치 (2026-08-23 5차) ── */
const HAIR_VIEW_BUILD = {
  scaleOnComposite: true,  // 마스크를 합성하면서 확대(중간 사본 fullMaskC를 안 만든다)
};
/* 실루엣 프로브 캐시 — 값 두 개짜리 항목이라 메모리는 사실상 0이다.
   쓰는 자리는 projectHair3DToView 1패스(거기 주석에 근거를 적어 뒀다). */
const PROBE_CACHE = { max: 12, hits: 0, misses: 0, map: new Map() };
/* 저사양 판정 — <b>한 번만</b> 재고 기억한다. deviceMemory는 크롬 계열에만 있고
   4를 넘게는 안 알려주는 브라우저도 있으므로, 없으면 "저사양 아님"으로 둔다
   (모르는 건 안 건드린다 — 작업원칙 1). */
let _lowMemCache = null;
function isLowMemDevice(){
  if(MOBILE_PERF.lowMem !== null) return !!MOBILE_PERF.lowMem;
  if(_lowMemCache !== null) return _lowMemCache;
  let low = false;
  try{
    const dm = navigator.deviceMemory;                    // GB (크롬 계열)
    if(typeof dm === 'number' && dm > 0 && dm <= 4) low = true;
    if(!low && typeof navigator.hardwareConcurrency === 'number'
       && navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4) low = true;
  }catch(e){FALLBACK.err('03b:65',e)}
  _lowMemCache = low;
  return low;
}

/* ── 전수 회계 ───────────────────────────────────────────────────
   "지금 이 탭이 쥐고 있는 픽셀"을 한 곳에서 센다. 추정이 아니라 실제로 살아
   있는 개체의 width×height×4를 더한다(타입배열은 byteLength 그대로).
   ⚠ 이건 <b>재는 함수</b>다 — 여기서 아무것도 지우지 않는다. */
function canvasMB(c){
  try{ return (c && c.width > 0 && c.height > 0) ? c.width * c.height * 4 / 1048576 : 0; }
  catch(e){ return 0; }
}
function typedMB(a){
  try{ return (a && a.byteLength) ? a.byteLength / 1048576 : 0; }catch(e){ return 0; }
}
/* ── 스크래치를 <b>돌려준다</b> (2026-08-23) ────────────────────────────────
   풀의 규칙이 이미 "호출부가 들고 있으면 못 쓴다"이므로, 풀 안의 캔버스는
   정의상 <b>지금 아무도 안 보고 있다</b>. 그래서 화면을 벗어나는 순간 통째로
   백킹스토어를 돌려줘도 안전하다(다음에 scratchCanvas가 부르면 다시 잡는다).
   실측 59.4MB가 조정화면을 떠난 뒤에도 계속 잡혀 있었고, 그 상태로 3D 결과보기가
   WebGL 텍스처를 요구하면 크롬이 <b>캔버스 백킹스토어를 회수</b>한다 — 8/22
   세 번째 녹화에서 "모든 캔버스가 백지"가 됐던 그 증상이다.
   ⚠ 개체는 남기고 크기만 0으로 만든다. 풀 Map에서 지워 버리면 다음 호출이
     createElement로 <b>새 개체</b>를 만들어 "새로" 카운터가 계속 오르고,
     그러면 그 카운터가 뜻하는 바("아직 프레임마다 새로 만드는 자리가 있다")가
     오염된다 — 재는 자를 다시 망가뜨리는 셈이다.
   클립캐시 결과 캔버스도 같이 돌려준다(뷰가 바뀌면 어차피 서명이 안 맞는다).
   되돌리기: MOBILE_PERF.trimOnLeave = false */
/* ── 안 보는 뷰의 <b>파생</b> 캔버스 반납 (2026-08-23 5차) ─────────────
   카메라 사진으로 실측하니 ▣ 보관이 <b>89MB → 133MB</b>로 계속 늘었다.
   원본(hairC·baseC)이 아니라 뷰를 옮길 때마다 구워지는 <b>파생</b> 두 장이
   4뷰치 쌓인 것이다:
     · baseC._cleanBase        — buildCleanBaseCanvas(baseC, maskInf)
     · state.baseFillCanvases[a] — buildHoleFillCanvas(baseC, ...)
   둘 다 baseC와 maskInf에서 <b>결정적으로</b> 다시 만들어진다. 즉 버려도
   되찾을 수 없는 것이 없다 — 되찾는 값이 아니라 되찾는 <b>시간</b>만 든다.
   지금 보는 뷰의 것은 남긴다(그 뷰를 그리는 중이므로 버리면 바로 다시 굽는다).

   ⚠ 원본 hairC·baseC는 <b>안 건드린다</b>. 그건 extractHairMask 전체(세그멘테이션
     포함)를 다시 돌려야 나오는 것이라 성격이 다르다.
   ⚠ 뷰를 왔다 갔다 하면 그때마다 한 번씩 다시 굽는다. buildHoleFillCanvas는
     160px에서 만들어 확대하는 값이라 싸고, buildCleanBaseCanvas는 baseC 크기의
     루프 한 번이다 — 뷰 전환이 이미 느리지 않으니 감당 가능하다고 봤다.
     체감이 나빠지면 MOBILE_PERF.trimDerived = false 로 되돌린다. */
function trimDerivedCanvases(keepAngle, why){
  if(!MOBILE_PERF.trimDerived) return 0;
  let freed = 0;
  try{
    for(const a of ANGLES){
      if(a === keepAngle) continue;
      const bc = state.baseCanvases && state.baseCanvases[a];
      if(bc && bc._cleanBase && bc._cleanBase !== bc){
        freed += canvasMB(bc._cleanBase);
        try{ bc._cleanBase.width = 0; bc._cleanBase.height = 0; }catch(e){FALLBACK.err('03b:119',e)}
        bc._cleanBase = null;
      }
      const fc = state.baseFillCanvases && state.baseFillCanvases[a];
      if(fc){
        freed += canvasMB(fc);
        try{ fc.width = 0; fc.height = 0; }catch(e){FALLBACK.err('03b:125',e)}
        state.baseFillCanvases[a] = null;
      }
      /* 마스크 보기를 껐다 켠 뒤 남은 진단 캔버스도 같이 — 재료(reasonMask)는 남는다. */
      const mi = state.hairMasks && state.hairMasks[a];
      if(mi && mi.reasonCanvas){
        freed += canvasMB(mi.reasonCanvas);
        try{ mi.reasonCanvas.width = 0; mi.reasonCanvas.height = 0; }catch(e){FALLBACK.err('03b:132',e)}
        mi.reasonCanvas = null;
      }
    }
  }catch(e){FALLBACK.err('03b:136',e)}
  if(freed > 1) console.log('[메모리] 파생 캔버스 ' + freed.toFixed(0) + 'MB 반납 ('
    + (why||'') + ', ' + keepAngle + ' 유지)');
  return freed;
}
function trimScratchMemory(why){
  if(!MOBILE_PERF.trimOnLeave) return 0;
  let freed = 0;
  try{
    CANVAS_POOL._pool.forEach(c=>{
      freed += canvasMB(c);
      try{ c.width = 0; c.height = 0; }catch(e){FALLBACK.err('03b:147',e)}
    });
  }catch(e){FALLBACK.err('03b:149',e)}
  try{
    if(CLIP_MASK_CACHE.canvas){
      freed += canvasMB(CLIP_MASK_CACHE.canvas);
      CLIP_MASK_CACHE.canvas.width = 0; CLIP_MASK_CACHE.canvas.height = 0;
      CLIP_MASK_CACHE.sig = '';                       // 크기가 0이면 캐시 히트도 안 되게
    }
  }catch(e){FALLBACK.err('03b:156',e)}
  if(freed > 1) console.log('[메모리] 스크래치 ' + freed.toFixed(0) + 'MB 반납 (' + (why||'') + ')');
  return freed;
}
function memCensus(){
  const r = { views: 0, viewsN: 0, derived: 0, buffers: 0, photos: 0, photosN: 0,
              pool: 0, clip: 0, adj: 0, total: 0 };
  try{
    for(const a of ANGLES){
      const hc = state.hairCanvases && state.hairCanvases[a];
      const bc = state.baseCanvases && state.baseCanvases[a];
      const fc = state.baseFillCanvases && state.baseFillCanvases[a];
      const mi = state.hairMasks && state.hairMasks[a];
      /* 원본과 <b>파생</b>을 나눠 센다 (2026-08-23 5차).
         카메라 사진에서 보관이 89→133MB로 늘었을 때, 늘어난 44MB가 원본인지
         파생인지 합계만 봐서는 못 갈랐다. 파생은 trimDerivedCanvases가 버릴
         수 있는 몫이라, 그 수가 따로 보여야 트림이 먹었는지 알 수 있다. */
      const orig  = canvasMB(hc) + canvasMB(bc);
      const deriv = canvasMB(fc)
                  + ((bc && bc._cleanBase && bc._cleanBase !== bc) ? canvasMB(bc._cleanBase) : 0)
                  + canvasMB(mi && mi.reasonCanvas);
      const each = orig + deriv;
      if(each > 0) r.viewsN++;
      r.views += each;
      r.derived += deriv;
      if(mi){
        r.buffers += typedMB(mi.photoRGB) + typedMB(mi.personMask) + typedMB(mi.reasonMask)
                   + typedMB(mi.scalpY) + typedMB(mi.hairEndY);
      }
      /* 사진은 두 벌로 존재한다 — dataURL <b>문자열</b>과 디코드된 이미지.
         문자열은 JS엔진이 2바이트/글자로 잡을 수 있어 상한으로 센다.
         디코드본은 imgCache가 들고 있고 크기는 naturalWidth×4바이트다. */
      const url = state.shots && state.shots[a];
      if(url){ r.photos += url.length * 2 / 1048576; r.photosN++; }
      try{
        const im = (typeof imgCache !== 'undefined') && imgCache[a];
        if(im && im.naturalWidth) r.photos += im.naturalWidth * im.naturalHeight * 4 / 1048576;
      }catch(e){FALLBACK.err('03b:193',e)}
    }
  }catch(e){FALLBACK.err('03b:195',e)}
  r.pool = canvasPoolMB();
  try{ r.clip = canvasMB(CLIP_MASK_CACHE && CLIP_MASK_CACHE.canvas); }catch(e){FALLBACK.err('03b:197',e)}
  try{ r.adj  = adjCacheMB(); }catch(e){FALLBACK.err('03b:198',e)}
  r.total = r.views + r.buffers + r.photos + r.pool + r.clip + r.adj;
  return r;
}

/* ── 결과 캔버스 합성 (2026-08-02 분리) ─────────────────────────────
   extractHairMask STEP 11의 앞쪽 절반. 마스크/진단/헤어/베이스 네 캔버스를
   만든다. 뒤쪽 절반이던 "색 실측"은 역할이 달라 measureHairColorsFromMask로
   따로 뺐다 — 캔버스는 그리기용이고 색은 재기용이라, 한 함수가 둘 다 하면
   어느 쪽을 고치든 나머지를 같이 읽어야 했다. */
function buildHairViewCanvases(img, hairMaskBuf, reasonMask, w, h){
const maskC = document.createElement('canvas');
maskC.width=w; maskC.height=h;
const mCtx = maskC.getContext('2d');
const mImg = mCtx.createImageData(w,h);
for(let i=0;i<w*h;i++){
  mImg.data[i*4]=mImg.data[i*4+1]=mImg.data[i*4+2]=255;
  mImg.data[i*4+3]=hairMaskBuf[i];
}
mCtx.putImageData(mImg,0,0);


/* (2026-08-23 5차) 예전엔 maskC를 사진 크기로 확대한 사본(fullMaskC)을 한 장
   더 만들어 두고 그걸 두 번 합성했다. drawImage가 <b>합성하면서</b> 확대할 수
   있으므로 그 중간 사본이 필요 없다 — 1200×1600이면 한 뷰당 7.7MB짜리 임시
   캔버스가 두 번(hairC·baseC)의 재료로만 쓰이고 버려지고 있었다.
   ※ 결과는 같다: 두 경우 다 같은 배율로 bilinear 확대되어 destination-in/out에
     들어간다. 다른 점은 중간 캔버스에서 8비트로 한 번 더 반올림하느냐뿐이라
     알파 경계에서 1/255 차이가 날 수 있다 — 눈으로 확인할 것.
   되돌리기: HAIR_VIEW_BUILD.scaleOnComposite = false */

// ── hairCanvas: 원본에서 hair 마스크 영역만 ──
// (2배 슈퍼샘플링을 시도했었지만 실제 "굵기" 문제의 원인이 아니었고 — 원인은
// drawHairStrands의 lineWidth 스케일 계산 쪽이었음 — 속도만 느려져서 원복함)
const hairC = document.createElement('canvas');
hairC.width=img.width; hairC.height=img.height;
const hCtx = hairC.getContext('2d');
hCtx.drawImage(img,0,0);
hCtx.save();
hCtx.globalCompositeOperation='destination-in';
if(HAIR_VIEW_BUILD.scaleOnComposite) hCtx.drawImage(maskC,0,0,img.width,img.height);
else { const fm=document.createElement('canvas'); fm.width=img.width; fm.height=img.height;
       fm.getContext('2d').drawImage(maskC,0,0,img.width,img.height); hCtx.drawImage(fm,0,0); }
hCtx.restore();

// ── baseCanvas: 원본에서 hair 영역 제거 ──
const baseC = document.createElement('canvas');
baseC.width=img.width; baseC.height=img.height;
const bCtx = baseC.getContext('2d');
bCtx.drawImage(img,0,0);
bCtx.save();
bCtx.globalCompositeOperation='destination-out';
if(HAIR_VIEW_BUILD.scaleOnComposite) bCtx.drawImage(maskC,0,0,img.width,img.height);
else { const fm=document.createElement('canvas'); fm.width=img.width; fm.height=img.height;
       fm.getContext('2d').drawImage(maskC,0,0,img.width,img.height); bCtx.drawImage(fm,0,0); }
bCtx.restore();

/* ── 구멍 메움 배경(baseFillC) — 2026-07-27 ──
   baseC는 원본에서 머리카락을 destination-out으로 <b>지운</b> 그림이다.
   그래서 조정으로 가닥이 원래 자리를 비키면 그 자리가 투명 구멍이 되고,
   캔버스 뒤 페이지 배경이 비쳐서 <b>검게</b> 보인다(사용자: "헤어가 들렸을
   때 그 아래쪽 머리 부분이 검은색이야").
   해법: 지워진 자리를 주변 색으로 메운 배경을 하나 만들어 baseC <b>밑에</b>
   깔아둔다. 두피 근처는 살색이, 실루엣 바깥쪽은 배경색이 자연히 번져
   들어온다 — 통짜 두피색으로 칠하는 것과 달리 어디가 머리고 어디가
   배경인지 따로 판정할 필요가 없다.
   ※ 저해상도(160px)에서 이웃 전파로 채우고 확대해서 쓴다. 어차피 가닥
     사이로 살짝 보이는 바탕이라 정밀도보다 "검은 구멍이 없을 것"이 중요.
   ※ 예전에 폐지한 "헤어컬러 통짜 언더코트"와는 다르다. 그건 머리색으로
     실루엣을 칠해서 조정이 안 먹히는 것처럼 보이게 만들었고, 이건
     <b>지워진 자리에만</b> 주변색을 번지게 하는 배경이다.
   ※ 생성은 첫 렌더 때 지연 생성한다(getHoleFillCanvas). 두상 영역 판정에
     sectionBandsFor가 필요한데, 그건 state.hairMasks[angle]가 채워진
     뒤에야 제대로 계산된다 — 여기선 아직 대입 전이다. */
  return {hairC, baseC};
}

/* ── [진단용] 색상코드 마스크 캔버스 — <b>볼 때만</b> 굽는다 (2026-08-23 5차) ──
   1:최종 머리카락(빨강) 2:얼굴박스로 제외(회색) 3:눈썹/눈/입 가드로 제외(파랑) 0:투명

   예전엔 extractHairMask에서 뷰마다 미리 구워 state.hairMasks[a].reasonCanvas에
   <b>세션 내내</b> 들고 있었다. 그런데 이걸 보는 곳은 state.debugShowMask 하나뿐이고,
   그건 개발자가 켜야 켜진다. 카메라 사진(1200×1600) 4뷰면 마스크 해상도로도
   <b>17MB</b>다 — 평생 안 보는 그림에 17MB를 쓰고 있었다.
   재료인 reasonMask(Uint8Array)는 그대로 남아 있으니 언제든 다시 굽는다.
   ⚠ 굽는 비용은 w×h 루프 한 번(900×1200이면 1MB 남짓 쓰기). 마스크 보기를
     켜 둔 동안은 maskInf에 붙여 캐시하므로 프레임마다 다시 굽지 않는다. */
const REASON_COLORS = { 1:[255,45,85], 2:[136,136,136], 3:[51,136,255] };
function getReasonCanvas(maskInf){
  if(!maskInf || !maskInf.reasonMask) return null;
  if(maskInf.reasonCanvas) return maskInf.reasonCanvas;
  const w = maskInf.maskW || maskInf.w, h = maskInf.maskH || maskInf.h;
  if(!w || !h) return null;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  const im = ctx.createImageData(w, h);
  const rm = maskInf.reasonMask;
  for(let i=0;i<w*h;i++){
    const col = REASON_COLORS[rm[i]];
    if(col){
      im.data[i*4]=col[0]; im.data[i*4+1]=col[1]; im.data[i*4+2]=col[2];
      im.data[i*4+3]=255;
    } // code 0이면 알파 0으로 남음(투명, 초기값 그대로)
  }
  ctx.putImageData(im, 0, 0);
  maskInf.reasonCanvas = c;
  return c;
}

/* ── 헤어 색 실측 (2026-08-02 분리) ────────────────────────────────
   extractHairMask STEP 11의 뒤쪽 절반. 마스크 안 픽셀에서 평균색·섹션별 색·
   실측 팔레트를 뽑는다. 캔버스를 만들지도, 상태를 건드리지도 않는다. */
function measureHairColorsFromMask(hairMaskBuf, srcPixels, w, h, angle){
// ── 색상 샘플링 전용 침식 마스크 ──
// 사용자 지적: "렌더링된 헤어가 원본보다 하얗다" — 원인은 마스크
// 경계(피부/배경과 애매하게 겹치는 픽셀)가 avgHairColor 평균에
// 섞여 들어가서 밝은 쪽으로 끌어올리는 것. 색상 샘플링에만 쓸
// 별도의 침식된(안쪽으로 몇 픽셀 줄인) 마스크로, 경계 오염 없이
// 확실히 "머리카락 안쪽"인 픽셀만 평균 낸다.
// ── 성능 버그 수정(2026-07-13) ──
// 처음 만들 때 img.width×img.height(원본 사진 전체 해상도 — 요즘
// 폰 사진은 1200만 픽셀 이상)로 새 캔버스를 만들고 그 전체를
// 픽셀 단위로(resolveSectionId 호출까지 포함해서) 훑고 있었음.
// 저사양 기기에서 이게 너무 오래 걸리거나 멈춰서 extractHairMask
// 전체가 완료를 못 하고, 그 결과 이 각도의 세그멘테이션 자체가
// 실패한 것처럼 보이는(renderFrame이 "세그멘테이션 없음: 원본만
// 표시" 폴백으로 빠지는) 문제로 이어졌을 가능성이 높음(실기기
// 피드백: "원본 사진만 뜨고 가닥보기/원본결보기 다 안 먹힘").
// → 이미 파이프라인 앞쪽에서 계산해둔 축소 해상도(w,h) 픽셀 버퍼
// srcPixels를 그대로 재사용 — 원본 해상도 대비 보통 수십 배 더
// 작아서 새 캔버스 생성도, getImageData도, 픽셀 루프도 전부 그만큼
// 가벼워짐. 정확도는 이미 이 해상도에서 세그멘테이션 자체가
// 이뤄지고 있어서 손실 없음.
const erodedMaskBuf = erode(hairMaskBuf, w, h, 2);

// 2026-07-14 정리: "마스크 조건으로 픽셀을 걸러 RGB 합·구역별 합을
// 누적한다"는 완전히 같은 이중 루프를, 침식 마스크(1차 시도)와
// 원본 마스크(cnt<50일 때 폴백)에 대해 그대로 반복하고 있었음 —
// 어느 마스크 버퍼를 보는지만 다르고 나머지는 한 글자도 안 달라서
// 함수로 뽑음(순회 순서·조건 그대로).
function sumMaskColors(maskBuf){
  const sums = {};
  SECTION_ORDER.forEach(id=>{ sums[id] = {r:0,g:0,b:0,cnt:0}; });
  let rS=0,gS=0,bS=0,c=0;
  for(let y=0; y<h; y++){
    for(let x=0; x<w; x++){
      const i = y*w+x;
      if(maskBuf[i] <= 128) continue;
      const r=srcPixels[i*4], g=srcPixels[i*4+1], b=srcPixels[i*4+2];
      rS+=r; gS+=g; bS+=b; c++;
      const secId = resolveSectionId(angle, x/w, y/h);
      const s = sums[secId];
      if(s){ s.r+=r; s.g+=g; s.b+=b; s.cnt++; }
    }
  }
  return { sectionSums: sums, rSum: rS, gSum: gS, bSum: bS, cnt: c };
}

if(typeof faceLandmarkerReady !== 'undefined' && faceLandmarkerReady && state.landmarks && state.landmarks[angle]){
  refineSectionBoundaries(angle);
}
let { sectionSums, rSum, gSum, bSum, cnt } = sumMaskColors(erodedMaskBuf);
// 침식 후 남는 픽셀이 너무 적으면(가는 앞머리 등 마스크 자체가 얇은 경우)
// 안전하게 원본(비침식) 마스크로 폴백 — "색이 아예 안 뽑힘"보다는
// 예전 방식(약간 밝게 나올 수 있음)이 낫다.
let usedMaskBuf = erodedMaskBuf; // 색상 실측에 최종 사용된 마스크(아래 팔레트 샘플링도 동일 마스크 사용)
if(cnt < 50){
  ({ sectionSums, rSum, gSum, bSum, cnt } = sumMaskColors(hairMaskBuf));
  usedMaskBuf = hairMaskBuf;
}
const avgHairColor = avgRGBString(rSum, gSum, bSum, cnt, 0) || '#2A1B12';
// 섹션별 색상 — 그 섹션 샘플이 너무 적으면(이 뷰에서 잘 안 보이는
// 섹션 등) 전역 평균(avgHairColor)으로 안전하게 폴백.
const avgColorsBySection = {};
SECTION_ORDER.forEach(id=>{
  const s = sectionSums[id];
  avgColorsBySection[id] = (s.cnt >= 30) ? (avgRGBString(s.r, s.g, s.b, s.cnt, 0) || avgHairColor) : avgHairColor;
});

// ── 실측 색 팔레트(2026-07-14 추가) ──
// 사용자 지적: "결 굵기와 컬러가 원본이랑 차이가 많이 난다" — 색이 뜨는
// 원인: 지금까지 가닥 색 = "마스크 평균색 × 밝기 틴트(하이라이트는 흰색
// 가산)"이었는데, 어두운 머리 + 새치가 섞인 머리는 평균을 내면 중간
// 회색이 되고 거기에 흰색 가산 하이라이트까지 얹혀 전체가 원본보다
// 밝은 회색으로 떠 보임. 실제 머리는 "대부분 어두운 가닥 + 드문 밝은
// 새치"의 분포이지 평균색 덩어리가 아님. → 평균 대신 실제 마스크 안
// 픽셀 색을 최대 512개 샘플링해 팔레트로 저장하고, 가닥마다 팔레트에서
// 하나씩 뽑아 쓰면(스타일 미선택=원본 모드) 원본의 색 분포(어두운 다수
// + 밝은 소수)가 그대로 재현됨 — 지어낸 틴트 상수가 아니라 그 사진의
// 실측 분포. 결정적 스트라이드 샘플링(매 N번째 마스크 픽셀)이라 재렌더
// 마다 팔레트가 바뀌지 않음.
const colorPalette = [];
if(cnt > 0){
  const PALETTE_MAX = 512;
  const stride = Math.max(1, Math.floor(cnt / PALETTE_MAX));
  let seen = 0;
  for(let i=0; i<w*h; i++){
    if(usedMaskBuf[i] <= 128) continue;
    if(seen % stride === 0 && colorPalette.length < PALETTE_MAX){
      colorPalette.push(`rgb(${srcPixels[i*4]},${srcPixels[i*4+1]},${srcPixels[i*4+2]})`);
    }
    seen++;
  }
}
  return {avgHairColor, avgColorsBySection, colorPalette};
}

/* 머리 추출 — 바깥 단계(위가 바깥): (옛 54) 사람 윤곽 채우기 → (옛 52) 360 세트 나머지 사진 분석 → extractHairMaskCore */
/* ══════════════════════════════════════════════════════════
   (2026-10-25) SUBJECT_ZOOM — 머리가 작게 찍힌 사진을 머리 둘레로 잘라 키움
   사용자: "사람들 얼굴에 들이밀어서 촬영하는 게 익숙하지가 않아 → 작은 사진이 나올 확률이 많아 · 품질이 훼손되지 않는 선에선 확대도 필요"
   실측: 360 세트(0844)는 450×800 전체 프레임에서 머리가 작아 정면 머리 영역 849칸(뒤의 4%) · 얼굴 인식 0개 · 곱슬 세트(1615)는 270px 폭.
   분석은 긴 변 800px로 고정이라, 머리가 화면의 1/4이면 머리에는 200px만 쓰임.
   하는 일(세그멘테이션 직전 · 각 사진 한 번):
     ① 머리카락 세그멘터(mpImageSegmenter)를 긴 변 256px 사본에 돌려 머리 상자(머리카락 픽셀의 행·열 분포)
     ② 자를 상자 = 머리 폭 hw 기준: 위 0.35hw 여유 · 아래로 머리 아래끝과 (위 + 3.0hw) 중 큰 쪽(얼굴·목·어깨 포함) · 가로는 머리 폭의 2.0배와 세로×0.75 중 큰 쪽
     ③ 상자가 사진 넓이의 maxArea보다 크면 안 자름(이미 크게 찍힘)
     ④ 원본 해상도(촬영·업로드·360 원본 — state.shotsHi에 보관)에서 잘라 긴 변 photoMax(800)로 · 키우는 배율은 maxUp 이하(뭉개짐 방지)
     ⑤ 사진이 바뀌었으니 이 각도의 얼굴 랜드마크를 다시 잼
   끄기 SUBJECT_ZOOM.on=false (사진을 다시 분석) · 진단 SUBJECT_ZOOM.stats
   ══════════════════════════════════════════════════════════ */
/* (2026-10-26) cm 기준으로 읽기 — 결 필터 창은 px 고정(구조텐서 7px · 방향필터 파장 4px)이라, 머리가 작은 사진은 같은 필터가 더 넓은 cm를 봄
   → 올 대신 컬 덩어리의 위·아래 광택 경계를 결로 읽어 가로결(디버그 0928 곱슬 270×503: 사진 결 30~37% 가로 · 488px 세트 4~13%).
   머리 둘레 상자가 커서(이미 크게 찍힘) 안 자르는 사진도, 사진 긴 변이 분석 상한(800)보다 작고 머리 폭이 minHeadPx보다 작으면 사진 전체를 상한까지 키움
   → 어떤 사진이든 필터가 비슷한 cm를 봄(머리 폭 ≈ 18cm · 340px ≈ 19px/cm — 800px 세트들과 같은 수준). 끄기 SUBJECT_ZOOM.cmScale=false */
var SUBJECT_ZOOM = Object.assign({ on: true, cmScale: true, minHeadPx: 340, maxArea: 0.55, maxUp: 2.5, padTop: 0.35, downK: 3.0, sideK: 2.0, thr: 0.5, minFrac: 0.02, stats: {} }, window.SUBJECT_ZOOM || {});
/* (2026-11-08b) ORIG_CLEAN — 원본 단계 블록 제거 + 안티앨리어싱 — 사용자: "안티앨리어싱과 블록제거를 원본단계에서 시행해줘"
   자리: 원본 사진을 읽는 곳(_szLoadClean) — 머리 키우기(subjectZoom)·결 원본 해상도(grainHiresSource) 둘 다 여기서 읽음 → 자르기·키우기·결 읽기 전에 한 번.
   ① 블록 제거: JPEG 8×8 경계의 밝기 차가 경계 아닌 자리보다 얼마나 큰지(블록 지수)를 사진에서 재고, 그만큼만 경계 양쪽 두 픽셀을 섞음(H.264 약한 필터 꼴).
      경계 차가 크면(진짜 윤곽 · α) 안 건드림. α·β·세기는 이 사진의 경계 아닌 자리 밝기 차에서 나옴(고정 문턱 없음). 블록 지수가 1에 가까우면(PNG·리사이즈) 거의 안 바뀜.
   ② 안티앨리어싱: 기울기가 센 자리(계단이 생기는 곳)만, 그 자리 윤곽선 방향(기울기에 수직 = 올 방향)으로 ±1px 평균을 섞음 — 올을 가로로 뭉개지 않고 계단만 펴짐.
      섞는 비율 = 기울기 ÷ 이 사진 기울기 90백분위(최대 0.5).
   끄기 ORIG_CLEAN.on=false · 따로 .deblock=false / .aa=false · 기록 ORIG_CLEAN.stats */
var ORIG_CLEAN = Object.assign({ on: true, deblock: true, aa: true, aaMax: 0.5, minBlock: 1.03, aaMaxPx: 4e6, stats: {}, _cache: new Map() }, window.ORIG_CLEAN || {});
function origCleanCanvas(img, key){
  const OC = ORIG_CLEAN, t0 = performance.now();
  const W = img.naturalWidth || img.width, H = img.naturalHeight || img.height;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0);
  const id = cx.getImageData(0, 0, W, H), d = id.data, N = W * H, st = { w: W, h: H };
  const L = new Float32Array(N); for(let i = 0, j = 0; i < N; i++, j += 4) L[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
  if(OC.deblock){
    // 블록 지수 — 가로·세로 따로
    let bS = 0, bN = 0, iS = 0, iN = 0;
    for(let y = 0; y < H; y += 2) for(let x = 1; x < W; x++){ const v = Math.abs(L[y * W + x] - L[y * W + x - 1]); if((x & 7) === 0){ bS += v; bN++; } else { iS += v; iN++; } }
    for(let y = 1; y < H; y++) for(let x = 0; x < W; x += 2){ const v = Math.abs(L[y * W + x] - L[(y - 1) * W + x]); if((y & 7) === 0){ bS += v; bN++; } else { iS += v; iN++; } }
    const bm = bN ? bS / bN : 0, im = iN ? iS / iN : 0, ratio = im > 1e-6 ? bm / im : 1;
    st.blockRatio = +ratio.toFixed(3);
    if(ratio > OC.minBlock){
      const alpha = Math.max(6, 4 * im), beta = Math.max(3, 1.5 * im), tc = Math.max(1, Math.min(12, 2 * (bm - im) + 1));
      let nF = 0;
      const filt = function(ip1, ip0, iq0, iq1){
        for(let ch = 0; ch < 3; ch++){
          const p1 = d[ip1 + ch], p0 = d[ip0 + ch], q0 = d[iq0 + ch], q1 = d[iq1 + ch];
          if(Math.abs(p0 - q0) >= alpha || Math.abs(p1 - p0) >= beta || Math.abs(q1 - q0) >= beta) continue;
          let dl = ((q0 - p0) * 4 + (p1 - q1) + 4) / 8; dl = dl < -tc ? -tc : dl > tc ? tc : dl;
          d[ip0 + ch] = p0 + dl; d[iq0 + ch] = q0 - dl; nF++;
        }
      };
      for(let y = 0; y < H; y++) for(let x = 8; x < W - 1; x += 8){ const b = (y * W + x) * 4; filt(b - 8, b - 4, b, b + 4); }
      for(let y = 8; y < H - 1; y += 8) for(let x = 0; x < W; x++){ const b = (y * W + x) * 4, r = W * 4; filt(b - 2 * r, b - r, b, b + r); }
      st.deblock = { alpha: +alpha.toFixed(1), beta: +beta.toFixed(1), tc: +tc.toFixed(1), fixed: nF };
      for(let i = 0, j = 0; i < N; i++, j += 4) L[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    } else st.deblock = { skip: '블록 지수 ' + ratio.toFixed(2) + ' — 블록 없음' };
  }
  if(OC.aa && N > OC.aaMaxPx) st.aa = null, st.aaSkip = '큰 사진(' + (N / 1e6).toFixed(1) + 'MP > ' + (OC.aaMaxPx / 1e6) + 'MP) — 계단 펴기 건너뜀(시간)';
  else if(OC.aa){
    const GX = new Float32Array(N), GY = new Float32Array(N), gs = [];
    for(let y = 1; y < H - 1; y++) for(let x = 1; x < W - 1; x++){
      const i = y * W + x;
      const gx = (L[i - W + 1] + 2 * L[i + 1] + L[i + W + 1]) - (L[i - W - 1] + 2 * L[i - 1] + L[i + W - 1]);
      const gy = (L[i + W - 1] + 2 * L[i + W] + L[i + W + 1]) - (L[i - W - 1] + 2 * L[i - W] + L[i - W + 1]);
      GX[i] = gx; GY[i] = gy; if((i & 15) === 0) gs.push(Math.hypot(gx, gy));
    }
    gs.sort(function(a, b){ return a - b; }); const gRef = Math.max(1, gs.length ? gs[Math.floor(gs.length * 0.9)] : 1);
    const src = new Uint8ClampedArray(d); let nA = 0;
    const bil = function(fx, fy, ch){ const x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0, i00 = (y0 * W + x0) * 4 + ch;
      return (1 - ay) * ((1 - ax) * src[i00] + ax * src[i00 + 4]) + ay * ((1 - ax) * src[i00 + W * 4] + ax * src[i00 + W * 4 + 4]); };
    for(let y = 2; y < H - 2; y++) for(let x = 2; x < W - 2; x++){
      const i = y * W + x, gm = Math.hypot(GX[i], GY[i]); if(!(gm > 1e-6)) continue;
      const w = Math.min(OC.aaMax, OC.aaMax * gm / gRef); if(w < 0.05) continue;
      const tx = -GY[i] / gm, ty = GX[i] / gm, b = i * 4;
      for(let ch = 0; ch < 3; ch++){ const m = 0.5 * (bil(x + tx, y + ty, ch) + bil(x - tx, y - ty, ch)); d[b + ch] = (1 - w) * src[b + ch] + w * m; }
      nA++;
    }
    st.aa = { gRef: Math.round(gRef), px: nA };
  }
  cx.putImageData(id, 0, 0);
  cv.naturalWidth = W; cv.naturalHeight = H;
  st.ms = Math.round(performance.now() - t0); OC.stats[key] = st;
  console.log('[원본 다듬기] ' + W + '×' + H + ' · 블록 지수 ' + (st.blockRatio != null ? st.blockRatio : '-') + (st.deblock && st.deblock.fixed != null ? ' → 블록 경계 고침 ' + st.deblock.fixed + '(α' + st.deblock.alpha + ' β' + st.deblock.beta + ' tc' + st.deblock.tc + ')' : st.deblock && st.deblock.skip ? ' · ' + st.deblock.skip : '') +
    (st.aa ? ' · 계단 펴기 ' + st.aa.px + 'px(기울기 기준 ' + st.aa.gRef + ')' : st.aaSkip ? ' · ' + st.aaSkip : '') + ' · ' + st.ms + 'ms (끄기 ORIG_CLEAN.on=false)');
  return cv;
}
async function _szLoadClean(url){
  const im = await _szLoad(url); if(!im || !ORIG_CLEAN.on) return im;
  try{
    const C = ORIG_CLEAN._cache; if(C.has(url)) return C.get(url);
    const key = String(url).slice(-24), cv = origCleanCanvas(im, key);
    C.set(url, cv); while(C.size > 8){ const k0 = C.keys().next().value; const c0 = C.get(k0); try{ c0.width = 0; c0.height = 0; }catch(e){FALLBACK.err('03b:498',e)} C.delete(k0); }
    return cv;
  }catch(e){ console.warn('[원본 다듬기] 실패 — 원본 그대로', e); return im; }
}
function _szLoad(url){ return new Promise(function(res){ var im = new Image(); im.onload = function(){ res(im); }; im.onerror = function(){ res(null); }; im.src = url; }); }
/* ══════════════════════════════════════════════════════════
   (2026-11-17 glareadd) GLARE_ADD — 빛 받은 머리를 머리 영역에 다시 넣음 + 진단용 사진 보관
   사용자: "영역추가하는거 넣어서 다시줘" · "필요한 사진 진단결과에 넣어"
   세그멘테이션은 햇빛 받은 머리를 영역에서 뺌(디버그 1117 뒤 사진: 최종 영역 = 확신도 0.5 이상과 거의 같고, 테두리 밖에 확신도 0.1~0.5 띠 2,902칸).
   영역 밖은 결을 아예 안 읽으므로, 아래를 모두 만족하는 픽셀만 영역에 넣음(기존 머리에서 이어진 것만):
     ① 빛 받은 구역 — 밝고(머리 밝기 중앙×1.8 · 최소 0.55) 무채색(채도 ≤ GLARE_SAT)인 픽셀이 둘레 4px에 zoneMin(25%) 이상(밝은 줄 사이 어두운 틈도 같이 들어가게)
     ② 머리 영역에서 머리 폭의 near(0.08) 안
     ③ 세그멘테이션 확신도 ≥ confMin(0.1) — 세그멘터가 "머리일 수도"라고 본 자리만(11-07에 끈 띠 번지기는 확신도를 안 봐서 이마가 들어갔음)
     ④ 줄무늬 — 그 자리 결에 수직으로 ±prof(3)px 밝기가 밝다↔어둡다 2번 넘게 바뀜(04 hlStripes와 같은 생각 · 매끈한 살·옷은 탈락)
   ※ 메모(2026-11-17 · 사용자와 정함 — "문제생기면 바꾸도록"): ④의 stripeMin 2는 밝은 살 위에 가닥 한 올만 지나가도(밝음→어두움→밝음) 통과함.
     이마·귀 옆으로 영역이 번지면 GLARE_ADD.stripeMin = 3(가닥 두 올 이상)으로 올릴 것. 지금은 ①(무채색)·③(확신도)이 살을 막고 있음.
     번지는 방식은 11-07에 끈 띠 번지기와 같음(넣은 픽셀이 다시 이웃을 봄) — 한 번 잘못 들어가면 이어서 들어가므로, 번짐이 보이면 stripeMin부터 올리고 그다음 confMin을 올림.
   넣는 양은 머리 넓이의 maxFrac(8%)까지. 확신도 지도가 없으면 안 넣음. 넣지 못한 빛 받은 자리는 예전대로 기권(아래 washout 2·3).
   끄기 GLARE_ADD.on=false · 진단 GLARE_ADD.stats[angle] = { zone, cand, add }
   진단용 사진: 분석이 끝난 사진을 머리 영역 둘레(photoPadPx · 폭 600 기준)만 남기고 회색으로 지워 JPEG 문자열로 보관(GLARE_ADD.photo[angle]) → 07b 진단 저장이 camN.jpg로 담음.
     분석할 때 이미 손에 든 픽셀로 만들어 두므로 저장 버튼을 누를 때 사진을 다시 풀지 않음. 사진 전체 GLARE_ADD.photoMode='full' · 안 남기기 GLARE_ADD.photoMode=false
   ══════════════════════════════════════════════════════════ */
/* (2026-11-17 범위 축소) 사용자: "일단 다음번에 범위를 줄여서 시작하고, 모자라면 조금씩 늘리자" — 줄무늬를 보는 범위 prof ±6 → ±3px · 머리에서의 거리 near 0.15 → 0.08(머리 폭 대비) · 넓이 한도 maxFrac 15 → 8%.
   모자라면 prof 4 → 5, near 0.10 → 0.12 순으로. (기권 지도의 거리 GLARE_NEAR 0.15는 그대로 — 넣는 것만 좁힘) */
var GLARE_ADD = Object.assign({ on: true, confMin: 0.1, zoneMin: 0.25, maxFrac: 0.08, near: 0.08, prof: 3, flatSd: 6, stripeMin: 2, photoMode: 'hair', photoPadPx: 48, photoJpeg: 0.85, stats: {}, photo: {} }, window.GLARE_ADD || {});
function _maskDist(mask, w, h){            // 머리 영역까지 거리(px · 가로세로 걸음)
  const N = w * h, D = new Float32Array(N);
  for(let i = 0; i < N; i++) D[i] = mask[i] > 128 ? 0 : 1e9;
  for(let y = 0; y < h; y++) for(let x = 0; x < w; x++){ const i = y * w + x; if(x && D[i-1] + 1 < D[i]) D[i] = D[i-1] + 1; if(y && D[i-w] + 1 < D[i]) D[i] = D[i-w] + 1; }
  for(let y = h - 1; y >= 0; y--) for(let x = w - 1; x >= 0; x--){ const i = y * w + x; if(x < w - 1 && D[i+1] + 1 < D[i]) D[i] = D[i+1] + 1; if(y < h - 1 && D[i+w] + 1 < D[i]) D[i] = D[i+w] + 1; }
  return D;
}
function _glareThr(mask, px, w, h){        // 밝기 문턱(머리 밝기 중앙×1.8 · 최소 0.55) · 머리 폭
  const hv = []; let xa = w, xb = -1;
  for(let y = 0; y < h; y += 2) for(let x = 0; x < w; x += 2){ const i = y * w + x; if(mask[i] > 128){ const j = i * 4; hv.push(Math.max(px[j], px[j+1], px[j+2]) / 255); if(x < xa) xa = x; if(x > xb) xb = x; } }
  if(hv.length < 50) return null;
  hv.sort(function(a, b){ return a - b; });
  return { thr: Math.max(0.55, hv[hv.length >> 1] * 1.8), headW: Math.max(1, xb - xa), n: hv.length };
}
function _glareStripes(g, w, h, x, y, G){  // 0 무늬 없음 · 1 계단 하나 · 2 줄무늬 — 방향은 그 자리 5×5 구조텐서
  if(x < 3 || y < 3 || x >= w - 3 || y >= h - 3) return 0;
  let jxx = 0, jyy = 0, jxy = 0;
  for(let yy = y - 2; yy <= y + 2; yy++) for(let xx = x - 2; xx <= x + 2; xx++){ const k = yy * w + xx, gx = (g[k+1] - g[k-1]) * 0.5, gy = (g[k+w] - g[k-w]) * 0.5; jxx += gx * gx; jyy += gy * gy; jxy += gx * gy; }
  if(jxx + jyy < 1e-6) return 0;
  const th = 0.5 * Math.atan2(2 * jxy, jxx - jyy), nx = Math.cos(th), ny = Math.sin(th), L = G.prof;   // th = 밝기가 가장 크게 변하는 방향(결에 수직)
  const v = []; let s = 0, s2 = 0;
  for(let t = -L; t <= L; t++){ const X = Math.round(x + nx * t), Y = Math.round(y + ny * t); if(X < 0 || Y < 0 || X >= w || Y >= h) continue; const q = g[Y * w + X]; v.push(q); s += q; s2 += q * q; }
  if(v.length < L + 3) return 0;
  const m = s / v.length, sd = Math.sqrt(Math.max(0, s2 / v.length - m * m)); if(sd < G.flatSd) return 0;
  const hi = m + 0.35 * sd, lo = m - 0.35 * sd; let st = 0, ch = 0;
  for(let t = 0; t < v.length; t++){ const c = v[t] > hi ? 1 : v[t] < lo ? -1 : 0; if(!c) continue; if(st && c !== st) ch++; st = c; }
  return ch >= G.stripeMin ? 2 : 1;
}
/* 머리 영역(mask 0/255)에 빛 받은 머리를 더해 돌려줌. conf = { map(0~255), w, h } 또는 null */
function glareRegionAdd(mask, px, w, h, conf, G){
  const st = { zone: 0, cand: 0, add: 0 };
  if(!G.on || !conf || !conf.map) { st.skip = !conf || !conf.map ? '확신도 지도 없음' : '꺼짐'; return { mask: mask, st: st }; }
  const T = _glareThr(mask, px, w, h); if(!T){ st.skip = '머리 적음'; return { mask: mask, st: st }; }
  const N = w * h, satMax = window.GLARE_SAT || 0.2, R = Math.max(4, Math.round((G.near || 0.08) * T.headW)), D = _maskDist(mask, w, h);
  const B = new Float32Array(N), g = new Float32Array(N);
  for(let i = 0; i < N; i++){ const j = i * 4, r = px[j], gg = px[j+1], b = px[j+2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b); g[i] = 0.299 * r + 0.587 * gg + 0.114 * b; if(D[i] <= R + 4 && mx / 255 >= T.thr && (mx - mn) <= satMax * mx) B[i] = 1; }
  /* 둘레 4px 상자 평균(가로 → 세로) */
  const rad = 4, tmp = new Float32Array(N), Z = new Float32Array(N), inv = 1 / (2 * rad + 1);
  for(let y = 0; y < h; y++){ let s = 0; for(let x = -rad; x <= rad; x++) s += B[y * w + Math.min(w - 1, Math.max(0, x))]; for(let x = 0; x < w; x++){ tmp[y * w + x] = s * inv; s += B[y * w + Math.min(w - 1, x + rad + 1)] - B[y * w + Math.max(0, x - rad)]; } }
  for(let x = 0; x < w; x++){ let s = 0; for(let y = -rad; y <= rad; y++) s += tmp[Math.min(h - 1, Math.max(0, y)) * w + x]; for(let y = 0; y < h; y++){ Z[y * w + x] = s * inv; s += tmp[Math.min(h - 1, y + rad + 1) * w + x] - tmp[Math.max(0, y - rad) * w + x]; } }
  const kx = conf.w / w, ky = conf.h / h, cmin = G.confMin * 255;
  let area = 0; for(let i = 0; i < N; i++) if(mask[i] > 128) area++;
  const cap = Math.round(G.maxFrac * area), out = new Uint8Array(mask), seen = new Uint8Array(N), q = new Int32Array(N); let qh = 0, qt = 0;
  for(let y = 1; y < h - 1; y++) for(let x = 1; x < w - 1; x++){ const k = y * w + x; if(out[k] > 128 && !(out[k-1] > 128 && out[k+1] > 128 && out[k-w] > 128 && out[k+w] > 128)){ q[qt++] = k; seen[k] = 1; } }
  while(qh < qt && st.add < cap){
    const p = q[qh++], x0 = p % w, y0 = (p / w) | 0, nb = [x0 > 0 ? p - 1 : -1, x0 < w - 1 ? p + 1 : -1, y0 > 0 ? p - w : -1, y0 < h - 1 ? p + w : -1];
    for(let j = 0; j < 4; j++){ const c = nb[j]; if(c < 0 || seen[c]) continue; seen[c] = 1;
      if(out[c] > 128 || D[c] > R || Z[c] < G.zoneMin) continue;
      st.zone++;
      const cx = c % w, cy = (c / w) | 0;
      if(conf.map[Math.min(conf.h - 1, Math.floor(cy * ky)) * conf.w + Math.min(conf.w - 1, Math.floor(cx * kx))] < cmin) continue;
      st.cand++;
      if(_glareStripes(g, w, h, cx, cy, G) < 2) continue;
      out[c] = 255; st.add++; q[qt++] = c;
    }
  }
  st.thr = +T.thr.toFixed(2); st.R = R; st.cap = cap;
  return { mask: st.add ? out : mask, st: st };
}
/* 진단용 사진 — 머리 영역 둘레만 남긴 JPEG 문자열 */
function glareNotePhoto(angle, px, mask, w, h){
  try{
    const G = GLARE_ADD; if(!G.photoMode){ delete G.photo[angle]; return; }
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d'), id = cx.createImageData(w, h), d = id.data; d.set(px);
    if(G.photoMode !== 'full'){ const D = _maskDist(mask, w, h), pad = G.photoPadPx * w / 600; for(let i = 0; i < w * h; i++) if(D[i] > pad){ const j = i * 4; d[j] = d[j+1] = d[j+2] = 128; } }
    cx.putImageData(id, 0, 0);
    G.photo[angle] = { url: cv.toDataURL('image/jpeg', G.photoJpeg), w: w, h: h, mode: G.photoMode === 'full' ? 'full' : 'hair+' + G.photoPadPx + 'px' };
    cv.width = 0; cv.height = 0;
  }catch(e){FALLBACK.err('03b:592',e)}
}
/* ══════════════════════════════════════════════════════════
   (2026-11-16 hd) HEAD_HD — 360 촬영이 따로 둔 머리 조각(영상 원래 해상도 · 연속 프레임을 쌓은 것)을 원본 대신 씀
   사용자: "머리 영역만 원본 해상도로 저장" · "연속 프레임을 평균 대신 해상도로"
   조각 = 05 SHOT360 frame.hd { url, x, y, w, h(영상 좌표 상자), vw, vh, fw, fh(칸 사진 크기), k(조각 px ÷ 영상 px) }
   칸 사진(원본) 좌표 X → 조각 좌표 = (X × vw/fw − x) × k.
   쓰는 곳: ① 머리 키우기(subjectZoom) — 원본에서 잘라 그린 위에 조각이 덮는 자리만 조각으로 덧그림(분석 사진 자체가 진짜 픽셀)
           ② 결 원본 해상도(grainHiresSource) — 원본 대신 조각을 재료로(배율이 커짐 · 3배 한도는 GRAIN_HIRES.maxUp 그대로) · 조각이 안 덮는 자리는 예전 원본
   조각이 없는 사진(업로드·옛 세트·끔)은 전부 예전 그대로. 끄기 HEAD_HD.on=false · 진단 HEAD_HD.stats
   ══════════════════════════════════════════════════════════ */
var HEAD_HD = Object.assign({ on: true, zoom: true, grain: true, stats: {} }, window.HEAD_HD || {});
/* 조각 읽기 — 원본 다듬기(ORIG_CLEAN)는 안 거침: 조각은 JPEG 0.95 · 영상 픽셀 그대로라 블록이 약하고, 3백만 화소를 다듬으면 폰에서 오래 걸림. 최근 3장만 들고 있음 */
var _hdImgCache = new Map();
async function _hdLoad(url){
  if(_hdImgCache.has(url)) return _hdImgCache.get(url);
  const im = await _szLoad(url); if(!im) return null;
  _hdImgCache.set(url, im); while(_hdImgCache.size > 3) _hdImgCache.delete(_hdImgCache.keys().next().value);
  return im;
}
/* 진단 패널(18) 줄 */
HEAD_HD.lines = function(){
  const out = [];
  try{
    const set = state.shots360, fr = (set && set.frames) || [], hd = fr.filter(function(f){ return f && f.hd; });
    let s = '[머리 조각] ' + (HEAD_HD.on ? '켜짐' : '꺼짐') + ' · 세트 ' + fr.length + '장 중 조각 ' + hd.length + '장';
    if(hd.length){ const h0 = hd[0].hd; s += '(여러 장 쌓음 ' + hd.filter(function(f){ return f.hd.n > 1; }).length + ') · 영상 ' + h0.vw + '×' + h0.vh + ' · 조각 ' + h0.pw + '×' + h0.ph + '(영상의 ×' + h0.k + ')'; }
    else s += ' — 조각 없는 세트(예전 촬영·업로드)는 예전 그대로 읽음';
    if(set && set.cam) s += ' · 카메라 배율 ' + (set.cam.zoom != null ? set.cam.zoom : '-') + (set.cam.widest ? '(가장 넓게)' : '');
    out.push(s + ' (끄기 HEAD_HD.on=false · 촬영 쪽 SHOT360.hd=false)');
    try{ const gk = Object.keys(GLARE_ADD.stats); if(gk.length) out.push('[빛 받은 머리 영역에 넣기] ' + (GLARE_ADD.on ? '켜짐' : '꺼짐') + ' — 사진별 넣은 px(빛 받은 구역에서 본 px → 확신도 ' + GLARE_ADD.confMin + ' 이상 → 줄무늬라 넣음): ' + gk.map(function(a){ const v = GLARE_ADD.stats[a]; return a + ' ' + (v.err ? '오류 ' + v.err : v.skip ? '건너뜀(' + v.skip + ')' : v.zone + '→' + v.cand + '→' + v.add); }).join(' · ') + ' · 진단 사진 ' + Object.keys(GLARE_ADD.photo).length + '장 보관 (끄기 GLARE_ADD.on=false)'); }catch(e){FALLBACK.err('03b:622',e)}
    const ks = Object.keys(HEAD_HD.stats);
    if(ks.length) out.push('  쓴 곳 — ' + ks.map(function(a){ const v = HEAD_HD.stats[a]; return a + (v.zoom ? ' 키우기 덮음 ' + Math.round(v.zoom.cover * 100) + '%' : '') + (v.grain ? ' · 결 덮음 ' + Math.round(v.grain.cover * 100) + '%(분석의 ×' + v.grain.k + ' · ' + v.grain.n + '장)' : ''); }).join(' | '));
    const zs = (typeof SUBJECT_ZOOM !== 'undefined' && SUBJECT_ZOOM.stats) || {}, hp = Object.keys(zs).filter(function(a){ return zs[a] && zs[a].headPxEff > 0; });
    if(hp.length) out.push('  원본에서 머리 폭(px · 조각이 있으면 조각 기준) — ' + hp.map(function(a){ return a + ' ' + zs[a].headPxEff; }).join(' · ') + ' — 18cm 어림으로 1cm에 ' + (Math.min.apply(null, hp.map(function(a){ return zs[a].headPxEff; })) / 18).toFixed(0) + '~' + (Math.max.apply(null, hp.map(function(a){ return zs[a].headPxEff; })) / 18).toFixed(0) + 'px');
  }catch(e){FALLBACK.err('03b:627',e)}
  return out;
};
function _hdRecFor(url){ try{ if(!HEAD_HD.on || typeof SHOT360 === 'undefined' || !SHOT360 || !SHOT360._hdFor) return null; return SHOT360._hdFor(url) || null; }catch(e){ return null; } }
/* 원본 좌표 → 조각 좌표 변환 { ax, bx, ay, by } : 조각 x = ax·X + bx (IW·IH = 지금 읽은 원본 크기 — 칸 사진이 다시 저장돼 크기가 달라도 전체 사진이면 맞음) */
function _hdMap(hd, IW, IH){ const rx = hd.vw / Math.max(1, IW), ry = hd.vh / Math.max(1, IH); return { ax: rx * hd.k, bx: -hd.x * hd.k, ay: ry * hd.k, by: -hd.y * hd.k }; }
/* 원본 상자 (sx,sy,sw,sh) → 캔버스 (0,0,dw,dh)에 그리는 자리에, 조각이 덮는 부분만 조각으로 덧그림. 덮은 넓이 비율을 돌려줌(0 = 안 그림) */
function _hdOverlay(ctx, hdImg, M, sx, sy, sw, sh, dw, dh){
  const HW = hdImg.naturalWidth || hdImg.width, HH = hdImg.naturalHeight || hdImg.height;
  let hx0 = M.ax * sx + M.bx, hy0 = M.ay * sy + M.by, hx1 = M.ax * (sx + sw) + M.bx, hy1 = M.ay * (sy + sh) + M.by;
  const cx0 = Math.max(0, hx0), cy0 = Math.max(0, hy0), cx1 = Math.min(HW, hx1), cy1 = Math.min(HH, hy1);
  if(!(cx1 - cx0 > 2 && cy1 - cy0 > 2)) return 0;
  const kx = dw / (hx1 - hx0), ky = dh / (hy1 - hy0);
  ctx.drawImage(hdImg, cx0, cy0, cx1 - cx0, cy1 - cy0, (cx0 - hx0) * kx, (cy0 - hy0) * ky, (cx1 - cx0) * kx, (cy1 - cy0) * ky);
  return ((cx1 - cx0) * (cy1 - cy0)) / Math.max(1, (hx1 - hx0) * (hy1 - hy0));
}
async function subjectZoom(angle){
  const Z = SUBJECT_ZOOM, st = { at: Date.now(), done: false, why: '' }, _prevSt = Z.stats[angle];
  if(_prevSt && _prevSt.headPxEff > 0){ st.headPxSrc = _prevSt.headPxSrc; st.headPxEff = _prevSt.headPxEff; }   // (2026-11-16 wide) 다시 불려도(이미 키운 사진) 잰 머리 폭은 남김
  Z.stats[angle] = st;
  try{
    if(!Z.on){ st.why = '꺼짐'; return false; }
    if(typeof mpImageSegmenter === 'undefined' || !mpImageSegmenter){ st.why = '머리카락 세그멘터 없음'; return false; }
    const lo = state.shots[angle]; if(!lo){ st.why = '사진 없음'; return false; }
    if(state._zoomedShot && state._zoomedShot[angle] === lo){ st.why = '이미 키운 사진'; st.done = true; return false; }
    const hiRec = state.shotsHi && state.shotsHi[angle];
    const srcUrl = (hiRec && hiRec.lo === lo && hiRec.hi) ? hiRec.hi : lo;
    const img = await _szLoadClean(srcUrl); if(!img){ st.why = '사진을 못 읽음'; return false; }   // (2026-11-08b) 원본 단계 블록 제거·안티앨리어싱(ORIG_CLEAN)
    const IW = img.naturalWidth || img.width, IH = img.naturalHeight || img.height;
    const k = 256 / Math.max(IW, IH), sw = Math.max(8, Math.round(IW * k)), sh = Math.max(8, Math.round(IH * k));
    const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh; sc.getContext('2d').drawImage(img, 0, 0, sw, sh);
    const r = mpImageSegmenter.segment(sc), cm = r && r.confidenceMasks;
    if(!cm || !cm[1]){ st.why = '세그멘테이션 실패'; try{ (cm || []).forEach(function(m){ m.close(); }); }catch(e){FALLBACK.err('03b:659',e)} return false; }
    const conf = cm[1].getAsFloat32Array();
    const rows = new Int32Array(sh), cols = new Int32Array(sw); let n = 0;
    for(let y = 0; y < sh; y++) for(let x = 0; x < sw; x++){ if(conf[y * sw + x] >= Z.thr){ rows[y]++; cols[x]++; n++; } }
    try{ cm.forEach(function(m){ m.close(); }); }catch(e){FALLBACK.err('03b:663',e)}
    if(n < sw * sh * 0.004){ st.why = '머리카락이 거의 안 잡힘'; return false; }
    const rMin = Math.max(1, Math.round(sw * Z.minFrac)), cMin = Math.max(1, Math.round(sh * Z.minFrac));
    let top = -1, bot = -1, left = -1, right = -1;
    for(let y = 0; y < sh; y++) if(rows[y] >= rMin){ if(top < 0) top = y; bot = y; }
    for(let x = 0; x < sw; x++) if(cols[x] >= cMin){ if(left < 0) left = x; right = x; }
    if(top < 0 || left < 0 || right <= left){ st.why = '머리 상자를 못 잡음'; return false; }
    const hw = right - left + 1, cx = (left + right) / 2;
    let y0 = top - Z.padTop * hw, y1 = Math.max(bot + 0.25 * hw, top + Z.downK * hw);
    let bh = y1 - y0, bw = Math.max(Z.sideK * hw, bh * 0.75);
    let x0 = cx - bw / 2;
    // 사진 안으로
    if(x0 < 0) x0 = 0; if(x0 + bw > sw){ x0 = Math.max(0, sw - bw); bw = Math.min(bw, sw); }
    if(y0 < 0) y0 = 0; if(y0 + bh > sh){ bh = sh - y0; }
    const area = (bw * bh) / (sw * sh);
    st.box = { x: +(x0 / sw).toFixed(3), y: +(y0 / sh).toFixed(3), w: +(bw / sw).toFixed(3), h: +(bh / sh).toFixed(3) }; st.area = +area.toFixed(2); st.src = IW + '×' + IH + (srcUrl !== lo ? '(원본)' : '');
    const kx = IW / sw, ky = IH / sh;
    try{ const _hq = _hdRecFor(srcUrl); st.headPxSrc = Math.round(hw * kx); st.headPxEff = Math.round(hw * kx * (_hq ? (_hq.vw / IW) * _hq.k : 1)); }catch(e){FALLBACK.err('03b:680',e)}   // (2026-11-16 wide) 원본에서 머리 폭(px) · 머리 조각이 있으면 조각 기준 — 13b 촬영 안내 '머리가 작게 찍힘'
    const M = (typeof INPUT_RES !== 'undefined' && INPUT_RES.photoMax > 0) ? INPUT_RES.photoMax : 800;
    let cxs = x0 * kx, cys = y0 * ky, cws = bw * kx, chs = bh * ky;
    if(area > Z.maxArea){
      const headNow = hw * kx * Math.min(1, M / Math.max(IW, IH));        // 분석 사진에서 머리 폭(px)
      if(!(Z.cmScale && Math.max(IW, IH) < M * 0.95 && headNow < Z.minHeadPx)){ st.why = '이미 크게 찍힘(머리 둘레 상자가 사진의 ' + Math.round(area * 100) + '%)'; return false; }
      cxs = 0; cys = 0; cws = IW; chs = IH; st.cm = '사진 전체를 키움(머리 폭 ' + Math.round(headNow) + 'px < ' + Z.minHeadPx + ')';   // (2026-10-26) cm 기준으로 읽기
    }
    const up = Math.min(Z.maxUp, M / Math.max(cws, chs));
    const out = document.createElement('canvas'); out.width = Math.max(8, Math.round(cws * up)); out.height = Math.max(8, Math.round(chs * up));
    const ox = out.getContext('2d'); ox.imageSmoothingEnabled = true; try{ ox.imageSmoothingQuality = 'high'; }catch(e){FALLBACK.err('03b:690',e)}
    ox.drawImage(img, cxs, cys, cws, chs, 0, 0, out.width, out.height);
    try{                                                                     // (2026-11-16 hd) 머리 조각이 덮는 자리는 조각 픽셀로
      const hdR = HEAD_HD.zoom ? _hdRecFor(srcUrl) : null;
      if(hdR){ const hdIm = await _hdLoad(hdR.url); if(hdIm){ const cov = _hdOverlay(ox, hdIm, _hdMap(hdR, IW, IH), cxs, cys, cws, chs, out.width, out.height);
        st.hd = { cover: +cov.toFixed(2), piece: (hdIm.naturalWidth || hdIm.width) + '×' + (hdIm.naturalHeight || hdIm.height), n: hdR.n, sr: hdR.sr }; HEAD_HD.stats[angle] = Object.assign(HEAD_HD.stats[angle] || {}, { zoom: st.hd }); } }
    }catch(e){ st.hdErr = String(e && e.message || e); }
    const url = out.toDataURL('image/jpeg', ORIG_CLEAN.on ? 0.98 : 0.94);   // (2026-11-08b) 다듬은 원본을 다시 거친 JPEG로 저장하면 블록이 돌아옴 out.width = 0; out.height = 0;
    if(!state._zoomFrom) state._zoomFrom = {};
    state._zoomFrom[angle] = lo;   // 키우기 전 사진 — 360 세트 지문(13b fpNow)이 이걸 봄(안 그러면 '지금 4장이 그 세트의 것이 아님'으로 추가 사진을 버림)
    state.shots[angle] = url;
    if(!state._zoomedShot) state._zoomedShot = {};
    state._zoomedShot[angle] = url;
    if(!state._zoomXform) state._zoomXform = {};
    state._zoomXform[angle] = { url: url, src: srcUrl, ox: cxs, oy: cys, k: 1 / up };   // (2026-11-03) 분석 사진 → 원본 좌표(GRAIN_HIRES)
    st.done = true; st.out = Math.round(cws * up) + '×' + Math.round(chs * up); st.scale = +up.toFixed(2);
    st.headPxBefore = Math.round(hw * (Math.max(IW, IH) > M ? M / Math.max(IW, IH) : 1) * kx); st.headPxAfter = Math.round(hw * kx * up);
    // 사진이 바뀜 — 이 각도의 랜드마크·보관 캔버스 무효화 후 다시 잼
    ['landmarks', 'captureLmStatus', 'poseEars'].forEach(function(n){ try{ if(state[n]) state[n][angle] = null; }catch(e){FALLBACK.err('03b:708',e)} });
    try{ if(typeof _lastShotCanvas !== 'undefined' && _lastShotCanvas && _lastShotCanvas.angle === angle) _lastShotCanvas = null; }catch(e){FALLBACK.err('03b:709',e)}
    try{ if(typeof detectFaceLandmarks === 'function') await detectFaceLandmarks(angle); }catch(e){FALLBACK.err('03b:710',e)}
    console.log('[머리 키우기] ' + angle + ' · ' + st.src + ' → 머리 둘레 ' + Math.round(area * 100) + '% 잘라 ' + st.out + '(×' + st.scale + ') · 머리 폭 ' + st.headPxBefore + '→' + st.headPxAfter + 'px');
    return true;
  }catch(e){ st.why = '오류: ' + (e && e.message || e); return false; }
}
/* 원본 해상도 보관 — 촬영·업로드·360이 상한(800)으로 줄이기 전 사진. lo = 줄인 사진(그 짝일 때만 씀) */
function rememberShotHi(angle, hiUrl, loUrl){
  try{ if(!state.shotsHi) state.shotsHi = {}; state.shotsHi[angle] = (hiUrl && hiUrl !== loUrl) ? { hi: hiUrl, lo: loUrl } : null; }catch(e){FALLBACK.err('03b:717',e)}
}

/* ══════════════════════════════════════════════════════════
   (2026-10-25e) SEG_CONF — 세그멘테이션 확신도 기록(재기만 · 판정에 안 씀)
   사용자: "그 세그멘테이션 신뢰도, 실사에서는 얼마까지 낮게 나와?" — 지금은 사진 전체 평균·최댓값만 window.__maskValueDiag에 남아 답을 못 함.
   직모 테스트 사진: 머리 끝이 흐리게 번진 띠(밝기 39→108)가 머리 영역 안에 들어와 결을 가로로 읽음 → 결 읽기에서 그 띠를 빼려면
   "확신도 몇부터가 진짜 머리인가"를 실사진으로 정해야 함. 그래서 먼저 잼.
   사진마다: 머리 영역(≥ 기준 0.5) 안 확신도 분포를 경계에서 거리(0~4 · 4~8 · 8~16 · 16px 넘게)별로 0.5~0.6/0.6~0.7/0.7~0.8/0.8~0.9/0.9↑ 비율 ·
   경계에서 8px 안 확신도 중앙값. 진단 [결 읽기 단계] 아래 줄 · 디버그 파일 camN.conf(칸 단위, ×255).
   끄기 SEG_CONF.on=false
   ══════════════════════════════════════════════════════════ */
var SEG_CONF = (function(){
  var C = Object.assign({ on: true, bands: [4, 8, 16], bins: [0.6, 0.7, 0.8, 0.9] }, window.SEG_CONF || {});
  C.byView = {};
  C.note = function(angle, conf, w, h, thr){
    if(!C.on || !conf || conf.length < w * h) return;
    var N = w * h, D = new Float32Array(N), i, x, y, BIG = 1e9;
    for(i = 0; i < N; i++) D[i] = conf[i] >= thr ? BIG : 0;
    for(y = 0; y < h; y++) for(x = 0; x < w; x++){ i = y*w + x; if(!D[i]) continue; var v = D[i];
      if(x > 0 && D[i-1] + 1 < v) v = D[i-1] + 1; if(y > 0 && D[i-w] + 1 < v) v = D[i-w] + 1;
      if(x === 0 || y === 0 || x === w-1) v = Math.min(v, 1); D[i] = v; }
    for(y = h-1; y >= 0; y--) for(x = w-1; x >= 0; x--){ i = y*w + x; if(!D[i]) continue; var v2 = D[i];
      if(x < w-1 && D[i+1] + 1 < v2) v2 = D[i+1] + 1; if(y < h-1 && D[i+w] + 1 < v2) v2 = D[i+w] + 1;
      if(y === h-1) v2 = Math.min(v2, 1); D[i] = v2; }
    var nb = C.bands.length + 1, nbin = C.bins.length + 1, H = [], b, k, edgeVals = [];
    for(b = 0; b < nb; b++){ H.push(new Array(nbin).fill(0)); }
    for(i = 0; i < N; i++){
      if(!(D[i] > 0)) continue;
      var d = D[i]; for(b = 0; b < C.bands.length && d > C.bands[b]; b++); 
      var c = conf[i]; for(k = 0; k < C.bins.length && c >= C.bins[k]; k++);
      H[b][k]++;
      if(d <= 8 && (i & 3) === 0) edgeVals.push(c);
    }
    edgeVals.sort(function(p, q){ return p - q; });
    // 디버그 파일용 — 사진 크기 그대로(×255)
    var q8 = null; if(['front','left','right','back'].indexOf(angle) >= 0){ q8 = new Uint8Array(N); for(i = 0; i < N; i++) q8[i] = Math.max(0, Math.min(255, Math.round(conf[i] * 255))); }   // 기준 4장만(메모리)
    C.byView[angle] = { w: w, h: h, thr: thr, hist: H, edgeMed: edgeVals.length ? edgeVals[edgeVals.length >> 1] : null, edgeP10: edgeVals.length ? edgeVals[Math.floor(edgeVals.length * 0.1)] : null, map: q8, at: Date.now() };
  };
  C.at = function(angle, x, y){ var v = C.byView[angle]; if(!v || !v.map) return -1; var xi = Math.max(0, Math.min(v.w-1, Math.round(x))), yi = Math.max(0, Math.min(v.h-1, Math.round(y))); return v.map[yi * v.w + xi] / 255; };
  C.lines = function(){
    var L = [], ks = Object.keys(C.byView);
    if(!C.on) return ['  세그 확신도: 꺼짐'];
    if(!ks.length) return ['  세그 확신도: 아직 잰 사진 없음'];
    var bl = ['0~' + C.bands[0]].concat(C.bands.slice(1).map(function(v, i){ return C.bands[i] + '~' + v; })).concat([C.bands[C.bands.length-1] + '↑']);
    L.push('  세그 확신도(머리 영역 ≥0.5 안 · 경계에서 px 거리별 0.5~0.6/0.6~0.7/0.7~0.8/0.8~0.9/0.9↑ 비율 · 판정엔 안 씀 · 끄기 SEG_CONF.on=false):');
    ks.forEach(function(a){
      var v = C.byView[a];
      L.push('   ' + a + ' ' + v.w + '×' + v.h + ' · 경계 8px 안 중앙 ' + (v.edgeMed != null ? v.edgeMed.toFixed(2) : '-') + ' (하위10% ' + (v.edgeP10 != null ? v.edgeP10.toFixed(2) : '-') + ') · ' +
        v.hist.map(function(row, b){ var t = row.reduce(function(p, q){ return p + q; }, 0); return bl[b] + 'px[' + (t ? row.map(function(c){ return Math.round(c / t * 100); }).join('/') : '-') + ']'; }).join(' '));
    });
    return L;
  };
  return C;
})();

/* (2026-10-25f) 분석 시간 — 사용자: "직모분석할 때 1분 걸렸어 · 기존에는 헤어 다 그리기까지 1분이었는데, 지금은 사진분석까지가 1분"
   녹화(11:59): 4장 분석 약 50초(정면 20 · 좌 12 · 우 12 · 뒤 8초)인데 단계별 시간이 어디에도 안 찍혀 원인을 못 짚음 → 사진마다 단계별로 잼.
   진단 [결 읽기 단계] 아래 "분석 시간" 줄. 화면 안내도 단계마다 바꿈(예전엔 "얼굴 분석 중"이 추출 끝까지 남아 있었음). */
var ANALYSIS_TIME = { byView: {}, order: [] };
ANALYSIS_TIME.mark = function(angle, key, ms){ try{ var v = this.byView[angle] || (this.byView[angle] = {}); if(this.order.indexOf(angle) < 0) this.order.push(angle); v[key] = (v[key] || 0) + Math.round(ms); }catch(e){FALLBACK.err('03b:777',e)} };
ANALYSIS_TIME.lines = function(){
  var ks = this.order.filter(function(a){ return ANALYSIS_TIME.byView[a]; }); if(!ks.length) return [];
  var NM = { zoom: '머리 키우기', face: '얼굴', seg: '세그멘테이션', orient: '결 읽기', ident: '색·컬·밀도', total: '합계' };
  var out = ['  분석 시간(사진마다 ms) — ' + ks.map(function(a){ var v = ANALYSIS_TIME.byView[a]; return a + ' ' + ['zoom','face','seg','orient','ident','total'].filter(function(k){ return v[k] != null; }).map(function(k){ return NM[k] + ' ' + v[k]; }).join('·'); }).join(' | ')];
  /* (2026-10-28) 결 읽기 안쪽 단계 — 사용자: "단발 결읽기는 왜 오래 걸리냐" · 원인을 기록으로 짚으려고 단계마다 잼(04·34가 ANALYSIS_TIME._cur 사진에 적음)
     st 구조텐서(04) · gb 방향필터(04 GABOR) · mix 결 고르기(34) · shape 결 모양 재기(04·34) · steps 경계·끝·건너기·채우기(34) · heap 결 읽기 끝난 뒤 JS 힙 MB */
  var SN = { o_st: '구조텐서', o_gb: '방향필터', o_mix: '결고르기', o_shape: '모양재기', o_steps: '경계·채우기', o_curl: '컬재기', o_heap: '힙MB' };
  var sub = ks.filter(function(a){ return ANALYSIS_TIME.byView[a].o_st != null; });
  if(sub.length) out.push('  결 읽기 안쪽(ms) — ' + sub.map(function(a){ var v = ANALYSIS_TIME.byView[a]; return a + ' ' + Object.keys(SN).filter(function(k){ return v[k] != null; }).map(function(k){ return SN[k] + ' ' + v[k]; }).join('·'); }).join(' | '));
  return out;
};
ANALYSIS_TIME._cur = null;   // (2026-10-28) 지금 결을 읽는 사진(03b가 computeOrientation 앞뒤로 둠)

function extractHairMask(angle){
  return BODY_SEG_WAIT._extract(angle, () =>
    VIEWS360._extract(angle, () => extractHairMaskCore(angle)));
}
/* (2026-11-03) GRAIN_HIRES 준비 — 이 각도 분석 사진(state.shots)의 원본과 좌표 변환. 없으면 null(예전처럼 분석 크기로 읽음) */
async function grainHiresSource(angle, shotW){
  try{
    if(typeof GRAIN_HIRES === 'undefined' || !GRAIN_HIRES.on) return null;
    const shot = state.shots[angle], zx = state._zoomXform && state._zoomXform[angle], hi = state.shotsHi && state.shotsHi[angle];
    let src = null, ox = 0, oy = 0, kShot = 0;
    if(zx && zx.url === shot && zx.src && zx.src !== shot){ src = zx.src; ox = zx.ox; oy = zx.oy; kShot = zx.k; }
    else if(hi && hi.lo === shot && hi.hi){ src = hi.hi; }
    /* (2026-11-16 hd) 머리 조각 — 원본(칸 사진)에 딸린 조각이 있으면 그걸 재료로. 분석 사진이 곧 칸 사진인 경우(키우지도 줄이지도 않음)도 조각이 있으면 읽음 */
    const hdR = HEAD_HD.grain ? _hdRecFor(src || shot) : null;
    if(!src){ if(!hdR) return null; src = shot; }
    const im = await _szLoadClean(src); if(!im) return null;   // (2026-11-08b) ORIG_CLEAN
    if(!kShot) kShot = (im.naturalWidth || im.width) / Math.max(1, shotW);
    const base = { img: im, ox: ox, oy: oy, kShot: kShot };
    if(hdR){ try{
      const hdIm = await _hdLoad(hdR.url);
      if(hdIm){ const M = _hdMap(hdR, im.naturalWidth || im.width, im.naturalHeight || im.height);
        return { img: hdIm, ox: M.ax * ox + M.bx, oy: M.ay * oy + M.by, kShot: kShot * M.ax, kY: M.ay / M.ax, base: base, hd: hdR }; }
    }catch(e){FALLBACK.err('03b:813',e)} }
    return base;
  }catch(e){ return null; }
}
async function extractHairMaskCore(angle){
  if(typeof REGROW !== 'undefined') REGROW._resetPend();   // (옛 42) 지난 사진의 컬 재기 값 버림
  const _tA = performance.now(); try{ ANALYSIS_TIME.byView[angle] = {}; }catch(e){FALLBACK.err('03b:819',e)}
  let _zoomed = false;
  try{ _zoomed = await subjectZoom(angle); }catch(e){FALLBACK.err('03b:821',e)}
  ANALYSIS_TIME.mark(angle, 'zoom', performance.now() - _tA);   // (2026-10-25) 머리가 작게 찍혔으면 머리 둘레로 잘라 키움(키웠으면 얼굴도 새 사진에서 이미 잼)
  // (2026-10-25b) 분석 파이프라인(05)이 "재 달라"고 한 각도 — 키우지 않았을 때만 여기서 한 번(예전엔 키우기 전에 한 번 + 키운 뒤 또 한 번)
  if(state._lmWant && state._lmWant[angle]){
    state._lmWant[angle] = false;
    if(!_zoomed && typeof detectFaceLandmarks === 'function'){
      try{ if(typeof showAI === 'function' && typeof ANGLE_LABELS !== 'undefined') showAI('얼굴 분석 중…', (ANGLE_LABELS[angle] || angle) + ' 랜드마크 감지'); }catch(e){FALLBACK.err('03b:827',e)}
      const _tF = performance.now();
      try{ await detectFaceLandmarks(angle); }catch(e){FALLBACK.err('03b:829',e)}
      ANALYSIS_TIME.mark(angle, 'face', performance.now() - _tF);
    }
  }
  // (2026-11-09) 옆 사진 얼굴이 없으면 포즈로 각도를 잼(01 SIDE_POSE_YAW) — 촬영 때 못 쟀거나 사진을 불러온 경우 · 같은 사진이면 다시 안 잼
  try{ if(typeof SIDE_POSE_YAW !== 'undefined') await SIDE_POSE_YAW.afterFace(angle); }catch(e){FALLBACK.err('03b:834',e)}
  try{ if(typeof showAI === 'function' && typeof ANGLE_LABELS !== 'undefined') showAI('머리카락 추출 중…', (ANGLE_LABELS[angle] || angle) + ' 처리 중'); }catch(e){FALLBACK.err('03b:835',e)}   // (2026-10-25f) 안내를 실제 단계로
  const dataUrl = state.shots[angle];
  if(!dataUrl || !segmenter) return false;

  return new Promise(resolve=>{
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = async()=>{
      try{
        // 512 → 640 → 768 → 1024: 세그멘터(MediaPipe) 실제 입력 해상도이자 scalpY/hairEndY를
        // 뽑아내는 원본 해상도(w,h). 512였을 때는 세로로 긴 사진에서 축소된 w가
        // 200~300대 컬럼밖에 안 나와서, 화면 폭(750px 등)으로 업샘플할 때 여러 화면
        // 컬럼이 같은 소스 값을 복사해 쓰는 계단식 확대가 두피선이 성긴 원인이었음.
        // 640(면적 1.56배) → 768(면적 2.25배)까지 올렸었고, 실측 결과 저사양 기기에서도
        // 1024(원본 512 대비 면적 4배)가 768 대비 체감 지연이 크지 않았고, 오히려
        // 구레나룻처럼 이전엔 못 잡던 디테일까지 세그멘테이션이 잡아내기 시작해서 1024로 고정.
        // 더 밀어붙일 경우 저사양 기기 기준으로 반드시 체감 지연 재확인할 것.
        // (2026-07-14 사용자 합의) 그리기 캔버스를 폰 물리 해상도 1:1(~1200px)로
        // 올리면서 "읽는 해상도하고 그리는 해상도 둘 다 맞춰서 1200 가보고,
        // 무거우면 둘 다 800으로 줄이면 되지" — 분석(읽기) 해상도도 1200으로
        // 동반 상향. (2026-07-16) 그리기 쪽도 DRAW_RES=1200 고정으로 통일됨 —
        // 실기기에서 무거우면 이 값과 DRAW_RES를 800으로 함께 내리는 것이 폴백.
        const maxDim = INPUT_RES.maxDim;   // (2026-08-23) 단일 출처 — DRAW_RES와 반드시 같이 움직인다
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.round(img.width * scale);
        const h = Math.round(img.height * scale);

        const srcC = document.createElement('canvas');
        srcC.width=w; srcC.height=h;
        const srcCtx = srcC.getContext('2d');
        srcCtx.drawImage(img, 0, 0, w, h);
        const srcPixels = srcCtx.getImageData(0,0,w,h).data;
        const _hiSrc = await grainHiresSource(angle, img.width);   // (2026-11-03) 결은 원본 해상도로(GRAIN_HIRES)

        // ── STEP 1.5: 목/어깨 실루엣용 사람 전체 마스크(2026-07-14 추가) ──
        // 헤어 마스크(아래 hairMaskBuf)와 완전히 별개의 목적 — "이 픽셀이
        // 머리카락이냐"가 아니라 "이 픽셀이 배경이 아니라 사람(피부/옷
        // 포함)이냐"를 재서, 나중에 3D 목(buildRealNeckMesh)이 이 사람의
        // 실제 목·어깨 폭을 반영하게 하기 위함. 실패해도(bodySegmenter
        // 로드 실패 등) personMask=null로 남고, 헤어 추출/얼굴 메쉬 등
        // 나머지 파이프라인은 전혀 영향받지 않음(완전히 곁가지 데이터).
        let personMask = null;
        if(bodySegmenter){
          try{
            const bodySegs = await bodySegmenter.segmentPeople(srcC, {
              multiSegmentation: false,
              segmentBodyParts: false,
            });
            if(bodySegs && bodySegs.length>0){
              const binaryMask = await bodySegmentation.toBinaryMask(
                bodySegs,
                {r:255,g:255,b:255,a:255},
                {r:0,g:0,b:0,a:0},
                false, 0.5
              );
              // TF.js 헤어 폴백 경로(위 STEP1)가 personMaskData를 쓰는 것과
              // 동일한 인덱싱 관례(alpha>128=사람) — srcC를 그대로 세그멘터에
              // 넘겼으므로 binaryMask도 이미 w×h와 같은 해상도.
              personMask = new Uint8Array(w * h);
              for(let i=0;i<w*h;i++){ personMask[i] = (binaryMask.data[i*4+3] > 128) ? 1 : 0; }
            }
          }catch(e){
            console.warn('목 실루엣용 바디 세그멘테이션 실패(헤어 추출과 무관, 목은 기존 고정값으로 폴백):', e);
            personMask = null;
          }
        }

        // 마스크 버퍼 (0=background, 255=hair) — 축소 해상도에서 작업
        let hairMaskBuf = new Uint8Array(w * h);
        // 디버그용 "왜 이렇게 됐는지" 코드 — 0:미해당, 1:최종 머리카락, 2:얼굴박스로 제외,
        // 3:눈썹/눈/입 가드로 제외. "마스크 보기"에서 색을 다르게 표시하기 위함.
        const reasonMask = new Uint8Array(w * h);

        // ── STEP 1: 세그멘테이션 — MediaPipe 우선, 실패 시 TF.js 폴백 ──
        // hairMaskBuf를 채우는 역할만 담당 (이후 단계에서 후처리)
        async function runSegmentation(){
        if(mpImageSegmenter){
          // ── MediaPipe hair_segmenter path (confidenceMask 기반) ──
          // categoryMask(0.5 argmax)보다 관대한 기준으로 저채도 경계 픽셀(새치 등)을
          // 더 살리기 위해, index 1(hair) 확률맵을 직접 임계값 비교로 판정한다.
          // 기준치를 낮출수록 더 많이 잡히지만 배경 오탐도 늘어날 수 있음 — 실측
          // 데이터 보면서 조정할 예정.
          // (2026-11-02) 0.5 → 0.05 — 사용자: "확신도 0.05보다는 좁은 곳이 있잖아". 머리 끝·곱슬 테두리(0.05~0.5)가 처음부터 빠지던 것.
          //   되돌리기: 주소에 ?segthr=0.5 또는 콘솔 window.SEG_THRESH = 0.5 후 사진 다시 분석
          const HAIR_CONFIDENCE_THRESHOLD = (function(){ const m=/[?&]segthr=([0-9.]+)/.exec(location.search); const v=m?+m[1]:(typeof window.SEG_THRESH==='number'?window.SEG_THRESH:0.5); return (v>0&&v<1)?v:0.5; })();   // (2026-11-07 seg05) 0.05 → 0.5 — 사용자: "0.5로 바꿔줘"(0.05에서 앞머리 사이 이마가 머리로 잡힘 · clotheschange는 0.5) · 되돌리기 ?segthr=0.05 또는 window.SEG_THRESH=0.05
          window.__segThr = HAIR_CONFIDENCE_THRESHOLD;   // (2026-11-02) 04 다시 찾기가 참고
          const result = mpImageSegmenter.segment(srcC);
          const hairConf = result.confidenceMasks[1]; // 0=background, 1=hair
          const confArr = hairConf.getAsFloat32Array();
          // 진단: 확률 분포 요약 (평균/최대값) — 전체적으로 확률이 낮게 나오면
          // 임계값을 더 낮춰야 한다는 신호
          let confSum=0, confMax=0, aboveCount=0;
          for(let i=0;i<confArr.length;i++){
            const c = confArr[i];
            confSum += c; if(c>confMax) confMax=c;
            const isHair = c >= HAIR_CONFIDENCE_THRESHOLD;
            if(isHair) aboveCount++;
            hairMaskBuf[i] = isHair ? 255 : 0;
          }
          window.__maskValueDiag = `avg:${(confSum/confArr.length).toFixed(3)},max:${confMax.toFixed(3)},≥${HAIR_CONFIDENCE_THRESHOLD}:${aboveCount}`;
          try{ if(typeof SEG_CONF !== 'undefined') SEG_CONF.note(angle, confArr, hairConf.width || w, hairConf.height || h, HAIR_CONFIDENCE_THRESHOLD); }catch(e){FALLBACK.err('03b:935',e)}   // (2026-10-25e) 확신도 기록
          hairConf.close();
        } else {
          // ── TF.js SelfieSegmentation 폴백 ──
          const segs = await segmenter.segmentPeople(srcC, {
            multiSegmentation: false,
            segmentBodyParts: false,
          });
          // TF.js 사람 마스크 + HSV hair 색상 필터 (마스크 실패시 상단 영역 HSV만 사용)
          let personMaskData = null;
          if(segs && segs.length>0){
            try{
              const binaryMask = await bodySegmentation.toBinaryMask(
                segs,
                {r:255,g:255,b:255,a:255},
                {r:0,g:0,b:0,a:0},
                false, 0.5
              );
              personMaskData = binaryMask.data;
            } catch(e){ personMaskData = null; }
          }

          // 사람 마스크가 있으면 마스크 내에서, 없으면 상단 60% 전체에서 HSV 필터
          const topLimit = Math.round(h * 0.60);
          for(let i=0;i<w*h;i++){
            const iy = Math.floor(i/w);
            const inRegion = personMaskData
              ? personMaskData[i*4+3] > 128
              : iy < topLimit;
            if(inRegion){
              const r=srcPixels[i*4], g=srcPixels[i*4+1], b=srcPixels[i*4+2];
              if(isHairColor(r,g,b)) hairMaskBuf[i]=255;
            }
          }
        }
        } // runSegmentation
        const _tS = performance.now(); await runSegmentation(); ANALYSIS_TIME.mark(angle, 'seg', performance.now() - _tS);

        // ── STEP 2: 배경 오탐 제거 — 사람 머리 영역 바깥은 무조건 제외 ──
        // confidenceMask 임계값을 관대하게 낮췄더니(0.3), 벽/천장 경계선처럼
        // 배경의 강한 선형 경계가 낮은 확신도로 "머리카락"으로 오탐되어 화면
        // 전체 폭에 걸쳐 일직선 가닥이 뻗어나가는 문제가 실제로 확인됨.
        // 이건 "얼굴을 정교하게 지운다"는 세밀한 보정이 아니라 "사람이 있을 리
        // 없는 먼 배경만 제외한다"는 훨씬 느슨한 가드라서, ENABLE_LANDMARK_POSTPROCESS
        // 플래그(세밀한 재구성 로직들)와 별개로 항상 켜둔다.
        function applyBackgroundGuard(){
          const lmGuard = state.landmarks && state.landmarks[angle];
          if(lmGuard){
            const beforeCount = hairMaskBuf.reduce((a,v)=>a+(v>0?1:0),0);
            const earSpan = Math.abs(lmGuard.rEarX - lmGuard.lEarX);
            const cx = (lmGuard.lEarX + lmGuard.rEarX) / 2;
            const marginX = Math.max(earSpan * 2.2, 0.28); // 측면 등 earSpan이 작을 때 최소 마진 보장
            const xLeft  = Math.max(0, cx - marginX);
            const xRight = Math.min(1, cx + marginX);
            const yTop    = Math.max(0, lmGuard.foreheadY - 0.25);
            const yBottom = Math.min(1, lmGuard.chinY + 0.55); // 목·어깨까지 여유
            const xS = Math.round(xLeft*w), xE = Math.round(xRight*w);
            const yS = Math.round(yTop*h), yE = Math.round(yBottom*h);
            for(let y=0;y<h;y++){
              for(let x=0;x<w;x++){
                if(x<xS || x>=xE || y<yS || y>=yE) hairMaskBuf[y*w+x]=0;
              }
            }
            const afterCount = hairMaskBuf.reduce((a,v)=>a+(v>0?1:0),0);
            window.__bgGuardDiag = `${beforeCount}→${afterCount}(-${beforeCount-afterCount})`;
          }
        } // applyBackgroundGuard
        applyBackgroundGuard();

        // ── 이하 랜드마크 기반 후처리는 세그멘터 종류(MediaPipe/TF.js)와
        // 무관하게 항상 적용한다. (이전엔 TF.js 폴백 분기 안에만 있어서,
        // MediaPipe 1차 세그멘터가 성공하면 얼굴제거박스·어깨컷오프·
        // 귀/프론트 보강이 전부 스킵되는 구조적 버그가 있었음)

        // ── 얼굴 영역 제거: 랜드마크 기반 동적 박스 ──
        // 기존 고정 좌표(가로 25~75%) 박스는 "얼굴이 항상 화면 중앙"이라고 가정해서
        // 측면(좌/우) 사진에서는 얼굴이 한쪽으로 치우쳐 있어 반대쪽 옆머리까지 같이 지워버렸음.
        // Face Landmarker로 실제 눈/귀/턱 위치를 알면 그 범위에 맞춰서만 지운다.
        // 실측 랜드마크가 있으면 그대로, 없으면 비율 기반 추정치로 대체
        // (이전엔 랜드마크 실패 시 이 블록 전체가 꺼지고 보수적 고정 박스로만
        // 폴백했는데, 그러면 아래의 귀/프론트 보강·동적 어깨컷오프까지
        // 전부 같이 무효화됨 → 항상 lm이 존재하도록 바꿔서 그 문제를 없앰)
        const lmReal = state.landmarks && state.landmarks[angle];
        const lm = lmReal || getEstimatedLandmarks(angle);
        const lmEstimated = !lmReal;
        // 얼굴제거박스가 실제로 지운 픽셀을 별도 기록 — 아래 귀/프론트 보강 단계에서
        // "원래부터 머리카락이 아니었던 곳"과 절대 혼동하지 않고 재채움을 막기 위함
        const faceExcludeMask = new Uint8Array(w*h);

        // ── STEP 2.5: 하이라이트로 날아간 부분 보강(색과 무관한 구멍 채우기) ──
        // applyBackgroundGuard 직후, 얼굴 제거박스(STEP 3~4, TF.js 경로에서만
        // 실행됨)가 아직 안 지워진 시점에 실행 — 얼굴 영역도 지금은 배경(0)으로
        // 잡혀있어서 자칫 "둘러싸인 구멍"으로 오인될 수 있지만, 얼굴+목 영역은
        // boundBox 대비 면적이 하이라이트 패치보다 훨씬 커서 maxHoleAreaFrac
        // 상한에 걸려 자동으로 제외됨(실측 없이 잡은 값이라 필요시 재조정).
        function reinforceHighlightHoles(){
          const lmH = state.landmarks && state.landmarks[angle];
          if(!lmH) return;
          const earSpanH = Math.abs(lmH.rEarX - lmH.lEarX);
          const cxH = (lmH.lEarX + lmH.rEarX) / 2;
          const marginXH = Math.max(earSpanH * 2.2, 0.28);
          const boundBox = {
            xS: Math.round(Math.max(0, cxH - marginXH) * w),
            xE: Math.round(Math.min(1, cxH + marginXH) * w),
            yS: Math.round(Math.max(0, lmH.foreheadY - 0.25) * h),
            yE: Math.round(Math.min(1, lmH.chinY + 0.55) * h),
          };
          const before = hairMaskBuf.reduce((a,v)=>a+(v>0?1:0),0);
          hairMaskBuf = fillEnclosedHighlightHoles(hairMaskBuf, w, h, boundBox, 0.06);
          const after = hairMaskBuf.reduce((a,v)=>a+(v>0?1:0),0);
          window.__highlightHoleDiag = `${before}→${after}(+${after-before})`;
        } // reinforceHighlightHoles
        reinforceHighlightHoles();

        // [진단용] 얼굴제거박스의 실제 좌표(0~1 비율)와 사용된 랜드마크 값을 기록.
        // 화면의 각진 블록 아티팩트가 이 박스와 일치하는지 "얼굴박스 보기" 토글로 확인하기 위함.
        let faceBoxDiag = null;

        // ── STEP 3: 얼굴 영역 제거 — 랜드마크 기반 동적 박스 ──
        function applyFaceBoxRemoval(){
          const yTop    = Math.max(0, lm.foreheadY * 0.95);
          const yBottom = Math.min(1, lm.chinY * 1.05); // 턱 끝을 넘어서까지 (기존 0.92는 턱 라인이 박스 밖에 남는 문제)
          const earSpan = Math.abs(lm.rEarX - lm.lEarX);
          let xLeft, xRight;
          if(earSpan > 0.08){
            // 양쪽 귀가 충분히 떨어져 보이는 경우 (정면~약한 측면): 귀 안쪽만 지움
            xLeft  = Math.min(lm.lEarX, lm.rEarX) + earSpan*0.18; // 옆(턱 모서리·관자놀이) 여유 확대 (기존 0.12)
            xRight = Math.max(lm.lEarX, lm.rEarX) - earSpan*0.18;
          } else {
            // 거의 완전 측면(반대쪽 귀가 가려져 earSpan이 비정상적으로 작음):
            // 화면 폭 35%의 좁은 범위만 안전하게 제거 (얼굴 중심부 추정, 옆머리는 보존)
            const cx = (lm.lEarX + lm.rEarX) / 2;
            xLeft  = cx - 0.20; // 측면 턱 라인까지 포함하도록 확대 (기존 0.175)
            xRight = cx + 0.20;
          }
          const yS = Math.round(yTop*h), yE = Math.round(yBottom*h);
          const xS = Math.round(Math.max(0,xLeft)*w), xE = Math.round(Math.min(1,xRight)*w);
          for(let y=yS; y<yE; y++){
            for(let x=xS; x<xE; x++){
              if(x>=0&&x<w&&y>=0&&y<h){
                const idx=y*w+x;
                if(hairMaskBuf[idx]===255) reasonMask[idx]=2;
                hairMaskBuf[idx]=0; faceExcludeMask[idx]=1;
              }
            }
          }
          faceBoxDiag = {
            xLeft: Math.max(0,xLeft), xRight: Math.min(1,xRight), yTop, yBottom,
            lmEstimated,
            foreheadY: lm.foreheadY, chinY: lm.chinY, lEarX: lm.lEarX, rEarX: lm.rEarX, earSpan
          };
        } // applyFaceBoxRemoval

        // ── STEP 4: 얼굴 부위별 정밀 가드 (눈썹·눈·입) ──
        // 위 얼굴제거박스의 x범위(관자놀이 쪽 여유 때문에 좁게 잡힘) 밖으로
        // 삐져나온 부위(특히 측면 사진에서 관자놀이 쪽 눈썹 꼬리)도 좌표 기반으로
        // 별도 제외한다. "이 사람은 앞머리가 짧다/길다" 같은 헤어스타일 가정과
        // 무관하게, 실제 그 부위 랜드마크만 갖고 판단하므로 모든 헤어스타일에 동일 적용됨.
        // 랜드마크 추정 폴백(getEstimatedLandmarks)에는 features가 없으므로 자동 스킵됨
        // — 대략적 비율 추정치로 눈썹 위치까지 지어내는 건 오히려 부정확할 수 있어서.
        function applyFeatureGuard(){
        if(lm.features){
          for(const key of Object.keys(lm.features)){
            const f = lm.features[key];
            const fw = f.maxX - f.minX, fh = f.maxY - f.minY;
            const mx = fw * 0.35 + 0.006, my = fh * 0.5 + 0.006; // 랜드마크가 실제 부위보다 살짝 안쪽으로 잡히는 오차 보정 여유
            const xS = Math.round(Math.max(0, f.minX - mx) * w);
            const xE = Math.round(Math.min(1, f.maxX + mx) * w);
            const yS = Math.round(Math.max(0, f.minY - my) * h);
            const yE = Math.round(Math.min(1, f.maxY + my) * h);
            // 사각형이 아니라 타원으로 — 눈썹/눈/입은 실제로 길쭉한 타원에 가까운
            // 모양이라, 각진 사각형으로 자르면 결과물(특히 원본 결 디버그 뷰)에서
            // 눈에 띄게 인위적인 홈처럼 보였음. 중심·반지름 기준 타원 판정으로 교체.
            const cx = (xS+xE)/2, cy = (yS+yE)/2;
            const rx = Math.max(1,(xE-xS)/2), ry = Math.max(1,(yE-yS)/2);
            for(let y=yS; y<yE; y++){
              const ny = (y-cy)/ry;
              for(let x=xS; x<xE; x++){
                const nx = (x-cx)/rx;
                if(nx*nx + ny*ny > 1) continue; // 타원 밖은 건드리지 않음
                if(x>=0&&x<w&&y>=0&&y<h){
                  const idx=y*w+x;
                  if(hairMaskBuf[idx]===255) reasonMask[idx]=3;
                  hairMaskBuf[idx]=0; faceExcludeMask[idx]=1;
                }
              }
            }
          }
        }
        } // applyFeatureGuard

        // ── STEP 5: 목·어깨 제거 — 랜드마크(chinY) 기반 동적 컷오프 ──
        // 기존 고정 70% 라인은 턱이 그보다 위/아래로 짧게 잡히는 얼굴에서
        // 어깨선(옷)이 70% 안쪽에 들어와 회색 티셔츠 그림자가 머리카락으로 오인됨.
        // 턱 끝(chinY)에서 목 길이만큼(약 1.35배) 아래를 컷오프 라인으로 잡아
        // 얼굴 크기에 비례해서 어깨선을 더 정확히 배제한다.
        function applyShoulderCutoff(){
          const shoulderCutoffY = Math.max(Math.round(h*0.45), Math.min(Math.round(h*0.85), Math.round(lm.chinY * 1.35 * h)));
          for(let y=shoulderCutoffY; y<h; y++){
            for(let x=0;x<w;x++) hairMaskBuf[y*w+x]=0;
          }
        } // applyShoulderCutoff

        // ── STEP 6: 옆머리·앞머리 빈 부분 보강 (귀/프론트 밴드 완화 색상 필터) ──
        // 밝은 조명을 받은 잔머리(v>=0.55, 저채도)는 기존 isHairColor 3번 조건 경계에
        // 걸려 누락되는 경우가 있음. 화면 전체가 아니라 "귀 주변 영역"에서만
        // 완화된 기준을 추가 적용해서, 과확장(옷/목까지 번지는 문제) 재발 없이
        // 옆머리(관자놀이~귀 주변) 빈 구간만 보강한다.
        // (이전: 밴드가 너무 넓어서(가로 14%, 아래로 귀높이*1.55) 뺨·턱선 피부가
        // isHairColorRelaxed에 걸려 같이 채워지는 문제가 실사진에서 계속 발생.
        // 밴드를 귀 바로 옆·바로 아래로만 좁혀서 보수적으로 만듦)
        function reinforceEarAndFrontBands(){
          // 연결성 제약: 색만 머리카락과 비슷한 "고립된" 뺨/턱 피부(그늘 등)가
          // 기존에 검출된 머리카락과 붙어있지 않은데도 그냥 채워지는 문제가
          // 실사진(측면)에서 계속 발생함 — 턱선까지 갈색으로 이어짐.
          // 보강 시작 전 시점의 마스크를 넉넉히 dilate해서 "실제 머리카락과
          // 인접한 범위"만 성장 허용 영역으로 만들고, 이 영역 밖은 색이 맞아도
          // 채우지 않는다. (진짜 잔머리는 기존 머리카락 경계에 붙어있으므로 안전)
          const growAllowEar = dilate(hairMaskBuf, w, h, 4);
          // 안경다리가 지나가는 바로 이 귀 밴드 영역에서, 색 조건(isHairColorRelaxed)만으로
          // 채우면 안경테의 저채도·중간밝기가 잔머리 색과 같은 조건을 통과해버리는 문제가
          // 있었음(가능성2). 색이 맞아도 국소 밝기 분산(hasHairTexture)이 낮으면 —
          // 즉 안경처럼 매끈한 재질이면 — 채우지 않도록 텍스처 조건을 추가로 요구한다.
          const grayForTexture = toGrayscale(srcPixels, w, h);
          // closing(dilate→erode)이 "새로 채운" 픽셀만 텍스처 재검증하는 공통 루프.
          // 귀 밴드/프론트 밴드가 이 블록을 진단 변수명만 다르게 복제하고 있던 것을
          // 통합(2026-07-18). srcMask에 원래 있던 픽셀은 그대로 통과(이미 검증됨),
          // closing이 새로 추가한 픽셀만 hasHairTexture 재검사 — 매끈한 안경테가
          // 틈 메우기로 재유입되는 걸 막던 기존 동작 그대로. 반환=재검사에서 탈락한 수.
          function commitClosedWithTextureRecheck(closed, srcMask){
            let rejected = 0;
            for(let i=0;i<w*h;i++){
              if(closed[i]>0 && !faceExcludeMask[i]){
                if(srcMask[i]>0){ hairMaskBuf[i]=255; continue; } // 이미 검증된 픽셀
                const x = i % w, y = (i / w) | 0;
                if(hasHairTexture(grayForTexture, w, h, x, y, 2)) hairMaskBuf[i]=255;
                else rejected++;
              }
            }
            return rejected;
          }
          let earBandTextureRejected = 0;

          const earXs = [lm.lEarX, lm.rEarX].filter(v=>typeof v==='number');
          const bandHalfW = 0.09; // 14% → 9%: 뺨 쪽으로 번지지 않는 귀 바로 옆 폭만
          const yTopBand = Math.max(0, lm.eyeY - 0.08) * h;  // 관자놀이 위쪽까지 포함
          const yBotBand = Math.min(1, lm.earY * 1.22) * h;  // 1.55 → 1.22: 턱선까지 안 내려가게 귀 바로 아래까지만
          forEachEarBandPixel(earXs, bandHalfW, yTopBand, yBotBand, w, h, (x,y)=>{
            if(x<0||x>=w||y<0||y>=h) return;
            const i = y*w+x;
            if(hairMaskBuf[i]>0) return; // 이미 잡힌 픽셀은 스킵
            if(faceExcludeMask[i]) return; // 얼굴로 판정해 지운 픽셀은 재채움 금지
            if(!growAllowEar[i]) return; // 기존 머리카락과 붙어있지 않은 고립 영역은 스킵
            const r=srcPixels[i*4], g=srcPixels[i*4+1], b=srcPixels[i*4+2];
            if(!isHairColorRelaxed(r,g,b)) return;
            if(!hasHairTexture(grayForTexture, w, h, x, y, 2)){ earBandTextureRejected++; return; }
            hairMaskBuf[i]=255;
          });
          window.__earBandTextureDiag = earBandTextureRejected;
          // 귀 밴드 안에서만 국소 dilate+closing으로 드문드문 잡힌 픽셀을 면으로 연결
          // (화면 전체에 적용하면 과확장 재발 위험 → 밴드 영역에만 한정)
          const bandMask = new Uint8Array(w*h);
          forEachEarBandPixel(earXs, bandHalfW, yTopBand, yBotBand, w, h, (x,y)=>{
            if(x>=0&&x<w&&y>=0&&y<h) bandMask[y*w+x]=hairMaskBuf[y*w+x];
          });
          const bandClosed = morphClose(dilate(bandMask, w, h, 1), w, h, 1); // 2 → 1: 좁은 밴드 밖(뺨)으로 번지는 것 방지
          // 프론트와 동일한 이유로, closing이 새로 채운 픽셀만 텍스처 재검증
          // (안경다리처럼 매끈한 재질이 인접 잔머리에 붙어 다시 이어지는 것 방지)
          window.__bandClosedTextureDiag = commitClosedWithTextureRecheck(bandClosed, bandMask);

          // ── 프론트(앞머리) 라인 보강: 이마 경계 쪽 잔머리도 같은 방식으로 ──
          // 여기도 동일하게, 귀 밴드 보강까지 끝난 시점의 마스크를 기준으로
          // "기존 머리카락과 인접한 곳만" 성장 허용 (고립된 이마 피부 오탐 방지)
          // 실측 결과 귀 밴드 쪽 텍스처 제외는 거의 작동하지 않았고(8px),
          // 실제 눈썹~안경 위쪽 렌즈 영역이 덮이는 문제는 이 프론트 밴드 범위와 겹쳤음.
          // 눈썹도 안경 상단 프레임과 마찬가지로 이 밴드 y범위에 걸리므로, 같은 텍스처
          // 조건을 여기에도 동일하게 적용한다. 하단 경계는 "눈 위 몇 %" 식 고정 비율이
          // 아니라 실제 눈썹 랜드마크(browTopY) 바로 위에서 멈추게 한다 — 앞머리가 짧아서
          // 눈썹 위에서 끝나는 사람을 기준으로 고정 비율을 잡으면, 앞머리가 길어 눈썹을
          // 덮는 사람은 그 아래 실제 머리카락 보강까지 막히게 됨. 눈썹 좌표를 직접 쓰면
          // 헤어스타일에 대한 가정 없이 눈썹만 정확히 피해간다.
          const growAllowFront = dilate(hairMaskBuf, w, h, 4);
          const fxS = Math.round(Math.max(0, Math.min(lm.lEarX, lm.rEarX) + Math.abs(lm.rEarX-lm.lEarX)*0.15) * w);
          const fxE = Math.round(Math.min(1, Math.max(lm.lEarX, lm.rEarX) - Math.abs(lm.rEarX-lm.lEarX)*0.15) * w);
          const fyTop = Math.max(0, lm.foreheadY * 0.85) * h;
          const fyBot = Math.min(1, lm.browTopY != null ? lm.browTopY : lm.eyeY * 0.92) * h;
          const frontBandMask = new Uint8Array(w*h);
          let frontBandTextureRejected = 0;
          for(let y=Math.round(fyTop); y<Math.round(fyBot); y++){
            for(let x=fxS; x<fxE; x++){
              if(x<0||x>=w||y<0||y>=h) continue;
              const i = y*w+x;
              if(hairMaskBuf[i]===0 && !faceExcludeMask[i] && growAllowFront[i]){
                const r=srcPixels[i*4], g=srcPixels[i*4+1], b=srcPixels[i*4+2];
                if(isHairColorRelaxed(r,g,b)){
                  if(hasHairTexture(grayForTexture, w, h, x, y, 2)) hairMaskBuf[i]=255;
                  else frontBandTextureRejected++;
                }
              }
              frontBandMask[i] = faceExcludeMask[i] ? 0 : hairMaskBuf[i];
            }
          }
          window.__frontBandTextureDiag = frontBandTextureRejected;
          const frontClosed = morphClose(dilate(frontBandMask, w, h, 2), w, h, 2);
          // closing(dilate+erode)은 순수 형태 연산이라 텍스처 검사를 다시 하지 않음 —
          // 그래서 눈썹(정당하게 통과)과 붙어있던 안경테 픽셀(텍스처로 걸러졌던 것)이
          // 틈 메우기 과정에서 다시 이어붙는 문제가 있었음. closing이 "새로 추가한" 픽셀만
          // (원래 frontBandMask에는 없던 픽셀) 텍스처를 한 번 더 검증해서 재유입을 막는다.
          window.__frontClosedTextureDiag = commitClosedWithTextureRecheck(frontClosed, frontBandMask);
        } // reinforceEarAndFrontBands

        // ── STEP 3~6 실행: 랜드마크 기반 후처리 (플래그로 일괄 on/off) ──
        // MediaPipe가 정상 동작 중일 때는 이 보강 로직을 끄고(마스크 자체가 이미 정교함),
        // TF.js 폴백으로 떨어졌을 때만 켠다 (TF.js 마스크 기준으로 튜닝된 패치들이라서).
        if(ENABLE_LANDMARK_POSTPROCESS && state.segmenterType !== 'MediaPipe'){
          applyFaceBoxRemoval();
          applyFeatureGuard();
          applyShoulderCutoff();
          reinforceEarAndFrontBands();
        }

        // ── STEP 7: 마스크 후처리 — 컬럼 내 작은 구멍만 채움 (과확장 없이 노이즈 정리만) ──
        // 이전: earY 기반 하단 dilate + HSV 보강이 머리카락을 옷/목까지 과도하게 확장시켜 되돌림
        // 사이드 하단 인식 문제는 결방향 인식(structure tensor) 작업 이후 별도로 재검토
        function cleanupMask(){
          hairMaskBuf = fillColumnGaps(hairMaskBuf, w, h, 6);
          hairMaskBuf = morphClose(hairMaskBuf, w, h, 3);
          // 본체 머리카락과 이어지지 않은 고립된 작은 오탐 덩어리(안경테, 눈썹, 옷깃 등)
          // 제거 — 가장 큰 덩어리 면적의 3% 미만인 컴포넌트는 버림
          hairMaskBuf = keepLargestComponents(hairMaskBuf, w, h, 0.03);
        }
        cleanupMask();
        /* (2026-11-17 glareadd) 빛 받은 머리를 영역에 다시 넣음 → 그 자리도 결을 읽음. 설명은 위 GLARE_ADD */
        try{
          const _sc = (typeof SEG_CONF !== 'undefined' && SEG_CONF.byView) ? SEG_CONF.byView[angle] : null;
          const _ga = glareRegionAdd(hairMaskBuf, srcPixels, w, h, _sc, GLARE_ADD);
          GLARE_ADD.stats[angle] = _ga.st; if(_ga.st.add) hairMaskBuf = _ga.mask;
        }catch(eGa){ try{ GLARE_ADD.stats[angle] = { err: String(eGa && eGa.message || eGa) }; }catch(e2){FALLBACK.err('03b:1272',e2)} }
        glareNotePhoto(angle, srcPixels, hairMaskBuf, w, h);

        // ── STEP 8: 진단 로그 문자열 조립 ──
        function buildDiagLog(){
          const pixelCount = hairMaskBuf.filter(v=>v>0).length;
          const lmDiagPart = lmEstimated ? `추정${window.__lmDiag ? '('+window.__lmDiag+')' : ''}` : '실측';
          const segFailPart = (state.segmenterType !== 'MediaPipe' && window.__segDiag) ? ` | MP실패:${window.__segDiag}` : '';
          const maskValPart = (state.segmenterType === 'MediaPipe' && window.__maskValueDiag) ? ` | 마스크값:${window.__maskValueDiag}` : '';
          const bgGuardPart = window.__bgGuardDiag ? ` | 배경가드:${window.__bgGuardDiag}` : '';
          const texRejPart = window.__earBandTextureDiag ? ` | 귀밴드질감제외:${window.__earBandTextureDiag}px` : '';
          const frontTexRejPart = window.__frontBandTextureDiag ? ` | 프론트밴드질감제외:${window.__frontBandTextureDiag}px` : '';
          const frontClosedTexRejPart = window.__frontClosedTextureDiag ? ` | 프론트닫기질감제외:${window.__frontClosedTextureDiag}px` : '';
          const bandClosedTexRejPart = window.__bandClosedTextureDiag ? ` | 귀닫기질감제외:${window.__bandClosedTextureDiag}px` : '';
          state._diagLog = `세그멘터:${state.segmenterType||'?'} | 마스크픽셀:${pixelCount}px | 랜드마크:${lmDiagPart}${segFailPart}${maskValPart}${bgGuardPart}${texRejPart}${frontTexRejPart}${frontClosedTexRejPart}${bandClosedTexRejPart}`;
        }
        buildDiagLog();

        // ── STEP 9: 결방향 인식 (Structure Tensor) ──
        // 축소 해상도(w,h)에서 계산 → 컬럼별 샘플로 다운샘플해 저장
        // (가닥 렌더링 시 매번 풀 계산하지 않고 가벼운 보간만 하도록)
        let orientationColSamples = null;
        function computeOrientation(){
          try{
            // Structure Tensor는 강한 명암 경계(edge)를 만나면 그 edge의 접선 방향을
            // "결방향"으로 오인하는 특성이 있음. hairMaskBuf 그대로 넘기면 머리카락↔
            // 배경/얼굴 경계(마스크 테두리) 자체가 그렇게 오인식되어, 그 경계 근처를
            // 지나가는 가닥들이 전부 그 경계 방향(주로 거의 수평)으로 꺾여버리고,
            // 그 뒤로는 (마스크 밖이라 결방향 데이터가 없으니) 그 방향을 그대로 유지한 채
            // 계속 뻗어나가서 옆으로 뻗은 "빗살" 형태가 됨 — 렌더링 쪽에서 시작점만
            // 2스텝 건너뛰는 것으로는 못 막았던, 경로 중간에 재발하는 동일한 문제.
            // → 경계에서 안쪽으로 살짝 침식(erode)한 마스크로만 결방향을 계산해서
            //   경계 픽셀 자체가 결방향 계산에 아예 들어가지 않게 함.
            const orientErodeR = Math.max(3, Math.round(w*0.004));
            const orientMaskBuf = erode(hairMaskBuf, w, h, orientErodeR);
            if(typeof READ_STEPS !== 'undefined') READ_STEPS._view = angle;   // (2026-10-21) 34 결 읽기 단계 — 어느 사진인지
            let _F = null;
            if(_hiSrc){ try{
              const _tH = performance.now(), kOrig = _hiSrc.kShot * (img.width / w), G = GRAIN_HIRES;
              let bx0 = w, by0 = h, bx1 = -1, by1 = -1;
              for(let yy = 0; yy < h; yy++) for(let xx = 0; xx < w; xx++) if(orientMaskBuf[yy * w + xx]){ if(xx < bx0) bx0 = xx; if(xx > bx1) bx1 = xx; if(yy < by0) by0 = yy; if(yy > by1) by1 = yy; }
              if(bx1 > bx0 && by1 > by0){
                bx0 = Math.max(0, bx0 - G.pad); by0 = Math.max(0, by0 - G.pad); bx1 = Math.min(w - 1, bx1 + G.pad); by1 = Math.min(h - 1, by1 + G.pad);
                const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1, s = G.scaleFor(kOrig, bw, bh);
                if(s){
                  const cw = Math.round(bw * s), ch = Math.round(bh * s), cc = document.createElement('canvas'); cc.width = cw; cc.height = ch;
                  const cx = cc.getContext('2d', { willReadFrequently: true }); cx.imageSmoothingEnabled = true; try{ cx.imageSmoothingQuality = 'high'; }catch(e){FALLBACK.err('03b:1318',e)}
                  if(_hiSrc.base){                                             // (2026-11-16 hd) 예전 원본을 먼저 깔고, 머리 조각이 덮는 자리만 조각으로
                    const _B = _hiSrc.base, kB = _B.kShot * (img.width / w), kYo = kOrig * (_hiSrc.kY || 1);
                    cx.drawImage(_B.img, _B.ox + bx0 * kB, _B.oy + by0 * kB, bw * kB, bh * kB, 0, 0, cw, ch);
                    const _hx0 = _hiSrc.ox + bx0 * kOrig, _hy0 = _hiSrc.oy + by0 * kYo, _hw = bw * kOrig, _hh = bh * kYo, _HW = _hiSrc.img.naturalWidth || _hiSrc.img.width, _HH = _hiSrc.img.naturalHeight || _hiSrc.img.height;
                    const _c0 = Math.max(0, _hx0), _d0 = Math.max(0, _hy0), _c1 = Math.min(_HW, _hx0 + _hw), _d1 = Math.min(_HH, _hy0 + _hh);
                    let _cov = 0;
                    if(_c1 - _c0 > 2 && _d1 - _d0 > 2){ cx.drawImage(_hiSrc.img, _c0, _d0, _c1 - _c0, _d1 - _d0, (_c0 - _hx0) * cw / _hw, (_d0 - _hy0) * ch / _hh, (_c1 - _c0) * cw / _hw, (_d1 - _d0) * ch / _hh); _cov = ((_c1 - _c0) * (_d1 - _d0)) / (_hw * _hh); }
                    try{ HEAD_HD.stats[angle] = Object.assign(HEAD_HD.stats[angle] || {}, { grain: { cover: +_cov.toFixed(2), n: _hiSrc.hd.n, sr: _hiSrc.hd.sr, k: +kOrig.toFixed(2) } }); }catch(e){FALLBACK.err('03b:1326',e)}
                  } else
                  cx.drawImage(_hiSrc.img, _hiSrc.ox + bx0 * kOrig, _hiSrc.oy + by0 * kOrig, bw * kOrig, bh * kOrig, 0, 0, cw, ch);
                  const cp = cx.getImageData(0, 0, cw, ch).data, cm = new Uint8Array(cw * ch);
                  for(let v = 0; v < ch; v++){ const yy = Math.min(h - 1, by0 + Math.floor(v / s)); for(let u = 0; u < cw; u++){ const xx = Math.min(w - 1, bx0 + Math.floor(u / s)); cm[v * cw + u] = orientMaskBuf[yy * w + xx]; } }
                  _F = G.readCrop(cp, cm, cw, ch, s, bx0, by0, w, h, orientMaskBuf);
                  cc.width = 0; cc.height = 0;
                  G.stats[angle] = { s: +s.toFixed(2), crop: cw + '×' + ch, src: (_hiSrc.img.naturalWidth || _hiSrc.img.width) + '×' + (_hiSrc.img.naturalHeight || _hiSrc.img.height) + (_hiSrc.hd ? '(머리 조각 ' + _hiSrc.hd.n + '장)' : ''), ms: Math.round(performance.now() - _tH) };
                  console.log('[결·원본 해상도] ' + angle + ' · 원본 ' + G.stats[angle].src + ' → 머리 둘레 ' + G.stats[angle].crop + '(분석 사진의 ×' + G.stats[angle].s + ') · ' + G.stats[angle].ms + 'ms');
                  try{ ANALYSIS_TIME.mark(angle, 'o_hi', performance.now() - _tH); }catch(e){FALLBACK.err('03b:1335',e)}
                  if(typeof REGROW !== 'undefined') REGROW._afterOrientField(_F, srcPixels, orientMaskBuf, w, h);   // 컬 재기는 분석 크기로
                } else GRAIN_HIRES.stats[angle] = { s: 1, why: '원본이 분석 사진보다 크게 낫지 않음(×' + kOrig.toFixed(2) + ')' };
              }
            }catch(e){ _F = null; GRAIN_HIRES.stats[angle] = { s: 1, why: '오류: ' + (e && e.message || e) }; console.warn('[결·원본 해상도] 실패 — 분석 크기로', e); } }
            else if(typeof GRAIN_HIRES !== 'undefined') GRAIN_HIRES.stats[angle] = { s: 1, why: '원본 없음' };
            if(!_F) _F = computeHairOrientationField(srcPixels, orientMaskBuf, w, h);
            try{ (window.VIEW_CLEAN = window.VIEW_CLEAN || {})[angle] = (_F && _F.viewClean != null) ? _F.viewClean : null; }catch(e){FALLBACK.err('03b:1342',e)}   // (2026-11-08) 사진 깨끗함 — 13b·17b 사진별 무게
            const {angle: angleField, coherence: coherenceField} = _F;
            /* ── 극성(뿌리→끝) — 측정한 각도는 그대로 두고 <b>부호만</b> 정한다 ──
               거리장은 침식 전 마스크(hairMaskBuf)로 잰다. 침식본은 결 계산의
               경계 오염을 막으려고 안쪽으로 깎은 것이라, 거기서 거리를 재면
               뿌리 경계가 실제보다 아래에 있는 것으로 잡힌다. */
            let flow = null;
            if(HAIR_FLOW.on){
              try{
                flow = buildRootFlowField(hairMaskBuf, w, h);
                console.log('[결·극성] ' + angle + ' 마스크 ' + flow.inMask + 'px 중 극성 확정 '
                  + flow.conf + 'px(' + (flow.inMask ? Math.round(flow.conf/flow.inMask*100) : 0) + '%)'
                  + ' · 나머지는 예전 규칙(연속성)');
              }catch(e){ console.warn('뿌리 흐름장 실패(예전 규칙으로):', e); flow = null; }
            }
            orientationColSamples = buildColumnOrientationSamples(angleField, coherenceField, orientMaskBuf, w, h, 12, flow);
            /* (11-16c) 날아간 자리 지도 — 사용자: "날아가 버린 자리가 규정이 되면 못 보는 걸로 해서 기권". 세 채널 ≥ 245 · 둘레 2px · 머리 영역 밖까지(날아간 머리는 영역에서 빠지니까).
               17b washAt이 이 사진의 "머리 아님" 표를 기권으로 바꿈(배경 위 제외). 끄기 window.WASHOUT_OFF=true */
            try{ if(orientationColSamples && !window.WASHOUT_OFF){ const N=w*h, WO=new Uint8Array(N), WO2=new Uint8Array(N), g=2; let n=0;
              for(let i=0;i<N;i++){ const j=i*4; if(srcPixels[j]>=245&&srcPixels[j+1]>=245&&srcPixels[j+2]>=245) WO[i]=1; }
              for(let y=0;y<h;y++) for(let x=0;x<w;x++){ if(!WO[y*w+x]) continue; for(let dy=-g;dy<=g;dy++) for(let dx=-g;dx<=g;dx++){ const X=x+dx,Y=y+dy; if(X>=0&&Y>=0&&X<w&&Y<h&&!WO2[Y*w+X]){ WO2[Y*w+X]=1; n++; } } }
              /* (2026-11-17 glare) 빛 받은 자리도 기권 — 사용자: "빛 반사도 확인이 안되는 경우로 쳐서 기권시켜야지" · "뒷사진 한장만 있을 때보다 가닥이 없어"
                 햇빛 받은 머리는 세그멘테이션이 머리 영역에서 빼는데(디버그 1116 뒤 사진: 왼쪽 옆·정수리 흰머리 뭉치), 그 사진이 "머리 아님"이라고 해서 다른 사진이 읽은 가닥까지 깎였음.
                 날아가지(≥245) 않았어도 밝고(머리 밝기 중앙×1.8 · 최소 0.55 — 04 hlMap과 같은 기준) 무채색(채도 ≤ GLARE_SAT 0.2 — 햇빛 받은 살은 색이 남음)이며
                 머리 영역에서 머리 폭의 GLARE_NEAR(0.15) 안인 픽셀 = 2로 표시. 17b washAt이 1(날아감)·2(빛 받음) 모두 기권으로(배경 위 제외 · 그 사진만 표를 안 냄, 다른 사진이 판단).
                 끄기 window.GLARE_OFF=true */
              try{ if(!window.GLARE_OFF){
                const hv=[]; for(let i=0;i<N;i+=7){ if(hairMaskBuf[i]>128){ const j=i*4; hv.push(Math.max(srcPixels[j],srcPixels[j+1],srcPixels[j+2])/255); } }
                if(hv.length>50){ hv.sort(function(a,b){return a-b;}); const thr=Math.max(0.55, hv[hv.length>>1]*1.8), satMax=window.GLARE_SAT||0.2;
                  let xa=w, xb=-1; for(let y=0;y<h;y+=4) for(let x=0;x<w;x++){ if(hairMaskBuf[y*w+x]>128){ if(x<xa) xa=x; if(x>xb) xb=x; } }
                  const R=Math.max(6, Math.round((window.GLARE_NEAR||0.15)*Math.max(1, xb-xa))), D=new Float32Array(N);
                  for(let i=0;i<N;i++) D[i]=hairMaskBuf[i]>128?0:1e9;
                  for(let y=0;y<h;y++) for(let x=0;x<w;x++){ const i=y*w+x; if(x && D[i-1]+1<D[i]) D[i]=D[i-1]+1; if(y && D[i-w]+1<D[i]) D[i]=D[i-w]+1; }
                  for(let y=h-1;y>=0;y--) for(let x=w-1;x>=0;x--){ const i=y*w+x; if(x<w-1 && D[i+1]+1<D[i]) D[i]=D[i+1]+1; if(y<h-1 && D[i+w]+1<D[i]) D[i]=D[i+w]+1; }
                  let ng=0;
                  for(let i=0;i<N;i++){ if(D[i]>R) continue; if(WO2[i]){ WO2[i]=3; continue; }   // 3 = 날아간 자리 중 머리 영역 둘레(39 깊이 맞추기가 2·3을 기권으로 봄 — 배경의 흰 벽·창은 1로 남음)
                    const j=i*4, r=srcPixels[j], gg=srcPixels[j+1], b=srcPixels[j+2], mx=Math.max(r,gg,b), mn=Math.min(r,gg,b);
                    if(mx/255>=thr && (mx-mn)<=satMax*mx){ WO2[i]=2; ng++; } }
                  orientationColSamples.glareN=ng; orientationColSamples.glareThr=+thr.toFixed(2);
                } } }catch(eGl){FALLBACK.err('03b:1381',eGl)}
              orientationColSamples.washout=WO2; orientationColSamples.washoutW=w; orientationColSamples.washoutH=h; orientationColSamples.washoutN=n; } }catch(eWo){FALLBACK.err('03b:1382',eWo)}
          }catch(e){
            console.warn('결방향 인식 실패, 기본 직선 모드로 폴백:', e);
            orientationColSamples = null;
          }
        }
        /* (2026-10-28) 360 추가 사진은 결 읽기 생략 — 형태 계산·옆얼굴은 머리 영역·사람 윤곽만 씀(VIEWS360.readExtraFlow=false 기본 · 사진당 2~6초) */
        const _skipOrient = (typeof ANGLES !== 'undefined' && ANGLES.indexOf(angle) < 0 && typeof VIEWS360 !== 'undefined' && VIEWS360.readExtraFlow === false);
        if(_skipOrient){ ANALYSIS_TIME.mark(angle, 'orient', 0); }
        else { const _tO = performance.now(); ANALYSIS_TIME._cur = angle; try{ computeOrientation(); } finally { ANALYSIS_TIME._cur = null; } ANALYSIS_TIME.mark(angle, 'orient', performance.now() - _tO);
          try{ if(performance.memory) ANALYSIS_TIME.byView[angle].o_heap = Math.round(performance.memory.usedJSHeapSize / 1048576); }catch(e){FALLBACK.err('03b:1392',e)} }

        // ── STEP 10: 두피(scalpY)·모발끝(hairEndY) 라인 추출 후 원본 해상도로 스케일업 ──
        const {scalpY, hairEndY} = extractScalpAndEndLines(hairMaskBuf, w, h, img.width, scale);

        // ── STEP 11: 결과 캔버스 합성 (마스크/진단/hair/base 캔버스 + 평균 헤어컬러) ──

        // 최종 확정: 지금 시점에 hairMaskBuf===255인 픽셀은 전부 "최종 머리카락"(1)으로
        // 표시 — 귀/프론트 밴드 보강으로 나중에 다시 채워진 픽셀도 여기서 포함됨.
        // (버그 수정: 예전엔 이 대입이 buildOutputCanvases() 호출 "다음"에 실행돼서,
        // reasonC 캔버스가 이미 다 그려진 뒤였음 — 그래서 마스크 보기에서 빨강(최종
        // 머리카락)이 절대 보이지 않고 회색/파랑 제외 표시만 보이는 문제가 있었음.
        // reasonC를 만들기 "전"에 최종 확정을 끝내야 마스크 보기에 빨강이 정상적으로 나옴.)
        for(let i=0;i<w*h;i++){ if(hairMaskBuf[i]===255) reasonMask[i]=1; }

        const {hairC, baseC} = buildHairViewCanvases(img, hairMaskBuf, reasonMask, w, h);
        const {avgHairColor, avgColorsBySection, colorPalette} = measureHairColorsFromMask(hairMaskBuf, srcPixels, w, h, angle);

        // ── 두피/피부색 샘플링 ──
        // 얼굴제거박스·눈썹가드로 "피부"라고 판정해서 머리카락에서 제외한 픽셀들의
        // 평균 색상 = 이 사람의 실제 피부/두피에 가까운 색. 가르마나 정수리가
        // 벗어진 부분처럼 마스크 실루엣 안인데 실제 머리카락은 아닌 곳을
        // (기존처럼) 진한 평균 헤어컬러 단색으로 덮어버리면 밋밋한 덩어리로
        // 보이는데, 대신 이 두피색을 써서 "머리카락 사이로 두피가 비치는"
        // 자연스러운 느낌을 내기 위함.
        let scalpColor = null;
        // 최우선: 이마 중앙 밴드 직접 샘플링 — 마스크 분류 결과와 무관하게 "여기는
        // 무조건 피부"라고 확신할 수 있는 좁은 영역(눈썹 위, 헤어라인 아래, 관자놀이
        // 피해서 중앙 40%만)을 그냥 원본에서 바로 평균낸다. 아래 두 폴백(reason=2 기반,
        // 헤어라인 바로 위 컬럼 샘플)은 마스크 경계 픽셀 몇 개에 의존해서 안티앨리어싱·
        // 그림자가 섞이기 쉬운데, 이 방식은 그런 잡음 없이 실제 보이는 얼굴색과 가장
        // 가깝게 나옴 — "바탕이 얼굴색과 비슷해야 한다"는 요건에 직접 대응.
        {
          const bandYTop = Math.max(0, lm.foreheadY * 0.92);
          const bandYBot = Math.min(1, lm.browTopY != null ? lm.browTopY * 0.96 : lm.eyeY * 0.85);
          const earSpan  = Math.abs(lm.rEarX - lm.lEarX);
          const cx = (lm.lEarX + lm.rEarX) / 2;
          const halfW = Math.max(earSpan * 0.16, 0.05); // 눈썹 꼬리·관자놀이 잔머리 피해서 중앙만
          const xS = Math.round(Math.max(0, cx - halfW) * w);
          const xE = Math.round(Math.min(1, cx + halfW) * w);
          const yS = Math.round(bandYTop * h);
          const yE = Math.round(bandYBot * h);
          let srSum=0, sgSum=0, sbSum=0, scnt=0;
          for(let y=yS; y<yE; y++){
            for(let x=xS; x<xE; x++){
              if(x<0||x>=w||y<0||y>=h) continue;
              const i = y*w+x;
              srSum+=srcPixels[i*4]; sgSum+=srcPixels[i*4+1]; sbSum+=srcPixels[i*4+2]; scnt++;
            }
          }
          if(scnt>20){
            scalpColor = avgRGBString(srSum, sgSum, sbSum, scnt, 20);
          }
        }
        if(!scalpColor){
          // 버그 수정: faceExcludeMask===1은 얼굴박스(reason=2, 순수 피부) 뿐 아니라
          // 눈썹/눈/입 가드(reason=3)까지 같은 값으로 묶여있어서, 어둡고 채도 높은
          // 눈썹·눈동자·입술 픽셀이 피부색 평균에 섞여 들어가 전체가 어둡게 계산되던 문제.
          // → reasonMask===2(순수 얼굴박스 피부)만 샘플링하도록 좁힘.
          let srSum=0, sgSum=0, sbSum=0, scnt=0;
          for(let i=0;i<w*h;i++){
            if(reasonMask[i]===2){
              srSum+=srcPixels[i*4]; sgSum+=srcPixels[i*4+1]; sbSum+=srcPixels[i*4+2]; scnt++;
            }
          }
          scalpColor = avgRGBString(srSum, sgSum, sbSum, scnt, 0);
        }
        // 폴백: ENABLE_LANDMARK_POSTPROCESS가 꺼져있으면 faceExcludeMask가 항상
        // 텅 비어있어서(랜드마크 기반 제외 자체를 안 하니) 위 샘플링이 0건이 됨.
        // 이 경우 랜드마크와 무관하게, 각 컬럼의 "머리카락 시작 지점 바로 위" 픽셀
        // (머리카락으로 판정 안 된 곳 = 대체로 이마 피부)을 대신 샘플링한다.
        if(!scalpColor){
          let srSum=0, sgSum=0, sbSum=0, scnt=0;
          for(let x=0;x<w;x++){
            let topY=-1;
            for(let y=0;y<h;y++){ if(hairMaskBuf[y*w+x]>0){ topY=y; break; } }
            if(topY<=0) continue;
            const sampleY = Math.max(0, topY-3);
            const si = sampleY*w+x;
            if(hairMaskBuf[si]>0) continue; // 혹시 그 지점도 머리카락이면 스킵
            if(reasonMask[si]===3) continue; // 눈썹/눈/입 가드 픽셀이면 스킵 (어두운 색 오염 방지)
            const i = si;
            srSum+=srcPixels[i*4]; sgSum+=srcPixels[i*4+1]; sbSum+=srcPixels[i*4+2]; scnt++;
          }
          scalpColor = avgRGBString(srSum, sgSum, sbSum, scnt, 0);
        }

        /* ── 모발 프로필 실측 (2026-08-01) ────────────────────────────────
           <b>여기서</b> 재는 이유: srcPixels가 이 함수 밖으로 안 나간다. 나가는 건
           알파(hairC)와 축소 마스크뿐이라, 나중에 재려면 사진을 다시 읽어야 한다.
           실패해도 identity=null로 남고 나머지 파이프라인은 영향 없다(곁가지 데이터). */
        let identity = null;
        try{
          /* (2026-09-16) 얼굴 있는 뷰의 살색을 남기고, 얼굴 없는 뷰는 그걸 빌린다 — 03a HAIR_IDENTITY.borrowSkin */
          const _hasFace = !!(state.landmarks && state.landmarks[angle]);
          let densitySkinCss = null;
          if(HAIR_IDENTITY.borrowSkin){
            /* 얼굴이 있어도 측면은 이마 띠가 머리카락에 걸려 살색이 머리색이 되기도 한다
               (실기기 right · 두피색 45 · 머리색 30). 그래서 기준은 "얼굴 유무"가 아니라
               "이 뷰의 살색이 머리색과 충분히 다른가"다. 다르면 표본으로 남기고, 아니면 빌린다. */
            const _sk = parseRGBTriple(scalpColor), _hr = parseRGBTriple(avgHairColor);
            const _own = (_sk && _hr) ? Math.sqrt((_sk.r-_hr.r)**2 + (_sk.g-_hr.g)**2 + (_sk.b-_hr.b)**2) : 0;
            const _ownOk = _own >= HAIR_IDENTITY.minSkinHairDist;
            if(_hasFace && _ownOk){ if(!HAIR_IDENTITY._refSkinCss || angle === 'front') HAIR_IDENTITY._refSkinCss = scalpColor; }
            else if(HAIR_IDENTITY._refSkinCss) densitySkinCss = HAIR_IDENTITY._refSkinCss;
          }
          // (옛 51) 살색이 머리색과 너무 가까우면 코·볼에서 다시 잰 살색으로 바꿔 넘김(13b ROOTS_FALLBACK)
          var _tI = performance.now();
          identity = measureViewHairIdentity(ROOTS_FALLBACK._fixSkin(angle, {
            srcPixels, maskBuf: hairMaskBuf, w, h, reasonMask, personMask,
            orientation: orientationColSamples, colorPalette,
            scalpColorCss: scalpColor, hairColorCss: avgHairColor, densitySkinCss,
          }));
          ANALYSIS_TIME.mark(angle, 'ident', performance.now() - _tI);
          if(!_hasFace || identity.densitySkipped || densitySkinCss){
            console.log('[모발프로필·살색빌림] ' + angle + ' · 얼굴 ' + (_hasFace ? '있음' : '없음')
              + ' · 판정 살색 ' + (densitySkinCss ? densitySkinCss + '(얼굴 있는 뷰에서 빌림)' : (scalpColor || '없음') + '(이 뷰 자체)')
              + ' · 살색↔머리색 거리 ' + (identity.skinHairDist != null ? identity.skinHairDist.toFixed(0) : '?')
              + (identity.densitySkipped ? ' → <b>기준 ' + HAIR_IDENTITY.minSkinHairDist + ' 미만이라 이 뷰는 밀도를 안 잽니다</b>(대머리 표 없음)' : ' → 판정함')
              + ' · 되돌리기 HAIR_IDENTITY.borrowSkin=false');
          }
          const d = identity.density;
          console.log('[모발프로필] ' + angle
            + ' · 뿌리밀도 ' + (d ? (d.measured + '/' + d.cells + '셀 실측'
                + (d.grown ? '(영역 부풀림)' : '(부풀림 없음 — personMask 없음)')) : '실패')
            + ' · 가닥피치 ' + (identity.pitchPx != null ? identity.pitchPx.toFixed(1)+'px(표본 '+identity.pitchN+')' : '못 잼')
            + ' · 곱슬 ' + (identity.curlDegPerPx != null ? identity.curlDegPerPx.toFixed(2)+'°/px(표본 '+identity.curlN+')' : '못 잼')
            + ' · 광택 ' + (identity.glossHiLo != null ? 'P90/P10 '+identity.glossHiLo.toFixed(2) : '못 잼')
            + ' · 헤어라인 접점 상/하 '
            + identity.hairlineTop.reduce((s,v)=>s+(v>=0?1:0),0) + '/'
            + identity.hairlineBot.reduce((s,v)=>s+(v>=0?1:0),0) + '컬럼');
          /* [진단] "숱 없음"으로 센 픽셀의 정체 — 두피인가 <b>광택</b>인가 (2026-08-18)
             밀도는 "머리색보다 두피색에 가까운 픽셀의 비율"이라, 검은 머리 위의
             흰 하이라이트가 통째로 <b>숱 없음</b>으로 넘어갈 수 있다. 그리고 그
             하이라이트가 앉는 자리가 하필 <b>귀 위</b>(정수리·후두부 상단)다.
             진짜 두피는 가닥 사이 그늘이라 노출된 살보다 <b>어둡고</b>, 하이라이트는
             <b>밝다</b> — 밝기 하나로 갈린다. */
          if(d && d.skinPixN){
            const glossPct = Math.round(d.glossFrac*100);
            console.log('[모발프로필·숱판정] ' + angle
              + ' · "숱 없음"으로 센 픽셀 ' + d.skinPixN + '개'
              + ' · 그중 두피색보다 <b>밝은</b> 것 ' + glossPct + '%'
              + ' | 평균밝기 ' + d.skinPixLuma.toFixed(0)
              + ' (두피색 ' + d.skinLuma.toFixed(0) + ' · 머리색 ' + d.hairLuma.toFixed(0) + ')'
              + (glossPct >= 50
                  ? '\n    ⚠ 절반 넘게 두피색보다 밝습니다 = <b>광택(하이라이트)을 두피로 세고 있습니다</b>.'
                    + ' 곧은 머리에서 그 띠는 귀 위에 앉으므로 정수리·후두부 상단이 통째로 "숱 없음"이 됩니다.'
                  : '\n    (절반 미만이면 실제로 가닥 사이 두피가 비치는 것 — 숱 판정을 믿어도 됩니다.)')
              + (d.glossFixed
                  ? '\n    → <b>보정 적용</b>(칸 ' + d.fixedCells + '개): 광택 ' + d.glossMoved + 'px를 두피→머리로 되돌림'
                    + ' · 대머리 칸 ' + d.baldBefore + ' → <b>' + d.baldAfter + '</b>개'
                    + ' · <b>평균밀도 ' + d.denBefore.toFixed(2) + ' → ' + d.denAfter.toFixed(2) + '</b>'
                    + ' (목표 가닥수는 밀도에 비례합니다 — 대머리가 아니어도 밀도가 깎이면 그만큼 성깁니다.'
                    + ' HAIR_IDENTITY.glossAsHair=false면 예전 동작)'
                  : '\n    → 보정 안 함(광택 지배 칸이 없음) — 대머리 칸 ' + d.baldAfter + '개·평균밀도 ' + d.denAfter.toFixed(2) + '는 실측 그대로입니다.')
              + (d.bands
                  ? '\n    [숱판정·구역] 이미지 세로 3등분 (상=정수리 쪽) — 광택비율 · 보정칸 · 밀도 전→후\n      '
                    + ['<b>상(정수리)</b>','중','하'].map((nm,i)=>{
                        const b = d.bands[i];
                        return nm + ' ' + Math.round(b.glossShare*100) + '% · ' + b.fixedCells + '칸 · '
                             + b.denBefore.toFixed(2) + '→' + b.denAfter.toFixed(2);
                      }).join('  |  ')
                    + '\n      상단 광택비율이 뷰 전체(' + Math.round(d.glossFrac*100) + '%)보다 높으면'
                    + ' <b>정수리만 광택 지배</b>라는 뜻입니다 — 뷰 평균으로는 안 걸리던 그 자리입니다.'
                  : '')
              + (Math.abs(d.skinLuma - d.hairLuma) < 25
                  ? '\n    ⚠ <b>두피색과 머리색이 너무 가깝습니다</b>(차이 ' + Math.abs(d.skinLuma-d.hairLuma).toFixed(0) + ').'
                    + ' 이 뷰는 얼굴 피부를 못 봐서 두피색이 배경·머리에서 왔을 수 있습니다 — 그러면 "머리색에 가까운가"라는 판정 자체가 동전던지기입니다.'
                    + ' ([두피이식]이 이 뷰를 front에서 가져다 쓰고 있는지 같이 볼 것)'
                  : ''));
          }
        }catch(e){ console.warn('모발 프로필 실측 실패(무시):', angle, e); }

        state.hairCanvases[angle] = hairC;
        state.baseCanvases[angle] = baseC;
        state.hairMasks[angle]    = {
          identity, // (2026-08-01) 형태와 무관한 모발 프로필 — 밀도격자·피치·곱슬·광택·헤어라인
          scalpY, hairEndY, w:img.width, h:img.height, avgColor:avgHairColor,
          avgColorsBySection, // 섹션별(크라운/프론트/템플/사이드/후두부/네이프) 평균 헤어 색상
          colorPalette, // 실측 색 팔레트(마스크 안 실제 픽셀 색 최대 512개) — 원본 모드 가닥 색 분포 재현용
          scalpColor, // 얼굴 피부에서 샘플링한 두피/피부 톤 — 가닥 사이 언더코트에 사용
          // 결방향 필드는 축소 해상도(maskW,maskH) 좌표계로 저장됨 — 사용 시 비율 변환 필요
          orientation: orientationColSamples,
          maskW: w, maskH: h,
          /* 원본 사진 픽셀(maskW×maskH, RGB 3바이트). 가닥마다 <b>자기 경로 위의</b>
             실제 색을 읽어 입히는 데 쓴다(HAIR_PIXEL_COLOR 참고). 여기서 떠 두는 이유는
             이 블록이 srcPixels가 살아 있는 유일한 자리이기 때문 — 나가면 사진을 다시
             읽어야 한다(위 hairIdentity 주석과 같은 사정).
             알파를 버리고 3바이트로 담아 25% 절약(768² 기준 뷰당 1.7MB). */
          photoRGB: packPhotoRGB(srcPixels, w, h),
          reasonMask, // [진단용] 0:미해당 1:최종 머리카락 2:얼굴박스로 제외 3:눈썹/눈/입 가드로 제외
          reasonCanvas: null,    // [진단용] getReasonCanvas가 <b>볼 때만</b> 굽는다(2026-08-23). 재료는 아래 reasonMask
          faceBoxDiag, // [진단용] 얼굴제거박스 좌표/사용 랜드마크 — "얼굴박스 보기" 토글에서 사용
          personMask // (2026-07-14 추가) 0:배경 1:사람(피부/옷 포함) — maskW×maskH 해상도,
                     // 목 실루엣 실측(computeNeckCrossSections)용. bodySegmenter 로드
                     // 실패 시 null일 수 있음 — 그 경우 목은 고정값으로 폴백.
        };
        console.log('[진단] extractHairMask 완료', angle, 'faceBoxDiag=', faceBoxDiag);
        ANALYSIS_TIME.mark(angle, 'total', performance.now() - _tA);
        resolve(true);
      }catch(e){
        console.warn('extractHairMask 실패:', angle, e);
        resolve(false);
      }
    };
    img.src = dataUrl;
  });
}

/* ==========================================================================
 * BODY_SEG_WAIT (옛 54-body-seg-wait.js) — "사람 윤곽"이 빠진 채로 분석되지 않게 (기다리지 않고, 빠진 것만 나중에 채움)
 *
 * 자리: 03b, extractHairMask 바로 뒤. extractHairMask(바깥 단계 맨 바깥) BODY_SEG_WAIT._extract · buildNeutralHair3D(17b 바깥 단계 맨 바깥) BODY_SEG_WAIT._build · perfPanelLines(18) 끝 줄
 *
 * 왜 (2026-10-05 · 실측): 같은 손님 사진 4장인데 어떤 때는 뒷머리가 통째로 짧게 나왔습니다("뒷머리 날아갔어").
 *   두 번의 진단을 나란히 놓으니 얼굴 값·섹션 경계·결 신뢰도는 완전히 같은데(같은 사진),
 *     뒤 사진 가닥 길이 22.8 → 11.5cm · 뒤 사진 머리 끝 32.2 → 20.4cm(정수리 아래) · 뿌리밀도 실측 806 → 663칸
 *     [어깨] 사진 인지(정면): 됨 → "못 함(정면 머리 영역/랜드마크 없음)" · TF.js GPU 34.5 → 26MB
 *   로 달랐습니다. 사람 윤곽(personMask)이 빠졌을 때 나오는 모습입니다:
 *     · 사람 윤곽 모델(03a bodySegmenter)은 페이지가 뜰 때 따로 불러옵니다(헤어 모델이 준비된 뒤 시작 · 실패하면 조용히 null).
 *     · 03b extractHairMask는 `if (bodySegmenter)`일 때만 사람 윤곽을 만듭니다 — 아직 안 왔으면 그냥 건너뜁니다.
 *     · 얼굴이 없는 뒤 사진은 "정면과 사람 윤곽을 대조해서"(13a computeSilhouetteAnchors) 카메라를 맞추는데, 사람 윤곽이 없으면
 *       머리 폭만 보는 거친 방식으로 떨어집니다 → 뒤 사진의 배율·중심이 달라져 뒷머리 영역이 줄어듭니다.
 *   즉 네트워크·타이밍에 따라 결과가 갈리는 경합이었습니다(어깨 처리와는 무관).
 *
 * (2026-10-06b) 기다리지 않기 — 사용자: "6초면 오래 걸려서…"
 *   처음 판은 분석을 시작하기 전에 모델을 6초까지 기다렸습니다(그래도 없으면 다시 불러 보며 8초 더).
 *   지금: 분석은 바로 시작합니다. 사람 윤곽은 머리 추출 자체에는 안 쓰이므로(03b 주석: "헤어 추출과 무관"),
 *        모델이 늦게 와서 빠진 사진만 나중에 사람 윤곽을 따로 만들어 채워 넣습니다(03b와 같은 입력·같은 계산).
 *        채우는 때 = 뒤 사진을 분석하기 직전(앞 사진들을 분석하는 몇 초 사이에 모델이 보통 도착함)과 3D를 만들기 직전.
 *        그때도 모델이 없을 때만 waitMs(2초)까지 기다리고, 끝내 없으면 알림을 띄우고 그대로 진행합니다(다음을 위해 뒤에서 다시 불러 둠).
 *   그래서 보통은 추가로 기다리는 시간이 0이고, 채울 것이 있을 때만 사진 한 장에 0.1초쯤 더 걸립니다.
 *   ⚠ 채워 넣는 계산은 분석 모델이 없는 환경에서는 돌려 보지 못했습니다(흐름만 흉내 내서 확인). 진단 [사람 윤곽] 줄에 채운 사진이 찍힙니다.
 *
 * 끄기: BODY_SEG_WAIT.on=false
 * ========================================================================== */
var BODY_SEG_WAIT = (function () {
  'use strict';
  var W = window, TAG = '[사람 윤곽]';
  var B = Object.assign({ on: true, waitMs: 2000, retry: true }, W.BODY_SEG_WAIT || {});
  var S = B.stats = { waits: 0, waitedMs: 0, retried: 0, filled: [], failed: [], views: {}, warned: false };
  var BASE = ['front', 'left', 'right', 'back'];
  function ready() { try { return !!bodySegmenter; } catch (e) { return false; } }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function lang() { try { return uiLang === 'ko' ? 'ko' : 'en'; } catch (e) { return 'ko'; } }
  /* (2026-12-08 8장) 8장 가닥 올리기(VIEWS360.full8)면 남겨 둔 360 추가 사진(^v(m)?\d+$)도 채울 대상 — 옆얼굴 윤곽·목/어깨 중심·skinSeen이 사람 윤곽을 씀 */
  function extraKeys() {
    try {
      var V = W.VIEWS360; if (!V || !V.full8 || !state.hairMasks) return [];
      if (!(V.setLive && V.setLive())) return [];   // 지금 4장이 360 세트에서 온 그대로일 때만 — 세트가 바뀌었거나 직접 찍은 4장이면 남은 추가 사진을 안 채움
      return Object.keys(state.hairMasks).filter(function (k) { return /^vm?\d+$/.test(k) && state.shots && state.shots[k]; });
    } catch (e) { return []; }
  }
  function missing() {
    var out = []; try { BASE.forEach(function (a) { var mi = state.hairMasks && state.hairMasks[a]; if (mi && !mi._x360 && !mi.personMask && state.shots && state.shots[a]) out.push(a); }); } catch(e){FALLBACK.err('03b:1638',e)}
    try { extraKeys().forEach(function (k) { var mi = state.hairMasks[k]; if (mi && !mi.personMask && out.indexOf(k) < 0) out.push(k); }); } catch(e){FALLBACK.err('03b:8miss',e)}
    return out;
  }
  /* 사진 한 장의 사람 윤곽(03b extractHairMask와 같은 입력·같은 계산). 실패하면 null */
  B.computeOne = function (angle, mi) {
    return new Promise(function (res) {
      try {
        var src = state.shots[angle], mw = mi.maskW || mi.w, mh = mi.maskH || mi.h;
        if (!src || !(mw > 0) || !(mh > 0) || !ready() || typeof bodySegmentation === 'undefined') { res(null); return; }
        var img = new Image(); img.crossOrigin = 'anonymous';
        img.onerror = function () { res(null); };
        img.onload = function () {
          try {
            var cv = document.createElement('canvas'); cv.width = mw; cv.height = mh;
            cv.getContext('2d').drawImage(img, 0, 0, mw, mh);
            Promise.resolve(bodySegmenter.segmentPeople(cv, { multiSegmentation: false, segmentBodyParts: false })).then(function (segs) {
              if (!segs || !segs.length) { res(null); return null; }
              return bodySegmentation.toBinaryMask(segs, { r: 255, g: 255, b: 255, a: 255 }, { r: 0, g: 0, b: 0, a: 0 }, false, 0.5).then(function (bm) {
                var n = mw * mh, pm = new Uint8Array(n), d = bm.data, i;
                for (i = 0; i < n; i++) pm[i] = d[i * 4 + 3] > 128 ? 1 : 0;
                res(pm);
              });
            }).catch(function (e) { console.warn(TAG + ' ' + angle + ' 사람 윤곽 만들기 실패', e); res(null); });
          } catch (e) { res(null); }
        };
        img.src = src;
      } catch (e) { res(null); }
    });
  };
  /* 모델이 없으면 waitMs까지만 기다림 */
  var gaveUp = false;                     // 이번 분석에서 이미 한 번 기다렸다가 포기했으면 다시 안 기다림
  function waitModel() {
    if (ready()) return Promise.resolve(true);
    if (gaveUp) return Promise.resolve(false);
    var t0 = Date.now();
    try { if (typeof showAI === 'function') showAI(lang() === 'ko' ? '사람 윤곽 모델 준비 중…' : 'Preparing the body outline model…', lang() === 'ko' ? '뒤 사진을 맞추는 데 필요합니다' : 'Needed to align the back photo'); } catch(e){FALLBACK.err('03b:1673',e)}
    return (function loop() {
      if (ready()) return Promise.resolve(true);
      if (Date.now() - t0 >= B.waitMs) return Promise.resolve(false);
      return sleep(100).then(loop);
    })().then(function (ok) {
      S.waits++; S.waitedMs = Date.now() - t0;
      if (!ok) gaveUp = true;
      if (!ok && B.retry && typeof initBodySegmenter === 'function' && !S.retried) {      // 다음 분석을 위해 뒤에서 한 번 다시 불러 둠(기다리지 않음)
        S.retried++; try { Promise.resolve(initBodySegmenter()).then(function () {}, function () {}); } catch(e){FALLBACK.err('03b:1682',e)}
      }
      console[ok ? 'log' : 'warn'](TAG + ' ' + (ok ? '모델 도착' : '⚠ ' + B.waitMs + 'ms 안에 모델이 안 옴 — 사람 윤곽 없이 진행(뒤 사진 보정이 거친 방식으로 떨어짐)') + ' · 기다린 시간 ' + S.waitedMs + 'ms');
      return ok;
    });
  }
  /* (2026-12-08 8장) 추가 사진 한 장 — VIEWS360.prepare가 추출 직후·측정 전에 부름.
     기다림은 waitModel 하나를 같이 씀 → 이번 분석 전체에서 최대 waitMs(2초) 한 번(사진마다 2초씩 늘지 않음 · 한 번 포기하면 gaveUp으로 더 안 기다림).
     시간이 넘으면 false — 부른 쪽이 capCx 등 폴백으로 진행, 3D 직전(_build)에 모델이 와 있으면 그때 채움 */
  B.fillKey = function (k) {
    try {
      var mi = state.hairMasks && state.hairMasks[k];
      if (!B.on || !mi) return Promise.resolve(false);
      if (mi.personMask) return Promise.resolve(true);
      return waitModel().then(function (ok) {
        if (!ok) { if (S.failed.indexOf(k) < 0) S.failed.push(k); console.warn(TAG + ' ' + k + ' 시간 초과 → 사람 윤곽 없이(가로 중심 capCx · 옆얼굴 윤곽 없음) — 3D 직전에 다시 채워 봄'); return false; }
        return Promise.resolve(B.computeOne(k, mi)).then(function (pm) {
          var cur = state.hairMasks && state.hairMasks[k];
          if (pm && cur === mi && !mi.personMask) {
            mi.personMask = pm; S.views[k] = true; if (S.filled.indexOf(k) < 0) S.filled.push(k);
            try { if (typeof _silhouetteAnchorCache !== 'undefined' && _silhouetteAnchorCache) delete _silhouetteAnchorCache[k]; } catch(e){FALLBACK.err('03b:8fk',e)}
            return true;
          }
          if (!pm && S.failed.indexOf(k) < 0) S.failed.push(k);
          return !!mi.personMask;
        }, function () { return false; });
      });
    } catch (e) { return Promise.resolve(false); }
  };
  /* 빠진 사진의 사람 윤곽을 채움. 채울 것이 없으면 바로 끝 */
  var filling = null;
  B.fill = function () {
    if (!B.on) return Promise.resolve(0);
    if (filling) return filling;
    var list = missing();
    if (!list.length) return Promise.resolve(0);
    filling = waitModel().then(function (ok) {
      if (!ok) return 0;
      var i = 0, n = 0;
      function one() {
        if (i >= list.length) return Promise.resolve(n);
        var a = list[i++], mi = state.hairMasks && state.hairMasks[a];
        if (!mi || mi.personMask) return one();
        return Promise.resolve(B.computeOne(a, mi)).then(function (pm) {
          var cur = state.hairMasks && state.hairMasks[a];
          if (pm && cur === mi && !mi.personMask) {
            mi.personMask = pm; n++; S.views[a] = true;
            if (S.filled.indexOf(a) < 0) S.filled.push(a);
            try { if (typeof _silhouetteAnchorCache !== 'undefined' && _silhouetteAnchorCache) delete _silhouetteAnchorCache[a]; } catch(e){FALLBACK.err('03b:1707',e)}
          } else if (!pm && S.failed.indexOf(a) < 0) S.failed.push(a);
        }, function () {}).then(one);
      }
      return one();
    }).then(function (n) {
      filling = null;
      if (n) { console.log(TAG + ' 빠졌던 사람 윤곽 ' + n + '장을 채웠습니다(' + S.filled.join(',') + ')'); try { if (typeof _silhouetteAnchorCache !== 'undefined' && _silhouetteAnchorCache) delete _silhouetteAnchorCache.back; } catch(e){FALLBACK.err('03b:1714',e)} }
      return n;
    }, function (e) { filling = null; console.warn(TAG + ' 채우기 실패', e); return 0; });
    return filling;
  };
  function warnIfMissing() {
    try {
      var miss = missing();
      if (miss.indexOf('back') >= 0 || miss.indexOf('front') >= 0) {
        if (!S.warned) { S.warned = true; if (typeof showToast === 'function') showToast(lang() === 'ko' ? '사람 윤곽을 읽지 못했어요 — 뒷머리가 짧게 나올 수 있습니다. 새로고침 후 다시 해 주세요.' : 'Could not read the body outline — the back hair may come out short. Please reload and try again.'); }
      } else S.warned = false;
    } catch(e){FALLBACK.err('03b:1725',e)}
  }

  /* extractHairMask(03b) 맨 바깥 단계. run = 안쪽(360 뷰 단계 → 추출) */
  B._missing = missing;   // 검사용
  B._extract = function (angle, run) {
    function after(r) {
      try { var mi = state.hairMasks && state.hairMasks[angle]; if (mi && !mi._x360 && BASE.indexOf(angle) >= 0) S.views[angle] = !!mi.personMask; } catch(e){FALLBACK.err('03b:1731',e)}
      return r;
    }
    if (!B.on) return run();
    if (angle === 'front') { S.filled = []; S.failed = []; gaveUp = false; }
    if (angle !== 'back') return Promise.resolve(run()).then(after);
    // 뒤 사진(4장 중 마지막) 직전: 앞 사진들에서 빠진 것을 채우고(모델이 아직 없으면 여기서만 잠깐 기다림), 뒤 사진은 모델이 온 상태에서 분석
    var pre = (missing().length || !ready()) ? (ready() ? B.fill() : waitModel().then(function () { return B.fill(); })) : Promise.resolve(0);
    return Promise.resolve(pre).then(run, run).then(after).then(function (r) { warnIfMissing(); return r; });
  };
  /* 3D를 만들기 직전에 한 번 더(한 장만 다시 분석한 경우 등) — buildNeutralHair3D(17b) 맨 바깥 단계 */
  B._build = function (build) {
    if (!B.on || !missing().length) return build();
    B.fill().then(function () { warnIfMissing(); build(); }, function () { build(); });
  };

  B._panelLines = function () {   // perfPanelLines(18) 끝
    var L = [];
    try {
      var ks = Object.keys(S.views), miss = ks.filter(function (k) { return !S.views[k]; });
      L.push(TAG + ' 모델 ' + (ready() ? '준비됨' : '없음(분석 뒤 내려놓았거나 아직 안 옴)') + ' · 모델을 기다린 횟수 ' + S.waits + '(직전 ' + S.waitedMs + 'ms · 상한 ' + B.waitMs + 'ms)' +
        (S.filled.length ? ' · 나중에 채운 사진 ' + S.filled.join(',') : '') + (S.failed.length ? ' · 채우기 실패 ' + S.failed.join(',') : '') +
        (ks.length ? ' · 사진별 사람 윤곽: ' + ks.map(function (k) { return k + (S.views[k] ? ' ✓' : ' ✗'); }).join(' ') : ' · 아직 분석 전') +
        (miss.length ? '  ⚠ 사람 윤곽이 없는 사진이 있음 — 뒤 사진을 얼굴 없이 맞추는 보정이 거친 방식으로 떨어져 뒷머리가 짧아질 수 있음(새로고침 후 다시)' : ''));
    } catch(e){FALLBACK.err('03b:1755',e)}
    return L;
  };
  console.log(TAG + ' 설치 — 분석은 바로 시작하고, 사람 윤곽이 빠진 사진만 나중에 채웁니다(모델이 없을 때만 ' + B.waitMs + 'ms까지 기다림). 끄기 BODY_SEG_WAIT.on=false');
  return B;
})();

/* ────────────────────────────────────────
   유틸: HSV hair 색상 판별 (어두운 갈색~흑색 계열)
──────────────────────────────────────── */
// hueDegrees: RGB에서 hue(0~360)만 계산하는 공용 헬퍼.
// isHairColor / isHairColorRelaxed 양쪽에서 동일하게 쓰던 공식을 하나로 통합.
function hueDegrees(r,g,b,maxC,minC){
  const hRaw=maxC>0?( maxC===r?((g-b)/(maxC-minC+0.001))%6
                    : maxC===g?((b-r)/(maxC-minC+0.001))+2
                    :           ((r-g)/(maxC-minC+0.001))+4 )*60 : 0;
  return (hRaw+360)%360;
}
/* ── 헤어 색 판정 (2026-08-02 통합) ────────────────────────────────
   isHairColor(엄격)와 isHairColorRelaxed(완화)가 HSV 계산 세 줄과 판정 규칙
   골격을 각자 복제하고 있었다. 실제로 다른 건 <b>임계값</b>과 "어두운 색은
   무조건 머리카락" 규칙의 유무뿐이라, 규칙은 한 곳에 두고 값만 표로 뺐다.
   세 규칙은 전부 OR(하나라도 걸리면 true)이라 순서를 합쳐도 결과가 같다.
     darkV   — 이보다 어두우면 무조건 머리카락(완화판은 null = 이 규칙 없음)
     gray*   — 회색·새치·백발: 저채도이면서 밝기가 이 구간
     warm*   — 채도 있는 갈색/적갈색/금발: hue가 hueLo 미만 또는 hueHi 초과 */
const HAIR_COLOR_STRICT  = { darkV:0.55, grayS:0.18, grayVMin:0.55, grayVMax:0.90, warmS:0.15, warmV:0.80, hueLo:50, hueHi:300 };
const HAIR_COLOR_RELAXED = { darkV:null, grayS:0.15, grayVMin:0.55, grayVMax:0.94, warmS:0.12, warmV:0.88, hueLo:55, hueHi:295 };
function isHairColorBy(r,g,b,P){
  const maxC=Math.max(r,g,b), minC=Math.min(r,g,b);
  const v=maxC/255;
  const s=maxC>0?(maxC-minC)/maxC:0;

  if(P.darkV !== null && v < P.darkV) return true;                    // 흑발·어두운 색
  if(s < P.grayS && v >= P.grayVMin && v < P.grayVMax) return true;   // 회색·새치·백발
  if(s > P.warmS && v < P.warmV){                                     // 갈색·적갈색·금발
    const hh=hueDegrees(r,g,b,maxC,minC);
    if(hh < P.hueLo || hh > P.hueHi) return true;
  }
  return false;
}
// 흑발·갈색·금발·회색·백발(새치) 모두 인식
function isHairColor(r,g,b){ return isHairColorBy(r,g,b,HAIR_COLOR_STRICT); }

// 귀 밴드(좌/우 각각) 픽셀 순회 — 밴드 기하(중심 ex ± bandHalfW, yTop~yBot)를
// 한 곳에서만 계산하도록 통합(2026-07-18). extractHairMask 안에서 같은 3중
// 루프 골격이 두 번(마스크 채움 / bandMask 복사) 복제돼 있던 것 — 범위 식이
// 한쪽만 바뀌면 두 단계가 서로 다른 영역을 보게 되는 구조라 하나로 모음.
// 콜백에 경계 안팎을 그대로 넘기므로(클램프 안 함) 호출부의 기존 경계 검사는
// 그대로 유지 — 동작 무변경.
function forEachEarBandPixel(earXs, bandHalfW, yTopBand, yBotBand, w, h, fn){
  for(const ex of earXs){
    const xS = Math.round(Math.max(0, ex - bandHalfW) * w);
    const xE = Math.round(Math.min(1, ex + bandHalfW) * w);
    for(let y=Math.round(yTopBand); y<Math.round(yBotBand); y++){
      for(let x=xS; x<xE; x++) fn(x, y);
    }
  }
}

// isHairColorRelaxed: isHairColor보다 완화된 기준.
// 화면 전체가 아니라 귀 주변(옆머리) 좁은 영역에서만 보조로 사용.
// 밝은 조명을 받은 잔머리(하이라이트 진 가는 머리카락)는 채도가 낮으면서도
// 밝기가 0.90 근처까지 올라가 기존 조건(v<0.90)에서 누락되는 경우가 많아
// 밝기 상한을 완화하되, 순수 배경/피부와 헷갈리지 않도록 채도 조건은 더 좁게 유지.
// 완화판: 저채도 밝은 잔머리까지 인정하고(밝기 상한 확장), 어두운 색 무조건 규칙은 없다
function isHairColorRelaxed(r,g,b){ return isHairColorBy(r,g,b,HAIR_COLOR_RELAXED); }

// hasHairTexture: 국소(5x5 기본) 밝기 분산으로 "결이 있는 재질(머리카락)" vs
// "매끈한 재질(안경테 등)"을 구분한다.
// 안경다리/렌즈테는 통짜 플라스틱·금속이라 작은 창 안에서 밝기가 거의 균일(분산 낮음).
// 반대로 실제 머리카락은 가는 결 하나하나가 서로 다른 밝기를 가져 국소 분산이 큼
// (흑발이든 백발이든 색과 무관하게 성립하는 재질 특성).
// isHairColorRelaxed는 색만 보므로, 색이 맞아도 이 텍스처 조건을 통과 못하면
// 안경/매끈한 표면으로 간주해 제외한다.
// TEXTURE_VAR_THRESHOLD는 실측 없이 잡은 초기값 — 조명이 아주 평평한 사진에서
// 진짜 머리카락까지 걸러질 위험이 있어 추후 실측 데이터로 재조정 필요.
const TEXTURE_VAR_THRESHOLD = 30; // 밝기(0~255) 분산 기준, 표준편차로는 약 5.5
function hasHairTexture(gray, w, h, x, y, radius){
  radius = radius || 2; // 기본 5x5 윈도우
  const xs=Math.max(0,x-radius), xe=Math.min(w-1,x+radius);
  const ys=Math.max(0,y-radius), ye=Math.min(h-1,y+radius);
  let sum=0, sumSq=0, count=0;
  for(let ny=ys; ny<=ye; ny++){
    const row=ny*w;
    for(let nx=xs; nx<=xe; nx++){
      const v=gray[row+nx];
      sum+=v; sumSq+=v*v; count++;
    }
  }
  if(count===0) return true; // 창을 못 만들면(경계) 보수적으로 통과시킴
  const mean = sum/count;
  const variance = sumSq/count - mean*mean;
  return variance >= TEXTURE_VAR_THRESHOLD;
}

/* ────────────────────────────────────────
   유틸: 모폴로지 연산 (마스크 품질 향상)
──────────────────────────────────────── */
// separable 모폴로지 연산 공용 헬퍼 (dilate/erode가 공유)
// 저사양 기기 성능을 위해 brute-force 대신 가로→세로 1차원 패스로 처리
// 연산량 O(w*h*r^2) → O(w*h*r) 로 대폭 감소
// dilating=true: 팽창(경계 밖은 클램프, 하나라도 켜지면 255)
// dilating=false: 침식(경계 밖은 배경으로 취급, 하나라도 꺼지면 0)
function morphSeparable(buf, w, h, radius, dilating){
  if(radius<=0) return new Uint8Array(buf);
  const tmp = new Uint8Array(w*h);
  for(let y=0;y<h;y++){
    const row=y*w;
    for(let x=0;x<w;x++){
      let v = dilating?0:255;
      if(dilating){
        const xs=Math.max(0,x-radius), xe=Math.min(w-1,x+radius);
        for(let nx=xs;nx<=xe;nx++){ if(buf[row+nx]>0){ v=255; break; } }
      } else {
        const xs=x-radius, xe=x+radius;
        for(let nx=xs;nx<=xe;nx++){ if(nx<0||nx>=w||buf[row+nx]===0){ v=0; break; } }
      }
      tmp[row+x]=v;
    }
  }
  const out = new Uint8Array(w*h);
  for(let x=0;x<w;x++){
    for(let y=0;y<h;y++){
      let v = dilating?0:255;
      if(dilating){
        const ys=Math.max(0,y-radius), ye=Math.min(h-1,y+radius);
        for(let ny=ys;ny<=ye;ny++){ if(tmp[ny*w+x]>0){ v=255; break; } }
      } else {
        const ys=y-radius, ye=y+radius;
        for(let ny=ys;ny<=ye;ny++){ if(ny<0||ny>=h||tmp[ny*w+x]===0){ v=0; break; } }
      }
      out[y*w+x]=v;
    }
  }
  return out;
}

// dilate: 마스크를 radius 픽셀만큼 팽창 (사이드 하단 경계 확장)
function dilate(buf, w, h, radius){
  return morphSeparable(buf, w, h, radius, true);
}

// erode: 마스크를 radius 픽셀만큼 침식 (노이즈 제거)
function erode(buf, w, h, radius){
  return morphSeparable(buf, w, h, radius, false);
}

// closing = dilate → erode: 구멍 채우기 (사이드 하단 단절 구간 연결)
function morphClose(buf, w, h, radius){
  return erode(dilate(buf, w, h, radius), w, h, radius);
}

// fillColumnGaps: 각 열에서 마스크 픽셀 사이 빈 구간을 채움
// (머리카락이 희박하게 감지된 열에서 위아래 사이 구멍 메우기)
function fillColumnGaps(buf, w, h, maxGap){
  const out = new Uint8Array(buf);
  for(let x=0;x<w;x++){
    let lastOn=-1;
    for(let y=0;y<h;y++){
      if(buf[y*w+x]>0){
        if(lastOn>=0 && (y-lastOn-1)<=maxGap){
          for(let fy=lastOn+1;fy<y;fy++) out[fy*w+x]=255;
        }
        lastOn=y;
      }
    }
  }
  return out;
}

// ── 하이라이트로 날아간 부분 보강: 색과 무관한 "둘러싸인 구멍" 채우기 ──
// 완전히 하얗게 날아간(RGB≈255,255,255) 픽셀은 원래 색 정보 자체가 사라져서,
// 색 기반 필터(isHairColor 등)로는 원리적으로 "머리카락이었는지 벽/옷이었는지"
// 구분이 불가능함 — 밝기 임계값을 억지로 올리면 흰 벽·흰 옷깃까지 오탐할
// 위험이 커짐(실측 확인 필요 없이 원리적으로 그럼).
// 그래서 색을 전혀 안 보고 keepLargestComponents()와 반대 방향으로 접근한다:
// 배경(0)쪽 연결요소를 찾아서, (a) 이미지 테두리와 안 이어져 있고(=진짜 배경이
// 아니라 머리카락에 둘러싸인 구멍) (b) boundBox 면적 대비 충분히 작은(=벽처럼
// 큰 영역이 아니라 국소 하이라이트로 보이는) 것만 채운다. 진짜 배경은 항상
// 이미지 테두리와 연결돼 있어 (a)에서 걸러지고, 얼굴 같은 큰 미분류 영역은
// (b) 크기 상한에서 걸러지므로 색 기반 방식과 달리 오탐 위험이 구조적으로 낮음.
// maxHoleAreaFrac은 실측 없이 잡은 초기값 — 하이라이트 패치가 이보다 크면
// 여전히 안 채워질 수 있음, 실사진으로 재조정 필요.
/* ── 8방향 연결요소 라벨링 (2026-08-02 통합) ────────────────────────
   fillEnclosedHighlightHoles(배경 0 픽셀을 묶음)와 keepLargestComponents(마스크
   픽셀을 묶음)가 이 스택 기반 순회를 <b>글자 그대로</b> 복제하고 있었다. 다른 건
   "어느 픽셀을 고르나"와 "테두리 접촉을 기록하나" 둘뿐이었는데, 후자는 기록해도
   쓰지 않으면 그만이라 항상 기록한다.
   고를 픽셀은 sel(0/1) 배열로 미리 한 번 훑어서 정한다 — 안쪽 루프에서 조건을
   함수로 부르면 픽셀당 8번씩 호출돼 느려진다(마스크는 100만 픽셀 단위다).
   반환: labels(-1=비대상) / areas[label] / touchesBorder[label]. */
function labelComponents8(buf, w, h, wantPositive){
  const n = w*h;
  const sel = new Uint8Array(n);
  for(let i=0;i<n;i++) sel[i] = (wantPositive ? buf[i]>0 : buf[i]===0) ? 1 : 0;
  const labels = new Int32Array(n).fill(-1);
  const areas = [];
  const touchesBorder = [];
  const stack = new Int32Array(n);
  let nextLabel = 0;
  for(let start=0; start<n; start++){
    if(!sel[start] || labels[start]>=0) continue;
    let sp=0; stack[sp++]=start; labels[start]=nextLabel;
    let area=0, border=false;
    while(sp>0){
      const p = stack[--sp];
      area++;
      const px = p % w, py = (p - px) / w;
      if(px===0 || px===w-1 || py===0 || py===h-1) border = true;
      for(let dy=-1; dy<=1; dy++){
        for(let dx=-1; dx<=1; dx++){
          if(dx===0 && dy===0) continue;
          const nx=px+dx, ny=py+dy;
          if(nx<0||nx>=w||ny<0||ny>=h) continue;
          const np = ny*w+nx;
          if(sel[np] && labels[np]<0){ labels[np]=nextLabel; stack[sp++]=np; }
        }
      }
    }
    areas.push(area); touchesBorder.push(border);
    nextLabel++;
  }
  return { labels, areas, touchesBorder };
}

function fillEnclosedHighlightHoles(buf, w, h, boundBox, maxHoleAreaFrac){
  const n = w*h;
  const { labels, areas, touchesBorder } = labelComponents8(buf, w, h, false); // 배경(0) 픽셀만 대상
  const boundArea = Math.max(1, (boundBox.xE-boundBox.xS) * (boundBox.yE-boundBox.yS));
  const maxHoleArea = boundArea * maxHoleAreaFrac;
  const out = new Uint8Array(buf);
  for(let i=0;i<n;i++){
    if(buf[i]>0) continue;
    const lbl = labels[i];
    if(lbl<0) continue;
    const px = i % w, py = (i - px) / w;
    if(px<boundBox.xS || px>=boundBox.xE || py<boundBox.yS || py>=boundBox.yE) continue; // boundBox 밖은 안전하게 스킵
    if(!touchesBorder[lbl] && areas[lbl] <= maxHoleArea) out[i] = 255;
  }
  return out;
}

// keepLargestComponents: 마스크를 8방향 연결 요소로 분리하고, 가장 큰 덩어리(주로
// "실제 머리") 대비 일정 비율보다 작은 고립된 섬은 지워버린다.
// 배경/옷깃/안경테 등을 얇게 오탐한 작은 덩어리가 본체 머리카락과 이어지지 않은 채
// 따로 떠 있는 경우, scalpY는 "마스크만 있으면 유효 컬럼"으로 인정하기 때문에
// 그 위에도 정상적으로 가닥이 심어져 "머리에서 떨어진 덩어리"로 보이는 문제가 있었음.
// minRatio: 최대 덩어리 면적 대비 이 비율보다 작은 컴포넌트는 제거 (기본 3%)
/* 큰 덩어리만 남기기 — (옛 64) 남긴 영역을 이 손님 머리색·결 무늬로 다시 찾아 넓힘(04 SEG_ORIENT) */
function keepLargestComponents(buf, w, h, minRatio){
  const R = keepLargestComponentsCore(buf, w, h, minRatio);
  return (typeof SEG_ORIENT !== 'undefined') ? SEG_ORIENT._regrowMask(R, w, h, minRatio) : R;
}
function keepLargestComponentsCore(buf, w, h, minRatio){
  const n = w*h;
  const { labels, areas } = labelComponents8(buf, w, h, true); // 마스크(>0) 픽셀만 대상
  if(areas.length <= 1) return buf; // 덩어리가 하나뿐이면(또는 없으면) 그대로
  const maxArea = Math.max(...areas);
  const threshold = maxArea * minRatio;
  const out = new Uint8Array(n);
  for(let i=0;i<n;i++){
    const lbl = labels[i];
    if(lbl>=0 && areas[lbl] >= threshold) out[i] = buf[i];
  }
  return out;
}

