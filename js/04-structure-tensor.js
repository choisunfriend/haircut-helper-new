/* ══════════════════════════════════════════════════════════
   04-structure-tensor.js — 구조텐서 결방향 인식 · 결 극성
   원본 index.html 7833~8139행. 클래식 스크립트이므로 로드 순서가 곧
   실행 순서다 — index.html의 <script src> 순서를 바꾸지 말 것.
   ══════════════════════════════════════════════════════════ */
/* ════════════════════════════════════════
   STRUCTURE TENSOR: 머리카락 결방향 인식
   ────────────────────────────────────────
   원리: 각 픽셀에서 Sobel 그래디언트(Ix, Iy)를 구하고,
   구조텐서 J = [[Ix², IxIy], [IxIy, Iy²]] 를 박스블러로 평균낸 뒤
   고유벡터 분석으로 "결 방향"(가장 변화가 적은 방향)을 추출한다.
   머리카락은 가는 선이 한 방향으로 나란히 흐르는 텍스처라
   그래디언트가 결방향에 수직으로 강하게 나타나므로,
   그 그래디언트의 수직 방향 = 머리카락이 흐르는 방향이 된다.
════════════════════════════════════════ */

// 그레이스케일 변환 (luma)
function toGrayscale(pixels, w, h){
  const gray = new Float32Array(w*h);
  for(let i=0;i<w*h;i++){
    const pi=i*4;
    gray[i] = 0.299*pixels[pi] + 0.587*pixels[pi+1] + 0.114*pixels[pi+2];
  }
  if(typeof SEG_ORIENT !== 'undefined') SEG_ORIENT._noteGray(pixels, w, h, gray);   // (옛 64) 영역 다시 찾기가 쓸 사진 기억
  return gray;
}

// Sobel 그래디언트 (가로 Ix, 세로 Iy)
function sobelGradients(gray, w, h){
  const Ix = new Float32Array(w*h);
  const Iy = new Float32Array(w*h);
  for(let y=1;y<h-1;y++){
    for(let x=1;x<w-1;x++){
      const i = y*w+x;
      // Sobel X 커널
      const gx =
        -1*gray[(y-1)*w+(x-1)] + 1*gray[(y-1)*w+(x+1)] +
        -2*gray[y*w+(x-1)]     + 2*gray[y*w+(x+1)] +
        -1*gray[(y+1)*w+(x-1)] + 1*gray[(y+1)*w+(x+1)];
      // Sobel Y 커널
      const gy =
        -1*gray[(y-1)*w+(x-1)] - 2*gray[(y-1)*w+x] - 1*gray[(y-1)*w+(x+1)] +
         1*gray[(y+1)*w+(x-1)] + 2*gray[(y+1)*w+x] + 1*gray[(y+1)*w+(x+1)];
      Ix[i]=gx; Iy[i]=gy;
    }
  }
  return {Ix, Iy};
}

// 박스 블러 (구조텐서 성분 평균화용, separable)
function boxBlur(buf, w, h, radius){
  if(radius<=0) return new Float32Array(buf);
  const tmp = new Float32Array(w*h);
  const out = new Float32Array(w*h);
  const norm = 1/(radius*2+1);
  // 가로
  for(let y=0;y<h;y++){
    const row=y*w;
    let sum=0;
    for(let x=-radius;x<=radius;x++){ sum += buf[row + Math.min(w-1,Math.max(0,x))]; }
    for(let x=0;x<w;x++){
      tmp[row+x] = sum*norm;
      const xOut = x-radius, xIn = x+radius+1;
      sum += buf[row + Math.min(w-1,Math.max(0,xIn))] - buf[row + Math.min(w-1,Math.max(0,xOut))];
    }
  }
  // 세로
  for(let x=0;x<w;x++){
    let sum=0;
    for(let y=-radius;y<=radius;y++){ sum += tmp[Math.min(h-1,Math.max(0,y))*w+x]; }
    for(let y=0;y<h;y++){
      out[y*w+x] = sum*norm;
      const yOut=y-radius, yIn=y+radius+1;
      sum += tmp[Math.min(h-1,Math.max(0,yIn))*w+x] - tmp[Math.min(h-1,Math.max(0,yOut))*w+x];
    }
  }
  return out;
}

/**
 * computeHairOrientationField
 * 머리카락 마스크 영역에서 결방향 필드를 계산한다.
 * @param pixels  원본 이미지 RGBA Uint8ClampedArray (w*h*4)
 * @param maskBuf 머리카락 마스크 (0 또는 255, w*h)
 * @param w,h     이미지 크기
 * @returns {angle: Float32Array, coherence: Float32Array}
 *   angle[i]: 해당 픽셀에서 머리카락이 흐르는 방향 (라디안, -PI/2~PI/2 범위, 0=수직 아래방향 기준)
 *   coherence[i]: 0~1, 방향성이 얼마나 뚜렷한지 (1=결이 또렷, 0=무방향/노이즈)
 */
/* ══════════════════════════════════════════════════════════════════
   결에 <b>극성</b>을 준다 — 뿌리에서 끝으로 (2026-08-01)
   ─────────────────────────────────────────────────────────────────
   사용자: "결방향을 더 강화하고, 뿌리와 끝점 체크를 더 잘하는 방식으로는 안 되나?
   클립을 걸어도 결방향이 (실제와는 다르게) 마스크 안쪽을 향하게 되면, 조정할 때
   또 이상하게 조정이 된단 말야."

   정확한 지적이다. 지금 파이프라인 어디에도 "머리카락은 뿌리에서 끝으로 흐른다"는
   정보가 <b>없다</b>:
     · computeHairOrientationField는 structure tensor라 결과가 [-π/2, π/2] —
       <b>선분의 방위</b>이지 방향이 아니다. angle과 angle+π가 같은 값이다.
     · traceStrandPath는 그 모호성을 "직전 진행 방향과 가까운 쪽"으로 푼다.
       즉 <b>이미 가던 쪽</b>을 고른다. 시작값은 baseDir=π/2(그냥 아래)로 박혀 있다.
     · alignStrandPtsToField3D도 `if(f·d < 0) f = -f` — 역시 <b>가던 쪽</b>에 맞춘다.
   그래서 한번 안쪽으로 틀어진 가닥은 필드가 <b>교정해 주는 게 아니라 굳혀 준다</b>.
   클립은 그렇게 잘못 뻗은 결과를 잘라낼 뿐이라, 자르고 나서 조정하면 또 이상해진다.

   ── 극성을 어디서 얻는가 ────────────────────────────────────────────
   지어내지 않고 <b>마스크 기하</b>에서 잰다. 두피 쪽 경계(위쪽 이웃이 마스크가
   아닌 마스크 픽셀 = 모발이 시작하는 선)에서 거리장을 굽고, 그 <b>기울기</b>를
   쓴다. 거리는 뿌리에서 멀어질수록 커지므로 기울기는 언제나 <b>뿌리 반대쪽</b>,
   즉 모발 끝 쪽을 가리킨다. 옆머리처럼 가로로 흐르는 결에서도 맞는다(거리는
   아래로만이 아니라 결을 따라 늘어난다).

   기울기 크기가 곧 확신도다. 능선(거리장 마루 = 두 방향에서 같은 거리)에서는
   기울기가 0에 가까워지는데, 거기는 <b>실제로</b> 극성이 애매한 자리다.
   그런 곳에서는 예전 규칙(연속성)으로 돌아간다 — 모르는 것을 지어내지 않는다.

   ※ "그냥 아래(+y)를 기준으로 쓰면 되지 않나"를 먼저 생각했는데 틀렸다. 정수리
     결은 화면에서 거의 수평이라 아래와의 내적이 0 근처 — 부호가 노이즈로 정해진다.
     거리장 기울기는 그 자리에서도 바깥을 정확히 가리킨다.
══════════════════════════════════════════════════════════════════ */
const HAIR_FLOW = {
  on: true,            // false면 예전 동작(연속성으로만 극성 결정) — A/B용
  /* ── 2D 추적에는 안 건다 (2026-08-01, 사용자 확인) ────────────────────
     사용자: "3D가 그렇다는 거야? 원본결은 거의 맞아."
     맞다. 실기기 로그도 그렇게 말한다 — front 실루엣 IoU 0.968 · 실채움 98.9%
     · 결 일치 16.7°. 2D 추적(traceStrandPath)은 잘 돌고 있다.
     그러면 거기 손대는 건 <b>고칠 게 없는 곳을 흔드는 것</b>이다. 흐름장은
     3D 필드에 극성을 싣는 용도로만 쓰고, 2D 부호 규칙은 예전 그대로 둔다.
     (아래 코드는 남겨 둔다 — 2D가 틀어질 때 켜서 확인할 수 있게. 기본 꺼짐.) */
  applyTo2D: false,
  chamferPasses: 4,     // 전/후방 체임퍼 반복 — 오목한 실루엣에서 거리가 돌아 들어가게 · (2026-11-02) 2 → 4: 씨앗이 위 테두리로만 줄어 옆·아래로 돌아 들어가야 하는 자리가 늘어서
  seedBand: 0.35,      // (2026-11-02) 흐름 씨앗 = 머리 맨 위 테두리 중 머리 높이 위쪽 이 비율 안만 — buildRootFlowField 설명
  smoothR: 2,          // 기울기 내기 전 거리장 평활 반경(체임퍼 계단 노이즈 제거)
  minConf: 0.30,       // 기울기 크기가 이 미만이면 극성 미확정 → 예전 규칙으로
  /* 흐름이 <b>결 축과 거의 수직</b>이면 내적이 0 근처라 부호가 노이즈로 정해진다.
     (Node 하네스에서 잡았다: 가로로 흐르는 구간의 위쪽 경계도 씨앗이 되어 흐름이
     아래를 가리키는데, 결은 가로다 → 내적 0. 그대로 뒀으면 극성이 동전 던지기가
     되어 지금보다 나빠질 뻔했다.) 흐름이 결에 대해 의견을 가질 때만 쓴다. */
  minAlign: 0.35,      // |흐름·결| 이 미만이면 미확정(약 ±70° 밖) → 예전 규칙으로
  min3DPol: 0.35,      // 3D 셀 극성 일관도가 이 이상이면 필드 극성을 신뢰
  maxTurnAlign: 0.25,  // 필드 극성이 진행 방향과 90° 넘게 어긋날 때 한 스텝 정렬 상한
                       // (그대로 0.85를 먹이면 가닥이 제자리에서 접혀 핀이 생긴다)
  maxTurn2D: 0.25,     // 위와 같은 뜻의 2D판 — 스텝당 최대 45°까지만 되돌린다
};

/* 이 흐름이 이 결의 <b>부호를 정할 수 있는가</b>.
     +1 = angle 그대로  ·  -1 = angle+π  ·  0 = 모름(예전 규칙으로)
   부호를 정하는 유일한 출구라, 2D 추적과 3D 필드 적재가 같은 함수를 쓴다. */
function flowPolarityFor(angle, s){
  if(!HAIR_FLOW.on || !s || !(s.fc >= HAIR_FLOW.minConf)) return 0;
  const d = Math.cos(angle)*(s.fx||0) + Math.sin(angle)*(s.fy||0);
  if(Math.abs(d) < HAIR_FLOW.minAlign) return 0;
  return d < 0 ? -1 : 1;
}

/* 뿌리 거리장 → 단위 흐름 벡터(fx,fy) + 확신도(fc). 마스크만 보는 순수 계산. */
function buildRootFlowField(maskBuf, w, h){
  const N = w*h, INF = 1e9;
  const d = new Float32Array(N);
  /* (2026-11-02) 씨앗 = 머리 맨 위 테두리(세로줄마다 가장 위 머리 픽셀) 중 머리 높이 위쪽 seedBand 안만.
     예전: 위 칸이 머리 아닌 머리 픽셀 전부 → 아래로 넓어지는 머리 옆 가장자리·귀/얼굴 홈 아랫변도 씨앗이 되어
     흐름이 위·안쪽을 가리킴(실사: 뿌리 자리 20~47%가 '위' · 확신도 1.0). 사진 가닥 첫 걸음이 이걸로 정해져 뒷머리가 위로 자람.
     예전대로: HAIR_FLOW.seedBand=0 */
  const band = HAIR_FLOW.seedBand > 0 ? HAIR_FLOW.seedBand : 0;
  let yTopM = h, yBotM = -1;
  if(band){ for(let i=0;i<N;i++) if(maskBuf[i] > 128){ const yy = (i / w) | 0; if(yy < yTopM) yTopM = yy; if(yy > yBotM) yBotM = yy; } }
  const yLim = band ? yTopM + band * Math.max(1, yBotM - yTopM) : h;
  for(let y=0; y<h; y++) for(let x=0; x<w; x++){
    const i = y*w + x;
    if(maskBuf[i] <= 128){ d[i] = INF; continue; }
    d[i] = (y === 0 || maskBuf[i-w] <= 128) ? 0 : INF;   // 두피 쪽 경계 = 씨앗
  }
  if(band) for(let x=0; x<w; x++){ let first = true; for(let y=0; y<h; y++){ const i = y*w + x; if(maskBuf[i] <= 128) continue; if(d[i] === 0 && !(first && y <= yLim)) d[i] = INF; first = false; } }
  const A = 1, B = Math.SQRT2;
  for(let pass=0; pass<HAIR_FLOW.chamferPasses; pass++){
    for(let y=1; y<h; y++) for(let x=1; x<w-1; x++){
      const i = y*w + x; if(maskBuf[i] <= 128) continue;
      let v = d[i];
      if(d[i-1]   + A < v) v = d[i-1]   + A;
      if(d[i-w]   + A < v) v = d[i-w]   + A;
      if(d[i-w-1] + B < v) v = d[i-w-1] + B;
      if(d[i-w+1] + B < v) v = d[i-w+1] + B;
      d[i] = v;
    }
    for(let y=h-2; y>=0; y--) for(let x=w-2; x>=1; x--){
      const i = y*w + x; if(maskBuf[i] <= 128) continue;
      let v = d[i];
      if(d[i+1]   + A < v) v = d[i+1]   + A;
      if(d[i+w]   + A < v) v = d[i+w]   + A;
      if(d[i+w+1] + B < v) v = d[i+w+1] + B;
      if(d[i+w-1] + B < v) v = d[i+w-1] + B;
      d[i] = v;
    }
  }
  // 씨앗과 안 이어진 덩어리(고립 마스크)는 거리가 무한 — 0으로 눕혀 기울기 0이 되게
  for(let i=0;i<N;i++) if(d[i] >= INF) d[i] = 0;
  const ds = boxBlur(d, w, h, HAIR_FLOW.smoothR);
  const fx = new Float32Array(N), fy = new Float32Array(N), fc = new Float32Array(N);
  let conf = 0, inMask = 0;
  for(let y=1; y<h-1; y++) for(let x=1; x<w-1; x++){
    const i = y*w + x; if(maskBuf[i] <= 128) continue;
    inMask++;
    const gx = (ds[i+1] - ds[i-1]) * 0.5, gy = (ds[i+w] - ds[i-w]) * 0.5;
    const g = Math.hypot(gx, gy);
    if(!(g > 1e-6)) continue;
    fx[i] = gx/g; fy[i] = gy/g; fc[i] = Math.min(1, g);
    if(fc[i] >= HAIR_FLOW.minConf) conf++;
  }
  return { fx, fy, fc, inMask, conf };
}

/* (2026-10-25e) 결은 세그멘테이션 머리 영역 안 픽셀로만 계산 — 사용자: "세그멘테이션 바깥영역은 결읽기에 포함시키지마"
   원인: 밝기 기울기를 사진 전체에서 구하고 머리 영역은 "어느 칸 값을 쓸지"만 골랐음 → 경계 가까운 칸의 창(Sobel 3×3 + 평균 반경 3 ·
   σ2/σ4 · 방향필터)에 머리 밖 옷·피부·배경이 섞임(디버그 1110·1038·1107: 밑단 경계 4~8px 안 칸의 56~94%가 가로).
   지금: ① 기울기는 3×3이 모두 머리 안일 때만 · ② 평균은 기울기가 있는 칸만 더해 그 수로 나눔 · ③ 방향필터는 머리 밖 칸을 빼고
   남은 칸으로 반응(평균을 빼서 밝기만 다른 자리에 반응 안 함) · 남은 칸이 절반 미만이면 못 읽음 · ④ mix 후보(34)도 같은 방식.
   (2026-10-25d의 "머리 밖을 머리 평균색으로 채우기"는 뺌 — 바깥을 여전히 계산에 넣는 방식이라서)
   ⚠ 사진이 작아 머리 끝이 흐리게 번진 띠가 세그멘테이션 안에 들어온 경우(직모 테스트 사진)는 그 띠가 머리 안이라 그대로 읽힘 — 세그 확신도 기록(03b SEG_CONF)으로 따로 봄.
   끄기 HAIR_READ_MASK.on=false(예전처럼 사진 전체로) */
var HAIR_READ_MASK = Object.assign({ on: true, minFrac: 0.5 }, (typeof window !== 'undefined' && window.HAIR_READ_MASK) || {});
/* 머리 칸 수 상자합(반경 r) — 정수 누적표 */
function maskBoxCount(maskBuf, w, h, r){
  const W1 = w + 1, I = new Int32Array(W1 * (h + 1));
  for(let y=0;y<h;y++){ let row = 0; for(let x=0;x<w;x++){ row += maskBuf[y*w+x] ? 1 : 0; I[(y+1)*W1 + x+1] = I[y*W1 + x+1] + row; } }
  const out = new Int32Array(w*h);
  for(let y=0;y<h;y++){ const y0 = Math.max(0, y-r), y1 = Math.min(h-1, y+r);
    for(let x=0;x<w;x++){ const x0 = Math.max(0, x-r), x1 = Math.min(w-1, x+r);
      out[y*w+x] = I[(y1+1)*W1 + x1+1] - I[y0*W1 + x1+1] - I[(y1+1)*W1 + x0] + I[y0*W1 + x0]; } }
  return out;
}
/* (2026-10-28) 결 읽기 안쪽 단계 시간 — 03b ANALYSIS_TIME._cur 사진에 적음(진단 "결 읽기 안쪽" 줄) */
function _orientMark(key, ms){ try{ if(typeof ANALYSIS_TIME !== 'undefined' && ANALYSIS_TIME._cur) ANALYSIS_TIME.mark(ANALYSIS_TIME._cur, key, ms); }catch(e){FALLBACK.err('04:233',e)} }
function computeHairOrientationField(pixels, maskBuf, w, h){
  const _tST = performance.now();
  toGrayscale(pixels, w, h);   // (옛 64) 영역 다시 찾기가 원래 사진을 기억하게
  const gray = new Float32Array(w*h);
  for(let i=0;i<w*h;i++){ const pi=i*4; gray[i] = 0.299*pixels[pi] + 0.587*pixels[pi+1] + 0.114*pixels[pi+2]; }
  const {Ix, Iy} = sobelGradients(gray, w, h);
  const masked = !!(HAIR_READ_MASK.on && maskBuf);
  let valid = null;
  if(masked){                                   // ① 3×3이 모두 머리 안인 칸만 기울기
    const c9 = maskBoxCount(maskBuf, w, h, 1); valid = new Float32Array(w*h);
    for(let i=0;i<w*h;i++){ if(c9[i] === 9 && maskBuf[i]) valid[i] = 1; else { Ix[i] = 0; Iy[i] = 0; } }
  }

  // 구조텐서 성분: Jxx=Ix², Jyy=Iy², Jxy=IxIy
  const n = w*h;
  const Jxx = new Float32Array(n);
  const Jyy = new Float32Array(n);
  const Jxy = new Float32Array(n);
  for(let i=0;i<n;i++){
    Jxx[i] = Ix[i]*Ix[i];
    Jyy[i] = Iy[i]*Iy[i];
    Jxy[i] = Ix[i]*Iy[i];
  }

  // 박스블러로 국소 평균 (윈도우 반경 3 ≈ 머리카락 다발 굵기 정도)
  const blurR = 3;
  const JxxB = boxBlur(Jxx, w, h, blurR);
  const JyyB = boxBlur(Jyy, w, h, blurR);
  const JxyB = boxBlur(Jxy, w, h, blurR);
  if(masked){                                   // ② 기울기가 있는 칸 수로 나눔(평균 = 머리 안 칸들만의 평균)
    const nB = boxBlur(valid, w, h, blurR);
    for(let i=0;i<w*h;i++){ const d = nB[i]; if(d > 1e-6){ JxxB[i] /= d; JyyB[i] /= d; JxyB[i] /= d; } else { JxxB[i] = 0; JyyB[i] = 0; JxyB[i] = 0; } }
    HAIR_READ_MASK.last = { w: w, h: h, at: Date.now() };
  }

  const angle = new Float32Array(n);
  const coherence = new Float32Array(n);

  for(let i=0;i<n;i++){
    if(maskBuf[i]===0) continue; // 머리카락 영역만 계산
    const jxx=JxxB[i], jyy=JyyB[i], jxy=JxyB[i];

    // 구조텐서의 고유값으로 coherence 계산
    const trace = jxx+jyy;
    const diff  = jxx-jyy;
    const disc  = Math.sqrt(diff*diff + 4*jxy*jxy);
    const lambda1 = (trace+disc)/2; // 큰 고유값 (그래디언트가 가장 강한 방향)
    const lambda2 = (trace-disc)/2; // 작은 고유값 (결방향, 변화가 가장 적은 방향)

    coherence[i] = (lambda1+lambda2) > 1e-6 ? (lambda1-lambda2)/(lambda1+lambda2) : 0;

    // 그래디언트가 가장 강한 방향(고유벡터, 결에 수직)을 구한 뒤 90도 회전 → 결방향
    // 2*theta = atan2(2*Jxy, Jxx-Jyy)  (구조텐서 표준 공식)
    const gradDir = 0.5 * Math.atan2(2*jxy, diff);
    let hairDir = gradDir + Math.PI/2; // 결방향 = 그래디언트 방향 + 90도

    // -PI/2 ~ PI/2 범위로 정규화 (선분이라 180도 주기성을 가짐)
    while(hairDir > Math.PI/2)  hairDir -= Math.PI;
    while(hairDir < -Math.PI/2) hairDir += Math.PI;

    angle[i] = hairDir;
  }

  // (옛 66 2026-10-11b) 방향을 가는 선 필터(가버 묶음)로 다시 읽음 — 아래 GABOR_ORIENT
  const f = {angle, coherence};
  _orientMark('o_st', performance.now() - _tST);
  GABOR_ORIENT.refine(f, pixels, maskBuf, w, h);
  // (옛 42) 컬 곡률·진폭·타래 조각·나선을 재 둠 — measureViewHairIdentity(03a)가 붙임
  // (2026-11-03) 원본 해상도로 읽는 중(GRAIN_HIRES)이면 컬 재기는 분석 크기로 돌려놓은 뒤 03b가 부름
  if(!(typeof GRAIN_HIRES !== 'undefined' && GRAIN_HIRES._inHi)){ const _tC = performance.now(); if(typeof REGROW !== 'undefined') REGROW._afterOrientField(f, pixels, maskBuf, w, h); _orientMark('o_curl', performance.now() - _tC); }
  return f;
}
/* GABOR_ORIENT (옛 66-gabor-orient.js) — 결 읽기를 방향 필터(가버 묶음)로 (2026-10-11b)
 * 사용자: "어차피 차이가 없으면 방향필터로 가두면 실사사진갔을 때 효과를 볼거잖아?"
 * 지금(04번): 구조 텐서 — 주변 7×7 밝기 기울기를 평균 내서 방향을 구함. 직모엔 맞지만 가는 가닥·곱슬에선 여러 방향이 섞여 흐려짐.
 * 바꾼 것: 머리카락 한 올 굵기에 맞춘 "가는 선 필터"를 n방향(기본 16)으로 돌려 대 보고, 가장 크게 반응한 방향을 그 자리의 결로.
 *   그 뒤 믿을 만한(반응이 뚜렷한) 자리의 결로 둘레를 한 번 다듬음(이중각 평균). 머리 영역(mask) 픽셀만 계산.
 *   생성 사진(머리 영역 400px 남짓)에서는 지금 방식과 방향 차이 중앙값 4~6°(같은 결과) — 실사 고해상도에서 한 올 단위 결이 잡히는 쪽.
 *   coherence(결의 또렷함)는 뒤쪽 문턱값들이 지금 방식에 맞춰져 있어 04번 값을 그대로 씀. 방향(angle)만 바꿈.
 * (2026-10-12c) 시간 줄이기 — 사용자: "끝까지 건너뛰지 않고 가는 게 낫겠다. 그 횟수를 줄여서 시간을 줄이자."
 *   픽셀은 전부 계산(stride 1) · 방향 16 → 12(가장 센 방향과 양옆 반응으로 사이 각을 어림 interp) · 필터 칸 중 0에 가까운 칸(최대의 2% 미만)은 빼고 곱함(prune).
 *   합성 무늬(직모·웨이브·곱슬)에서 약 1.9배 빠르고 결 방향 차이 중앙 0.6~1.1° · 컬·웨이브 측정값(직선 판정·기울기·파장·진폭)은 거의 같음. 8방향 이하는 웨이브 기울기가 57° → 67°로 달라져 안 씀.
 *   예전대로: GABOR_ORIENT.n=16; .interp=false; .prune=0
 * 이 파일은 42번보다 먼저 올려야 함(42번이 이 함수를 감싸서 컬을 잼). 끄기 GABOR_ORIENT.on=false
 * 자리: 04 computeHairOrientationField 끝에서 GABOR_ORIENT.refine(f, …) · 03a measureViewHairIdentity 결과에 waveShape(GABOR_ORIENT.last.shape)
 */
var GABOR_ORIENT = (function () {
  var W = window, TAG = '[결 방향 필터]';
  var GO = Object.assign({ on: true, replace: true, stride: 1, prune: 0.02, interp: true, n: 12, lambda: 4, refine: true, smooth: false, engine: 'steer', steerScales: [1.2, 2.4, 3.6], steerMix: 'region', regSig: 12, steerInt: 2, steerPickK: 1.25, flowPre: false, flowSig: 6, flowLo: 0.4, flowHi: 0.7, flowLen: 6, autoSmooth: true, autoCohMin: 0.8, autoR: 3, smoothCurvMax: 1.8, lamAuto: true, lamBig: 8, lamPatch: 24, lamPatches: 16, lamHeadCm: 18, lamLowResMm: 2.5, lamCohGain: 0.05, lamCurvKeep: 0.5, stats: { calls: 0, ms: 0, px: 0, dMed: null },
    texRel: 1.0, refineSig: 6, refineSigL: 16, fillMin: 0.35,          // (2026-11-02) 실사 결 다듬기 — 아래 refine 블록 설명
    pathSmooth: 6, straightSteep: 0.045 }, W.GABOR_ORIENT || {});      // (2026-11-02) 선 모양: 경로 평활(걸음) · 곧은 선 = 진폭÷파장 < straightSteep — shapeOf 설명
  var KC = {};
  function kernels(lam, n) {
    var key = lam + '|' + n; if (KC[key]) return KC[key];
    var sig = lam * 0.5, r = Math.max(2, Math.ceil(3 * sig)), sz = 2 * r + 1, gam = 0.5, out = [], k, x, y;
    for (k = 0; k < n; k++) {
      var t = k * Math.PI / n, ct = Math.cos(t), st = Math.sin(t), K = new Float32Array(sz * sz), sum = 0, i = 0;
      for (y = -r; y <= r; y++) for (x = -r; x <= r; x++) {
        var xr = x * ct + y * st, yr = -x * st + y * ct;
        var v = Math.exp(-(xr * xr + gam * gam * yr * yr) / (2 * sig * sig)) * Math.cos(2 * Math.PI * xr / lam);
        K[i++] = v; sum += v;
      }
      var mean = sum / (sz * sz); for (i = 0; i < K.length; i++) K[i] -= mean;
      out.push(K);
    }
    return (KC[key] = { K: out, r: r, sz: sz });
  }
  function sparse(KK, Wd) {                                               // (2026-10-12c) 필터 칸 중 값이 거의 0인 칸(가장 큰 값의 prune 미만)을 빼 둠 — 모든 픽셀을 계산하되 곱셈 수를 줄임
    if (!(GO.prune > 0)) return null;
    var key = 'sp' + GO.prune + '|' + Wd; if (KK[key]) return KK[key];
    var out = [], r = KK.r, sz = KK.sz, k, x, y;
    for (k = 0; k < KK.K.length; k++) {
      var K = KK.K[k], mx = 0, i, o = [], w = [], drop = 0;
      for (i = 0; i < K.length; i++) if (Math.abs(K[i]) > mx) mx = Math.abs(K[i]);
      for (y = -r, i = 0; y <= r; y++) for (x = -r; x <= r; x++, i++) { if (Math.abs(K[i]) >= GO.prune * mx) { o.push(y * Wd + x); w.push(K[i]); } else drop += K[i]; }
      var fix = drop / w.length; for (i = 0; i < w.length; i++) w[i] += fix;      // 뺀 칸의 합을 남은 칸에 고르게(합 0 유지 — 밝기만 다른 자리에 반응하지 않게)
      out.push({ o: Int32Array.from(o), w: Float32Array.from(w) });
    }
    KK.taps = out[0].o.length;
    return (KK[key] = out);
  }
  /* (2026-11-07 dnz) 결 읽기 전 잡음 제거(양방향 필터) — 사용자: "노이즈 제거를 통해서 잡음을 좀 없애고 간격을 줄이면 되지 않겠나"
     결 방향을 다듬는 게 아니라 <b>사진 밝기</b>의 잔 잡음(센서 알갱이·JPEG 블록)만 지움: 가까운(공간 σs px) + 밝기가 비슷한(밝기 σr) 픽셀끼리만 섞음 →
     머리카락과 틈 사이처럼 밝기 차가 큰 경계는 그대로. 반경은 가버 파장(4px)보다 작게. 머리 영역 상자(+필터 반경)만 계산.
     끄기 GRAIN_DENOISE.on=false · 세기 GRAIN_DENOISE.sigS(px) · .sigR(밝기 0~1) · .rad(px) */
  var DN = (W.GRAIN_DENOISE = Object.assign({ on: true, rad: 2, sigS: 1.2, sigR: 0.08, stats: { calls: 0, ms: 0, px: 0 } }, W.GRAIN_DENOISE || {}));
  function denoise(g, mask, Wd, Hd, pad) {
    if (!DN.on || !(DN.rad >= 1)) return g;
    var t0 = performance.now(), x0 = Wd, y0 = Hd, x1 = -1, y1 = -1, x, y, i;
    for (y = 0; y < Hd; y++) for (x = 0, i = y * Wd; x < Wd; x++, i++) if (mask[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return g;
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(Wd - 1, x1 + pad); y1 = Math.min(Hd - 1, y1 + pad);
    var R = DN.rad | 0, ws = [], ox = [], oy = [], a, b, k, inv2r = 1 / (2 * DN.sigR * DN.sigR);
    for (b = -R; b <= R; b++) for (a = -R; a <= R; a++) { var d2 = a * a + b * b; if (d2 > R * R + R) continue; ws.push(Math.exp(-d2 / (2 * DN.sigS * DN.sigS))); ox.push(a); oy.push(b); }
    var out = new Float32Array(g), nk = ws.length, n = 0;
    for (y = y0; y <= y1; y++) for (x = x0; x <= x1; x++) {
      var c = g[y * Wd + x], sw = 0, sv = 0;
      for (k = 0; k < nk; k++) {
        var xx = x + ox[k], yy = y + oy[k]; if (xx < 0 || yy < 0 || xx >= Wd || yy >= Hd) continue;
        var v = g[yy * Wd + xx], dv = v - c, w = ws[k] * Math.exp(-dv * dv * inv2r); sw += w; sv += w * v;
      }
      out[y * Wd + x] = sw > 0 ? sv / sw : c; n++;
    }
    DN.stats.calls++; DN.stats.ms = Math.round(performance.now() - t0); DN.stats.px = n;
    return out;
  }
  function gray(px, n) { var g = new Float32Array(n), i, j; for (i = 0, j = 0; i < n; i++, j += 4) g[i] = (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255; return g; }
  function blur(a, Wd, Hd, sig) {                                          // 가우시안(분리) — 다듬기용
    var r = Math.max(1, Math.ceil(2.5 * sig)), k = new Float32Array(2 * r + 1), s = 0, i, x, y;
    for (i = -r; i <= r; i++) { k[i + r] = Math.exp(-i * i / (2 * sig * sig)); s += k[i + r]; } for (i = 0; i < k.length; i++) k[i] /= s;
    var t = new Float32Array(Wd * Hd), o = new Float32Array(Wd * Hd);
    for (y = 0; y < Hd; y++) for (x = 0; x < Wd; x++) { var v = 0; for (i = -r; i <= r; i++) { var xx = x + i; if (xx < 0) xx = 0; else if (xx >= Wd) xx = Wd - 1; v += k[i + r] * a[y * Wd + xx]; } t[y * Wd + x] = v; }
    for (y = 0; y < Hd; y++) for (x = 0; x < Wd; x++) { var v2 = 0; for (i = -r; i <= r; i++) { var yy = y + i; if (yy < 0) yy = 0; else if (yy >= Hd) yy = Hd - 1; v2 += k[i + r] * t[yy * Wd + x]; } o[y * Wd + x] = v2; }
    return o;
  }
  /* (2026-11-02) 머리 영역 둘레 상자(bb = [x0,y0,x1,y1])만 흐림 — 사진 전체를 흐리면 A15 크기(720×1280)에서 넓은 반경이 1초 넘게 걸림. 상자 밖은 0 */
  function blurBB(a, Wd, Hd, sig, bb) {
    if (!bb) return blur(a, Wd, Hd, sig);
    var m = Math.ceil(2.5 * sig) + 1, x0 = Math.max(0, bb[0] - m), y0 = Math.max(0, bb[1] - m), x1 = Math.min(Wd - 1, bb[2] + m), y1 = Math.min(Hd - 1, bb[3] + m);
    var cw = x1 - x0 + 1, ch = y1 - y0 + 1, c = new Float32Array(cw * ch), x, y;
    for (y = 0; y < ch; y++) for (x = 0; x < cw; x++) c[y * cw + x] = a[(y + y0) * Wd + x + x0];
    var b = blur(c, cw, ch, sig), o = new Float32Array(Wd * Hd);
    for (y = 0; y < ch; y++) for (x = 0; x < cw; x++) o[(y + y0) * Wd + x + x0] = b[y * cw + x];
    return o;
  }
  /* (2026-10-11b) 결을 따라 선을 그어 모양을 잼 — 사용자: "방향필터가 있는데 이거 구분해서 해야돼?"
   *  선마다: 굽는 방향이 번갈아 바뀌면 S자(웨이브), 한쪽으로만 계속 굽으면 고리(컬). 고리 정도 = |굽은 각의 합| ÷ 굽은 각 크기의 합(0 = S자 · 1 = 고리)
   *  파장 = 선 길이 × 2 ÷ 굽는 방향이 바뀐 횟수 · 진폭 = 선이 제 평균선(파장 폭)에서 벗어난 거리의 90% 값 ÷ 0.988   (사진 px) */
  GO.shapeStep = 10; GO.shapeMaxLen = 260; GO.shapeMinLen = 40;
  /* (2026-10-28) 사용자: "짧은 선도 버리지 않도록" — 8걸음 이상이면 모양 통계에 넣음(40 미만은 곧은지 판정만 40걸음 기준으로 환산) · 이미 지나간 칸에서 새 선 안 그음(시간) */
  if (GO.shapeMinKeep == null) GO.shapeMinKeep = 8; if (GO.shapeSkipSeen == null) GO.shapeSkipSeen = true;
  function shapeOf(ang, mask, Wd, Hd, rr) {
    var st = GO.shapeStep, lines = [], x0, y0, GWs = Math.ceil(Wd / st), seen = GO.shapeSkipSeen !== false ? new Uint8Array(GWs * Math.ceil(Hd / st)) : null, minKeep = Math.max(8, GO.shapeMinKeep | 0 || 8);   // (2026-10-28) seen: 이미 선이 지나간 칸(시작점 간격 st 크기 칸)
    function trace(x, y, sgn) {
      var P = [], pdx = 0, pdy = 0, k;
      for (k = 0; k < GO.shapeMaxLen; k++) {
        var xi = x | 0, yi = y | 0; if (xi < rr || yi < rr || xi >= Wd - rr || yi >= Hd - rr) break;
        var id = yi * Wd + xi; if (!mask[id]) break;
        var t = ang[id], dx = Math.cos(t), dy = Math.sin(t);
        if (k === 0) { dx *= sgn; dy *= sgn; } else if (dx * pdx + dy * pdy < 0) { dx = -dx; dy = -dy; }
        if (k > 0 && dx * pdx + dy * pdy < 0.5) break;                     // 한 걸음에 60° 넘게 꺾이면(잡음) 멈춤
        P.push(x, y); if (seen) seen[((yi / st) | 0) * GWs + ((xi / st) | 0)] = 1; x += dx; y += dy; pdx = dx; pdy = dy;
      }
      return P;
    }
    for (y0 = st; y0 < Hd - st; y0 += st) for (x0 = st; x0 < Wd - st; x0 += st) {
      if (!mask[y0 * Wd + x0] || (seen && seen[((y0 / st) | 0) * GWs + ((x0 / st) | 0)])) continue;   // (2026-10-28) 앞 선이 이미 지나간 자리에서는 새로 긋지 않음(직모는 선이 거의 다 겹침)
      var a = trace(x0 + 0.5, y0 + 0.5, 1), b = trace(x0 + 0.5, y0 + 0.5, -1), P = [], i;
      for (i = b.length - 2; i >= 2; i -= 2) P.push(b[i], b[i + 1]);
      for (i = 0; i < a.length; i += 2) P.push(a[i], a[i + 1]);
      /* (2026-11-02) 선을 ±pathSmooth걸음 이동평균으로 펴고 굽음을 잼 — 1px 걸음마다 생기는 잡음 꺾임이 쌓여 직모 선도 다 '굽은 선'(실사 7장 곧은 선 비율 0~0.03)이 되던 것. 끄기 GABOR_ORIENT.pathSmooth=0 */
      if (GO.pathSmooth > 0) { var hs = GO.pathSmooth | 0, nn0 = P.length / 2, Q = new Array(P.length), z, zz; for (z = 0; z < nn0; z++) { var a0 = Math.max(0, z - hs), a1 = Math.min(nn0 - 1, z + hs), sxx = 0, syy = 0, ccn = 0; for (zz = a0; zz <= a1; zz++) { sxx += P[zz * 2]; syy += P[zz * 2 + 1]; ccn++; } Q[z * 2] = sxx / ccn; Q[z * 2 + 1] = syy / ccn; } P = Q; }
      var n = P.length / 2; if (n < minKeep) continue;   // (2026-10-28) 짧은 선도 버리지 않음 — 예전 GO.shapeMinLen(40) 미만 버림 · 되돌리기 GABOR_ORIENT.shapeMinKeep=40
      // 굽은 각(4px 간격 방향 차)
      var th = [], j; for (j = 4; j < n; j += 2) th.push(Math.atan2(P[j * 2 + 1] - P[(j - 4) * 2 + 1], P[j * 2] - P[(j - 4) * 2]));
      var kap = []; for (j = 1; j < th.length; j++) { var dd = th[j] - th[j - 1]; while (dd > Math.PI) dd -= 2 * Math.PI; while (dd < -Math.PI) dd += 2 * Math.PI; kap.push(dd); }
      var sm = []; for (j = 0; j < kap.length; j++) { var s2 = 0, c2 = 0, q; for (q = Math.max(0, j - 2); q <= Math.min(kap.length - 1, j + 2); q++) { s2 += kap[q]; c2++; } sm.push(s2 / c2); }
      var sAbs = 0, sSig = 0, flips = 0, last = 0; for (j = 0; j < sm.length; j++) { sAbs += Math.abs(sm[j]); sSig += sm[j]; if (Math.abs(sm[j]) > 0.02) { var sg = sm[j] > 0 ? 1 : -1; if (last && sg !== last) flips++; last = sg; } }
      var straight = (n >= GO.shapeMinLen ? sAbs : sAbs * 17 / Math.max(1, sm.length)) < 0.6;   // (2026-10-28) 짧은 선은 40걸음 선 길이로 환산해 곧은지 봄(짧으면 굽은 합이 작아 다 곧게 나오던 것)
      var lam = flips > 0 ? 2 * n / flips : NaN;
      // 진폭: 파장 폭 이동 평균선에서 벗어난 거리
      var amp = NaN; if (isFinite(lam) && lam > 6 && lam < n) { var hw = Math.max(2, Math.round(lam / 2)), devs = []; for (j = hw; j < n - hw; j += 2) { var mx = 0, my = 0, c3 = 0, q2; for (q2 = j - hw; q2 <= j + hw; q2++) { mx += P[q2 * 2]; my += P[q2 * 2 + 1]; c3++; } devs.push(Math.hypot(P[j * 2] - mx / c3, P[j * 2 + 1] - my / c3)); } devs.sort(function (u, v) { return u - v; }); if (devs.length) amp = devs[Math.min(devs.length - 1, Math.floor(devs.length * 0.9))] / 0.988; }   // 90%(사인의 꼭대기 근처) — 뿌리 쪽 곧은 구간에 끌려 작게 재지 않게
      /* (2026-11-02) 곧은 선 = 굴곡 가파름(진폭÷파장)이 straightSteep 미만 — 꺾인 각 합(<0.6)은 선 길이만큼 잡음이 쌓여 직모를 못 가림.
       *  합성: 직모 0.008~0.036 · 웨이브 0.06~0.08. 예전 판정 GABOR_ORIENT.straightSteep=0 */
      if (GO.straightSteep > 0) straight = !(isFinite(amp) && isFinite(lam) && amp / lam >= GO.straightSteep);
      var cyS = 0, cxS = 0; for (j = 0; j < n; j++) { cxS += P[j * 2]; cyS += P[j * 2 + 1]; }
      lines.push({ n: n, straight: straight, loop: sAbs > 1e-6 ? Math.abs(sSig) / sAbs : 0, lam: lam, amp: amp, cx: cxS / n, cy: cyS / n });
    }
    function med(a) { a = a.filter(function (v) { return isFinite(v); }).sort(function (u, v) { return u - v; }); return a.length ? a[a.length >> 1] : NaN; }
    /* (2026-11-03) 결 장 휘어짐 — 결을 따라 curvLook px 갔을 때 결 방향이 도는 각(°/px)의 중앙값. 직모/곱슬을 가르는 값.
     *  선 하나하나의 곧음(straightFrac)은 못 씀: 곱슬은 선이 크게 꺾이는 자리에서 끊겨 짧은 곧은 조각만 남고, 직모는 긴 선이 두상 곡선·끝 C컬로 굽어 보임
     *  (곱슬 실사 2장 곧은 선 비율 0.82·0.61 > 직모 실사 0.52~). 실사 13장: 곱슬 0.99·1.05 · 직모 11장 0.32~0.76 (800px 분석 크기) */
    var cvs = [], cl = GO.curvLook || 6, cx0, cy0;
    for (cy0 = rr; cy0 < Hd - rr; cy0 += 3) for (cx0 = rr; cx0 < Wd - rr; cx0 += 3) {
      var ci = cy0 * Wd + cx0; if (!mask[ci]) continue; var ca = ang[ci], cx2 = Math.round(cx0 + cl * Math.cos(ca)), cy2 = Math.round(cy0 + cl * Math.sin(ca));
      if (cx2 < 0 || cy2 < 0 || cx2 >= Wd || cy2 >= Hd) continue; var cj = cy2 * Wd + cx2; if (!mask[cj]) continue;
      var cd = Math.abs(ang[cj] - ca) % Math.PI; if (cd > Math.PI / 2) cd = Math.PI - cd; cvs.push(cd * 57.2958 / cl);
    }
    var fieldCurv = med(cvs);
    var bent = lines.filter(function (l) { return !l.straight; });
    // (2026-10-12i) 중앙값만이 아니라 선 하나하나를 넘김 — [머리 위→아래 자리 0~1, 가로 자리 0~1, 파장px, 진폭px, 고리 정도, 곧은 선이면 1]
    var yMn = Hd, yMx = 0, xMn = Wd, xMx = 0, q3; for (q3 = 0; q3 < Wd * Hd; q3 += 2) if (mask[q3]) { var yy3 = (q3 / Wd) | 0, xx3 = q3 - yy3 * Wd; if (yy3 < yMn) yMn = yy3; if (yy3 > yMx) yMx = yy3; if (xx3 < xMn) xMn = xx3; if (xx3 > xMx) xMx = xx3; }
    var dy3 = Math.max(1, yMx - yMn), dx3 = Math.max(1, xMx - xMn);
    var all = lines.map(function (l) { return [(l.cy - yMn) / dy3, (l.cx - xMn) / dx3, l.lam, l.amp, l.loop, l.straight ? 1 : 0]; });
    return { fieldCurv: fieldCurv, all: all, hairTopPx: yMn, hairBotPx: yMx, lines: lines.length, bent: bent.length, straightFrac: lines.length ? 1 - bent.length / lines.length : 1,
      loop: med(bent.map(function (l) { return l.loop; })), lamPx: med(bent.map(function (l) { return l.lam; })), ampPx: med(bent.map(function (l) { return l.amp; })) };
  }
  // 사진마다 identity에 붙임(42번의 컬 재기와 같은 자리)
  /* computeHairOrientationField(04) 끝에서 부름 — 04가 구한 방향(f.angle)을 방향 필터 값으로 바꿈 */
  /* (2026-11-08) 파장 고르기 — 사용자: "4px과 8px를 일정 크기를 잘라서 체크를 하는데, 굴곡과 해상도를 같이 재서 하면 될 거 같은데 … 잡음 곱슬은 8px로 돌리면 고리가 줄어들더라고"
   *  왜: 가는 선 필터 파장이 px로 고정(4px)이라 해상도가 낮은 폰 사진(직모 남자: 1px ≈ 1mm)에선 4px가 압축 블록·잡음 크기 → 결이 흩어져 고리.
   *      다듬기(넓게 평균)는 잡음 곱슬의 컬까지 펴서 못 씀. 파장을 키우면 한 올 단위 잡음은 지나치고 다발 단위 결을 읽음 — 컬 지름이 파장보다 크면 컬은 남음.
   *  방법: 머리 안쪽에서 조각(lamPatch px 정사각 · 최대 lamPatches개)만 4px·8px로 읽어 비교(전체를 두 번 읽지 않음 — 조각 합이 머리 픽셀의 몇 %)
   *    결 일치도(반경 3px 상자 · 이중각 합 길이 ÷ 개수, 조각 중앙값) · 굴곡(결 따라 5px 갔을 때 도는 각 °/px) · 해상도(4px가 몇 mm인가: 머리 영역 폭 ≈ lamHeadCm로 어림)
   *    8px 고름: 일치도가 lamCohGain 넘게 오르고, (4px 일치도가 autoCohMin 미만 = 잡음 사진 · 또는 4px가 lamLowResMm 이상 = 낮은 해상도)
   *      단 잡음이 없는(4px 일치도 기준 이상) 사진에서 8px 굴곡이 4px의 lamCurvKeep 미만으로 줄면 = 진짜 컬을 펴는 것 → 4px 유지
   *  끄기 GABOR_ORIENT.lamAuto=false(늘 lambda) · 값 GABOR_ORIENT.lamStat */
  function gaborAngleAt(g, Wd, idx, KK) {
    var nK = KK.K.length, rK = KK.r, best = -1, bk = 0, k, j, i, RVp = pickLambda._rv || (pickLambda._rv = new Float32Array(64));
    for (k = 0; k < nK; k++) { var K = KK.K[k], v = 0, ki = 0; for (j = -rK; j <= rK; j++) { var row = idx + j * Wd - rK; for (i = 0; i < KK.sz; i++) v += K[ki++] * g[row + i]; } v = v < 0 ? -v : v; RVp[k] = v; if (v > best) { best = v; bk = k; } }
    var vL = RVp[(bk + nK - 1) % nK], vR = RVp[(bk + 1) % nK], den = vL - 2 * best + vR, bo = 0; if (den < -1e-12) { bo = 0.5 * (vL - vR) / den; bo = bo > 0.5 ? 0.5 : bo < -0.5 ? -0.5 : bo; }
    return (bk + bo) * Math.PI / nK + Math.PI / 2;
  }
  function fieldStats(A, M, w, h, step) {            // A: 각(라디안) · M: 쓸 자리 · → { coh, curv }
    var cohs = [], curvs = [], x, y, aR = 3, L = 5;
    for (y = aR; y < h - aR; y += step) for (x = aR; x < w - aR; x += step) {
      var i0 = y * w + x; if (!M[i0]) continue;
      var sc = 0, ss = 0, nc = 0, u, v; for (v = -aR; v <= aR; v++) for (u = -aR; u <= aR; u++) { var j0 = i0 + v * w + u; if (!M[j0]) continue; sc += Math.cos(2 * A[j0]); ss += Math.sin(2 * A[j0]); nc++; }
      if (nc >= 30) cohs.push(Math.hypot(sc, ss) / nc);
      var a0 = A[i0], x2 = Math.round(x + L * Math.cos(a0)), y2 = Math.round(y + L * Math.sin(a0));
      if (x2 >= 0 && y2 >= 0 && x2 < w && y2 < h && M[y2 * w + x2]) { var d = Math.abs(A[y2 * w + x2] - a0) % Math.PI; if (d > Math.PI / 2) d = Math.PI - d; curvs.push(d * 57.2958 / L); }
    }
    function md(a) { a.sort(function (p, q) { return p - q; }); return a.length ? a[a.length >> 1] : NaN; }
    return { coh: md(cohs), curv: md(curvs) };
  }
  function pickLambda(g, mask, Wd, Hd) {
    var l4 = GO.lambda, l8 = GO.lamBig || 8;
    GO.lamStat = null;
    if (GO.lamAuto === false || !(l8 > l4)) return l4;
    try {
      var t0 = performance.now(), K4 = kernels(l4, GO.n), K8 = kernels(l8, GO.n), rb = Math.max(K4.r, K8.r), P = GO.lamPatch || 24, hp = P >> 1;
      var x0 = Wd, x1 = -1, y0 = Hd, y1 = -1, x, y, i;
      for (y = 0; y < Hd; y += 2) for (x = 0; x < Wd; x += 2) if (mask[y * Wd + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 < 0) return l4;
      var pxPerCm = (x1 - x0 + 1) / (GO.lamHeadCm || 18), mm4 = l4 / Math.max(1e-6, pxPerCm) * 10;
      // 조각 자리: 머리 상자를 격자로 나눠, 조각 전체(+필터 반경)가 머리 안인 곳
      var cands = [], gs = Math.max(P, Math.round(Math.sqrt((x1 - x0) * (y1 - y0) / ((GO.lamPatches || 16) * 2))));
      for (y = y0 + hp + rb; y <= y1 - hp - rb; y += gs) for (x = x0 + hp + rb; x <= x1 - hp - rb; x += gs) {
        var ok = 0, tot = 0, u, v; for (v = -hp - rb; v <= hp + rb; v += 4) for (u = -hp - rb; u <= hp + rb; u += 4) { tot++; if (mask[(y + v) * Wd + x + u]) ok++; }
        if (ok >= tot * 0.95) cands.push([x, y]);
      }
      if (cands.length < 3) { GO.lamStat = { why: '머리 안 조각 ' + cands.length + '개 — 4px 그대로', pxPerCm: pxPerCm, mm4: mm4 }; return l4; }
      var maxP = GO.lamPatches || 16; if (cands.length > maxP) { var st = cands.length / maxP, sel = []; for (i = 0; i < maxP; i++) sel.push(cands[Math.floor(i * st)]); cands = sel; }
      var S = { 4: { coh: [], curv: [] }, 8: { coh: [], curv: [] } }, A = new Float32Array(P * P), M = new Uint8Array(P * P);
      cands.forEach(function (c) {
        [[4, K4], [8, K8]].forEach(function (pr) {
          var yy, xx; for (yy = 0; yy < P; yy++) for (xx = 0; xx < P; xx++) { var gi = (c[1] - hp + yy) * Wd + c[0] - hp + xx; M[yy * P + xx] = mask[gi] ? 1 : 0; if (M[yy * P + xx]) A[yy * P + xx] = gaborAngleAt(g, Wd, gi, pr[1]); }
          var fs = fieldStats(A, M, P, P, 2); if (isFinite(fs.coh)) S[pr[0]].coh.push(fs.coh); if (isFinite(fs.curv)) S[pr[0]].curv.push(fs.curv);
        });
      });
      function md(a) { a = a.slice().sort(function (p, q) { return p - q; }); return a.length ? a[a.length >> 1] : NaN; }
      var c4 = md(S[4].coh), c8 = md(S[8].coh), v4 = md(S[4].curv), v8 = md(S[8].curv);
      var noisy = c4 < (GO.autoCohMin || 0.8), lowRes = mm4 >= (GO.lamLowResMm || 2.5), gain = c8 - c4;
      var flatten = !noisy && isFinite(v4) && isFinite(v8) && v8 < v4 * (GO.lamCurvKeep || 0.5);
      var use8 = gain >= (GO.lamCohGain || 0.05) && (noisy || lowRes) && !flatten;
      GO.lamStat = { pick: use8 ? l8 : l4, coh4: c4, coh8: c8, curv4: v4, curv8: v8, pxPerCm: pxPerCm, mm4: mm4, patches: cands.length, noisy: noisy, lowRes: lowRes, flatten: flatten, ms: Math.round(performance.now() - t0),
        why: use8 ? ('8px — ' + (noisy ? '잡음 사진' : '낮은 해상도') + ' · 일치도 +' + gain.toFixed(2)) : (flatten ? '4px — 8px가 굴곡을 ' + Math.round(100 * v8 / v4) + '%로 폄(진짜 컬)' : gain < (GO.lamCohGain || 0.05) ? '4px — 8px로 읽어도 일치도가 안 오름(+' + gain.toFixed(2) + ')' : '4px — 잡음 아님·해상도 충분') };
      return use8 ? l8 : l4;
    } catch (e) { GO.lamStat = { why: '고르기 실패 — 4px', err: String(e) }; return l4; }
  }
  /* (2026-11-08) 조종 필터(G2/H2 · Freeman–Adelson) 두 굵기 — 사용자: "멀티필터 … 정확도가 어느 정도 나온 상태에서 깎는 식으로 가야 하니까 정확도가 우선순위"
   *  방향마다 필터를 따로 대지 않고 기본 필터 7개(가로·세로로 나뉘는 필터)만 돌린 뒤, 결 방향을 식으로 바로 구함(연속 각 · 12방향 계단 없음).
   *  굵기 두 개(steerScales: 1.2 ≈ 지금 4px · 2.4 ≈ 8px)를 읽고 자리마다 결이 더 또렷한 쪽 — 큰 굵기는 작은 쪽보다 steerPickK배 또렷해야 고름(잔 컬 보존 쪽으로 기움).
   *  읽은 에너지 계수를 둘레 steerInt px(가우시안)로 모은 뒤 각을 냄 = 한 올 단위 잡음이 상쇄. 넓은 다듬기(6/16px)와 달리 컬 반경보다 작음.
   *  합성 결 무늬 45종(직모·웨이브·컬 반경 16/10/6px × 다발 굵기 3 × 잡음 3) 각 오차 중앙값 평균: 가버 12방향 4px 26.8° → 조종 두 굵기 13.5°
   *    깨끗한 잔 컬(반경 6px) 30.8° → 14.1° · 잡음 직모·웨이브도 전부 가버보다 낮음 · 시간은 가버 4px 한 번보다 짧음(합성 200×200: 1.5초 → 1.1초, 순수 JS)
   *  예전 가버: GABOR_ORIENT.engine='gabor' (그때는 위 파장 고르기·자동 다듬기 그대로) */
  function steerRead(g, mask, Wd, Hd, ang, conf, bestA, hlz) {
    var t0 = performance.now(), N = Wd * Hd, x0 = Wd, y0 = Hd, x1 = -1, y1 = -1, x, y, i;
    for (y = 0; y < Hd; y++) for (x = 0, i = y * Wd; x < Wd; x++, i++) if (mask[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return 0;
    var SC = GO.steerScales && GO.steerScales.length ? GO.steerScales : [1.2, 2.4, 3.6], sI = GO.steerInt > 0 ? GO.steerInt : 0;
    var pad = Math.ceil(3 * Math.max.apply(null, SC)) + Math.ceil(2.5 * sI) + 2;
    var bx0 = Math.max(0, x0 - pad), by0 = Math.max(0, y0 - pad), bx1 = Math.min(Wd - 1, x1 + pad), by1 = Math.min(Hd - 1, y1 + pad), cw = bx1 - bx0 + 1, ch = by1 - by0 + 1, CN = cw * ch;
    var G = new Float32Array(CN), Mk = new Float32Array(CN);
    for (y = 0; y < ch; y++) for (x = 0; x < cw; x++) { var si = (y + by0) * Wd + x + bx0; G[y * cw + x] = g[si]; Mk[y * cw + x] = mask[si] ? 1 : 0; }
    function conv(src, k, r, horiz) { var o = new Float32Array(CN), xx, yy, q; for (yy = 0; yy < ch; yy++) for (xx = 0; xx < cw; xx++) { var v = 0; for (q = -r; q <= r; q++) { var a = horiz ? xx + q : xx, b = horiz ? yy : yy + q; if (a < 0) a = 0; else if (a >= cw) a = cw - 1; if (b < 0) b = 0; else if (b >= ch) b = ch - 1; v += k[q + r] * src[b * cw + a]; } o[yy * cw + xx] = v; } return o; }
    function sep(kx, ky, r) { return conv(conv(G, kx, r, true), ky, r, false); }
    function gb(a, sg) { if (!(sg > 0)) return a; var r = Math.ceil(2.5 * sg), k = new Float32Array(2 * r + 1), s = 0, q; for (q = -r; q <= r; q++) { k[q + r] = Math.exp(-q * q / (2 * sg * sg)); s += k[q + r]; } for (q = 0; q < k.length; q++) k[q] /= s; return conv(conv(a, k, r, true), k, r, false); }
    var outs = [];
    SC.forEach(function (sc) {
      var r = Math.ceil(3 * sc), L = 2 * r + 1;
      function kf(fn) { var k = new Float32Array(L), q; for (q = -r; q <= r; q++) { var u = q / sc; k[q + r] = fn(u) * Math.exp(-u * u); } return k; }
      var e = kf(function () { return 1; }), g2 = kf(function (u) { return 2 * u * u - 1; }), u1 = kf(function (u) { return u; }), h3 = kf(function (u) { return -2.254 * u + u * u * u; }), h2 = kf(function (u) { return -0.7515 + u * u; });
      var A = sep(g2, e, r), B = sep(u1, u1, r), C = sep(e, g2, r), Ha = sep(h3, e, r), Hb = sep(h2, u1, r), Hc = sep(u1, h2, r), Hd2 = sep(e, h3, r);
      var C1 = new Float32Array(CN), C2 = new Float32Array(CN), C3 = new Float32Array(CN), q;
      for (q = 0; q < CN; q++) {
        if (!Mk[q]) continue;                                            // 머리 밖 에너지는 모으지 않음
        var a = 0.9213 * A[q], b = 1.843 * B[q], c = 0.9213 * C[q], ha = 0.978 * Ha[q], hb = 0.978 * Hb[q], hc = 0.978 * Hc[q], hd = 0.978 * Hd2[q];
        C1[q] = 0.5 * b * b + 0.25 * a * c + 0.375 * (a * a + c * c) + 0.3125 * (ha * ha + hd * hd) + 0.5625 * (hb * hb + hc * hc) + 0.375 * (ha * hc + hb * hd);
        C2[q] = 0.5 * (a * a - c * c) + 0.46875 * (ha * ha - hd * hd) + 0.28125 * (hb * hb - hc * hc) + 0.1875 * (ha * hc - hb * hd);
        C3[q] = -a * b - b * c - 0.9375 * (hc * hd + ha * hb) - 1.6875 * hb * hc - 0.1875 * ha * hd;
      }
      outs.push({ c1: gb(C1, sI), c2: gb(C2, sI), c3: gb(C3, sI) });
    });
    /* (2026-11-08c) 자리마다 굵기 섞기(region) — 사용자: "직모남자가 핸드폰 실사라 고리가 많아 … 8px 써야 할 거 같은데, 곱슬에 8px을 쓸 경우 곱슬이 펴질 수도"
     *  예전(pick): 자리마다 큰 굵기가 steerPickK(1.25)배 또렷할 때만 고름 — 잡음 자리는 두 굵기 다 흐려서 잘 안 걸리고, 픽셀마다 바뀌어 경계가 꺾임.
     *  지금: 두 값을 <b>넓게(σ regSig px) 편 값</b>으로 무게를 냄 — 픽셀 하나가 아니라 그 둘레 결의 성질
     *    F = 4px 결의 넓은 범위 일치도(σ 6px로 모은 이중각 길이 → σ regSig로 폄) — 잡음 직모·웨이브 높음 / 컬 낮음(잡음에 안 흔들림)
     *    G = 8px 또렷함 ÷ 4px 또렷함(각각 σ regSig로 편 뒤) — 잡음이면 8px가 더 또렷 / 깨끗한 결이면 같음
     *    8px 무게 = ss(F, 0.45→0.65) × ss(G, 1.0→1.15) · 12px(굵기가 셋일 때) = 그 안에서 ss(F, 0.6→0.8) × ss(G, 1.1→1.25)
     *    결은 무게대로 이중각 평균(문턱으로 자르지 않음).
     *  실사 시험(원본 사진 · 같은 마스크 · 4px 앞 30° 어긋남 / 휘어짐 °/px / 결 따라 그은 선이 한 바퀴 넘게 도는 비율):
     *    직모 남자 4장 4px 24.1% → 예전(pick) 22.2% → region 20.5%
     *    곱슬 4장 휘어짐 3.92 → 3.89 · 고리 10.3% → 10.5% (8px만 쓰면 3.75 · 5.4% / 12px만 3.40 · 2.3% = 펴짐)
     *    잡음 곱슬(같은 4장 + 센서 잡음 σ7 + JPEG 70) 3.86 · 10.0% → 3.86 · 10.0% (그대로)
     *    긴 웨이브 4장 어긋남 3.0% → 2.8% (8px만 쓰면 4.2%)
     *  예전 방식 GABOR_ORIENT.steerMix='pick' */
    var K = GO.steerPickK || 1.25, n = 0, nBig = 0, nS = outs.length;
    var TA = [], TS = [], TC = [], j, q3;
    for (j = 0; j < nS; j++) { TA.push(new Float32Array(CN)); TS.push(new Float32Array(CN)); TC.push(new Float32Array(CN)); }
    for (q3 = 0; q3 < CN; q3++) {
      if (!Mk[q3]) continue;
      for (j = 0; j < nS; j++) { var Oj = outs[j], mj = Math.hypot(Oj.c2[q3], Oj.c3[q3]); TS[j][q3] = Oj.c1[q3] > 1e-12 ? mj / Oj.c1[q3] : 0; TC[j][q3] = Oj.c1[q3] + mj;
        var tj = -0.5 * Math.atan2(Oj.c3[q3], Oj.c2[q3]) + Math.PI / 2; while (tj > Math.PI / 2) tj -= Math.PI; while (tj <= -Math.PI / 2) tj += Math.PI; TA[j][q3] = tj; }
    }
    var REG = GO.steerMix !== 'pick' && nS >= 2, WB = null, WC = null, Fm = [], Gm = [];
    if (REG) {
      var rs = GO.regSig > 0 ? GO.regSig : 12, ssf = function (v, lo, hi) { var u = (v - lo) / (hi - lo); u = u < 0 ? 0 : u > 1 ? 1 : u; return u * u * (3 - 2 * u); };
      var Cc = new Float32Array(CN), Ss = new Float32Array(CN);
      for (q3 = 0; q3 < CN; q3++) if (Mk[q3]) { Cc[q3] = Math.cos(2 * TA[0][q3]); Ss[q3] = Math.sin(2 * TA[0][q3]); }
      var Cb6 = gb(Cc, 6), Sb6 = gb(Ss, 6), Mb6 = gb(Mk, 6), F0 = new Float32Array(CN);
      for (q3 = 0; q3 < CN; q3++) if (Mk[q3] && Mb6[q3] > 1e-6) F0[q3] = Math.hypot(Cb6[q3], Sb6[q3]) / Mb6[q3];
      var Mbr = gb(Mk, rs), Fr = gb(F0, rs), S0r = gb(TS[0], rs), S1r = gb(TS[1], rs);
      WB = new Float32Array(CN); WC = nS >= 3 ? new Float32Array(CN) : null;
      for (q3 = 0; q3 < CN; q3++) {
        if (!Mk[q3] || !(Mbr[q3] > 1e-6)) continue;
        var Fv = Fr[q3] / Mbr[q3], Gv = S0r[q3] > 1e-9 ? S1r[q3] / S0r[q3] : 1;
        WB[q3] = ssf(Fv, 0.45, 0.65) * ssf(Gv, 1.0, 1.15);
        if (WC) WC[q3] = ssf(Fv, 0.6, 0.8) * ssf(Gv, 1.1, 1.25);
        if ((q3 & 31) === 0) { Fm.push(Fv); Gm.push(Gv); }
      }
    }
    for (y = 0; y < ch; y++) for (x = 0; x < cw; x++) {
      var q2 = y * cw + x; if (!Mk[q2]) continue;
      var id = (y + by0) * Wd + x + bx0, t, cf, ba;
      if (REG) {
        var wb = WB[q2], wc = WC ? WC[q2] : 0, w0 = 1 - wb, w1 = wb * (1 - wc), w2 = wb * wc;
        var vx = w0 * Math.cos(2 * TA[0][q2]) + w1 * Math.cos(2 * TA[1][q2]), vy = w0 * Math.sin(2 * TA[0][q2]) + w1 * Math.sin(2 * TA[1][q2]);
        if (WC) { vx += w2 * Math.cos(2 * TA[2][q2]); vy += w2 * Math.sin(2 * TA[2][q2]); }
        t = 0.5 * Math.atan2(vy, vx); cf = w0 * TS[0][q2] + w1 * TS[1][q2] + (WC ? w2 * TS[2][q2] : 0); ba = w0 * TC[0][q2] + w1 * TC[1][q2] + (WC ? w2 * TC[2][q2] : 0);
        if (wb > 0.5) nBig++;
      } else {
        var bi = 0; for (j = 1; j < nS; j++) if (TS[j][q2] > TS[bi][q2] * K) bi = j;
        t = TA[bi][q2]; cf = TS[bi][q2]; ba = TC[bi][q2]; if (bi > 0) nBig++;
      }
      if (hlz && hlz[id]) { t = TA[0][q2]; cf = TS[0][q2]; ba = TC[0][q2]; HLS.small++; }   // (11-16 반사) 빛 자리는 가는 굵기만 — 큰 굵기는 반사 띠 가장자리를 결로 읽음
      while (t > Math.PI / 2) t -= Math.PI; while (t <= -Math.PI / 2) t += Math.PI;
      ang[id] = t; conf[id] = cf; bestA[id] = ba; n++;
    }
    var md = function (a) { a.sort(function (p, q) { return p - q; }); return a.length ? a[a.length >> 1] : null; };
    GO.stats.steerMix = REG ? { F: md(Fm), G: md(Gm) } : null;
    GO.stats.steerBig = n ? nBig / n : null; GO.stats.steerMs = Math.round(performance.now() - t0);
    return n;
  }
  /* (2026-11-08) 곧은 결 자리만 결 따라 문지른 뒤 다시 읽기 — 사용자: "잡음 직모만 깨끗한 직모로 바꾸면 되겠네. 사전작업으로. 필터를 한 방향으로 강하게 돌리고"
   *  ① 조종 필터로 한 번 읽음 ② 넓은 범위(가우시안 σ flowSig px) 결 일치도 = 둘레 결이 한 방향으로 모이는 정도 — 직모·웨이브는 잡음이 있어도 높고(0.37~0.99) 컬은 낮음(0.09~0.26)
   *  ③ 일치도가 flowLo~flowHi 사이에서 0→1로 켜지는 길이(최대 flowLen px)만큼 그 자리 결 흐름선을 따라(굽으면 같이 굽음) 사진 밝기를 평균 ④ 그 사진으로 다시 읽음
   *  컬 자리는 길이 0이라 사진이 안 바뀜 = 잔 컬 그대로. ※ 짧은 거리 굴곡으로 가르면 잡음 때문에 직모도 굽은 것으로 나와 거의 안 켜졌음.
   *  합성 20종 각 오차 중앙값: 잡음 직모 7.3° → 4.3° · 굵은 다발 잡음 직모 19.3° → 16.4° · 잡음 웨이브 9.0° → 5.9° · 컬(반경 6~16px) ±0.3° 안 · 평균 14.1° → 13.5°
   *    (길이 고정으로 다 문지르면 잡음 직모는 같이 좋아지지만 잔 컬 14.1° → 19.2°로 나빠짐 — 그래서 일치도로 가름). 끄기 GABOR_ORIENT.flowPre=false */
  function steerTwoPass(g, mask, Wd, Hd, ang, conf, bestA, hlz) {
    var n1 = steerRead(g, mask, Wd, Hd, ang, conf, bestA, hlz);
    if (!GO.flowPre || !n1) { GO.stats.flowOn = null; return n1; }
    var t0 = performance.now(), N = Wd * Hd, x0 = Wd, y0 = Hd, x1 = -1, y1 = -1, x, y, i, sg = GO.flowSig || 6, Lm = GO.flowLen || 6, lo = GO.flowLo, hi = GO.flowHi;
    for (y = 0; y < Hd; y++) for (x = 0, i = y * Wd; x < Wd; x++, i++) if (mask[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    var bb = [x0, y0, x1, y1], C2 = new Float32Array(N), S2 = new Float32Array(N), WW = new Float32Array(N);
    for (i = 0; i < N; i++) if (mask[i]) { C2[i] = Math.cos(2 * ang[i]); S2[i] = Math.sin(2 * ang[i]); WW[i] = 1; }
    var Cb = blurBB(C2, Wd, Hd, sg, bb), Sb = blurBB(S2, Wd, Hd, sg, bb), Wb = blurBB(WW, Wd, Hd, sg, bb);
    var g2 = new Float32Array(g), nOn = 0, nM = 0, sumL = 0;
    for (y = y0; y <= y1; y++) for (x = x0; x <= x1; x++) {
      i = y * Wd + x; if (!mask[i]) continue; nM++;
      var coh = Wb[i] > 1e-9 ? Math.hypot(Cb[i], Sb[i]) / Wb[i] : 0, t = (coh - lo) / Math.max(1e-6, hi - lo); t = t < 0 ? 0 : t > 1 ? 1 : t; t = t * t * (3 - 2 * t);
      var L = Lm * t; if (L < 1) continue; nOn++; sumL += L;
      var sig = L / 2, sw = 1, sv = g[i], sgn, k;
      for (sgn = 1; sgn >= -1; sgn -= 2) {
        var px0 = x, py0 = y, pdx = 0, pdy = 0;
        for (k = 1; k <= Math.ceil(L); k++) {
          var xi = Math.round(px0), yi = Math.round(py0); if (xi < 0 || yi < 0 || xi >= Wd || yi >= Hd) break;
          var a = ang[yi * Wd + xi], dx = Math.cos(a), dy = Math.sin(a);
          if (k === 1) { dx *= sgn; dy *= sgn; } else if (dx * pdx + dy * pdy < 0) { dx = -dx; dy = -dy; }
          px0 += dx; py0 += dy; pdx = dx; pdy = dy;
          var xj = Math.round(px0), yj = Math.round(py0); if (xj < 0 || yj < 0 || xj >= Wd || yj >= Hd || !mask[yj * Wd + xj]) break;   // 머리 밖 밝기는 안 섞음
          var w = Math.exp(-k * k / (2 * sig * sig)); sw += w; sv += w * g[yj * Wd + xj];
        }
      }
      g2[i] = sv / sw;
    }
    GO.stats.flowOn = nM ? nOn / nM : 0; GO.stats.flowLenAvg = nOn ? sumL / nOn : 0; GO.stats.flowMs = Math.round(performance.now() - t0);
    if (!nOn) return n1;
    var ms1 = GO.stats.steerMs, n2 = steerRead(g2, mask, Wd, Hd, ang, conf, bestA, hlz); GO.stats.steerMs += ms1;
    return n2;
  }
  /* (2026-11-08b) 조종 필터 + 구조텐서 보충 — 사용자: "조종필터로 결흐름 읽은 거에 구조텐서로 보충보정"
   *  조종 필터(선 필터)는 올이 또렷한 자리에 강하고, 구조텐서(밝기 기울기)는 올은 안 보여도 다발 경계·광택 띠가 있는 자리에 강함.
   *  둘을 이중각 벡터로 더함: 조종 필터 무게 = 그 자리 또렷함(conf) · 구조텐서 무게 = 구조텐서 일치도 × (1 − 조종 또렷함) × stK
   *  → 조종 필터가 또렷한 자리는 거의 그대로, 흐린 자리만 구조텐서가 채움. 규칙·판정 없음(무게만).
   *  구조텐서는 머리 영역 안 기울기만 모음(정규화 가우시안 σ stSig px) — 머리↔배경 경계를 결로 읽지 않게.
   *  끄기 GABOR_ORIENT.stSupp=false · 세기 .stK · 모음 .stSig */
  if (GO.stSupp == null) GO.stSupp = true; if (GO.stK == null) GO.stK = 1; if (GO.stSig == null) GO.stSig = 3;   // 합성 시험: σ1.5는 잡음 자리에서 조종 필터보다 나빠짐 · σ3은 끊긴 결 p90 26°→21°
  function stSupplement(g, mask, Wd, Hd, ang, conf, hlz) {
    var t0 = performance.now(), N = Wd * Hd, x0 = Wd, y0 = Hd, x1 = -1, y1 = -1, x, y, i;
    for (y = 0; y < Hd; y++) for (x = 0, i = y * Wd; x < Wd; x++, i++) if (mask[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return null;
    var bb = [x0, y0, x1, y1], XX = new Float32Array(N), XY = new Float32Array(N), YY = new Float32Array(N), MM = new Float32Array(N);
    for (y = Math.max(1, y0); y <= Math.min(Hd - 2, y1); y++) for (x = Math.max(1, x0); x <= Math.min(Wd - 2, x1); x++) {
      i = y * Wd + x; if (!mask[i] || !mask[i - 1] || !mask[i + 1] || !mask[i - Wd] || !mask[i + Wd]) continue;   // 경계를 넘는 기울기는 안 셈
      var gx = 0.5 * (g[i + 1] - g[i - 1]), gy = 0.5 * (g[i + Wd] - g[i - Wd]);
      XX[i] = gx * gx; XY[i] = gx * gy; YY[i] = gy * gy; MM[i] = 1;
    }
    var sg = GO.stSig > 0 ? GO.stSig : 1.5, Bxx = blurBB(XX, Wd, Hd, sg, bb), Bxy = blurBB(XY, Wd, Hd, sg, bb), Byy = blurBB(YY, Wd, Hd, sg, bb), Bm = blurBB(MM, Wd, Hd, sg, bb);
    var K = GO.stK, n = 0, nUse = 0, sumWt = 0, moved = 0;
    for (y = y0; y <= y1; y++) for (x = x0; x <= x1; x++) {
      i = y * Wd + x; if (!mask[i] || !(Bm[i] > 1e-6)) continue;
      var a = Bxx[i] / Bm[i], b = Bxy[i] / Bm[i], c = Byy[i] / Bm[i], tr = a + c; if (!(tr > 1e-10)) continue;
      var coh = Math.sqrt((a - c) * (a - c) + 4 * b * b) / tr;               // 0 = 방향 없음 · 1 = 한 방향
      var tt = 0.5 * Math.atan2(2 * b, a - c) + Math.PI / 2;                 // 기울기 방향 + 90° = 결
      var cs = conf[i] > 0 ? (conf[i] > 1 ? 1 : conf[i]) : 0, ws = cs, wt = K * coh * (1 - cs);
      n++; if (hlz && hlz[i]) { HLS.stSkip++; continue; }                     // (11-16 반사) 밝기 기울기는 빛 자리에서 반사 띠 가장자리를 읽음 — 보충 안 함
      if (!(wt > 1e-4)) continue;
      var vx = ws * Math.cos(2 * ang[i]) + wt * Math.cos(2 * tt), vy = ws * Math.sin(2 * ang[i]) + wt * Math.sin(2 * tt);
      var t = 0.5 * Math.atan2(vy, vx); while (t > Math.PI / 2) t -= Math.PI; while (t <= -Math.PI / 2) t += Math.PI;
      var d = Math.abs(t - ang[i]) % Math.PI; if (d > Math.PI / 2) d = Math.PI - d; if (d > 0.26) moved++;
      ang[i] = t; conf[i] = Math.min(1, Math.hypot(vx, vy)); nUse++; sumWt += wt / (ws + wt);
    }
    GO.stats.stSupp = { px: n, used: nUse, share: nUse ? sumWt / nUse : 0, moved15: n ? moved / n : 0, ms: Math.round(performance.now() - t0) };
    return GO.stats.stSupp;
  }
  /* (2026-11-16) 빛 반사 — 사용자: "반사나 빛에 의해서 결읽기에서 문제가 되는 경우 … 명암을 좀 차이를 둔다거나, 빛이 확인된 자리는 별도의 필터로 검사"
   *  ① 명암 고르기(lumNorm): 밝기 ÷ 둘레(σ lumSig px · 머리 영역 안) 평균 → 넓게 번진 빛·그림자를 지우고 올 대비만 남김. 필터 반응이 밝은 경계에 쏠리지 않게.
   *  ② 빛 자리(hl): 머리 영역 안에서 밝기 ≥ max(hlVmin, 머리 밝기 중앙값×hlK) · 채도 ≤ hlSmax. 둘레 hlGrow px까지 —
   *     조종 필터는 가는 굵기만(큰 굵기는 반사 띠 가장자리를 결로 읽음) · 구조텐서 보충 안 함.
   *  ③ 띠 가장자리 검사: 빛 자리 지도를 σ3으로 편 기울기 = 띠 가장자리에 수직. 읽은 결이 가장자리와 hlParDeg 안으로 나란하면 틀린 결 → 또렷함 0(다른 사진·이웃이 메움).
   *  ④ 날아간 자리(세 채널 ≥ hlClip): 읽을 정보 없음 → 또렷함 0(결·머리 판단은 주변 사진).
   *  끄기 GABOR_ORIENT.hl=false · 명암만 끄기 .lumNorm=false */
  var HLS = { small: 0, stSkip: 0 };
  if (GO.hl == null) GO.hl = true; if (GO.lumNorm == null) GO.lumNorm = true;
  function hlMap(px, mask, Wd, Hd) {
    var N = Wd * Hd, i, j, vs = [], V = new Float32Array(N), S = new Float32Array(N), clip = new Uint8Array(N), hl = new Uint8Array(N), nC = 0, nH = 0, nM = 0, cl = GO.hlClip || 245;
    for (i = 0, j = 0; i < N; i++, j += 4) { if (!mask[i]) continue; var r = px[j], g = px[j + 1], b = px[j + 2], mx = r > g ? (r > b ? r : b) : (g > b ? g : b), mn = r < g ? (r < b ? r : b) : (g < b ? g : b);
      V[i] = mx / 255; S[i] = mx > 0 ? (mx - mn) / mx : 0; nM++; if ((i & 7) === 0) vs.push(V[i]); if (r >= cl && g >= cl && b >= cl) { clip[i] = 1; nC++; } }
    vs.sort(function (p, q) { return p - q; }); var med = vs.length ? vs[vs.length >> 1] : 0.3, thr = Math.max(GO.hlVmin || 0.55, med * (GO.hlK || 1.8)), sm = GO.hlSmax != null ? GO.hlSmax : 0.3;
    for (i = 0; i < N; i++) if (mask[i] && V[i] >= thr && S[i] <= sm) { hl[i] = 1; nH++; }
    /* (11-16b) 가는 밝은 줄(흰머리·가닥 따라 난 윤기 줄)은 반사 띠가 아님 — 결 그 자체라 오히려 좋은 재료.
       디버그 사진(뒤·vm155): 정수리 흰머리 + 햇빛 윤기가 가닥을 따라 줄로 남 → 예전 판정은 이걸 띠로 보고 "가장자리와 나란한 결"을 버림(1,100~1,200개).
       너비 hlBandPx(기본 2 → 5px) 넘게 꽉 찬 덩어리만 띠(속살 = 반경 hlBandPx 상자가 전부 밝음 → 다시 반경만큼 넓힘). 예전대로 GABOR_ORIENT.hlBandPx=0 */
    var bp = GO.hlBandPx != null ? GO.hlBandPx : 2, nThin = 0;
    if (bp > 0 && nH) {
      var W1 = Wd + 1, I = new Int32Array((Wd + 1) * (Hd + 1)), xx0, yy0;                // 밝은 칸 개수 누적표(상자 안이 전부 밝은지 바로 셈)
      for (yy0 = 0; yy0 < Hd; yy0++) { var rs = 0; for (xx0 = 0; xx0 < Wd; xx0++) { rs += hl[yy0 * Wd + xx0]; I[(yy0 + 1) * W1 + xx0 + 1] = I[yy0 * W1 + xx0 + 1] + rs; } }
      var core = new Uint8Array(N), full = (2 * bp + 1) * (2 * bp + 1), nCore = 0;
      for (yy0 = bp; yy0 < Hd - bp; yy0++) for (xx0 = bp; xx0 < Wd - bp; xx0++) { var ci = yy0 * Wd + xx0; if (!hl[ci]) continue;
        var s4 = I[(yy0 + bp + 1) * W1 + xx0 + bp + 1] - I[(yy0 - bp) * W1 + xx0 + bp + 1] - I[(yy0 + bp + 1) * W1 + xx0 - bp] + I[(yy0 - bp) * W1 + xx0 - bp]; if (s4 >= full) { core[ci] = 1; nCore++; } }
      var band = new Uint8Array(N), nB = 0;
      if (nCore) for (yy0 = 0; yy0 < Hd; yy0++) for (xx0 = 0; xx0 < Wd; xx0++) { if (!core[yy0 * Wd + xx0]) continue; for (var dy0 = -bp; dy0 <= bp; dy0++) for (var dx0 = -bp; dx0 <= bp; dx0++) { var q0 = (yy0 + dy0) * Wd + xx0 + dx0; if (hl[q0] && !band[q0]) { band[q0] = 1; nB++; } } }
      nThin = nH - nB; hl = band; nH = nB;
    }
    var gr = GO.hlGrow != null ? GO.hlGrow : 3, zone = new Uint8Array(N), x, y, dx, dy;
    if (nH) for (y = 0; y < Hd; y++) for (x = 0; x < Wd; x++) { if (!hl[y * Wd + x]) continue; for (dy = -gr; dy <= gr; dy++) for (dx = -gr; dx <= gr; dx++) { var xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < Wd && yy < Hd && mask[yy * Wd + xx]) zone[yy * Wd + xx] = 1; } }
    var nZ = 0; for (i = 0; i < N; i++) if (zone[i]) nZ++;
    return { hl: hl, zone: nH ? zone : null, clip: clip, nThin: nThin, nH: nH, nZ: nZ, nC: nC, nM: nM, med: med, thr: thr };
  }
  function lumNormalize(g, mask, Wd, Hd) {
    var N = Wd * Hd, x0 = Wd, y0 = Hd, x1 = -1, y1 = -1, x, y, i, sg = GO.lumSig || 8;
    for (y = 0; y < Hd; y++) for (x = 0, i = y * Wd; x < Wd; x++, i++) if (mask[i]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return g;
    var bb = [Math.max(0, x0 - 2), Math.max(0, y0 - 2), Math.min(Wd - 1, x1 + 2), Math.min(Hd - 1, y1 + 2)], GM = new Float32Array(N), MM = new Float32Array(N);
    for (i = 0; i < N; i++) if (mask[i]) { GM[i] = g[i]; MM[i] = 1; }
    var Bg = blurBB(GM, Wd, Hd, sg, bb), Bm = blurBB(MM, Wd, Hd, sg, bb), out = new Float32Array(g), sum = 0, n = 0;
    for (i = 0; i < N; i++) if (mask[i] && Bm[i] > 1e-6) { var mu = Bg[i] / Bm[i]; out[i] = g[i] / (mu + 0.03); sum += out[i]; n++; }
    var k = n ? 0.5 / (sum / n) : 1; for (i = 0; i < N; i++) if (mask[i]) out[i] *= k;   // 평균 0.5로(잡음 제거·필터 문턱이 밝기 크기를 가정한 자리 대비)
    return out;
  }
  /* (2026-11-16e) 줄무늬 확인 — 사용자: "빛반사는 안되나? 뒷사진에서 보면 그래도 완전 흐리지는 않은데"
   *  디버그 2332(짧은 남자 · 뒤 사진): 햇빛 받은 옆머리는 밝은 덩어리(반사 띠)로 잡히는데, 그 안에 가닥이 밝은 줄·어두운 틈으로 또렷이 보임.
   *    밝은 다발은 가닥을 따라 길쭉해서 '띠 가장자리와 나란한 결'이 곧 맞는 결 → 예전 ③이 맞게 읽은 칸을 버림(같은 사진 재현: 버린 칸 중 다수가 줄을 그대로 따라감).
   *  지금: 읽은 결에 수직으로 ±hlProf px 밝기를 봄(명암 고른 사진 · 머리 영역 안만)
   *    · 밝다↔어둡다가 hlStripeMin(2)번 넘게 바뀜 = 줄무늬(가닥) → 띠 가장자리와 나란해도, 날아간 칸이어도 그대로 씀
   *    · 한 번만 바뀜 = 계단 하나(띠 가장자리) → 예전처럼 버림 · 거의 안 변함(표준편차 hlFlatSd 미만) = 읽을 무늬 없음 → 날아간 칸이면 버림
   *  밝기 등급이 아니라 그 자리 무늬로 가름(머리 종류·사진 전체 판정 없음). 예전대로 GABOR_ORIENT.hlStripe=false */
  function hlStripes(g, mask, Wd, Hd, x, y, a) {                          // 0 = 무늬 없음 · 1 = 계단 하나 · 2+ = 줄무늬
    var L = GO.hlProf || 6, nx = -Math.sin(a), ny = Math.cos(a), v = [], t, s = 0, s2 = 0;
    for (t = -L; t <= L; t++) { var xx = Math.round(x + nx * t), yy = Math.round(y + ny * t); if (xx < 0 || yy < 0 || xx >= Wd || yy >= Hd) continue; var q = yy * Wd + xx; if (!mask[q]) continue; v.push(g[q]); s += g[q]; s2 += g[q] * g[q]; }
    if (v.length < L + 3) return 1;                                        // 표본 부족(머리 테두리) — 예전 규칙대로
    var m = s / v.length, sd = Math.sqrt(Math.max(0, s2 / v.length - m * m)); if (sd < (GO.hlFlatSd || 0.03)) return 0;
    var hi = m + 0.35 * sd, lo = m - 0.35 * sd, st = 0, ch = 0;
    for (t = 0; t < v.length; t++) { var c = v[t] > hi ? 1 : v[t] < lo ? -1 : 0; if (!c) continue; if (st && c !== st) ch++; st = c; }
    return ch >= (GO.hlStripeMin || 2) ? 2 : 1;
  }
  function hlEdgeCheck(H, ang, conf, coh, mask, Wd, Hd, g) {
    var N = Wd * Hd, i, x, y, F = new Float32Array(N), bb = [0, 0, Wd - 1, Hd - 1], par = (GO.hlParDeg || 25) * Math.PI / 180, nP = 0, nC = 0, nKeep = 0, nKeepC = 0, useS = GO.hlStripe !== false && !!g;
    for (i = 0; i < N; i++) if (H.hl[i]) F[i] = 1;
    var B = blurBB(F, Wd, Hd, 3, bb);
    for (y = 1; y < Hd - 1; y++) for (x = 1; x < Wd - 1; x++) {
      i = y * Wd + x; if (!mask[i]) continue;
      if (!H.zone || !H.zone[i]) continue;                                 // (11-16d) 반사 띠 둘레만 — 가는 윤기 줄·흰머리는 날아갔어도(≥245) 결로 씀
      var sp = -1;
      if (H.clip[i]) { if (useS && (sp = hlStripes(g, mask, Wd, Hd, x, y, ang[i])) >= 2) nKeepC++; else { conf[i] = 0; if (coh) coh[i] = 0; nC++; continue; } }
      var gx = 0.5 * (B[i + 1] - B[i - 1]), gy = 0.5 * (B[i + Wd] - B[i - Wd]), gm = Math.hypot(gx, gy); if (gm < 0.03) continue;   // 띠 가장자리 아님(띠 한가운데·바깥)
      var edge = Math.atan2(gy, gx) + Math.PI / 2, d = Math.abs(ang[i] - edge) % Math.PI; if (d > Math.PI / 2) d = Math.PI - d;
      if (d < par) { if (useS && (sp < 0 ? hlStripes(g, mask, Wd, Hd, x, y, ang[i]) : sp) >= 2) { nKeep++; continue; } conf[i] = 0; if (coh) coh[i] = 0; nP++; }
    }
    return { par: nP, clip: nC, keep: nKeep, keepClip: nKeepC };
  }
  GO._test = { steerRead: steerRead, stSupplement: stSupplement, denoise: denoise, blurBB: blurBB };   // 합성 시험용
  GO.refine = function (f, px, mask, Wd, Hd) {
    if (!GO.on || !f || !f.angle || !px || px.length < Wd * Hd * 4 || !mask) return f;
    try {
      var t0 = performance.now(), N = Wd * Hd, n = GO.n, g = denoise(gray(px, N), mask, Wd, Hd, kernels(Math.max(GO.lambda, GO.lamBig || 8), n).r + 2);   // (dnz) 잡음 제거 뒤 결 읽기
      var HLM = null; HLS.small = 0; HLS.stSkip = 0; GO.stats.hl = null;
      if (GO.hl !== false) { try { HLM = hlMap(px, mask, Wd, Hd); } catch (eH) { HLM = null; } }
      if (GO.lumNorm !== false) { try { g = lumNormalize(g, mask, Wd, Hd); } catch(eL){FALLBACK.err('04:775',eL)} }
      var HZ = HLM && HLM.zone;
      var STEER = GO.engine === 'steer';   // (2026-11-08) 조종 필터(두 굵기 · 자리마다 고르기) — 아래 steerRead
      var lamUse = STEER ? GO.lambda : pickLambda(g, mask, Wd, Hd), KK = kernels(lamUse, n), r = KK.r, sz = KK.sz;   // (2026-11-08) 4px · 8px 중 이 사진에 맞는 파장(가버일 때만)
      var SP = sparse(KK, Wd), RV = new Float32Array(n), ang = new Float32Array(N), conf = new Float32Array(N), bestA = new Float32Array(N), idx, x, y, k, i, j, cnt = 0;
      /* (2026-10-25e) 머리 영역 안 픽셀로만 — 필터 창(반경 r)에 머리 밖 칸이 있는 자리는 그 칸을 빼고, 남은 칸의 밝기 평균을 빼서(밝기만 다른 자리에 반응 안 하게) 계산 · 남은 칸이 minFrac 미만이면 못 읽음 */
      var MK = (typeof HAIR_READ_MASK !== 'undefined' && HAIR_READ_MASK.on), full = (2 * r + 1) * (2 * r + 1), cnt9 = MK ? maskBoxCount(mask, Wd, Hd, r) : null, edgeN = 0, edgeSkip = 0;
      var sd = (GO.smooth && GO.stride > 1) ? (GO.stride | 0) : 1;         // 다듬기를 끄면 메울 방법이 없으니 전부 계산
      GO.stats.stSupp = null;
      if (STEER) { cnt = steerTwoPass(g, mask, Wd, Hd, ang, conf, bestA, HZ); if (cnt && GO.stSupp !== false) { try { stSupplement(g, mask, Wd, Hd, ang, conf, HZ); } catch (eS) { GO.stats.stSupp = { err: String(eS) }; } } } else
      for (y = r; y < Hd - r; y += sd) for (x = r; x < Wd - r; x += sd) {
        idx = y * Wd + x; if (!mask[idx]) continue;
        var best = -1, bk = 0, sumR = 0;
        if (MK && cnt9[idx] < full) {                                     // 경계 가까운 자리 — 머리 칸만으로
          if (cnt9[idx] < full * HAIR_READ_MASK.minFrac) { conf[idx] = 0; ang[idx] = f.angle[idx]; edgeSkip++; continue; }
          var gm = 0, nv = 0, jj, ii; for (jj = -r; jj <= r; jj++) for (ii = -r; ii <= r; ii++) { var q = idx + jj * Wd + ii; if (mask[q]) { gm += g[q]; nv++; } } gm /= nv;
          for (k = 0; k < n; k++) {
            var Kk = KK.K[k], vv = 0, ki2 = 0;
            for (jj = -r; jj <= r; jj++) for (ii = -r; ii <= r; ii++, ki2++) { var q2 = idx + jj * Wd + ii; if (mask[q2]) vv += Kk[ki2] * (g[q2] - gm); }
            vv = vv < 0 ? -vv : vv; RV[k] = vv; sumR += vv; if (vv > best) { best = vv; bk = k; }
          }
          edgeN++;
        } else
        for (k = 0; k < n; k++) {
          var v = 0;
          if (SP) { var so = SP[k].o, sw = SP[k].w, sn = so.length; for (i = 0; i < sn; i++) v += sw[i] * g[idx + so[i]]; }   // 0에 가까운 칸은 빼고 곱함
          else { var K = KK.K[k], ki = 0; for (j = -r; j <= r; j++) { var row = (y + j) * Wd + x - r; for (i = 0; i < sz; i++) v += K[ki++] * g[row + i]; } }
          v = v < 0 ? -v : v; RV[k] = v; sumR += v; if (v > best) { best = v; bk = k; }
        }
        var bo = 0;
        if (GO.interp) { var vL = RV[(bk + n - 1) % n], vR = RV[(bk + 1) % n], den = vL - 2 * best + vR; if (den < -1e-12) { bo = 0.5 * (vL - vR) / den; if (bo > 0.5) bo = 0.5; else if (bo < -0.5) bo = -0.5; } }   // 가장 센 방향과 양옆 반응으로 사이 각을 어림(방향 수를 줄여도 각이 계단지지 않게)
        ang[idx] = (bk + bo) * Math.PI / n + Math.PI / 2; conf[idx] = best > 1e-9 ? (best - sumR / n) / best : 0; bestA[idx] = best; cnt++;
      }
      /* (2026-11-03) 다듬기 기본 끔 — 사용자: "다듬기 하지 말고 그냥 그려. 헤어는 규칙적이라고 볼 수가 없어서 다듬지 않고 일단 그냥 풀어내봐" · "요즘 폰 사진 그렇게 흐린 건 없잖아"
       *  실사로 그어 봄: 다듬기(6~16px)를 끄면 곱슬이 꼬이고 둥글게 돎(3/4바퀴 넘게 도는 사진 가닥 0% → 12~23%), 좋은 사진의 직모는 그대로 깔끔,
       *  흐린 사진(585a)만 잡음을 따라 꼬임. 예전엔 GO.refine 스위치가 같은 이름의 함수(GO.refine = function)에 덮여 꺼지지 않았음 → GO.smooth로 따로.
       *  켜기 GABOR_ORIENT.smooth=true (아래 다듬기·약한 질감 메우기 그대로) */
      /* (2026-11-08) 잡음 많은 사진만 자동 다듬기 — 사용자: "직모남자가 유일한 핸드폰 실사인데, 잡음이 많아서 고리가 생성되고 있어. 짧은 직모인데 … 잡음제거 좀 추가로 가동"
       *  다듬기(GO.smooth)는 곱슬이 펴져서 꺼 둔 것 — 그래서 사진마다 <b>짧은 거리 결 일치도</b>로 갈라 잡음 사진에만 켬.
       *  일치도 = 반경 autoR px 상자 안 결(각 두 배 벡터)의 합 길이 ÷ 개수, 머리 픽셀 중앙값. 잡음은 바로 옆 픽셀끼리도 방향이 흩어지고, 컬은 한 올 굵기 안에선 한 방향.
       *  디버그 결 칸(약 3px 반경)으로 잰 값: 직모 남자(폰 실사 4장) 0.69~0.77 · 곱슬 0.87~0.91 · 긴 웨이브 0.91~0.96 · 한 장 펌 0.84 → 기준 autoCohMin 0.8.
       *  ※ "4px 앞 30° 어긋남"(위 잡음 지표)은 직모 남자 35% · 곱슬 34~37%로 같아서 못 가름. 끄기 GABOR_ORIENT.autoSmooth=false · 늘 켜기 .smooth=true */
      var autoOn = false;
      if (!GO.smooth && GO.autoSmooth !== false && !STEER) {   // 조종 필터는 자체로 둘레 2px를 모아 읽음 — 넓은 다듬기 안 얹음
        try {
          var aR = GO.autoR || 3, cohs = [], ax, ay;
          for (ay = r + aR; ay < Hd - r - aR; ay += 3) for (ax = r + aR; ax < Wd - r - aR; ax += 3) {
            var ai = ay * Wd + ax; if (!mask[ai]) continue;
            var sc = 0, ss2 = 0, nc = 0, u2, v2;
            for (v2 = -aR; v2 <= aR; v2++) for (u2 = -aR; u2 <= aR; u2++) { var aj = ai + v2 * Wd + u2; if (!mask[aj]) continue; sc += Math.cos(2 * ang[aj]); ss2 += Math.sin(2 * ang[aj]); nc++; }
            if (nc >= (2 * aR + 1) * (2 * aR + 1) * 0.6) cohs.push(Math.hypot(sc, ss2) / nc);
          }
          cohs.sort(function (p, q) { return p - q; });
          GO.stats.localCoh = cohs.length ? cohs[cohs.length >> 1] : null;
          /* (2026-11-08) 다듬기는 곧은 결일 때만 — 사용자: "실제 핸드폰에서 나올 잡음 곱슬은 다듬기가 곱슬을 펴게 될 수도". 파장을 고른 뒤에도 일치도가 낮고,
           *  그 파장으로 읽은 굴곡(조각 중앙값 °/px)이 smoothCurvMax 미만일 때만 켬. 굴곡을 못 쟀으면 안 켬(곱슬 쪽으로 안전). */
          var LS = GO.lamStat, cvF = LS ? (LS.pick === (GO.lamBig || 8) ? LS.curv8 : LS.curv4) : NaN;
          GO.stats.smoothCurv = cvF;
          autoOn = GO.stats.localCoh != null && GO.stats.localCoh < (GO.autoCohMin || 0.8) && isFinite(cvF) && cvF < (GO.smoothCurvMax || 1.8);
        } catch (eA) { autoOn = false; }
      }
      GO.stats.autoSmooth = autoOn;
      if (GO.smooth || autoOn) {                                         // 믿을 만한 자리의 결로 둘레를 한 번 다듬음
        /* (2026-11-02) 실사 결 다듬기 — 사용자: "직모인데 마구 헝클어져서 나오고, 웨이브가 제대로 안잡히고"
         *  실사(폰·영상 캡처) 7장: 이웃 결 어긋남 중앙 9~17° · 상위10% 47~69° · 7장 모두 '파장 ≈40px 웨이브'(사진마다 같음 = 머리가 아니라 잡음 크기).
         *  원인: 4px 가는 선 필터는 한 올을 노리는데 실사 해상도(1px ≈ 0.5mm)엔 한 올이 없음 → 잡음·압축 블록(8×8)에 반응, 다듬기 σ 2.4px로는 못 걸러냄.
         *  ① 질감 무게: 반응 세기가 머리 전체 중앙값(texRel배)보다 약한 자리(민무늬·압축 블록)는 무게를 그만큼 줄임 → 둘레의 또렷한 결로 메워짐
         *  ② 다듬기 반경 refineSig(6px) · ③ 그 자리 결이 둘레에서 한 방향으로 모이지 않으면(합 벡터 길이 ÷ 무게 < fillMin) 넓은 반경 refineSigL(16px) 값
         *  예전대로: GABOR_ORIENT.texRel=0; .refineSig=GABOR_ORIENT.lambda*0.6; .refineSigL=0 */
        var TW = null;
        if (GO.texRel > 0) {
          var bs = []; for (idx = 0; idx < N; idx += 7) if (mask[idx] && bestA[idx] > 0) bs.push(bestA[idx]);
          bs.sort(function (p, q) { return p - q; }); var bMed = bs.length ? bs[bs.length >> 1] : 0;
          if (bMed > 0) { TW = new Float32Array(N); var bRef = bMed * GO.texRel; for (idx = 0; idx < N; idx++) if (mask[idx]) { var tw = bestA[idx] / bRef; TW[idx] = tw > 1 ? 1 : tw * tw; } }
        }
        var C2 = new Float32Array(N), S2 = new Float32Array(N), WW = new Float32Array(N);
        for (idx = 0; idx < N; idx++) if (mask[idx]) { var wq = conf[idx] * (TW ? TW[idx] : 1); C2[idx] = Math.cos(2 * ang[idx]) * wq; S2[idx] = Math.sin(2 * ang[idx]) * wq; WW[idx] = wq; }
        var bb = [Wd, Hd, -1, -1]; for (idx = 0; idx < N; idx++) if (mask[idx]) { var bx = idx % Wd, by = (idx / Wd) | 0; if (bx < bb[0]) bb[0] = bx; if (bx > bb[2]) bb[2] = bx; if (by < bb[1]) bb[1] = by; if (by > bb[3]) bb[3] = by; }
        if (bb[2] < 0) bb = null;
        var rs = GO.refineSig > 0 ? GO.refineSig : GO.lambda * 0.6;
        var C2s = blurBB(C2, Wd, Hd, rs, bb), S2s = blurBB(S2, Wd, Hd, rs, bb), CL = null, SL = null, WS = null, WL = null, nFill = 0;
        if (GO.refineSigL > rs) { CL = blurBB(C2, Wd, Hd, GO.refineSigL, bb); SL = blurBB(S2, Wd, Hd, GO.refineSigL, bb); WS = blurBB(WW, Wd, Hd, rs, bb); WL = blurBB(WW, Wd, Hd, GO.refineSigL, bb); }
        for (idx = 0; idx < N; idx++) if (mask[idx]) {
          var cc = C2s[idx], ss = S2s[idx];
          if (CL && WS[idx] > 1e-9 && Math.hypot(cc, ss) / WS[idx] < GO.fillMin && WL[idx] > 1e-9) { cc = CL[idx]; ss = SL[idx]; nFill++; }
          if (sd > 1 && cc === 0 && ss === 0) { ang[idx] = f.angle[idx]; } else ang[idx] = 0.5 * Math.atan2(ss, cc);   // 둘레에 계산한 자리가 하나도 없으면(가장자리 한 줄) 예전 방식 값
        }
        GO.stats.fill = nFill;
      }
      /* (2026-10-28) 34(결 읽기 단계)가 결 고르기 결과로 모양을 다시 재면 여기 값은 덮여 버림 → 그때는 안 잼(GO.deferShape · 34가 켬) */
      var _tGB = performance.now() - t0;
      if (!GO.deferShape) { var _tSh = performance.now(); try { GO.last = { w: Wd, h: Hd, shape: shapeOf(ang, mask, Wd, Hd, r) }; } catch (e2) { GO.last = null; } _orientMark('o_shape', performance.now() - _tSh); }
      _orientMark('o_gb', _tGB);
      GO.lastAng = ang; GO.lastConf = conf; GO.lastWH = [Wd, Hd];   // (2026-10-21) 34 결 읽기 단계가 구조텐서와 나란히 기록하려고 꺼내 둠(방향필터 방향 · 필터 반응 대비 = 방향필터의 결 또렷함)
      var A = f.angle, diffs = [];
      for (idx = 0; idx < N; idx++) {
        if (!mask[idx] || (idx % Wd) < r || (idx % Wd) >= Wd - r || idx < r * Wd || idx >= (Hd - r) * Wd) continue;
        var a = ang[idx]; while (a > Math.PI / 2) a -= Math.PI; while (a <= -Math.PI / 2) a += Math.PI;
        if ((idx & 63) === 0) { var dd = Math.abs(a - A[idx]); if (dd > Math.PI / 2) dd = Math.PI - dd; diffs.push(dd * 57.3); }
        if (GO.replace !== false) A[idx] = a;                               // 방향만 바꿈(coherence는 04번 값) · (2026-10-11c) replace=false면 결 읽기는 예전 방식 그대로(모양 재기만)
      }
      if (HLM) { var EC = { par: 0, clip: 0 }; if (HZ || HLM.nC) { try { EC = hlEdgeCheck(HLM, ang, conf, GO.replace !== false ? f.coherence : null, mask, Wd, Hd, g); } catch(eE){FALLBACK.err('04:876',eE)} }
        GO.stats.hl = { px: HLM.nM, thin: HLM.nThin, hl: HLM.nH, zone: HLM.nZ, clip: EC.clip, par: EC.par, keep: EC.keep || 0, keepClip: EC.keepClip || 0, small: HLS.small, stSkip: HLS.stSkip, med: HLM.med, thr: HLM.thr };
        (GO.hlLog = GO.hlLog || []).push(GO.stats.hl); if (GO.hlLog.length > 16) GO.hlLog.shift(); }
      diffs.sort(function (p, q) { return p - q; });
      GO.stats.calls++; GO.stats.ms = Math.round(performance.now() - t0); GO.stats.px = cnt; GO.stats.dMed = diffs.length ? diffs[diffs.length >> 1] : null;
      /* (dnz) 잡음 지표 — 결을 따라 4px 앞 자리와 결이 30° 넘게 어긋나는 비율(머리카락 한 올 굵기 안에서 꺾이는 건 잡음) */
      var kN = 0, kB = 0; for (idx = 0; idx < N; idx += 13) { if (!mask[idx]) continue; var kx = idx % Wd, ky = (idx / Wd) | 0, ka = ang[idx], qx = Math.round(kx + 4 * Math.cos(ka)), qy = Math.round(ky + 4 * Math.sin(ka));
        if (qx < 0 || qy < 0 || qx >= Wd || qy >= Hd || !mask[qy * Wd + qx]) continue; var kd = Math.abs(ang[qy * Wd + qx] - ka) % Math.PI; if (kd > Math.PI / 2) kd = Math.PI - kd; kN++; if (kd > Math.PI / 6) kB++; }
      GO.stats.kink = kN ? kB / kN : null;
      /* (2026-11-08) 사진 깨끗함 — 사용자: "사진 4장 맞춰 보기는 지금 하고 있고, 거기에 깨끗한 쪽에 무게를 두는 걸로"
       *  다 읽은 결로 짧은 거리 결 일치도(반경 3px 상자 · 이중각 합 길이 ÷ 개수, 머리 픽셀 중앙값)를 재서 f.viewClean에 둠 → 13b 결 3D 합치기 · 17b 사진 가닥 칸 맡기가 사진별 무게로 씀 */
      try {
        var cR = 3, cl2 = [], cx3, cy3; for (cy3 = cR; cy3 < Hd - cR; cy3 += 4) for (cx3 = cR; cx3 < Wd - cR; cx3 += 4) {
          var c0 = cy3 * Wd + cx3; if (!mask[c0]) continue; var sc3 = 0, ss3 = 0, nc3 = 0, u3, v3;
          for (v3 = -cR; v3 <= cR; v3++) for (u3 = -cR; u3 <= cR; u3++) { var c1 = c0 + v3 * Wd + u3; if (!mask[c1]) continue; sc3 += Math.cos(2 * ang[c1]); ss3 += Math.sin(2 * ang[c1]); nc3++; }
          if (nc3 >= 30) cl2.push(Math.hypot(sc3, ss3) / nc3);
        }
        cl2.sort(function (p, q) { return p - q; }); f.viewClean = GO.stats.viewClean = cl2.length ? cl2[cl2.length >> 1] : null;
      } catch (eC) { f.viewClean = null; }
      console.log(TAG + ' ' + Wd + '×' + Hd + ' · 머리 픽셀 ' + cnt + ' · ' + n + '방향 · ' + GO.stats.ms + 'ms · 예전 방식과 방향 차이 중앙 ' + (GO.stats.dMed != null ? GO.stats.dMed.toFixed(1) + '°' : '-') +
        ' · 잡음 제거 ' + (DN.on ? DN.stats.ms + 'ms(' + DN.stats.px + 'px · σs ' + DN.sigS + ' · σr ' + DN.sigR + ')' : '꺼짐') + ' · 4px 앞과 30° 넘게 어긋남 ' + (GO.stats.kink != null ? (GO.stats.kink * 100).toFixed(1) + '%' : '-') + ' (끄기 GRAIN_DENOISE.on=false)' +
        (STEER && GO.stats.stSupp && !GO.stats.stSupp.err ? ' · <b>구조텐서 보충</b> 무게 평균 ' + Math.round(GO.stats.stSupp.share * 100) + '% · 15° 넘게 바뀐 자리 ' + Math.round(GO.stats.stSupp.moved15 * 100) + '% · ' + GO.stats.stSupp.ms + 'ms (끄기 GABOR_ORIENT.stSupp=false)' : '') + (STEER ? ' · <b>조종 필터</b> 굵기 ' + GO.steerScales.join('|') + ' · 모음 σ' + GO.steerInt + 'px' + (GO.stats.steerMix ? ' · <b>굵기 섞기(region)</b> 넓은 일치도 ' + (GO.stats.steerMix.F != null ? GO.stats.steerMix.F.toFixed(2) : '-') + ' · 8px/4px 또렷함 ' + (GO.stats.steerMix.G != null ? GO.stats.steerMix.G.toFixed(2) : '-') + ' (예전 GABOR_ORIENT.steerMix=\'pick\')' : '') + ' · 8px 넘게 쓴 자리 ' + (GO.stats.steerBig != null ? Math.round(GO.stats.steerBig * 100) + '%' : '-') + ' · ' + GO.stats.steerMs + 'ms' + (GO.flowPre ? ' · 곧은 결 자리 결 따라 문지른 뒤 다시 읽음 ' + (GO.stats.flowOn != null ? Math.round(GO.stats.flowOn * 100) + '%(평균 ' + (+GO.stats.flowLenAvg).toFixed(1) + 'px · ' + GO.stats.flowMs + 'ms · 끄기 GABOR_ORIENT.flowPre=false)' : '-') : '') + ' (예전 가버: GABOR_ORIENT.engine=\'gabor\')' : '') + (STEER ? '' : ' · 파장 ' + lamUse + 'px') + (!STEER && GO.lamStat ? '(' + GO.lamStat.why + (GO.lamStat.coh4 != null ? ' · 조각 ' + GO.lamStat.patches + '개 ' + GO.lamStat.ms + 'ms · 일치도 4px ' + (+GO.lamStat.coh4).toFixed(2) + ' / 8px ' + (+GO.lamStat.coh8).toFixed(2) + ' · 굴곡 ' + (+GO.lamStat.curv4).toFixed(2) + ' / ' + (+GO.lamStat.curv8).toFixed(2) + '°/px' : '') + (GO.lamStat.mm4 ? ' · 4px ≈ ' + GO.lamStat.mm4.toFixed(1) + 'mm' : '') + ' · 끄기 GABOR_ORIENT.lamAuto=false)' : '') +
        (GO.stats.hl ? ' · <b>빛 반사</b> 빛 자리 ' + GO.stats.hl.hl + 'px(둘레 포함 ' + GO.stats.hl.zone + ' · 머리 ' + GO.stats.hl.px + ' · 밝기 문턱 ' + GO.stats.hl.thr.toFixed(2) + ') · 가는 굵기로 읽은 ' + GO.stats.hl.small + ' · 구조텐서 보충 뺀 ' + GO.stats.hl.stSkip + ' · 띠 가장자리와 나란해 버린 결 ' + GO.stats.hl.par + ' · 날아가 못 읽은 ' + GO.stats.hl.clip + ' · 명암 고르기 ' + (GO.lumNorm !== false ? '켜짐' : '꺼짐') + ' (끄기 GABOR_ORIENT.hl=false · .lumNorm=false)' : '') +
        ' · 사진 깨끗함 ' + (GO.stats.viewClean != null ? GO.stats.viewClean.toFixed(2) : '-') + (STEER ? '' : ' · 짧은 거리 결 일치도 ' + (GO.stats.localCoh != null ? GO.stats.localCoh.toFixed(2) : '-')) + (GO.smooth ? ' · 다듬기 늘 켬' : GO.stats.autoSmooth ? ' → <b>잡음 사진 — 다듬기 켬</b>(σ ' + GO.refineSig + '/' + GO.refineSigL + 'px · 기준 ' + (GO.autoCohMin || 0.8) + ' · 끄기 GABOR_ORIENT.autoSmooth=false)' : ' → 다듬기 안 함(일치도 기준 ' + (GO.autoCohMin || 0.8) + ' · 굴곡 ' + (isFinite(GO.stats.smoothCurv) ? GO.stats.smoothCurv.toFixed(2) : '-') + ' < ' + (GO.smoothCurvMax || 1.8) + '°/px일 때만)'));
    } catch (e) { console.warn(TAG + ' 실패 — 예전 방식 그대로', e); }
    return f;
  };
  console.log(TAG + ' 설치 — 사진 결을 ' + GO.n + '방향 가는 선 필터로 읽음(파장 ' + GO.lambda + 'px) · 끄기 GABOR_ORIENT.on=false');
  return GO;
})();

// 결방향 필드를 컬럼별 대표값으로 다운샘플 (가닥 렌더링에서 빠르게 참조하기 위함)
// 각 컬럼(x)에서 머리카락 마스크가 있는 y구간을 일정 간격으로 샘플링해 평균 방향 산출
function buildColumnOrientationSamples(angleField, coherenceField, maskBuf, w, h, samplesPerCol, flow){
  // (옛 64) 결을 3px마다 촘촘히 저장(SEG_ORIENT.dense) — 아래는 예전 방식(세로줄마다 samplesPerCol곳)
  if(typeof SEG_ORIENT !== 'undefined'){ const d = SEG_ORIENT._denseCols(angleField, coherenceField, maskBuf, w, h, samplesPerCol, flow); if(d) return d; }
  // colSamples[x] = [{y, angle, coherence, fx, fy, fc}, ...]  (y 오름차순)
  // fx,fy = 뿌리→끝 흐름 단위벡터(극성) · fc = 그 확신도. flow가 없으면 전부 0.
  const colSamples = new Array(w);
  for(let x=0;x<w;x++){
    const samples=[];
    let ys=[];
    for(let y=0;y<h;y++){ if(maskBuf[y*w+x]>0) ys.push(y); }
    if(ys.length===0){ colSamples[x]=samples; continue; }
    const step = Math.max(1, Math.floor(ys.length/samplesPerCol));
    for(let k=0;k<ys.length;k+=step){
      const y=ys[k], i=y*w+x;
      samples.push({y, angle:angleField[i], coherence:coherenceField[i],
                    fx: flow ? flow.fx[i] : 0, fy: flow ? flow.fy[i] : 0,
                    fc: flow ? flow.fc[i] : 0});
    }
    colSamples[x]=samples;
  }
  return colSamples;
}

// 특정 (x,y) 근방의 결방향을 컬럼 샘플에서 보간해서 반환 (가닥 그릴 때 사용)
function sampleOrientation(colSamples, x, w, y){
  // (옛 64) 촘촘히 저장된 사진은 위아래·옆 줄을 섞어 읽음(SEG_ORIENT)
  if(typeof SEG_ORIENT !== 'undefined'){ const r = SEG_ORIENT._sample(colSamples, x, w, y); if(r) return r; }
  const col = colSamples[Math.max(0,Math.min(w-1,Math.round(x)))];
  if(!col || col.length===0) return {angle:0, coherence:0};
  // y에 가장 가까운 두 샘플을 찾아 선형보간
  let lo=null, hi=null;
  for(let s of col){
    if(s.y<=y) lo=s;
    if(s.y>=y && !hi) hi=s;
  }
  if(lo && hi && lo!==hi){
    const t=(y-lo.y)/(hi.y-lo.y || 1);
    // 결방향은 "선분"이라 180도 주기성을 가짐 (+89도와 -89도는 사실상 같은 결).
    // hi.angle을 그대로 선형보간하면 -PI/2/+PI/2 경계를 넘나들 때 값이
    // 엉뚱하게 0(수평)으로 꺾여서, 뷰와 무관하게 고정된 높이에 가로 빗살
    // 아티팩트가 생김. hi.angle을 lo.angle과 가장 가까운 표현으로 맞춘 뒤 보간한다.
    let hiAngle = hi.angle;
    let diff = hiAngle - lo.angle;
    while(diff > Math.PI/2)  { hiAngle -= Math.PI; diff = hiAngle - lo.angle; }
    while(diff < -Math.PI/2) { hiAngle += Math.PI; diff = hiAngle - lo.angle; }
    /* 극성 벡터는 <b>벡터로</b> 섞는다 — 각도로 섞으면 360° 주기라 ±π 경계에서
       또 튄다(위 angle이 180° 때문에 겪은 것과 같은 함정, 한 바퀴 더 큰 버전). */
    const fx = (lo.fx||0) + (((hi.fx||0)) - (lo.fx||0))*t;
    const fy = (lo.fy||0) + (((hi.fy||0)) - (lo.fy||0))*t;
    const fl = Math.hypot(fx, fy);
    return {
      angle: lo.angle + diff*t,
      coherence: lo.coherence + (hi.coherence-lo.coherence)*t,
      fx: fl > 1e-6 ? fx/fl : 0, fy: fl > 1e-6 ? fy/fl : 0,
      // 섞으면서 서로 반대면 길이가 줄어든다 — 그 감쇠를 확신도에 그대로 반영
      fc: ((lo.fc||0) + (((hi.fc||0)) - (lo.fc||0))*t) * fl,
    };
  }
  return lo || hi || {angle:0, coherence:0, fx:0, fy:0, fc:0};
}

/* SEG_ORIENT (옛 64-seg-orient.js) — 머리 영역 다시 찾기 + 결 촘촘히 읽기 (2026-10-10b)
 *
 * ① 결 촘촘히 — 사용자: "그 예측 구간에서 튀는 게 생길 수도 있나?"
 *   지금(04번): 사진 세로줄마다 그 줄의 머리 픽셀 중 12곳만 결을 저장하고, 꺼낼 때 가장 가까운 줄 하나에서 위아래 두 점 사이를 직선으로 메움.
 *     단발 옆머리 줄이면 2~3cm마다 한 점 → 가마·가르마가 뭉개지고, 줄마다 점 자리가 달라 옆으로 걸을 때 결이 튀고,
 *     머리-피부-머리로 끊긴 줄은 틈을 건너 메움.
 *   지금: 결은 이미 모든 픽셀에서 계산돼 있음(버리고 있었음) → orientStepPx(3)픽셀마다 저장.
 *     꺼낼 때: 위아래 두 점은 바로 찾아감(점이 많아져도 빠름) · 옆 줄 둘을 섞음(결은 두 배 각으로 섞어 ±90° 경계에서 안 튐)
 *     · 틈(머리가 끊긴 자리)은 건너지 않고 "모름"(또렷함 0) — 기르는 쪽이 직전 방향을 이어 감.
 *     예전에 저장된 사진(12곳)은 예전처럼 메움(틈 규칙은 촘촘한 줄에만).
 * ② 머리 영역 다시 찾기 — 사용자: "세그멘테이션에서 빠지는 헤어들이 간혹 있거든? 크게 한번 잡고 나서 내부 헤어와 비슷한 것 재탐색하는 게 있나?"
 *   지금(03b번): 영역을 4픽셀 넓혀 "일반적인 머리색 + 결 무늬"면 넣음 → 이 손님 머리색이 아니라 일반 규칙이라 광택·밝은 머리·그림자에서 빠짐.
 *   지금: 영역이 정해진 직후(가장 큰 덩어리만 남긴 뒤)
 *     1) 가장자리를 깎은 안쪽 = "확실한 머리" → 이 손님 머리색을 배움(보통 머리 + 밝은 광택 두 무리, 밝기·색 성분의 평균과 퍼짐)
 *     2) 경계 바깥 띠(사진 폭의 segBand) 안에서, 기존 머리와 이어져 있고 · 이 손님 머리색에 들고 · 결 무늬가 있는 픽셀을 넣음(번져 나감)
 *     3) 머리 안의 구멍(바깥과 안 이어진 빈자리, 머리 넓이의 holeMax 이하)은 이 손님 머리색이거나 같은 색 성분에 더 밝으면(광택) 채움 — 광택을 두피로 센 자리
 *   이어진 것만 넣으므로 멀리 있는 비슷한 색(옷·배경)은 안 들어옴.
 * 끄기: SEG_ORIENT.dense=false · SEG_ORIENT.regrow=false (사진을 새로 분석할 때부터)
 * 넣는 자리: index.html에서 63-hair-look.js 다음. 사진을 분석하는 순간에 적용되므로 "저장한 사진 쓰기"로 불러온 사진에는 안 걸림 — 새로 찍거나 다시 분석.
 * 자리: 04, 파일 끝. 원래 함수에서 부르는 곳 —
 *   · buildColumnOrientationSamples · sampleOrientation · toGrayscale(04) — ① 결 촘촘히
 *   · keepLargestComponents(03b) 끝 — ② 머리 영역 다시 찾기 · fillUnseenRootCells(13c) 끝 — ③ 뿌리 고르게
 *   · adjustStrandGeom(17b) 맨 바깥 끝 — ④ 페이드를 원본 머리에도 · adjFilterSig 꼬리표 · perfPanelLines(18) 끝 줄
 *   (같은 파일에 있던 얼굴 막음 끄기는 13b HAIR_OCC3D.faceVeto 기본값, 맨 마네킹 맞추기는 17a toggleMannequin, 페이드 높이 구역은 17b FADE_ZONE)
 */
var SEG_ORIENT = (function () {
  'use strict';
  var W = window, TAG = '[영역·결 보강]';
  var SO = Object.assign({
    dense: true, orientStepPx: 3, gapK: 3, blendCols: true,
    regrow: true, segBand: 0.02, coreErode: 0.006, colorK: 2.6, glossQ: 0.85, texR: 2, holeMax: 0.15, cohMin: 0.5, minCore: 400
  }, W.SEG_ORIENT || {});
  var S = SO.stats = { views: [], dense: 0, samples: 0, err: null };

  /* ---------------- ① 결 촘촘히 ---------------- */
  /* buildColumnOrientationSamples(04) 맨 앞 — 촘촘히 저장한 줄들(아니면 null → 원래 본문) */
  SO._denseCols = function (angle, coh, mask, Wd, Hd, n, extra) {
    if (!SO.dense) return null;
    try {
      var step = Math.max(1, SO.orientStepPx | 0), cols = new Array(Wd), x, y, k, list, run, cnt = 0;
      for (x = 0; x < Wd; x++) {
        list = []; run = -1e9;
        for (y = 0; y < Hd; y++) {
          k = y * Wd + x; if (!(mask[k] > 0)) continue;
          if (y - run >= step) {
            list.push({ y: y, angle: angle[k], coherence: coh[k], fx: extra ? extra.fx[k] : 0, fy: extra ? extra.fy[k] : 0, fc: extra ? extra.fc[k] : 0 });
            run = y; cnt++;
          }
        }
        list._dense = step; cols[x] = list;
      }
      S.dense++; S.samples += cnt; if (S.dense <= 4) console.log(TAG + ' 결 촘촘히 저장 — ' + Wd + '×' + Hd + ' · 점 ' + cnt + '개(' + step + 'px마다)');
      return cols;
    } catch (e) { S.err = '결 저장: ' + (e && e.message || e); return null; }
  };
  function at1(col, Y) {                       // 한 줄에서 Y 자리의 결 — 위아래 두 점(바로 찾아감) · 틈은 안 건넘
    var n = col.length; if (!n) return null;
    var lo = 0, hi = n - 1, m;
    if (Y <= col[0].y) { return col._dense && col[0].y - Y > col._dense * SO.gapK ? null : col[0]; }
    if (Y >= col[n - 1].y) { return col._dense && Y - col[n - 1].y > col._dense * SO.gapK ? null : col[n - 1]; }
    while (hi - lo > 1) { m = (lo + hi) >> 1; if (col[m].y <= Y) lo = m; else hi = m; }
    var a = col[lo], b = col[hi];
    if (col._dense && b.y - a.y > col._dense * SO.gapK) {        // 머리가 끊긴 자리 — 가까운 쪽이 가까우면 그것, 아니면 모름
      if (Y - a.y <= col._dense * 1.5) return a; if (b.y - Y <= col._dense * 1.5) return b; return null;
    }
    var t = (Y - a.y) / ((b.y - a.y) || 1), ba = b.angle, d = ba - a.angle;
    while (d > Math.PI / 2) { ba -= Math.PI; d = ba - a.angle; }
    while (d < -Math.PI / 2) { ba += Math.PI; d = ba - a.angle; }
    var fx = (a.fx || 0) + ((b.fx || 0) - (a.fx || 0)) * t, fy = (a.fy || 0) + ((b.fy || 0) - (a.fy || 0)) * t, fl = Math.hypot(fx, fy);
    return { angle: a.angle + d * t, coherence: a.coherence + (b.coherence - a.coherence) * t, fx: fl > 1e-6 ? fx / fl : 0, fy: fl > 1e-6 ? fy / fl : 0, fc: ((a.fc || 0) + ((b.fc || 0) - (a.fc || 0)) * t) * fl };
  }
  var NONE = { angle: 0, coherence: 0, fx: 0, fy: 0, fc: 0 };
  /* sampleOrientation(04) 맨 앞 — 촘촘히 저장된 사진이면 그 값(아니면 null → 원래 본문) */
  SO._sample = function (ori, X, Wd, Y) {
    if (!ori) return null;
    var x0 = Math.max(0, Math.min(Wd - 1, Math.round(X))), c0 = ori[x0];
    if (!c0 || !c0._dense) return null;   // 예전 방식으로 저장된 사진
    if (!SO.blendCols) return at1(c0, Y) || NONE;
    var xf = Math.max(0, Math.min(Wd - 1, X)), xa = Math.floor(xf), xb = Math.min(Wd - 1, xa + 1), t = xf - xa;
    var A = ori[xa] ? at1(ori[xa], Y) : null, B = (xb !== xa && ori[xb]) ? at1(ori[xb], Y) : null;
    if (!A && !B) return NONE; if (!A) return B; if (!B || t < 1e-3) return A; if (t > 0.999) return B;
    var wa = (1 - t) * (A.coherence + 1e-3), wb = t * (B.coherence + 1e-3);
    var cx = wa * Math.cos(2 * A.angle) + wb * Math.cos(2 * B.angle), sy = wa * Math.sin(2 * A.angle) + wb * Math.sin(2 * B.angle);
    var ang = 0.5 * Math.atan2(sy, cx);
    var fx = (1 - t) * (A.fx || 0) + t * (B.fx || 0), fy = (1 - t) * (A.fy || 0) + t * (B.fy || 0), fl = Math.hypot(fx, fy);
    return { angle: ang, coherence: (1 - t) * A.coherence + t * B.coherence, fx: fl > 1e-6 ? fx / fl : 0, fy: fl > 1e-6 ? fy / fl : 0, fc: ((1 - t) * (A.fc || 0) + t * (B.fc || 0)) * fl };
  };

  /* ---------------- ② 머리 영역 다시 찾기 ---------------- */
  var last = null;                                   // 03b가 영역을 만들 때 넘긴 사진(RGBA)
  SO._noteGray = function (rgba, Wd, Hd, g) {   // toGrayscale(04) 끝 — 03b가 영역을 만들 때 넘긴 사진 기억
    try { if (rgba && rgba.length === Wd * Hd * 4) last = { rgba: rgba, W: Wd, H: Hd, gray: g }; } catch(e){FALLBACK.err('04:1061',e)}
  };
  // (2026-10-10b) 03b가 toGrayscale을 늘 부르는 건 아니어서(실측: 다시 찾기가 한 번도 안 걸림) — 캔버스에서 픽셀을 읽을 때도 기억
  try {
    var CR = W.CanvasRenderingContext2D && W.CanvasRenderingContext2D.prototype, origGID = CR && CR.getImageData;
    if (origGID) CR.getImageData = function (sx, sy, sw, sh) {
      var im = origGID.apply(this, arguments);
      try { if (im && im.data && im.width * im.height * 4 === im.data.length && im.width >= 64 && im.height >= 64) lastGID = { rgba: im.data, W: im.width, H: im.height, gray: null }; } catch(e){FALLBACK.err('04:1068',e)}
      return im;
    };
  } catch(e){FALLBACK.err('04:1071',e)}
  var lastGID = null, noImg = 0;
  function feats(r, g, b) { return [0.299 * r + 0.587 * g + 0.114 * b, r - g, g - b]; }
  function stats(list) {
    var n = list.length / 3, m = [0, 0, 0], v = [0, 0, 0], i, j;
    for (i = 0; i < n; i++) for (j = 0; j < 3; j++) m[j] += list[i * 3 + j];
    for (j = 0; j < 3; j++) m[j] /= Math.max(1, n);
    for (i = 0; i < n; i++) for (j = 0; j < 3; j++) { var d = list[i * 3 + j] - m[j]; v[j] += d * d; }
    for (j = 0; j < 3; j++) v[j] = Math.max(j === 0 ? 36 : 9, v[j] / Math.max(1, n));
    return { m: m, s: v.map(Math.sqrt), n: n };
  }
  function inModel(md, f, k) { var d = 0, j; for (j = 0; j < 3; j++) { var z = (f[j] - md.m[j]) / md.s[j]; d += z * z; } return d <= k * k * 3; }
  function regrowMask(M, im) {
    var Wd = im.W, Hd = im.H, N = Wd * Hd, rgba = im.rgba, i, x, y, k;
    var er = Math.max(2, Math.round(Wd * SO.coreErode)), core = typeof W.erode === 'function' ? W.erode(M, Wd, Hd, er) : M;
    // 1) 이 손님 머리색
    var L = [], all = [];
    for (i = 0; i < N; i += 2) if (core[i] > 0) { var f = feats(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]); all.push(f); L.push(f[0]); }
    if (all.length < SO.minCore) return { M: M, note: '확실한 머리가 적어 건너뜀(' + all.length + ')' };
    L.sort(function (a, b) { return a - b; });
    var lq = L[Math.floor(L.length * SO.glossQ)], base = [], glos = [];
    all.forEach(function (f) { (f[0] <= lq ? base : glos).push(f[0], f[1], f[2]); });
    var mB = stats(base), mG = glos.length >= 30 ? stats(glos) : null;
    function hairLike(p) { var f = feats(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]); return inModel(mB, f, SO.colorK) || (mG && inModel(mG, f, SO.colorK)); }
    function holeLike(p) {                         // 사방이 머리인 구멍 — 같은 색 성분인데 더 밝음(광택 띠)도 머리로
      var f = feats(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]);
      return f[0] >= mB.m[0] - mB.s[0] && Math.abs(f[1] - mB.m[1]) <= SO.colorK * mB.s[1] + 0.25 * Math.max(0, f[0] - mB.m[0]) * Math.abs(mB.m[1]) / Math.max(1, mB.m[0]) + 6
        && Math.abs(f[2] - mB.m[2]) <= SO.colorK * mB.s[2] + 0.25 * Math.max(0, f[0] - mB.m[0]) * Math.abs(mB.m[2]) / Math.max(1, mB.m[0]) + 6;
    }
    var gray = im.gray || (typeof origGray === 'function' ? origGray(rgba, Wd, Hd) : null);
    function cohAt(p) {                            // 결 무늬가 한 방향으로 또렷한가(구조 텐서, 5×5) — 머리카락은 높고, 잡음·민무늬는 낮음
      if (!gray) return 1; var px = p % Wd, py = (p / Wd) | 0, r = 2, jxx = 0, jyy = 0, jxy = 0, xx, yy;
      if (px < r + 1 || py < r + 1 || px >= Wd - r - 1 || py >= Hd - r - 1) return 0;
      for (yy = py - r; yy <= py + r; yy++) for (xx = px - r; xx <= px + r; xx++) {
        var k2 = yy * Wd + xx, gx = (gray[k2 + 1] - gray[k2 - 1]) * 0.5, gy = (gray[k2 + Wd] - gray[k2 - Wd]) * 0.5;
        jxx += gx * gx; jyy += gy * gy; jxy += gx * gy;
      }
      var tr = jxx + jyy; if (tr < 1e-6) return 0;
      return Math.sqrt((jxx - jyy) * (jxx - jyy) + 4 * jxy * jxy) / tr;
    }
    function tex(p) {
      if (gray && cohAt(p) < SO.cohMin) return false;
      if (!gray || typeof W.hasHairTexture !== 'function') return true; return W.hasHairTexture(gray, Wd, Hd, p % Wd, (p / Wd) | 0, SO.texR);
    }
    var out = new Uint8Array(N); for (i = 0; i < N; i++) out[i] = M[i] > 0 ? 255 : 0;
    // 2) 경계 바깥 띠로 번져 나감(이어진 것만)
    var band = Math.max(3, Math.round(Wd * SO.segBand)), dil = typeof W.dilate === 'function' ? W.dilate(M, Wd, Hd, band) : null, added = 0;
    /* (2026-11-02) 세그 기준을 0.5 미만(0.05)으로 내렸으면 띠 번지기는 안 함 — 13:27 디버그: 0.05 경계에 섞인 배경이 '머리색' 모형을 넓혀(±21→±53)
       배경까지 band(10px) 고리로 붙음(확신도 0.05 미만인데 마스크 33,065px) → 흰 선이 머리 위·옆으로 넓게. 0.05가 이미 띠가 하던 일을 함. 켜기 SEG_ORIENT.bandLowThr=true */
    if (dil && typeof W.__segThr === 'number' && W.__segThr < 0.5 && !SO.bandLowThr) dil = null;
    /* (2026-11-07 noband) 띠 번지기 기본 끔 — 사용자: "일단 꺼봐" · 세그멘터 확신도를 안 보고 색·결만으로 넣어, 앞머리 옆 이마처럼 세그멘터가 머리 아님으로 본 자리도 들어감. 켜기 SEG_ORIENT.band=true */
    if (dil && SO.band !== true) dil = null;
    if (dil) {
      var q = new Int32Array(N), qh = 0, qt = 0, seen = new Uint8Array(N);
      for (y = 1; y < Hd - 1; y++) for (x = 1; x < Wd - 1; x++) { k = y * Wd + x; if (out[k] && (!out[k - 1] || !out[k + 1] || !out[k - Wd] || !out[k + Wd])) { q[qt++] = k; seen[k] = 1; } }
      while (qh < qt) {
        var p = q[qh++], px = p % Wd, py = (p / Wd) | 0, nb = [p - 1, p + 1, p - Wd, p + Wd], j2;
        for (j2 = 0; j2 < 4; j2++) {
          var c = nb[j2]; if (c < 0 || c >= N || seen[c]) continue;
          var cx2 = c % Wd; if (Math.abs(cx2 - px) > 1) continue;
          seen[c] = 1;
          if (out[c] || !dil[c]) continue;
          if (hairLike(c) && tex(c)) { out[c] = 255; added++; if (qt < N) q[qt++] = c; }
        }
      }
    }
    // 3) 안쪽 구멍(바깥과 안 이어진 빈자리) — 작은 것만, 이 손님 머리색이면
    var reach = new Uint8Array(N), st2 = [], filled = 0, holes = 0, holeNoTex = 0;
    for (x = 0; x < Wd; x++) { st2.push(x, (Hd - 1) * Wd + x); } for (y = 0; y < Hd; y++) { st2.push(y * Wd, y * Wd + Wd - 1); }
    while (st2.length) { var e = st2.pop(); if (e < 0 || e >= N || reach[e] || out[e]) continue; reach[e] = 1; var ex = e % Wd; if (ex > 0) st2.push(e - 1); if (ex < Wd - 1) st2.push(e + 1); st2.push(e - Wd, e + Wd); }
    var mArea = 0; for (i = 0; i < N; i++) if (M[i] > 0) mArea++;
    var lab = new Int32Array(N), cap = SO.holeMax * mArea;
    for (i = 0; i < N; i++) {
      if (out[i] || reach[i] || lab[i]) continue;
      holes++; var comp = [], st3 = [i]; lab[i] = holes;
      while (st3.length) { var h = st3.pop(); comp.push(h); var hx = h % Wd, nn = [hx > 0 ? h - 1 : -1, hx < Wd - 1 ? h + 1 : -1, h - Wd, h + Wd]; for (var j3 = 0; j3 < 4; j3++) { var c3 = nn[j3]; if (c3 < 0 || c3 >= N || out[c3] || reach[c3] || lab[c3]) continue; lab[c3] = holes; st3.push(c3); } }
      if (comp.length > cap) continue;
      /* (2026-11-07 holetex) 구멍도 경계 띠(2단계)처럼 결 무늬가 있어야 채움 — 사용자: 앞머리 사이 이마가 머리로 채워짐(clotheschange는 비어 있음)
         이마 살은 머리보다 밝아 '광택'(holeLike)으로 통과했음 · 광택 띠는 머리카락이라 결 무늬가 있고 맨살은 매끈함. 되돌리기 SEG_ORIENT.holeTex=false */
      comp.forEach(function (h2) { if (hairLike(h2) || holeLike(h2)) { if (SO.holeTex !== false && !tex(h2)) { holeNoTex++; return; } out[h2] = 255; filled++; } });
    }
    var before = 0, after = 0; for (i = 0; i < N; i++) { if (M[i] > 0) before++; if (out[i]) after++; }
    return { M: out, added: added, filled: filled, holeNoTex: holeNoTex, before: before, after: after, model: { L: Math.round(mB.m[0]), Ls: Math.round(mB.s[0]), gloss: mG ? Math.round(mG.m[0]) : null } };
  }
  SO._regrowMask = function (R, Wd, Hd, frac) {   // keepLargestComponents(03b) 끝 — R = 큰 덩어리만 남긴 영역
    if (!SO.regrow || frac !== 0.03) return R;
    var im = (last && last.W === Wd && last.H === Hd) ? last : (lastGID && lastGID.W === Wd && lastGID.H === Hd) ? lastGID : null;
    if (!im) { noImg++; if (noImg <= 4) console.log(TAG + ' 머리 영역 다시 찾기 — 이 사진의 픽셀을 못 찾아 건너뜀(' + Wd + '×' + Hd + ')'); return R; }
    try {
      var t0 = performance.now(), r = regrowMask(R, im);
      var info = { ms: Math.round(performance.now() - t0), added: r.added || 0, filled: r.filled || 0, holeNoTex: r.holeNoTex || 0, before: r.before || 0, after: r.after || 0, model: r.model || null, note: r.note || '', Wd: Wd, Hd: Hd, band: Math.max(3, Math.round(Wd * SO.segBand)) };
      S.views.push(info); if (S.views.length > 8) S.views.shift();
      console.log(TAG + ' 머리 영역 다시 찾기 [사진 ' + Wd + '×' + Hd + 'px · 경계 띠 band ' + info.band + 'px = 폭×' + SO.segBand + '] — ' + (r.note || ('경계 밖에서 넣은 픽셀 ' + info.added + ' · 안쪽 구멍 채움 ' + info.filled + (info.holeNoTex ? '(결 무늬 없어 안 채움 ' + info.holeNoTex + ' — 끄기 SEG_ORIENT.holeTex=false)' : '') + ' · 영역 ' + info.before + ' → ' + info.after + 'px(+' + ((info.after / Math.max(1, info.before) - 1) * 100).toFixed(1) + '%) · 이 손님 머리색 밝기 ' + (r.model ? r.model.L + '±' + r.model.Ls + (r.model.gloss != null ? ' · 광택 ' + r.model.gloss : '') : '-') + ' · ' + info.ms + 'ms')));
      last = null; lastGID = null;
      if (r.M === R) return R;
      // 원래 배열 형식에 맞춰 돌려줌
      var out = new (R.constructor || Uint8Array)(R.length); for (var i = 0; i < R.length; i++) out[i] = r.M[i] ? (R[i] > 0 ? R[i] : 255) : 0;
      return out;
    } catch (e) { S.err = '영역: ' + (e && e.message || e); console.warn(TAG + ' 영역 다시 찾기 실패', e); return R; }
  };

  /* ---------------- ③ 뿌리 고르게 (2026-10-10b) ----------------
   * 사용자: "roots 켜서 찍었는데 비는 곳들이 자꾸 나와. 듬성듬성하거나 대머리로 판정된 곳이 아니면 뿌리가 균일하게 채워져야 될 것 같아"
   * 실측(남자분): 머리가 있는 칸 안에 밀도 0.15 미만 칸이 섬처럼 박혀 있음 — 옆머리 귀 위 세로 띠, 뒤 정수리 옆 덩어리, 맨 위.
   *   사진의 광택·그림자를 "숱 없음"으로 센 자리(로그의 광택 보정이 다 못 되돌린 것)로 보임.
   * 지금: 뿌리 밀도를 다 만든 직후(13b/13c의 fillUnseenRootCells 뒤) — 머리가 있는 칸(두피 밖 아님) 중 밀도가 보통(잰 칸의 중앙값)의 rootLow 미만인 칸을
   *   이어진 덩어리로 묶어, 덩어리 넓이(실제 두피 넓이 — 정수리 꼭대기 칸은 작음)가 머리 넓이의 rootBaldArea 미만이면 보통의 rootFill배로 채움.
   *   그보다 큰 덩어리이면서 거의 비어 있으면(평균 rootBaldDen 미만) 진짜 빈 자리(대머리·M자)로 보고 그대로 둠.
   */
  Object.assign(SO, Object.assign({ rootFix: false /* (2026-11-08d) 끔 — 가림 장치(결과를 사후에 고쳐 원인을 가림) — 뿌리 밀도 낮은 칸을 보통 밀도로 채움 */, rootLow: 0.6, rootFill: 0.95, rootBaldArea: 0.04, rootBaldDen: 0.12 }, W.SEG_ORIENT_ROOT || {}));
  S.roots = [];
  SO._fillRoots = function (ro, r) {   // fillUnseenRootCells(13c) 끝
    if (!SO.rootFix) return r;
    try {
      var NT = ro.NT, NP = ro.NP, den = ro.den, est = ro.est, N = NT * NP, OFFv = typeof EST_OFFSCALP !== 'undefined' ? EST_OFFSCALP : 3, i;
      if (!den || !est) return r;
      var area = new Float64Array(N), meas = [], hairA = 0;
      for (i = 0; i < N; i++) { var row = (i / NT) | 0; area[i] = Math.sin((row + 0.5) / NP * Math.PI); if (est[i] !== OFFv && den[i] >= 0) { hairA += area[i]; if (est[i] === 0) meas.push(den[i]); } }
      if (meas.length < 20) return r;
      meas.sort(function (a, b) { return a - b; });
      var base = meas[meas.length >> 1], low = base * SO.rootLow, lab = new Int32Array(N), nl = 0, filled = 0, kept = 0, keptCells = 0;
      for (i = 0; i < N; i++) {
        if (lab[i] || est[i] === OFFv || !(den[i] < low)) continue;
        nl++; var comp = [], st = [i]; lab[i] = nl;
        while (st.length) {
          var c = st.pop(); comp.push(c); var cr = (c / NT) | 0, cc = c % NT;
          var nb = [cr > 0 ? c - NT : -1, cr < NP - 1 ? c + NT : -1, cr * NT + (cc + 1) % NT, cr * NT + (cc - 1 + NT) % NT];
          for (var j = 0; j < 4; j++) { var q = nb[j]; if (q < 0 || lab[q] || est[q] === OFFv || !(den[q] < low)) continue; lab[q] = nl; st.push(q); }
        }
        var A = 0, dsum = 0; comp.forEach(function (c2) { A += area[c2]; dsum += den[c2] * area[c2]; });
        if (A >= SO.rootBaldArea * hairA && dsum / Math.max(1e-9, A) < SO.rootBaldDen) { kept++; keptCells += comp.length; continue; }
        comp.forEach(function (c2) { den[c2] = Math.max(den[c2], base * SO.rootFill); filled++; });
      }
      var info = { base: +base.toFixed(2), filled: filled, groups: nl, keptGroups: kept, keptCells: keptCells };
      S.roots.push(info); if (S.roots.length > 4) S.roots.shift();
      console.log(TAG + ' 뿌리 고르게 — 보통 밀도 ' + info.base + ' · 낮은 칸 덩어리 ' + nl + '개 중 채운 칸 ' + filled + ' · 넓고 비어 있어 그대로 둔 덩어리 ' + kept + '개(' + keptCells + '칸 — 대머리·M자로 봄) · 끄기 SEG_ORIENT.rootFix=false');
    } catch (e) { S.err = '뿌리: ' + (e && e.message || e); }
    return r;
  };

  /* ---------------- ④ 페이드가 다시 기른 머리·결 표 머리에도 먹게 (2026-10-10c) ----------------
   * 사용자: "페이드가 왜 안 먹어? 직접 조정해도 안 먹어"
   * 원인: 페이드(17b fadeCutLen)는 마네킹 가닥을 자르는 길에만 들어 있음. 원본 머리(다시 기른 가닥 · 결 표대로 만든 가닥)는
   *   42·59번이 따로 모양을 만들어서 그 길을 안 지나감 → 토글·슬라이더를 움직여도 그대로.
   * 지금: 가닥 모양이 다 만들어진 뒤(맨 바깥) 같은 페이드 식으로 길이를 한 번 더 누름. 이미 잘린 가닥(마네킹 길)은 식이 "지금 길이와 페이드 길이 중 짧은 쪽"이라 그대로. */
  SO.fadeAll = true; S.fadeCut = 0; var FADE_SECS = { temple: 1, side: 1, occipital: 1, nape: 1 };
  SO._fadeAll = function (st, out) {   // adjustStrandGeom(17b) 맨 바깥 끝
    try {
      if (!SO.fadeAll || !out || out.length < 2 || !st || !st.pts || !st.sec) return out;
      if (!FADE_SECS[st.sec]) return out;                                   // 앱의 페이드와 같은 구역만(관자·옆·후두·목덜미)
      var fd = state.fade; if (!fd || !fd.enabled || typeof W.fadeCutLen !== 'function' || typeof W.sectionCutGuide !== 'function') return out;
      var sl = state.sections && state.sections[st.sec] ? state.sections[st.sec].length : 50;
      var gd = W.sectionCutGuide(st.sec, sl); if (!gd) return out;
      var L = 0, i; for (i = 1; i < out.length; i++) L += Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y, out[i].z - out[i - 1].z);
      if (!(L > 1e-6)) return out;
      var Lf = W.fadeCutLen(st, gd, L);
      if (!(Lf < L * 0.995)) return out;
      var acc = 0, res = [out[0]];
      for (i = 1; i < out.length; i++) {
        var d = Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y, out[i].z - out[i - 1].z);
        if (acc + d >= Lf) { var t = (Lf - acc) / Math.max(1e-9, d); res.push({ x: out[i - 1].x + (out[i].x - out[i - 1].x) * t, y: out[i - 1].y + (out[i].y - out[i - 1].y) * t, z: out[i - 1].z + (out[i].z - out[i - 1].z) * t }); break; }
        acc += d; res.push(out[i]);
      }
      if (res.length < 2) res.push(out[1]);
      for (var k in out) if (!/^\d+$/.test(k)) { try { res[k] = out[k]; } catch(e){FALLBACK.err('04:1235',e)} }   // 붙어 있던 표시(_pre 등)
      S.fadeCut++;
      return res;
    } catch (e) { return out; }
  };
  SO._sigTail = function () {   // adjFilterSig(17b) 끝
    try { var fd = state.fade; return '|fdA' + (SO.fadeAll && fd && fd.enabled ? [fd.height, fd.guard, fd.taper, fd.blendWidth, fd.disc].join(',') : 0); } catch (e) { return ''; }
  };

  SO.lines = function () {
    var L = [TAG + ' 결 촘촘히 ' + (SO.dense ? '켜짐(' + SO.orientStepPx + 'px마다 · 옆 줄 섞기 ' + (SO.blendCols ? '켬' : '끔') + ' · 저장한 사진 ' + S.dense + '장 · 점 ' + S.samples + ')' : '꺼짐') +
      ' · 영역 다시 찾기 ' + (SO.regrow ? '켜짐' : '꺼짐') + ' · 페이드(원본 머리에도) ' + (SO.fadeAll ? '켜짐(자른 가닥 ' + S.fadeCut + ')' : '꺼짐') + ' · 뿌리 고르게 ' + (SO.rootFix ? '켜짐' + (S.roots.length ? '(채운 칸 ' + S.roots[S.roots.length - 1].filled + ')' : '') : '꺼짐') + (S.err ? ' · ⚠ ' + S.err : '')];
    S.views.forEach(function (v, i) { L.push('  사진 ' + (i + 1) + ': ' + (v.note || ('+' + v.added + ' · 구멍 ' + v.filled + ' · ' + v.before + '→' + v.after + 'px · ' + v.ms + 'ms'))); });
    return L;
  };
  console.log(TAG + ' 설치 — 사진 결을 ' + SO.orientStepPx + 'px마다 저장(예전: 세로줄마다 12곳) · 머리 영역을 이 손님 머리색·결 무늬로 다시 찾음. 새로 분석하는 사진부터 적용 · 끄기 SEG_ORIENT.dense=false / .regrow=false');
  return SO;
})();

/* ══════════════════════════════════════════════════════════════════
   GRAIN_HIRES (2026-11-03) — 결은 원본 해상도로 읽고, 결과만 분석 크기로 모음
   사용자: "계산할 때는 원본 해상도로 계산하고, 보여주기 위해 표시하는 사진만 해상도 줄여서" · "계산하기나 시간을 너무 잡아먹지 않는 선에서 최고해상도로"
   예전: 분석 사진은 긴 변 800(SUBJECT_ZOOM 상자 = 머리 폭의 3.35배 높이) → 원본이 좋아도 머리 폭 ≈ 240px에서 멈춤.
   지금(03b computeOrientation 직전): 원본에서 머리 둘레 상자만 잘라 배율 s(≤ 원본이 가진 만큼 · ≤ maxUp · 잘라낸 픽셀 ≤ maxPx)로 결을 읽음 →
     분석 사진 한 칸 = s×s 칸의 이중각 평균으로 모음(뒤 단계는 지금과 같은 좌표·같은 자료).
   px로 정한 다듬기·선 모양 값은 s배(같은 cm를 보게) · 가는 무늬 필터(파장 4px)만 그대로(더 가는 결을 봄).
   선 모양 값(파장·진폭·휘어짐·머리 위아래)은 분석 px로 되돌려 둠 — 17b가 cm로 바꿀 때 같은 배율.
   끄기 GRAIN_HIRES.on=false · 예산 GRAIN_HIRES.maxPx(잘라 읽는 픽셀 수) · 진단 GRAIN_HIRES.stats
   ══════════════════════════════════════════════════════════════════ */
var GRAIN_HIRES = Object.assign({ on: true, maxPx: 700000, maxUp: 3, minGain: 1.15, pad: 8, _inHi: false, stats: {} }, (typeof window !== 'undefined' && window.GRAIN_HIRES) || {});
/* 배율 정하기 — kOrig: 분석 1px당 원본 px · bw,bh: 머리 상자(분석 px) */
GRAIN_HIRES.scaleFor = function (kOrig, bw, bh) {
  /* (2026-11-07 native) 결은 항상 원본 픽셀에서 — 사용자: "3배한도만 걸고, 그보다 작을 때는 다 원본에서 읽자"
     원본이 분석 사진보다 크면 원본 해상도(최대 maxUp=3배), 작으면(키워 쓴 생성사진 등) 원본 해상도로 줄여서(키울 때 생긴 계단을 안 읽음).
     예전 픽셀 예산(maxPx 70만)과 '1.15배 미만이면 분석 사진 그대로' 문턱은 안 씀 · 끄기 GRAIN_HIRES.native=false(예전 규칙) */
  var G = GRAIN_HIRES;
  if (G.native === false) { var sB = Math.sqrt(G.maxPx / Math.max(1, bw * bh)), s0 = Math.min(kOrig, sB, G.maxUp); return s0 >= G.minGain ? s0 : 0; }
  if (!(kOrig > 0)) return 0;
  var s = Math.max(0.2, Math.min(kOrig, G.maxUp));
  return Math.abs(s - 1) < 0.02 ? 0 : s;
};
/* 잘라 읽기 — cropPx/cropMask(cw×ch, 배율 s, 분석 좌표 (bx0,by0)에서 시작) → 분석 크기(w×h) 결 {angle, coherence} */
GRAIN_HIRES.readCrop = function (cropPx, cropMask, cw, ch, s, bx0, by0, w, h, maskBuf) {
  var G = GRAIN_HIRES, GO = (typeof GABOR_ORIENT !== 'undefined') ? GABOR_ORIENT : null, saved = {}, keys = ['refineSig', 'refineSigL', 'curvLook', 'pathSmooth', 'shapeStep', 'shapeMaxLen', 'shapeMinLen'];
  if (GO) keys.forEach(function (k) { saved[k] = GO[k]; if (typeof GO[k] === 'number') GO[k] = GO[k] * s; });
  if (GO && GO.shapeStep) GO.shapeStep = Math.max(1, Math.round(GO.shapeStep));
  G._inHi = true; var f;
  try { f = computeHairOrientationField(cropPx, cropMask, cw, ch); }
  finally { G._inHi = false; if (GO) keys.forEach(function (k) { GO[k] = saved[k]; }); }
  var N = w * h, A = new Float32Array(N), C = new Float32Array(N), x, y;
  /* (2026-11-07 interp) 원본이 작아 줄여 읽은 경우(s < 1) — 분석 1px이 원본 1px보다 작아, 칸마다 원본 한 픽셀 값을 그대로 복사하면 결이 1/s px 블록(계단)이 됨.
     → 원본 픽셀 중심 4개 사이를 위치 비율로 이음(쌍선형 · 결은 앞뒤 없는 선이라 각도 ×2 벡터로 섞음 · 원본 머리 영역 밖 칸은 뺌). 원본에서 잰 값만 씀.
     사용자: 보간 — 원본 값 사이만 매끄럽게. 끄기 GRAIN_HIRES.interp=false */
  if (s < 1 && G.interp !== false) {
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      var ii = y * w + x; if (!maskBuf[ii]) continue;
      var fu = (x + 0.5 - bx0) * s - 0.5, fv = (y + 0.5 - by0) * s - 0.5, iu = Math.floor(fu), iv = Math.floor(fv), du = fu - iu, dv = fv - iv;
      var cs2 = 0, sn2 = 0, cc2 = 0, ww = 0, a1, b1;
      for (b1 = 0; b1 < 2; b1++) for (a1 = 0; a1 < 2; a1++) {
        var uu = iu + a1, vv = iv + b1; if (uu < 0 || vv < 0 || uu >= cw || vv >= ch) continue;
        var jj = vv * cw + uu; if (!cropMask[jj]) continue;
        var wq = (a1 ? du : 1 - du) * (b1 ? dv : 1 - dv); if (wq <= 0) continue;
        var aa = f.angle[jj], kk = (f.coherence[jj] + 1e-3) * wq; cs2 += Math.cos(2 * aa) * kk; sn2 += Math.sin(2 * aa) * kk; cc2 += f.coherence[jj] * wq; ww += wq;
      }
      if (ww > 0) { A[ii] = 0.5 * Math.atan2(sn2, cs2); C[ii] = cc2 / ww; }
      else { var u5 = Math.min(cw - 1, Math.max(0, Math.round(fu))), v5 = Math.min(ch - 1, Math.max(0, Math.round(fv))), j5 = v5 * cw + u5; A[ii] = f.angle[j5]; C[ii] = f.coherence[j5]; }
    }
  } else
  for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
    var i = y * w + x; if (!maskBuf[i]) continue;
    var u0 = Math.floor((x - bx0) * s), v0 = Math.floor((y - by0) * s), u1 = Math.max(u0 + 1, Math.floor((x + 1 - bx0) * s)), v1 = Math.max(v0 + 1, Math.floor((y + 1 - by0) * s));
    var cs = 0, sn = 0, cc = 0, n = 0, u, v;
    for (v = Math.max(0, v0); v < Math.min(ch, v1); v++) for (u = Math.max(0, u0); u < Math.min(cw, u1); u++) {
      var j = v * cw + u; if (!cropMask[j]) continue; var a = f.angle[j], k = f.coherence[j] + 1e-3; cs += Math.cos(2 * a) * k; sn += Math.sin(2 * a) * k; cc += f.coherence[j]; n++;
    }
    if (n) { A[i] = 0.5 * Math.atan2(sn, cs); C[i] = cc / n; }
  }
  if (GO && GO.last && GO.last.shape) {                                   // 선 모양 값은 분석 px로
    var sh = GO.last.shape;
    if (isFinite(sh.fieldCurv)) sh.fieldCurv *= s;
    ['lamPx', 'ampPx'].forEach(function (k) { if (isFinite(sh[k])) sh[k] /= s; });
    if (isFinite(sh.hairTopPx)) sh.hairTopPx = sh.hairTopPx / s + by0; if (isFinite(sh.hairBotPx)) sh.hairBotPx = sh.hairBotPx / s + by0;
    if (sh.all) sh.all.forEach(function (l) { l[2] /= s; l[3] /= s; });
    GO.last.w = w; GO.last.h = h;
  }
  return { angle: A, coherence: C, viewClean: f && f.viewClean != null ? f.viewClean : null };   // (2026-11-08) 사진 깨끗함(원본 해상도에서 잰 값) 그대로
};
