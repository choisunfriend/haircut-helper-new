/* ══════════════════════════════════════════════════════════
   12a-head-project.js — 얼굴 계측 · 이미지↔두상 좌표 투영 · 두상/목/얼굴 메쉬
   원본 index.html 16495~17717행. 클래식 스크립트이므로 로드 순서가 곧
   실행 순서다 — index.html의 <script src> 순서를 바꾸지 말 것.
   ══════════════════════════════════════════════════════════ */
/* ════════════════════════════════════════
   3D 두상 (2단계 프로토타입)
   ────────────────────────────────────────
   방향: 지금은 절차적(procedural) 도형으로 두상을 대충 근사해서 화면에
   띄우지만, 코드 구조는 처음부터 "진짜 3D 두상 파일(.glb)로 교체 가능"
   하게 짜둠 — HEAD_MESH_SOURCE.type을 'gltf'로 바꾸고 url만 넣으면
   loadHeadMesh()가 알아서 GLTFLoader 경로를 타도록 분기되어 있음.
   실제 진짜 메시가 생기기 전까지는 procedural 분기만 쓰임.
════════════════════════════════════════ */
const HEAD_MESH_SOURCE = {
  type: 'procedural', // 'procedural' | 'gltf' — 나중에 실제 두상 파일 생기면 'gltf'+url로 교체
  url: null,           // 예: '/assets/generic_head.glb'
};

let model3D = null; // { renderer, scene, camera, headGroup, hairMesh, animId, initialized, container }
// setupModel3DScreen()이 호출될 때마다 +1. 사진 데칼은 비동기로 로드되므로,
// 로드 도중 화면을 벗어났다 다시 들어와 headGroup이 통째로 재구성된 경우
// 오래된 데칼 Promise가 새 headGroup에 잘못 붙는 걸 이 번호로 막는다.
let model3DGeneration = 0;

function clamp(v,lo,hi){ return Math.max(lo, Math.min(hi, v)); }

/* ════════════════════════════════════════════════════════════════
   얼굴 계측 · 이미지↔두상 좌표 투영기
   getFaceMetrics(실측 종횡비) / makeFaceProjector(이미지 정규좌표 ↔ 메쉬 좌표).
   얼굴·두상·목·헤어가 전부 이 두 개를 기준점으로 공유한다 — 여기가 어긋나면
   전부 따로 논다(상단 3D 좌표 규약 참고).
   ════════════════════════════════════════════════════════════════ */
// state.landmarks.front + state.hairMasks.front(실제 캡처 픽셀 크기)로
// "이 사람 얼굴이 대략 얼마나 갸름한지/넓은지"를 실측해서 절차적 두상의
// 가로/세로 스케일 보정 계수를 뽑는다. 랜드마크 정규화좌표는 각각 이미지
// 가로/세로 기준이라 그대로 비율 비교하면 안 되고 실제 픽셀 폭/높이를
// 곱해줘야 진짜 종횡비가 나옴. 오검출로 두상이 그로테스크하게 찌그러지는
// 걸 막기 위해 배율 범위를 좁게 clamp.
function getFaceMetrics(){
  const lm = (state.landmarks && state.landmarks.front) || getEstimatedLandmarks('front');
  const imgW = (state.hairMasks && state.hairMasks.front && state.hairMasks.front.w) || 1;
  const imgH = (state.hairMasks && state.hairMasks.front && state.hairMasks.front.h) || 1;

  const faceHeightPx = Math.max(1, (lm.chinY - lm.browTopY) * imgH);
  const faceWidthPx  = Math.max(1, Math.abs(lm.rEarX - lm.lEarX) * imgW);
  const aspect = faceHeightPx / faceWidthPx; // 클수록 갸름한 얼굴, 작을수록 둥근/넓은 얼굴

  const BASELINE_ASPECT = 1.55; // 기존 고정 스케일(0.78/0.85)이 암묵적으로 가정하던 기준 비율
  const ratio = clamp(aspect / BASELINE_ASPECT, 0.72, 1.38);
  const widthFactor  = clamp(1/Math.sqrt(ratio), 0.85, 1.18);
  const heightFactor = clamp(Math.sqrt(ratio), 0.85, 1.18);

  const projector = makeFaceProjector(lm, widthFactor, heightFactor);
  return { lm, imgW, imgH, widthFactor, heightFactor, projector };
}

// 이미지 정규화좌표(0~1) → 두상 로컬(x,y) 근사 변환. "눈높이/턱높이" 두
// 기준점을 두상 로컬 y좌표 두 지점(EYE_MESH_Y/CHIN_MESH_Y)에 맞추는 아핀
// 변환 하나로 세로를, "좌/우 귀" 두 기준점을 ±EAR_MESH_X에 맞추는 아핀
// 변환 하나로 가로를 처리. 진짜 카메라 캘리브레이션이 아니라 "실측 비율에
// 대략 맞는 자리" 수준 근사 — 이 파이프라인 전체가 원래 이 수준(procedural
// placeholder)이라 과설계하지 않음. widthFactor/heightFactor는
// getFaceMetrics()가 이미 반영한 두상 스케일과 같은 값을 받아 기준점 자체가
// 두상 크기에 맞춰 같이 움직이게 한다.
/* 투영기가 쓰는 <b>실측 기준자</b>(성인 평균, cm). 메쉬 단위는 이 두 값으로만
   실제 길이에 묶인다 — 아래 [두상 cm 환산] 진단이 같은 상수를 써서 되짚는다. */
const FACE_RULER_CM = { eyeToChin: 11.5, earHalf: 7.0 };
function makeFaceProjector(lm, widthFactor, heightFactor){
  const EYE_MESH_Y = 0.15; // headMesh.position.y와 동일(구 적도 = 이 높이)
  const CHIN_MESH_Y = 0.15 - 0.70*heightFactor;
  const denomY = (lm.chinY - lm.eyeY) || 0.001;
  const bY = (EYE_MESH_Y - CHIN_MESH_Y) / denomY;
  const aY = EYE_MESH_Y + bY * lm.eyeY;
  const toMeshY = (v)=> aY - bY * v;

  /* ── 가로·세로 스케일 일치 (2026-07-26 4차, 실기기 비례 오류 수정) ──────
     증상: 두상이 사람 비례가 아니다. 세로/폭 = 1.04인데 사람은 1.48
          (얼굴이 넙대대하고 머리가 앞뒤로만 긴 형태).
     원인: 이 투영기가 세로와 가로를 서로 다른 기준으로 정규화하고 있었다.
          세로 — 눈→턱(실제 ≈11.5cm)을 0.70 단위로  → 0.0609 단위/cm
          가로 — 귀 반간격(실제 ≈7.0cm)을 0.6396 단위로 → 0.0914 단위/cm
          같은 1cm가 가로에서 1.50배 크게 잡힌다. 그래서 가로로 재는 모든 값
          (얼굴 폭·두상 폭·헤어 헐 폭)이 함께 부풀었다.
     검증: 사람 세로/폭 1.48 ÷ 스케일오차 1.44 = 1.03 ≈ 실측 1.04 — 정확히 일치.
     수정: 가로 기준을 세로 기준에서 유도한다. 눈→턱이 0.70단위면 귀 반간격은
          0.70 × (7.0/11.5) = 0.426단위여야 한다. 이제 두 축이 같은 자를 쓴다.
     ※ 되돌리려면 EAR_MESH_X를 예전 식(0.78×wf×0.82)으로 바꾸면 된다.

     ── (2026-08-11) 위 수정을 <b>같은 줄이 도로 깨뜨리고 있었다</b> ──────────
     식 끝에 `× (widthFactor / heightFactor)`가 붙어 있었다. (EYE−CHIN)이
     0.70·hf이므로 전개하면 hf가 <b>약분돼 사라진다</b>:
         EAR_MESH_X = 0.70·hf × (7/11.5) × (wf/hf) = 0.4261 × <b>wf</b>
     세로는 hf 자, 가로는 wf 자가 되어 두 축이 다시 다른 자를 쓴다. 어긋남은
     정확히 hf/wf = r(=aspect/BASELINE_ASPECT)이고, 실기기 로그의
     "[자 일치] … 어긋남 0.721배"가 바로 이 값이다(r의 하한 클램프 0.72).

     왜 이게 치명적인가 — wf·hf는 <b>일부러 서로 반대로</b> 움직이게 만든 값이다
     (wf=1/√r, hf=√r). 즉 "얼굴이 둥그니 두상을 넓게"라는 모양 보정이 먹는
     순간 <b>자가 반드시 어긋난다</b>. 두 요구를 동시에 만족할 수 없는 구조였다.
     사용자 지적: "사람마다 비례가 다른데 계속 같은 값을 적용하면 당연히 자가
     달라지지. 그걸 매번 실측에서 잡아야지."

     그래서 꼬리표를 뗀다. 그러면 EAR_MESH_X = 0.4261·hf가 되어 <b>어떤
     얼굴이든</b> 가로·세로 cm/단위가 16.43/hf로 자동 일치한다(hf가 양쪽에
     똑같이 걸리므로). 모양 보정은 사라지지 않는다 — 두상 a·b·c는 어차피
     실루엣/두피선 <b>실측</b>에서 나오고, 투영기가 등방이 되어야 그 실측이
     한 자로 나온다. 즉 모양을 가정에서 빼고 실측에 맡기는 방향이다.

     남는 가정은 "귀반간격:눈→턱 = 7:11.5"(성인 평균)뿐인데, 이건 성격이
     다르다 — 편차가 가로·세로에 <b>똑같이</b> 걸리므로 두상이 조금 크거나
     작아질 뿐 <b>모양은 안 찌그러진다</b>. 실루엣 지표(W/H·폭 프로파일)는
     바운딩박스로 나누므로 크기 오차는 상쇄되고 모양 오차만 남는다.

     ⚠ widthFactor 인자는 이제 이 함수에서 안 쓴다. 시그니처는 유지한다 —
       호출부 세 곳이 getFaceMetrics의 같은 쌍을 넘기고 있어서, 인자를 빼면
       "어느 값을 넘겨야 하는가"가 호출부마다 갈릴 여지가 생긴다.
     되돌리려면 `* (widthFactor / heightFactor)`를 다시 붙이면 된다. */
  const EYE_TO_CHIN_CM = FACE_RULER_CM.eyeToChin, EAR_HALF_CM = FACE_RULER_CM.earHalf;
  const EAR_MESH_X = (EYE_MESH_Y - CHIN_MESH_Y) * (EAR_HALF_CM / EYE_TO_CHIN_CM);
  const lx = Math.min(lm.lEarX, lm.rEarX), rx = Math.max(lm.lEarX, lm.rEarX);
  const denomX = (rx - lx) || 0.001;
  const bX = (2*EAR_MESH_X) / denomX;
  const toMeshX = (u)=> (u - lx) * bX - EAR_MESH_X;

  /* ── 역변환 (2026-09-09 2차) ────────────────────────────────────────────
     두 식 다 아핀이라 역이 닫힌 형태로 나온다. 손으로 다시 적지 않고 여기서
     같이 돌려준다 — 이 저장소가 반복해서 당한 "한 값을 두 곳이 각자 쓴다"를
     안 만들려면 정변환과 역변환이 <b>같은 자리</b>에 있어야 한다.
     두피면 색을 사진에서 떼올 때 쓴다(메쉬 좌표 → 이 사진의 정규화 좌표). */
  const toImgX = (mx)=> (mx + EAR_MESH_X) / bX + lx;
  const toImgY = (my)=> (aY - my) / bY;

  return { toMeshX, toMeshY, toImgX, toImgY, bX, bY }; // EAR_MESH_X는 외부에서 안 읽어 반환 목록에서 제외
}
/* 메쉬 1단위가 몇 cm인가 — 축별로. (2026-08-11 단일 출처로 통합)
   위 EAR_MESH_X·CHIN_MESH_Y 식을 <b>그대로</b> 뒤집은 것이다. 진단 로그 세 곳이
   각자 이 식을 손으로 복제하고 있었는데, 그게 위험한 이유가 이번에 실제로 드러났다:
   EAR_MESH_X에서 wf를 떼는 순간 복제본들은 옛 식(wf)을 그대로 들고 있어서
   <b>고쳐진 뒤에도 "어긋남 0.721배"를 계속 찍는다</b> — 고친 사람이 안 고쳐졌다고
   믿게 만드는 종류의 오류다(파일 작업원칙 (3) 단일 출처).
   x와 y가 <b>같은 값</b>이어야 정상이다. 다르면 투영기가 축마다 다른 자를 쓴다는 뜻. */
function faceRulerCmPerUnit(fm){
  const hf = (fm && fm.heightFactor) || 1;
  let spanY = 0.70 * hf;                                                  // 눈→턱 (단위)
  let earX  = spanY * (FACE_RULER_CM.earHalf / FACE_RULER_CM.eyeToChin);  // 귀 반간격 (단위)
  /* 가능하면 <b>투영기에 직접 물어본다</b>. 식을 다시 쓰면 그 순간 또 복제본이
     되어, 투영기가 바뀌어도 이 진단은 옛날 말을 계속 하게 된다(방금 그 일이
     났다). 실제 toMeshX/toMeshY에 랜드마크를 넣어 나온 <b>결과</b>로 재면
     투영기가 어떻게 바뀌든 이 검사는 항상 참말을 한다. */
  const lm = fm && fm.lm, p = fm && fm.projector;
  if(p && lm && typeof p.toMeshX === 'function' && typeof p.toMeshY === 'function'
     && lm.lEarX != null && lm.rEarX != null && lm.eyeY != null && lm.chinY != null){
    const sy = p.toMeshY(lm.eyeY) - p.toMeshY(lm.chinY);
    const sx = (p.toMeshX(Math.max(lm.lEarX, lm.rEarX)) - p.toMeshX(Math.min(lm.lEarX, lm.rEarX))) / 2;
    if(sy > 1e-6 && sx > 1e-6){ spanY = sy; earX = sx; }
  }
  return { x: FACE_RULER_CM.earHalf / earX, y: FACE_RULER_CM.eyeToChin / spanY };
}

/* ════════════════════════════════════════════════════════════════
   두상·목·얼굴 메쉬 생성
   실측 단면(아래 구역)과 투영기를 받아 실제 Three.js 지오메트리를 만든다.
   buildProceduralHead(두상 돔) / buildRealNeckMesh(목) / 얼굴 메쉬.
   ════════════════════════════════════════════════════════════════ */
/* ══════════════════════════════════════════════════════════════════
   두상면을 <b>얼굴 최종면</b>에 붙인다 (2026-09-16)
   ─────────────────────────────────────────────────────────────────
   사용자: "3D결과보기를 보면, 옆에 메워야하는 자리가 큰데, 이게 지금 두상기준면이
   안면기준면하고 맞춰져 있어.. 안면기준면에 굴곡등의 오차를 추가로 계산하게 되는데,
   그 결과값이랑 맞춰야 하는거잖아."
   맞다. 9/09~9/13에 맞춘 것은 <b>기준면끼리</b>다(FACE_Z_TO_SKULL · 자 맞춤 · k되맞춤).
   화면에 그려지는 얼굴은 기준면 + 굴곡(relief) + 측면보정 + 이마 바닥이고, 그 잔차는
   관자·광대·턱선에서 수 mm~1cm다. 두피면은 여전히 <b>매끈한 타원체</b>라:
     · 잔차가 + 인 자리(광대·턱선) → 얼굴 테두리가 두피면 앞에 떠서 옆에서 보면 턱이 진다
     · 잔차가 − 인 자리(안와·콧대 옆·관자) → 두피면이 얼굴을 뚫고 나온다(눈 위 살색 삼각형)
   고침: 얼굴 메쉬가 붙은 <b>뒤에</b>, 그 최종 정점을 xy 격자에 래스터해 z를 읽고
     ① 얼굴이 덮는 자리 — 두피면 정점을 얼굴면 − eps로 옮긴다(앞으로도 뒤로도)
     ② 얼굴 밖 — 테두리의 잔차를 falloff 거리 안에서 부드럽게 0으로 줄인다
     ③ 앞면(z>0) 정점만, 그리고 옆 실루엣 쪽(z가 작을수록)은 약하게 — 두상 윤곽을 안 비튼다
   지우지 않으므로 얼굴의 구멍·페이드·오려낸 자리 뒤에는 늘 같은 깊이의 살이 있다.
   되돌리기: FACE_SCALP_CONFORM.on = false */
/* ══════════════════════════════════════════════════════════════════
   옆얼굴이 타원처럼 불룩하다 — 얼굴 기준면의 <b>세로</b> 곡률 (2026-09-16)
   ─────────────────────────────────────────────────────────────────
   사용자: "옆에서 안면을 보면 사람얼굴같지 않고 타원처럼 불룩하게 앞으로 나왔어."
   실기기 로그 [얼굴 z·항별](남성): 미간 기준 0.474 · 턱 기준 <b>0.224</b> — 기준면(두개골
   타원체)만으로 턱이 미간보다 0.25단위(≈4.8cm) 뒤로 물러난다. 거기에 굴곡이 턱 −1.1cm를
   더 얹는다. 측면 실측 기여 정점은 0개(yaw 28°/−31°)라 이걸 되잡아 줄 항이 없다.
   그래서 옆에서 보면 이마→코→턱이 <b>한 호</b>로 휘고 가운데가 불룩하다.
   사람 옆얼굴은 미간~턱이 거의 수직선이고(부드러운 턱끝이 미간선에서 1~2cm 뒤),
   코·입술이 그 선에서 튀어나온다 — 호가 아니다.
   고침: 기준면을 계산할 때 <b>눈높이 아래</b>의 세로 좌표를 flatBelowEye배로 눌러 넣는다
   (= 그 아래 타원이 flatBelowEye배 느리게 휜다). 눈 위(이마·이음매)는 한 점도 안 바뀐다 —
   이마이음매·자 맞춤 진단은 그대로다. 코·입술·턱의 모양은 MediaPipe 굴곡이 그대로 준다.
   0.5면 남성 로그 기준 턱 기준면 0.224 → 약 0.43(미간선에서 ≈0.8cm 뒤, 굴곡 합쳐 ≈1.9cm).
   두피면은 FACE_SCALP_CONFORM이 이 최종면을 따라가므로 따로 손댈 것이 없다.
   ⚠ 측면 실측 정점(측면이 45° 넘게 찍힌 손님)도 같은 양만큼 앞으로 온다 — 그 실측은 지금
   뺨 실루엣만 보고 턱·코선은 못 본다(로그 경고 그대로)라 이번엔 일관성을 택했다.
   되돌리기: FACE_PROFILE_BASE.on = false */
const FACE_PROFILE_BASE = { on: true, flatBelowEye: 0.5 };

const FACE_SCALP_CONFORM = {
  on: true,
  grid: 128,          // 얼굴 bbox 가로 칸 수(세로는 비율대로)
  epsK: 0.006,        // 얼굴면 뒤로 물리는 거리(두개골 깊이 c 대비) — polygonOffset과 겹쳐 z-fighting 방지
  falloffK: 0.30,     // 얼굴 밖으로 잔차를 끌고 가는 거리(두개골 폭 a 대비)
  maxOutK: 0.10,      // 앞으로 끌어낼 최대(c 대비) — 넘으면 헤어라인 가닥 뿌리가 묻힌다
  /* (2026-09-16) 눈높이(두개골 중심 y) <b>아래</b>는 뿌리가 없으니 더 끌어낸다. FACE_PROFILE_BASE가
     턱을 미간선 가까이 세우면서 턱선에서 얼굴이 두개골보다 최대 ≈4cm 앞에 서게 됐다 —
     0.10c(≈0.9cm)에서 멈추면 옆에서 턱 테두리 뒤가 비친다. */
  maxOutLowK: 0.45,
  maxInK: 0.30,       // 뒤로 밀 최대(c 대비) — 안와 깊이 정도
  frontMinZ: 0.08,    // 단위구 z가 이보다 작으면(옆 실루엣) 안 옮긴다
  frontFullZ: 0.35,   // 이 z부터 온전히 옮긴다
  /* ── (2026-09-16 2차) 눈·입가에 두피면이 <b>면으로</b> 비친다 ──────────────────
     사용자(682% 확대): "눈이랑 입술 쯤에 메움이 발생한다."
     비친 조각의 가장자리가 <b>곧은 선</b>이었다 — 텍스처 오림(흐린 경계)이 아니라
     두피면 <b>삼각형</b>이다. 정점은 전부 얼굴면−eps 뒤에 뒀지만 정점 간격이
     약 0.9cm라, 그 사이 평평한 삼각형이 안와·입꼬리·콧방울 옆처럼 <b>그보다 좁게
     오목한</b> 자리에서 얼굴을 뚫고 나온다(로그 잔차 최소 −1.79cm가 그 자리들).
     고침 셋:
       · 정점 목표를 그 점의 z가 아니라 <b>주변(삼각형이 덮는 폭)의 최소 z</b>로
       · 얼굴 안쪽은 테두리에서 멀수록 coreBackK만큼 <b>더 뒤로</b> — 불투명 얼굴 밑은
         붙어 있을 필요가 없다. 붙어야 하는 곳은 테두리·페이드뿐이다
       · 구 분할 48×36 → 96×72(정점 간격 절반) */
  minRadiusK: 1.3,    // 주변 최소를 볼 반경(두피면 정점 간격 대비)
  coreBackK: 0.05,    // 얼굴 안쪽에서 추가로 물릴 거리(c 대비)
  coreRampK: 0.10,    // 테두리에서 이 거리(a 대비)만큼 들어가면 coreBack이 다 걸린다
};
let _conformLogged = false;
function conformScalpToFace(headGroup, faceMesh){
  const C = FACE_SCALP_CONFORM;
  if(!C || !C.on || !headGroup || !faceMesh || !faceMesh.geometry) return null;
  try{
    const head = headGroup.getObjectByName('skullEllipsoid');
    if(!head || !head.geometry || !head.geometry.attributes.position) return null;
    const hp = head.geometry.attributes.position;
    const A = head.scale.x, B = head.scale.y, Cz = head.scale.z, HY = head.position.y;
    if(!(A > 0 && B > 0 && Cz > 0)) return null;
    // 원본 구 좌표를 한 번만 보관 — 얼굴을 다시 붙여도 누적되지 않게
    if(!head.geometry.userData._unitPos) head.geometry.userData._unitPos = Float32Array.from(hp.array);
    const U = head.geometry.userData._unitPos;

    const fg = faceMesh.geometry, fp = fg.attributes.position, fi = fg.getIndex();
    const fa = fg.attributes.aFaceAlpha;
    if(!fp || !fi) return null;
    const ox = faceMesh.position.x, oy = faceMesh.position.y, oz = faceMesh.position.z;
    let x0=Infinity,x1=-Infinity,y0=Infinity,y1=-Infinity;
    for(let i=0;i<fp.count;i++){
      const x = fp.getX(i)+ox, y = fp.getY(i)+oy;
      if(x<x0)x0=x; if(x>x1)x1=x; if(y<y0)y0=y; if(y>y1)y1=y;
    }
    const pad = A * C.falloffK * 1.05;
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    const GX = Math.max(16, C.grid|0);
    const GY = Math.max(16, Math.round(GX * (y1-y0) / Math.max(1e-6, x1-x0)));
    const cw = (x1-x0)/GX, ch = (y1-y0)/GY;
    const N = GX*GY;
    const zF = new Float32Array(N).fill(-Infinity);
    // ── 얼굴 삼각형 래스터(앞쪽 z 우선) ──
    const idx = fi.array;
    for(let t=0; t<idx.length; t+=3){
      const ia = idx[t], ib = idx[t+1], ic = idx[t+2];
      if(fa && fa.getX(ia) < 0.02 && fa.getX(ib) < 0.02 && fa.getX(ic) < 0.02) continue;
      const ax = fp.getX(ia)+ox, ay = fp.getY(ia)+oy, az = fp.getZ(ia)+oz;
      const bx = fp.getX(ib)+ox, by = fp.getY(ib)+oy, bz = fp.getZ(ib)+oz;
      const qx = fp.getX(ic)+ox, qy = fp.getY(ic)+oy, qz = fp.getZ(ic)+oz;
      const den = (by-qy)*(ax-qx) + (qx-bx)*(ay-qy);
      if(Math.abs(den) < 1e-12) continue;
      const gx0 = Math.max(0, Math.floor((Math.min(ax,bx,qx)-x0)/cw)), gx1 = Math.min(GX-1, Math.floor((Math.max(ax,bx,qx)-x0)/cw));
      const gy0 = Math.max(0, Math.floor((Math.min(ay,by,qy)-y0)/ch)), gy1 = Math.min(GY-1, Math.floor((Math.max(ay,by,qy)-y0)/ch));
      for(let gy=gy0; gy<=gy1; gy++){
        const py = y0 + (gy+0.5)*ch;
        for(let gx=gx0; gx<=gx1; gx++){
          const px = x0 + (gx+0.5)*cw;
          const w1 = ((by-qy)*(px-qx) + (qx-bx)*(py-qy)) / den;
          const w2 = ((qy-ay)*(px-qx) + (ax-qx)*(py-qy)) / den;
          const w3 = 1 - w1 - w2;
          if(w1 < -1e-4 || w2 < -1e-4 || w3 < -1e-4) continue;
          const z = w1*az + w2*bz + w3*qz;
          const k = gy*GX + gx;
          if(z > zF[k]) zF[k] = z;
        }
      }
    }
    // ── (2차) 주변 최소 z — 두피면 삼각형 폭 안의 가장 오목한 얼굴면 ──
    const segs = head.geometry.parameters || {};
    const nW = segs.widthSegments || 48, nH = segs.heightSegments || 36;
    const vSpacing = Math.max(2*Math.PI*A/nW, Math.PI*B/nH);
    const rad = Math.max(1, Math.ceil(vSpacing * C.minRadiusK / Math.min(cw, ch)));
    const zMin = new Float32Array(N).fill(Infinity), tmpMin = new Float32Array(N).fill(Infinity);
    for(let gy=0; gy<GY; gy++) for(let gx=0; gx<GX; gx++){      // 가로
      let m = Infinity;
      for(let d=-rad; d<=rad; d++){ const xx = gx+d; if(xx<0||xx>=GX) continue; const v = zF[gy*GX+xx]; if(v !== -Infinity && v < m) m = v; }
      tmpMin[gy*GX+gx] = m;
    }
    for(let gy=0; gy<GY; gy++) for(let gx=0; gx<GX; gx++){      // 세로
      let m = Infinity;
      for(let d=-rad; d<=rad; d++){ const yy = gy+d; if(yy<0||yy>=GY) continue; const v = tmpMin[yy*GX+gx]; if(v < m) m = v; }
      zMin[gy*GX+gx] = m;
    }
    // ── (2차) 얼굴 안쪽 거리(테두리에서 몇 칸 들어왔나) ──
    const inD = new Float32Array(N);
    { const q = []; for(let k=0;k<N;k++){ if(zF[k] === -Infinity){ inD[k] = 0; q.push(k); } else inD[k] = Infinity; }
      for(let qi=0; qi<q.length; qi++){ const k = q[qi], gx = k % GX, gy = (k/GX)|0, nd = inD[k]+1;
        const nb = [gx>0?k-1:-1, gx<GX-1?k+1:-1, gy>0?k-GX:-1, gy<GY-1?k+GX:-1];
        for(const j of nb){ if(j>=0 && inD[j] > nd){ inD[j] = nd; q.push(j); } } } }
    const rampCells = Math.max(1, A*C.coreRampK / Math.min(cw, ch));
    // ── 잔차 = (얼굴면 − eps) − 두개골 앞면 ──
    const eps = Cz * C.epsK;
    const res = new Float32Array(N), has = new Uint8Array(N), dist = new Float32Array(N).fill(Infinity);
    let nFace = 0, rMin = Infinity, rMax = -Infinity;
    for(let gy=0; gy<GY; gy++){
      const py = y0 + (gy+0.5)*ch, yl = (py - HY)/B;
      for(let gx=0; gx<GX; gx++){
        const k = gy*GX + gx;
        if(zF[k] === -Infinity) continue;
        const px = x0 + (gx+0.5)*cw, xl = px/A;
        const u = xl*xl + yl*yl;
        if(u >= 0.995) continue;                   // 두개골 실루엣 밖 — 붙일 앞면이 없다
        const tIn = Math.min(1, inD[k] / rampCells);
        const back = Cz * C.coreBackK * tIn*tIn*(3-2*tIn);
        const zT = Math.min(zF[k], isFinite(zMin[k]) ? zMin[k] : zF[k]) - eps - back;
        const outCap = Cz * ((py < HY && C.maxOutLowK != null) ? C.maxOutLowK : C.maxOutK);
        const r = Math.max(-Cz*(C.maxInK + C.coreBackK), Math.min(outCap, zT - Cz*Math.sqrt(1-u)));
        res[k] = r; has[k] = 1; dist[k] = 0; nFace++;
        if(r < rMin) rMin = r; if(r > rMax) rMax = r;
      }
    }
    if(nFace < 20) return null;
    // ── 얼굴 밖으로 잔차 번지기(가장 가까운 테두리 값 + 거리) ──
    const maxD = Math.max(1, Math.ceil(A*C.falloffK / Math.min(cw, ch)));
    const filled = has.slice();
    for(let pass=0; pass<maxD; pass++){
      let changed = 0;
      const nres = res.slice(), nfill = filled.slice(), nd = dist.slice();
      for(let gy=0; gy<GY; gy++) for(let gx=0; gx<GX; gx++){
        const k = gy*GX + gx;
        if(filled[k]) continue;
        let sum = 0, n = 0;
        if(gx>0    && filled[k-1]) { sum += res[k-1];  n++; }
        if(gx<GX-1 && filled[k+1]) { sum += res[k+1];  n++; }
        if(gy>0    && filled[k-GX]){ sum += res[k-GX]; n++; }
        if(gy<GY-1 && filled[k+GX]){ sum += res[k+GX]; n++; }
        if(n){ nres[k] = sum/n; nfill[k] = 1; nd[k] = pass+1; changed++; }
      }
      if(!changed) break;
      res.set(nres); filled.set(nfill); dist.set(nd);
    }
    const smooth = t => { t = Math.max(0, Math.min(1, t)); return t*t*(3-2*t); };
    // ── 두피면 정점 옮기기 ──
    let moved = 0, maxAbs = 0;
    for(let i=0;i<hp.count;i++){
      const ux = U[i*3], uy = U[i*3+1], uz = U[i*3+2];
      hp.setXYZ(i, ux, uy, uz);                    // 매번 원본에서 시작
      if(uz <= C.frontMinZ) continue;
      const wx = ux*A, wy = uy*B + HY;
      const gx = Math.floor((wx - x0)/cw), gy = Math.floor((wy - y0)/ch);
      if(gx < 0 || gy < 0 || gx >= GX || gy >= GY) continue;
      const k = gy*GX + gx;
      if(!filled[k]) continue;
      const wFront = smooth((uz - C.frontMinZ) / Math.max(1e-6, C.frontFullZ - C.frontMinZ));
      const wFar = has[k] ? 1 : (1 - smooth(dist[k] / maxD));
      const dz = res[k] * wFront * wFar;
      if(Math.abs(dz) < 1e-7) continue;
      hp.setZ(i, uz + dz / Cz);
      moved++;
      if(Math.abs(dz) > maxAbs) maxAbs = Math.abs(dz);
    }
    hp.needsUpdate = true;
    head.geometry.computeVertexNormals();
    head.geometry.computeBoundingSphere();
    const diag = { nFace, moved, rMin, rMax, maxAbs, GX, GY, rad };
    if(!_conformLogged){
      _conformLogged = true;
      const cm = (typeof modelCmPerUnit === 'function') ? modelCmPerUnit() : null;
      const f = v => v.toFixed(4) + (cm ? '(' + (v*cm).toFixed(2) + 'cm)' : '');
      console.log(...gyeolBoldArgs(['[3D·두상면↔얼굴최종면] 얼굴 격자 ' + nFace + '칸 · 잔차 <b>' + f(rMin) + ' ~ ' + f(rMax) + '</b>'
        + ' (+ = 얼굴이 두개골보다 앞) · 옮긴 두피면 정점 <b>' + moved + '</b>/' + hp.count + ' · 최대 ' + f(maxAbs)
        + ' · 주변최소 반경 ' + rad + '칸 · 안쪽 추가 후퇴 ' + C.coreBackK + 'c'
        + '\n      기준면끼리가 아니라 <b>굴곡·측면보정까지 들어간 얼굴</b>에 두피면을 붙였습니다.'
        + ' 잔차가 상한(앞 ' + C.maxOutK + 'c · 눈 아래 앞 ' + C.maxOutLowK + 'c · 뒤 ' + C.maxInK + 'c)에 닿았으면 그 자리는 덜 붙은 것입니다.'
        + '\n      되돌리기: FACE_SCALP_CONFORM.on=false']));
    }
    return diag;
  }catch(e){
    console.warn('[3D·두상면↔얼굴최종면] 실패(두피면 그대로):', e && e.message);
    return null;
  }
}

/* ── 얼굴 텍스처에서 <b>머리카락</b>을 오려낸다 (2026-09-16) ─────────────────────
   얼굴 메쉬는 정면 사진 원본을 그대로 입는다. 긴 머리가 뺨·관자를 덮은 손님은 그
   자리 텍스처가 <b>머리카락</b>이라, 폼파두르로 바꿔도 옆에서 보면 얼굴 테두리에
   검은 쐐기가 남았다(3D 결과보기 측면). 정면 헤어 마스크(hairCanvases.front의 알파)로
   그 픽셀을 투명하게 뚫는다. 뒤에는 FACE_SCALP_CONFORM이 같은 깊이에 붙인 두피면이
   있으므로 구멍이 아니라 <b>살</b>이 보인다. 눈·눈썹·입은 세그 단계에서 이미 가드로
   빠져 있어 안 뚫린다.
   되돌리기: FACE_HAIR_CUT.on = false */
const FACE_HAIR_CUT = { on: true, blurPx: 1.5, fill: 'all', fillRes: 160, dilatePx: 3, chromaTol: 0.035, lumLo: 0.55, lumHi: 1.35, sampleT: 1.0, detail: 0.7 };

/* ── 머리카락에 가렸던 얼굴을 <b>머리가 없을 때처럼</b> 그 사람 얼굴 살로 덮는다 (2026-12-14 · 3차) ──────
   사용자: "앞머리가 덮여있었던 경우는 안면부가 작아져 … 이마가 푹 꺼진 두상타원형태가 나타나서 좀 흉하거덩."
     → 1차(눈 위 단색 띠) → 2차(얼굴 전체 push-pull) →
     "확실히 다 덮였네. 이마는 좀 더 올라가야 될거 같아 … 뺨처럼 끝처리가 두상타원과 잘 이어지게 되면 좋겠어..
      그리고 얼굴색은 너무 살색이라서 평균색 말고 얼굴의 색을 받아오면 좀 더 자연스러울 거 같긴 한데."
   원인과 고침:
     ① 이마 높이 — 얼굴 메쉬 경계 타원 위끝이 눈썹 바로 위(browTopY×0.9)였다. → faceBoundEllipseNorm 에서
        MediaPipe 이마 꼭대기 점(10번)이 경계 t=FACE_BOUND_FIT.foreheadT(1.15, 페이드 띠 안)에 오도록 위끝을 올린다.
        그래서 이마 끝도 뺨처럼 fadeIn→fadeOut 으로 흐려지며 뒤의 두피면에 이어진다(같은 단일 출처라
        두피면 붙이기·비켜서기도 같이 따라온다).
     ② "살색" — 2차는 기준 살색에서 RGB 거리 45 안만 표본으로 써서, 그늘진 볼·관자처럼 <b>그 사람 얼굴의
        어두운 쪽</b>이 다 빠지고 밝은 가운데 살만 번졌다. → 표본 판정을 <b>색도</b>(r/합·g/합, chromaTol) +
        밝기 범위(lumLo~lumHi × 기준)로 — 같은 피부의 음영은 다 들어오고 배경·머리카락만 빠진다.
     ③ 밋밋함 — push-pull 은 낮은 주파수(색·음영)만 잇는다. 그 사람 <b>볼 피부의 잔결</b>(볼 조각 − 그 흐림)을
        떼어 거울 타일로 덧입힌다(detail 배). 볼이 가려졌으면 미간 조각, 둘 다 없으면 잔결 없이.
     ④ 머리카락 <b>가장자리</b>의 반투명 어두운 줄(blurPx 로 흐린 경계 — 영상에서 눈꼬리 옆 검은 줄) —
        2차는 완전히 투명한 픽셀만 채워 그 줄이 남았다. → 헤어 마스크를 dilatePx 만큼 넓혀 그 안을
        <b>덮어 그린다</b>(source-over). 그 뒤에 눈·입을 원본으로 되살리므로 눈은 안 덮인다.
   하네스(합성 얼굴 · 곱슬이 이마·양 뺨을 덮음 · 가장자리 그늘+잔점 · 마스크 경계 흐림 1.5px): 가렸던 얼굴+경계 36312px 중
     남은 구멍 0 · 경계 어두운 줄 없음 · 색도 허용 0.05·0.07로 넓히면 귀 옆 밝은 배경이 섞여 오히려 나빠짐(0.035 유지).
   되돌리기: FACE_HAIR_CUT.fill = false(예전처럼 뚫기) · 'upper'(눈 위만) · .detail=0(잔결 없이)
             · 이마 높이만 예전: FACE_BOUND_FIT.foreheadT = null · 마지막 결과 faceHairCutFillSkin.last */
function faceHairCutFillSkin(ctx, img, hc, lm, dw, dh, mode){
  const C = FACE_HAIR_CUT;
  const F = lm && lm.features;
  const B = faceBoundEllipseNorm(lm);
  if(!F || !B) return null;
  const eyes = [F.leftEye, F.rightEye].filter(Boolean);
  if(!eyes.length) return null;
  const eyeTop = Math.min.apply(null, eyes.map(e=>e.minY));
  const eyeBot = Math.max.apply(null, eyes.map(e=>e.maxY));
  const brows = [F.leftBrow, F.rightBrow].filter(Boolean);
  const browBot = brows.length ? Math.max.apply(null, brows.map(b=>b.maxY)) : eyeTop - 0.02;

  // ── 원본 · 넓힌 헤어 마스크 ──
  const mk = (w,h)=>{ const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const src = mk(dw, dh), sx = src.getContext('2d', { willReadFrequently: true });
  sx.drawImage(img, 0, 0, dw, dh);
  const P = sx.getImageData(0, 0, dw, dh).data;
  const mc = mk(dw, dh), mx = mc.getContext('2d', { willReadFrequently: true });
  const r = Math.max(0, C.dilatePx|0);
  mx.drawImage(hc, 0, 0, dw, dh);
  for(let a=0; r>0 && a<8; a++){ const t = a*Math.PI/4; mx.drawImage(hc, Math.round(Math.cos(t)*r), Math.round(Math.sin(t)*r), dw, dh); }
  const M = mx.getImageData(0, 0, dw, dh).data;
  const isHair = q => M[q+3] > 24;

  // ── 기준 살색(가운데값): 미간 → 양 볼 ──
  function sample(x0, y0, x1, y1){
    const R = [], G = [], Bc = [];
    const X0 = Math.max(0, Math.floor(x0*dw)), X1 = Math.min(dw-1, Math.ceil(x1*dw));
    const Y0 = Math.max(0, Math.floor(y0*dh)), Y1 = Math.min(dh-1, Math.ceil(y1*dh));
    if(X1 <= X0 || Y1 <= Y0) return null;
    const step = Math.max(1, Math.round(Math.min(X1-X0, Y1-Y0) / 24));
    for(let y=Y0; y<=Y1; y+=step) for(let x=X0; x<=X1; x+=step){
      const q = (y*dw + x)*4;
      if(isHair(q)) continue;
      const sm = P[q] + P[q+1] + P[q+2];
      if(sm < 150 || sm > 740) continue;
      R.push(P[q]); G.push(P[q+1]); Bc.push(P[q+2]);
    }
    const med = a => { a.sort((p,q)=>p-q); return a[a.length>>1]; };
    return R.length >= 12 ? { r: med(R), g: med(G), b: med(Bc), n: R.length } : null;
  }
  let ref = null, from = '';
  if(F.leftBrow && F.rightBrow){
    const L = Math.min(F.leftBrow.maxX, F.rightBrow.maxX), R = Math.max(F.leftBrow.minX, F.rightBrow.minX);
    if(R - L > 0.01){ ref = sample(L, Math.min(F.leftBrow.minY, F.rightBrow.minY), R, eyeTop + 0.02); from = '미간'; }
  }
  if(!ref && F.mouth){
    const cs = eyes.map(e => sample(e.minX, e.maxY + 0.02, e.maxX, F.mouth.minY)).filter(Boolean);
    if(cs.length){
      const n = cs.reduce((s,c)=>s+c.n, 0);
      ref = { r: cs.reduce((s,c)=>s+c.r*c.n,0)/n, g: cs.reduce((s,c)=>s+c.g*c.n,0)/n, b: cs.reduce((s,c)=>s+c.b*c.n,0)/n, n };
      from = '볼';
    }
  }
  if(!ref){ console.log('[3D·얼굴·살 메움] 살 표본 없음 — 뚫린 그대로'); return null; }
  const refS = ref.r + ref.g + ref.b, refR = ref.r/refS, refG = ref.g/refS;
  // 같은 피부인가 — 색도는 가깝고 밝기는 그늘~반사 범위
  const isSkin = q => {
    const sm = P[q] + P[q+1] + P[q+2];
    if(sm < refS*C.lumLo || sm > refS*C.lumHi || sm < 60) return false;
    const dr = P[q]/sm - refR, dg = P[q+1]/sm - refG;
    return dr*dr + dg*dg <= C.chromaTol*C.chromaTol;
  };

  // ── 덮을 상자: 얼굴 경계 타원 × keepT ──
  const k = (FACE_BOUND_FIT && FACE_BOUND_FIT.keepT) || 1.22;
  const X0 = Math.max(0, Math.floor((B.cx - B.rx*k)*dw)), X1 = Math.min(dw, Math.ceil((B.cx + B.rx*k)*dw));
  const Y0 = Math.max(0, Math.floor((B.cy - B.ry*k)*dh));
  const Y1 = Math.min(dh, Math.ceil(mode === 'upper' ? (browBot + (eyeTop - browBot)*0.5)*dh : (B.cy + B.ry*k)*dh));
  const bw = X1 - X0, bh = Y1 - Y0;
  if(bw < 4 || bh < 4) return null;

  // ── push-pull(낮은 주파수: 그 얼굴의 색·음영) ──
  const RES = Math.max(32, C.fillRes || 160);
  const sc = Math.min(1, RES / Math.max(bw, bh));
  const W = Math.max(2, Math.round(bw*sc)), H = Math.max(2, Math.round(bh*sc));
  let lv = { W, H, c: new Float32Array(W*H*3), w: new Float32Array(W*H) };
  let known = 0;
  const sT2 = Math.pow(C.sampleT || 1.0, 2);
  for(let j=0; j<H; j++) for(let i=0; i<W; i++){
    const xa = X0 + Math.floor(i*bw/W), xb = X0 + Math.max(Math.floor(i*bw/W)+1, Math.floor((i+1)*bw/W));
    const ya = Y0 + Math.floor(j*bh/H), yb = Y0 + Math.max(Math.floor(j*bh/H)+1, Math.floor((j+1)*bh/H));
    const ux = ((xa+xb)/2/dw - B.cx)/B.rx, uy = ((ya+yb)/2/dh - B.cy)/B.ry;
    if(ux*ux + uy*uy > sT2) continue;                                  // 표본은 얼굴 타원 안에서만
    let rr=0, gg=0, bb=0, n=0, tot=0;
    for(let y=ya; y<yb; y++) for(let x=xa; x<xb; x++){
      tot++;
      const q = (y*dw + x)*4;
      if(isHair(q) || !isSkin(q)) continue;
      rr += P[q]; gg += P[q+1]; bb += P[q+2]; n++;
    }
    const o = j*W + i;
    if(n){ lv.c[o*3]=rr/n; lv.c[o*3+1]=gg/n; lv.c[o*3+2]=bb/n; lv.w[o] = n/tot; known++; }
  }
  if(!known){ console.log('[3D·얼굴·살 메움] 상자 안에 살 픽셀 없음 — 뚫린 그대로'); return null; }
  const pyr = [lv];
  while(lv.W > 1 || lv.H > 1){                                         // pull
    const W2 = Math.max(1, Math.ceil(lv.W/2)), H2 = Math.max(1, Math.ceil(lv.H/2));
    const nx = { W: W2, H: H2, c: new Float32Array(W2*H2*3), w: new Float32Array(W2*H2) };
    for(let j=0; j<lv.H; j++) for(let i=0; i<lv.W; i++){
      const o = j*lv.W + i, w = lv.w[o]; if(!w) continue;
      const p = (j>>1)*W2 + (i>>1);
      nx.c[p*3] += lv.c[o*3]*w; nx.c[p*3+1] += lv.c[o*3+1]*w; nx.c[p*3+2] += lv.c[o*3+2]*w; nx.w[p] += w;
    }
    for(let p=0; p<W2*H2; p++) if(nx.w[p] > 0){ nx.c[p*3]/=nx.w[p]; nx.c[p*3+1]/=nx.w[p]; nx.c[p*3+2]/=nx.w[p]; nx.w[p] = Math.min(1, nx.w[p]); }
    pyr.push(nx); lv = nx;
  }
  for(let s=pyr.length-2; s>=0; s--){                                  // push (쌍선형 — 네모 자국 없이)
    const f = pyr[s], cs = pyr[s+1];
    for(let j=0; j<f.H; j++) for(let i=0; i<f.W; i++){
      const o = j*f.W + i, w = Math.min(1, f.w[o]);
      if(w >= 1) continue;
      const u = Math.max(0, Math.min(cs.W-1, (i+0.5)/2 - 0.5)), v = Math.max(0, Math.min(cs.H-1, (j+0.5)/2 - 0.5));
      const i0 = Math.floor(u), j0 = Math.floor(v), i1 = Math.min(cs.W-1, i0+1), j1 = Math.min(cs.H-1, j0+1), fu = u-i0, fv = v-j0;
      const a = (j0*cs.W+i0)*3, b = (j0*cs.W+i1)*3, c = (j1*cs.W+i0)*3, d = (j1*cs.W+i1)*3;
      for(let ch=0; ch<3; ch++){
        const cc = (cs.c[a+ch]*(1-fu) + cs.c[b+ch]*fu)*(1-fv) + (cs.c[c+ch]*(1-fu) + cs.c[d+ch]*fu)*fv;
        f.c[o*3+ch] = f.c[o*3+ch]*w + cc*(1-w);
      }
      f.w[o] = 1;
    }
  }
  const low = mk(W, H), lx = low.getContext('2d');
  const lid = lx.createImageData(W, H);
  for(let o=0; o<W*H; o++){ lid.data[o*4]=pyr[0].c[o*3]; lid.data[o*4+1]=pyr[0].c[o*3+1]; lid.data[o*4+2]=pyr[0].c[o*3+2]; lid.data[o*4+3]=255; }
  lx.putImageData(lid, 0, 0);
  const fill = mk(bw, bh), fx = fill.getContext('2d', { willReadFrequently: true });
  fx.imageSmoothingEnabled = true;
  fx.drawImage(low, 0, 0, bw, bh);
  const FD = fx.getImageData(0, 0, bw, bh);

  // ── 잔결(높은 주파수): 그 사람 볼(없으면 미간) 피부 조각 − 그 흐림, 거울 타일 ──
  let detailFrom = '없음';
  if(C.detail > 0){
    const cands = [];
    if(F.mouth) for(const e of eyes) cands.push(['볼', e.minX, eyeBot + 0.02, e.maxX, F.mouth.minY - 0.01]);
    if(F.leftBrow && F.rightBrow) cands.push(['미간', Math.min(F.leftBrow.maxX, F.rightBrow.maxX), browBot, Math.max(F.leftBrow.minX, F.rightBrow.minX), eyeTop]);
    let best = null;
    for(const [nm, a0, b0, a1, b1] of cands){
      const px0 = Math.max(0, Math.floor(a0*dw)), px1 = Math.min(dw, Math.ceil(a1*dw));
      const py0 = Math.max(0, Math.floor(b0*dh)), py1 = Math.min(dh, Math.ceil(b1*dh));
      const pw = px1 - px0, ph = py1 - py0;
      if(pw < 8 || ph < 8) continue;
      let ok = 0;
      for(let y=py0; y<py1; y++) for(let x=px0; x<px1; x++){ const q=(y*dw+x)*4; if(!isHair(q) && isSkin(q)) ok++; }
      const frac = ok/(pw*ph);
      if(frac > 0.85 && (!best || pw*ph*frac > best.area)) best = { nm, px0, py0, pw, ph, area: pw*ph*frac };
    }
    if(best){
      const pt = mk(best.pw, best.ph), px = pt.getContext('2d', { willReadFrequently: true });
      px.drawImage(src, best.px0, best.py0, best.pw, best.ph, 0, 0, best.pw, best.ph);
      /* (2026-12-25) 잔결은 <b>살 픽셀끼리만</b> — 살 아닌 픽셀은 투명으로 비워 흐림 평균에도 안 들어감(섞이면 머리카락 줄이 뺨에 타일로 반복) */
      const pid = px.getImageData(0, 0, best.pw, best.ph), PD = pid.data;
      for(let o=0; o<best.pw*best.ph; o++){ const q = ((best.py0 + (o/best.pw|0))*dw + best.px0 + o%best.pw)*4; if(isHair(q) || !isSkin(q)) PD[o*4+3] = 0; }
      px.putImageData(pid, 0, 0);
      const bl = mk(best.pw, best.ph), bx = bl.getContext('2d', { willReadFrequently: true });
      const sw = Math.max(1, Math.round(best.pw/6)), sh = Math.max(1, Math.round(best.ph/6));
      const sm = mk(sw, sh); sm.getContext('2d').drawImage(pt, 0, 0, sw, sh);
      bx.imageSmoothingEnabled = true; bx.drawImage(sm, 0, 0, best.pw, best.ph);
      const BD = bx.getImageData(0, 0, best.pw, best.ph).data;
      const det = new Float32Array(best.pw*best.ph*3);
      for(let o=0; o<best.pw*best.ph; o++) if(PD[o*4+3] && BD[o*4+3]) for(let ch=0; ch<3; ch++) det[o*3+ch] = PD[o*4+ch] - BD[o*4+ch];
      const mir = (v, n) => { const m = v % (2*n); return m < n ? m : 2*n - 1 - m; };
      for(let y=0; y<bh; y++) for(let x=0; x<bw; x++){
        const o = (y*bw + x)*4, d = (mir(y, best.ph)*best.pw + mir(x, best.pw))*3;
        for(let ch=0; ch<3; ch++) FD.data[o+ch] = Math.max(0, Math.min(255, FD.data[o+ch] + det[d+ch]*C.detail));
      }
      detailFrom = best.nm + ' ' + best.pw + '×' + best.ph + 'px';
    }
  }
  // 넓힌 헤어 마스크 밖은 비운다 → 머리카락 자리(+가장자리 줄)만 덮인다
  let covered = 0;
  for(let y=0; y<bh; y++) for(let x=0; x<bw; x++){
    const o = (y*bw + x)*4, q = ((Y0+y)*dw + (X0+x))*4;
    if(isHair(q)){ FD.data[o+3] = 255; covered++; } else FD.data[o+3] = 0;
  }
  fx.putImageData(FD, 0, 0);
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(fill, X0, Y0);
  ctx.restore();
  const info = { mode, from, ref: [ref.r|0, ref.g|0, ref.b|0], known, cells: W*H, covered, detail: detailFrom, box: [X0, Y0, X1, Y1] };
  faceHairCutFillSkin.last = info;
  console.log('[3D·얼굴·살 메움] 머리카락에 가렸던 얼굴(' + (mode === 'upper' ? '눈 위' : '얼굴 전체') + ')을 이 얼굴 살로 덮음 — 기준 '
    + from + ' rgb(' + info.ref.join(',') + ') · 살로 잡힌 칸 ' + known + '/' + (W*H) + '(그늘 포함 · 색도 기준)'
    + ' · 덮은 픽셀 ' + covered + '(마스크 +' + r + 'px) · 잔결 ' + detailFrom
    + ' · 영역 x ' + X0 + '~' + X1 + ' y ' + Y0 + '~' + Y1 + 'px · 끄기 FACE_HAIR_CUT.fill=false · 잔결 끄기 .detail=0');
  return info;
}

// 절차적 두상: 타원(스케일된 구)으로 두상 근사. 이전엔 비율·피부색·이목구비
// 위치가 전부 눈대중 고정값이었는데, 이제 getFaceMetrics()가 뽑아낸 실측
// 종횡비/좌표 변환(projector)과 실제 두피색(skinColorCss)을 반영해서 "이
// 사람 사진에서 뽑을 수 있는 정보는 최대한 쓴" 근사치로 만든다. 여전히
// 진짜 3D 스캔은 아니고 절차적 근사(placeholder)라는 성격 자체는 그대로.
// 두상 본체(실측 종횡비 반영한 타원). buildProceduralHead()에서 분리됨(로직 동일).
// ── 실측 단면 기반 두상 메쉬(2026-07-14, 타원체 완전 제거) ──
// 사용자 지시: "기존 타원체는 지워, 중간이 허공이어도 일단은 상관없어".
// 고정 타원체(SphereGeometry.scale)를 없애고, scalpPointToWorld(이미
// computeHeadCrossSections의 실측 단면 데이터를 쓰도록 교체됨)를 (phi,theta)
// 격자로 촘촘히 샘플링해서 실제 메쉬를 만든다. widthFactor/heightFactor
// 인자는 scalpPointToWorld 내부에서 getFaceMetrics()로 같은 값을 다시
// 가져오므로(호출부 buildProceduralHead도 같은 faceMetrics에서 뽑은 값이라
// 불일치 없음) 여기선 직접 안 씀 — 시그니처만 호환성 위해 유지.
// PHI_MAX는 HEAD_PHI_BANDS(실측 데이터가 있는 범위, 네이프 부근)까지만 —
// 그 아래(목)는 이번엔 안 채움(사용자: "중간이 허공이어도 상관없다").
// 2026-07-14 정리: buildHeadMesh(phi 링)와 buildRealNeckMesh(높이 링)가
// "row(위상/높이) × theta 격자를 사각형당 삼각형 2개로 잇는" 완전히 같은
// 인덱스 수식(권취 방향 포함)을 각자 만들고 있었음 — 정점 좌표 계산과는
// 무관한 순수 정수 인덱스 공식이라 동작 차이 없이 하나로 합침.
function buildRingGridIndices(rowSteps, thetaSteps){
  const indices = [];
  for(let ri=0; ri<rowSteps; ri++){
    for(let ti=0; ti<thetaSteps; ti++){
      const a = ri*(thetaSteps+1)+ti;
      const b = a + (thetaSteps+1);
      const c = a+1;
      const d = b+1;
      indices.push(a,b,c, b,d,c);
    }
  }
  return indices;
}

// ── 실측 단면 기반 목 메쉬 ──
// extractHairMask STEP 1.5의 personMask(사람 전체 실루엣) + computeNeckCrossSections
// 로 뽑은 그 사람 실측 목 단면(높이별 halfWidth/halfDepth)을 써서, 여러 높이
// 링을 쌓아 BufferGeometry로 연결해 짓는다.
// CylinderGeometry는 원형(가로=세로)만 가능해서 폐기 — 목은 보통 좌우 폭과
// 앞뒤 깊이가 다른데(원형이 아님) 이게 바로 실측으로 얻을 수 있는 정보라
// 커스텀 지오메트리로 바꿈.
// 상수의 출처로만 남겨두고(computeNeckCrossSections 최후 폴백 참고), 함수
// 자체는 나중 참고용으로 삭제하지 않음(이 파일의 기존 관례).
/* ── 목은 <b>옷깃에서 올라온다</b> (2026-08-31 11차) ──────────────────────────
   사용자: "3D결과보기도 두상에서 목을 뽑을 게 아니고, 의상라인에서 체형을 잡았으니까
   거기서 좀 더 자연스럽게 올리는 게 나을 거 같아. 어차피 굵거나 가늘거나 원기둥
   형태라서 실제 목 형태랑은 차이가 있어."

   옛 구조는 목의 <b>양쪽 끝이 다 머리</b>였다 — 폭·깊이를 두개골 반경 대비
   22~55% / 22~70%로 클램프했다(headA·headC). 머리가 크면 목이 굵어진다는 뜻인데
   해부학적으로 목은 뼈와 어깨에 붙지 두상 크기에 비례하지 않는다. 게다가 그 실측
   자체가 머리카락 섞인 실루엣이라(11차에서 별도 수정) 긴 머리 손님은 비율이
   1.0으로 나와 항상 상한에 붙었다 — 그게 "턱만큼 굵은 원기둥"의 정체다.

   새 구조: 목의 <b>기준은 옷깃 구멍</b> 하나다.
     · 아래 링 = 의상 메쉬의 목 구멍 실측(measureGarmentNeckOpening) × inset
       의상은 이미 이 사람 체형(두신 비율)으로 맞춰져 있으므로, 그 구멍이 곧
       이 사람의 목 밑동이다. 새로 재지 않고 이미 있는 값을 읽는다.
     · 위 링 = 아래 링 × 해부학적 테이퍼(사용자 지시: "3번은 해부학적 비율로 해")
     · 앞으로 기울인다 — 사람 목은 수직이 아니다. 원기둥과 실물의 차이 중 절반이 이것.
     · 뒤쪽을 부풀린다 — 승모근이 붙어 단면이 앞뒤 비대칭이다. 나머지 절반이 이것.

   ⚠ y 좌표 계약(getNeckTopY / getNeckBottomY / y=−1.15)은 <b>한 글자도 안 건드린다.</b>
     8/30에 그 계약의 한쪽만 옮겼다가 옷깃이 통째로 날아간 기록이 있다. 이번에
     바꾸는 것은 그 사이의 <b>단면·기울기·재질</b>뿐이다.
   ⚠ 의상보다 목이 <b>먼저</b> 만들어진다(setupModel3DScreen 순서). 그래서 첫 빌드는
     아래 폴백(예전 실측 경로)으로 서고, 의상이 도착하면 refitNeckToGarment가
     다시 짓는다. 의상이 끝내 없으면 폴백 그대로 — 새 실패 모드가 아니다.
   되돌리기: NECK_SHAPE.fromGarment = false (예전 두개골 클램프 경로로 복귀) */
const NECK_SHAPE = {
  /* ── 목도 <b>두상 자</b>로 (2026-09-05 사용자 지시) ──────────────────────
     사용자: "일반적으로 준수한 체형 있잖아.. 목도 어차피 옷메쉬에 걸려 있는
     거니 같이 잡아."

     그래서 목 단면을 옷깃에서 뽑던 것을 끊는다. 12차가 이미 "옷깃은 어떤 옷을
     입었느냐에 따라 얼마든지 넓어질 수 있지만 목은 아니다"라고 적어 놓고도,
     그 판단을 <b>난간</b>으로만 걸고 값 자체는 옷깃에서 계속 가져오고 있었다.

     ── 실기기에서 무엇이 났나 ──────────────────────────────────────────
     이 손님은 옷깃 실측이 아예 실패했다([3D·목] 옷깃 구멍 실측 실패 → 폴백).
     그래서 실제로 돈 건 폴백 클램프였는데 거기 상한이 비대칭이었다:
         폭   0.55 × a(두개골 반폭)
         깊이 0.70 × c(두개골 반깊이)
     계수도 크고 c > a라 두 배가 곱해진다. 사용자가 본 "폭은 그나마 괜찮은데
     앞뒤로 너무 넓다"가 이 두 줄이다. 0.55와 0.70이 왜 다른지는 근거가 없었다.

     ── 고침 ────────────────────────────────────────────────────────────
     성인 목 밑동 치수를 <b>cm로</b> 적고, 이 파일의 유일한 자
     (faceRulerCmPerUnit)로 환산한다. NECK_LEN_CM(8.0)이 이미 쓰는 방식 그대로다.
     그러면 폭과 깊이가 <b>같은 종류의 값</b>이 되어 비대칭이 생길 수가 없고,
     숫자가 실물과 대조 가능해진다(둘레 ≈ π×(W+D)/2 ≈ 35cm).
     되돌리기: fromGarment = true. */
  fromGarment: false,
  /* ══════════════════════════════════════════════════════════════════
     원뿔로 세워 놓고 <b>윗단을 잘라</b> 놓았다 (2026-09-14 2차)
     ─────────────────────────────────────────────────────────────────
     사용자: "목은 사다리꼴 형태로 위가 판판하니까 어색해. 이전처럼 얼굴이랑
     빈틈없이 메워지면서 좀 더 가는 원통형태가 좋은거 같아."
     녹화를 확대해 보니 두 가지가 같이 보인다 —
       ① 턱 밑에 <b>배경이 비치는 가로 틈</b>이 있고, 그 아래 목의 윗면이
          곧은 수평선(원기둥 윗뚜껑)으로 드러난다.
       ② 아래로 갈수록 확연히 넓어지는 <b>원뿔</b>이다.

     ── ①은 같은 날 1차 고침이 만든 것이다 ──────────────────────────────
     1차에서 윗단을 헤어 밴드 식에서 턱 기준(topFromChin)으로 옮기면서
     topAboveChin을 0.02로 뒀다. 턱 <b>바로 위</b>다. 그런데 옆에서 보면
     아래턱 밑면은 턱끝에서 귀 쪽으로 <b>올라가며</b> 물러난다 — 그 밑을
     메우던 것이 예전의 높은 윗단이었다. 0.02는 턱끝 하나만 겨우 덮고
     턱 밑 공간은 못 덮으니 거기가 뚫린 것이다.
     1차가 고친 것("윗단 3.3cm는 아래턱 높이다")은 <b>여전히 맞다</b>. 그때
     어색했던 진짜 이유는 높이 하나가 아니라 <b>높이 × 굵기</b>였다 —
     11.5cm짜리 굵은 원뿔이 턱까지 올라오니 턱밑 목각이 통째로 메워졌다.
     가늘게 만들면 높아도 안 어색하다. 그래서 높이는 <b>되돌리지 않고</b>
     턱 위 0.12(≈2.3cm)로 절반만 올리고, 굵기로 나머지를 푼다.

     ── ②는 세 값이 같이 만든다 ─────────────────────────────────────────
       taperW 0.74 · taperD 0.80 — 윗단이 밑동의 4분의 3
       napeFull 1.20            — 밑동 뒤쪽만 20% 더 부풀림
     셋이 겹쳐 밑동이 윗단의 <b>1.4배</b>가 된다. 사람 목은 승모근으로 넘어가는
     맨 아래만 벌어지고 그 위는 거의 원기둥이다. 테이퍼를 0.92로 올려 원기둥에
     가깝게 두고, 승모근도 8%만 남긴다.

     ── 굵기 ────────────────────────────────────────────────────────────
     밑동 11.5×11.0cm(둘레 35cm)은 <b>실물과 맞는 값</b>이지만, 그건 승모근까지
     포함한 목 <b>밑동</b> 치수다. 이제 테이퍼가 거의 없어 그 값이 목 전체
     굵기가 되므로 기둥 치수인 10.5×10.0cm(둘레 32cm)로 내린다. 성인 남성
     목 둘레 실측 범위 안이고, minBaseCm 난간(9.0)에도 안 걸린다.
     ⓘ 알짜 효과: 밑동은 1cm 가늘어지고 윗단은 오히려 1cm 굵어진다. 턱 밑이
       빈틈없이 차면서 전체는 가늘어 보이는 것이 이 조합이다.
     되돌리기: 아래 여섯 값을 11.5 / 11.0 / 0.74 / 0.80 / 1.20 / 0.02로 */
  baseWCm:  10.5,  // 목 좌우 폭(cm) — 밑동이 아니라 <b>기둥</b> 치수다(테이퍼가 거의 없다)
  baseDCm:  10.0,  // 〃 앞뒤 깊이(cm). 목은 거의 원통이라 폭과 비슷하다
  inset:    0.86,  // (fromGarment=true일 때만) 옷깃 구멍보다 이만큼 안쪽
  taperW:   0.92,  // 위 폭 ÷ 아래 폭 — 1.00이 완전한 원기둥
  taperD:   0.92,  // 위 깊이 ÷ 아래 깊이
  tiltZ:    0,     // (2026-11-10) 0 = 수직 — 사용자: "두상타원은 수직으로 세웠는데 목만 안 세웠네"(HEAD_TILT.view=false로 두상 축이 화면 세로) · 예전 0.09(위 링을 앞으로 · 약 5°)
  napeFull: 1.08,  // 아래쪽 <b>뒤통수 쪽</b> 부풀림(승모근). 위로 갈수록 1로 수렴
  /* ── 턱밑 목각과 굴곡 (2026-09-14 3차) ──────────────────────────────────
     사용자: "턱보다 좀 더 안쪽으로 들어가서 턱선이랑 연결되어야 돼. 그리고
     어차피 완전 원통 아니고 약간 굴곡있지 사람목은."
     2차에서 원뿔은 없앴지만 <b>곧은</b> 기둥이 됐다. 사람 목은 옆에서 보면
     ① 턱 밑에서 <b>뒤로 물러났다가</b>(턱밑 목각, cervicomental angle) 아래로
        내려오면서 다시 앞으로 나오고,
     ② 중간이 가장 가늘고 위아래가 조금씩 넓다.
     ①을 throatSetZ로, ②를 waist로 낸다. 둘 다 <b>앞면·중간</b>만 건드리므로
     밑동 치수(10.5×10.0cm)와 승모근은 그대로다.
     ⚠ tiltZ(기둥이 앞으로 기움)와 <b>싸우는 값이 아니다</b> — tiltZ는 목 축
       전체를 기울이고, throatSetZ는 그 축 위에서 <b>앞쪽 살만</b> 파낸다.
       실제로도 목은 앞으로 기울어 있으면서 턱밑은 들어가 있다.
     되돌리기: throatSetZ = 0, waist = 0 (곧은 기둥으로 복귀) */
  /* ⚠ 2026-09-14 3차 실기기 결과 — <b>둘 다 0으로 되돌렸다</b>.
     throatSetZ 0.45는 윗링 앞면을 2.1cm 물려 <b>턱 밑에 평평한 턱(ledge)이
     다시 생겼다</b>(2차의 "위가 판판하다"가 다른 이유로 재발). 사람은 턱 밑에
     살이 붙어 있다가 <b>조금 내려가서</b> 각이 지는데, 맨 위 링에서 최대로
     물러나게 짜서 턱 바로 밑이 빈 것이다 — 물러나는 지점이 틀렸지 방향이
     틀린 게 아니다. waist 0.06은 화면에서 <b>아예 안 보였다</b>.
     코드 경로(아래 waistK·throat)는 그대로 둔다 — 0이면 곱이 1·뺄셈이 0이라
     <b>산술까지 2차와 동일</b>하고, 다시 켤 때 값만 넣으면 된다.
     다시 손댈 거면 물러남을 윗링이 아니라 t≈0.25에서 최대가 되게 해야 한다.
     다만 근본은 의상 에셋의 <b>실제 목 메쉬</b>를 쓰는 쪽이다(사용자 제안). */
  throatSetZ: 0,    // 윗링 <b>앞면</b>을 윗링 반깊이의 이만큼 뒤로. 0 = 2차와 동일
  waist:      0,    // 중간(t≈0.5)을 이만큼 오목하게. 0 = 2차와 동일
  unlit:    true,  // 얼굴과 같은 기준 — 아래 주석 참고
  shadeRear: 0.78, // 무조명이라 형태가 안 보이므로 정점색으로 뒤쪽을 어둡게
  shadeTop:  0.90, // 턱 밑은 원래 그림자다 — 위쪽을 살짝 어둡게 해 이음매를 눌러 준다
  /* ── (2026-09-13) 목 색의 <b>출처</b>를 두피면과 합친다 ────────────────────
     fromField=true면 목 정점도 makeModelSkinSampler로 제 자리의 살을 집는다
     (두피면이 9/9부터 쓰던 그 격자). 평균색 한 개를 쓰던 예전 방식이 곧
     "뒷머리 부분이 다른 색"의 원인이었다 — buildRealNeckMesh 안 배너 참고.

     ⚠ 곱(shade)을 <b>왜 0으로 안 만드나</b>: 무조명이라 이걸 빼면 목이 원통
       스티커가 된다. 형태감은 남기되 눈에 띄지 않을 만큼만 남긴다.
       숫자 근거 — 화면에서 잰 쐐기가 얼굴 대비 0.837이었고 그게 "다른 색"으로
       보였다. 아래 0.93은 뒤쪽 최악에서 얼굴 대비 0.93×0.96 ≈ <b>0.89</b>가
       되도록 잡은 값이다(0.84 → 0.89, 차이를 3분의 1로). 더 올리면 목이
       평평해지고 더 내리면 다시 띠가 보인다.
     ⚠ 격자를 못 만들면(사진 실측 실패) sampleSkin이 null이라 예전 평균색 +
       예전 곱(0.78/0.90)으로 그대로 돌아간다 — 폴백 경로는 안 건드렸다. */
  fromField: true,
  shadeRearField: 0.93, // 격자를 쓸 때의 뒤쪽 곱 — 색이 이미 제자리라 살짝만
  shadeTopField:  1.0,  // 〃 위쪽(턱 밑) 곱 — (2026-10-26) 0.96 → 1.0: 턱 밑 띠가 얼굴보다 어둡게 끊겨 보였음(SCALP_SKIN.faceTone 배너)
  /* ── 해부학적 난간 (2026-08-31 12차) ────────────────────────────────────
     11차는 옷깃 실측 하나만 믿었다. 그런데 그 실측이 <b>구멍이 아니라 테두리</b>를
     쟀다(아래 measureGarmentNeckOpening 주석). 그 결과 실기기에서 목이 얼굴보다
     넓은 <b>갓등</b>이 됐다 — 사용자: "목은 해부학적으로 어느 정도 굵기 이상
     안 주는 게 좋을 거 같아."
     이제 값 자체가 cm라 난간은 <b>자가 튄 경우</b>(얼굴 랜드마크가 깨져 환산이
     이상할 때)만 잡는다. 자주 걸리면 그건 목이 아니라 자를 봐야 한다는 신호다.
     cm ↔ 메쉬단위 환산은 faceRulerCmPerUnit — 이 파일의 유일한 자다. */
  minBaseCm: 9.0,   // 목 밑동 <b>폭</b> 하한(cm)
  maxBaseCm: 13.0,  // 〃 상한
  /* 윗단을 <b>턱</b>에서 낼까 (2026-09-14) — buildRealNeckMesh 안 배너 참고.
     false면 옛 헤어 밴드 식(cos(PHI_MAX)×b×1.01+0.15)으로 완전히 복귀한다. */
  topFromChin: true,
  topAboveChin: 0.12,  // 턱보다 이만큼 위로(≈2.3cm) — 아래턱 밑면을 덮어야 틈이 안 생긴다
};
/* 의상 메쉬의 <b>목 구멍</b> — 옷깃선(getNeckBottomY) 바로 아래 얇은 층의 가로/깊이.
   loadOutfitMesh가 에셋의 목 밑동을 정확히 그 y에 맞춰 놓으므로, 그 바로 밑을
   자르면 나오는 단면이 옷깃 구멍이다. measureOutfitMeshBody(어깨·발끝을 재는
   기존 함수)와 <b>다른 것을 재므로</b> 따로 둔다 — 저쪽은 최대 폭, 이쪽은 구멍이다. */
let _garmentNeckOpening = null;   // { halfWidth, halfDepth } (목 메쉬와 같은 좌표계)
function measureGarmentNeckOpening(obj){
  if(!obj) return null;
  const NY = getNeckBottomY();
  const slab = 0.10;              // 옷깃 바로 아래 이 두께만(두꺼우면 어깨가 들어온다)
  /* ⚠ 11차의 잘못 — 여기서 max|x|를 썼다. 구멍을 재려면 <b>안쪽</b> 경계를 봐야
     하는데 max는 그 층에서 가장 <b>바깥</b> 정점, 즉 옷깃의 겉테두리(어깨 쪽)를
     준다. 그래서 목 밑동이 옷 어깨폭만큼 벌어져 갓등이 됐다.
     구멍 반지름은 축에서 가까운 쪽이므로 <b>하위 백분위</b>로 잡는다 — 최솟값은
     스트레이 정점 하나에 0으로 무너지니 쓰지 않는다. */
  const xs = [], zs = [];
  const v = new THREE.Vector3();
  obj.updateMatrixWorld(true);
  obj.traverse(child=>{
    if(!child.isMesh || child.visible === false) return;
    const pos = child.geometry && child.geometry.attributes && child.geometry.attributes.position;
    if(!pos) return;
    for(let i=0;i<pos.count;i++){
      v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
      if(v.y > NY || v.y < NY - slab) continue;
      xs.push(Math.abs(v.x)); zs.push(Math.abs(v.z));
    }
  });
  if(xs.length < 24) return null;
  const pct = (arr, p)=>{ arr.sort((a,b)=>a-b); return arr[Math.floor(arr.length*p)]; };
  let maxX = pct(xs, 0.15), maxZ = pct(zs, 0.15);
  /* 정직성 점검 — 반폭이 0.15~0.75단위를 벗어나면 옷깃이 아니라 어깨나 소매를
     잰 것이다. 그때는 null(폴백)이 맞는 답이다. 어차피 아래에서 cm 난간이 한 번 더
     받지만, <b>왜</b> 그 값이 나왔는지는 여기서 갈라야 로그에 남는다. */
  if(!(maxX > 0.15 && maxX < 0.75)) return null;
  if(!(maxZ > 0.10 && maxZ < 0.80)) maxZ = maxX * 0.82;   // 깊이만 이상하면 비율로
  return { halfWidth: maxX, halfDepth: maxZ };
}

function buildRealNeckMesh(skinColor){
  /* ── 톤은 <b>얼굴을 따라간다</b> (2026-08-31 11차) ──────────────────────────
     사용자: "톤 같은 경우는 얼굴 톤을 따라가는 게 당연히 자연스럽지."
     8/22에 얼굴을 MeshBasicMaterial(무조명)로 바꿨다 — 사진에 촬영 조명이 이미
     구워져 있는데 장면 조명을 또 걸면 밝은 피부가 255에 잘려 납작해지기 때문이다.
     그런데 <b>목은 그때 같이 안 옮겼다.</b> 사진 얼굴(무조명)과 장면 조명을 받는
     목이 턱선에서 만나니 색이 끊긴다 — 8/30 배너가 예고한 "턱선에 색 띠" 그대로이고,
     실기기에서 얼굴은 밝고 목만 어두운 갈색으로 나온 것이 이것이다.
     같은 판단이 두 곳에 있고 한쪽만 옮겨진, 이 파일의 단골 모양이다.
     고침: 목도 무조명으로. 대신 조명이 없으면 원기둥이 <b>납작한 색면</b>이 되므로,
     형태감을 정점색으로 구워 넣는다(아래 shadeRear/shadeTop).
     되돌리기: NECK_SHAPE.unlit = false */
  const neckColor = skinColor.clone();
  const neckMat = NECK_SHAPE.unlit
    ? new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true })
    : new THREE.MeshStandardMaterial({ color: neckColor.clone().multiplyScalar(0.94), roughness: 0.85 });

  const RING_STEPS = 8, THETA_STEPS = 24; // THETA_STEPS=24는 예전 CylinderGeometry 세그먼트 수와 동일하게 유지
  const PHI_MAX = HEAD_PHI_BANDS[HEAD_PHI_BANDS.length-1];
  /* ── 이음매는 <b>그려지는 두개골</b>을 따라간다 (2026-08-17 c) ──────────────
     headPhiToMeshY는 <b>헐</b>의 세로 반경(computeHeadVerticalRadius)으로 Y를
     낸다. 두개골 구가 헐 크기였을 땐 그게 곧 두개골 표면이라 목 윗링이 구
     안쪽(정규화 높이 cos(PHI_MAX)≈-0.70)에 얌전히 박혔다. 그런데 위에서
     두개골을 두피면 크기로 줄였으므로, 이 식을 그대로 두면 구 바닥
     (0.15-b_scalp)이 목 윗링보다 <b>위</b>로 올라와 목과 머리 사이가 벌어진다.
     그래서 같은 <b>정규화 높이</b>를 그려지는 두개골의 반경에 다시 적용한다 —
     새 상수를 만드는 게 아니라 기준면만 바꾸는 것이라 위치 관계는 그대로다.
     ⚠ headPhiToMeshY 자체는 안 건드린다. 그건 실측 밴드(두상 단면·목 단면)가
       헤어 실루엣 위에서 재는 자라서 헐이 맞다 — 표시용과 실측용은 다르다. */
  const skullD = getDisplaySkullEllipsoid();
  /* ══════════════════════════════════════════════════════════════════
     목 윗단이 <b>턱을 3cm 넘겨</b> 올라와 있었다 (2026-09-14)
     ─────────────────────────────────────────────────────────────────
     사용자: "턱이 뒤로 들어간게 아니라 목이 넓게 나온거야. 그래서 턱까지 올라온거고."
     맞다. 옛 줄은 윗단을 <b>헤어 밴드 스캔</b>에서 냈다:
         neckTopY = cos(PHI_MAX) × skullD.b × 1.01 + 0.15
     PHI_MAX는 두상 단면을 어디까지 훑었나를 말하는 값이지 <b>턱이 어디인가</b>와는
     아무 상관이 없다. 실기기(9/14 남성) 수치로 풀면 —
         neckTopY = cos(2.35)×0.595×1.01 + 0.15 = <b>−0.273</b>
         턱      = 0.15 − 0.70×heightFactor    = <b>−0.445</b>
     윗단이 턱보다 0.172단위 = 환산 <b>3.3cm 위</b>다. 거기는 목이 아니라 아래턱이다.
     그래서 턱밑 목각(cervicomental angle)이 통째로 메워지고, 옆에서 보면
     턱선이 그대로 목으로 이어져 <b>얼굴이 앞으로 튀어나온 것처럼</b> 읽힌다.

     ── 스스로 모순이었다는 증거 ───────────────────────────────────────
     밑동은 getNeckBottomY가 <b>턱 − NECK_LEN_CM(8.0cm)</b>으로 정확히 낸다.
     그런데 윗단이 턱 위 3.3cm에 있었으니 실제 목 길이는
         (−0.273) − (−0.860) = 0.587단위 ≈ <b>11.3cm</b>
     — 선언한 8cm보다 3.3cm 길다. 아래는 자로 재고 위는 딴 자로 잰 것이다.
     이 저장소가 반복해서 당한 <b>한 값을 두 곳이 각자 정한다</b> 바로 그 모양이다.

     ── 고침 ───────────────────────────────────────────────────────────
     윗단도 <b>턱</b>에서 낸다. 턱보다 topAboveChin만큼만 위로 올려 겹침을 남긴다 —
     결과화면 스냅샷이 사진을 턱 −RESULT_HEAD_CUT.chinDrop(0.10)에서 오리고
     feather(0.06)로 번지게 하므로, 목은 최소 그 선 위까지 올라와 있어야
     턱 밑에 구멍이 안 생긴다. 0.02면 오리는 선보다 0.12단위(2.3cm) 위라 넉넉하다.
     부수 효과: neckLen이 0.435단위 ≈ 8.4cm가 되어 <b>NECK_LEN_CM과 맞는다</b>.
     테이퍼(taperW/taperD)도 이제 진짜 턱밑에서 시작하므로 윗링 8.5×8.8cm가
     제 자리 치수가 된다 — 예전엔 그 치수가 아래턱 높이에 가 있었다.
     ⚠ 폭(baseWCm)은 <b>안 건드린다</b>. 밑동 11.5cm는 둘레 35cm로 실물과 맞고,
       사용자가 본 "넓다"는 윗단이 턱까지 올라와 테이퍼가 안 보인 탓이다.
       내린 뒤에도 두꺼우면 그때 만질 곳이 baseWCm이다(한 번에 하나만).
     되돌리기: NECK_SHAPE.topFromChin = false (옛 헤어 밴드 식으로 복귀) */
  let neckTopY = Math.cos(PHI_MAX) * skullD.b * 1.01 + 0.15;
  const _neckTopOld = neckTopY;
  let _chinY = null;
  if(NECK_SHAPE.topFromChin){
    try{
      const fm = getFaceMetrics();
      const chin = 0.15 - 0.70 * fm.heightFactor;     // getNeckBottomY와 <b>같은 식</b>
      if(isFinite(chin)) _chinY = chin;
    }catch(e){FALLBACK.err('12a:708',e)}
    if(_chinY != null) neckTopY = _chinY + NECK_SHAPE.topAboveChin;
  }
  const neckBotY = getNeckBottomY(); // 턱에서 8cm — 예전엔 -1.15 고정이었다(배너 참고)

  // (2026-07-17) "원뿔(전등갓) 목" 수정 — personMask 실측에 어깨/턱이 섞이면
  /* (2026-09-05) 여기 있던 headA·headC 클램프(폭 22~55%·깊이 22~70%)를 지웠다 —
     그 비대칭이 이번에 고친 "앞뒤로 넓은 목"의 원인이었고, 밑동을 cm로 내는 지금은
     부르는 곳이 없다. 원칙 (4)에 따라 주석으로 박제하지 않고 지운다. */
  const clamp = (v,lo,hi)=>Math.min(hi, Math.max(lo, v));

  /* 옷깃 실측이 있으면 그것만 쓴다 — 아래 링이 곧 옷깃 구멍이고, 위 링은 거기서
     해부학적 비율로 좁힌 값이다(머리는 어느 쪽에도 안 들어온다). 없으면 예전
     실측·클램프 경로로 폴백. */
  const G = NECK_SHAPE.fromGarment ? _garmentNeckOpening : null;
  let baseW = G ? G.halfWidth * NECK_SHAPE.inset : null;
  let baseD = G ? G.halfDepth * NECK_SHAPE.inset : null;
  /* cm → 메쉬단위 환산자. 옷깃 경로든 두상 경로든 둘 다 이 자를 쓴다. */
  let cmPerUnit = 16.4;
  try{ const r = faceRulerCmPerUnit(getFaceMetrics()); if(r && r.x > 1) cmPerUnit = r.x; }catch(e){FALLBACK.err('12a:727',e)}
  if(!G){
    /* ── 두상 자로 목을 낸다 (2026-09-05) — 위 NECK_SHAPE 배너 참고 ──────────
       폭과 깊이를 <b>같은 방식</b>으로 낸다. 예전 폴백은 폭 0.55×a · 깊이 0.70×c로
       계수도 축도 달라서, 앞뒤로만 부푸는 목이 나왔다. */
    baseW = (NECK_SHAPE.baseWCm / 2) / cmPerUnit;
    baseD = (NECK_SHAPE.baseDCm / 2) / cmPerUnit;
  }
  /* 난간 — 자가 튀었을 때만 잡힌다(옷깃 경로에서는 옷이 넓어지는 것도 잡는다). */
  {
    const loHalf = (NECK_SHAPE.minBaseCm/2) / cmPerUnit;
    const hiHalf = (NECK_SHAPE.maxBaseCm/2) / cmPerUnit;
    const capped = clamp(baseW, loHalf, hiHalf);
    if(Math.abs(capped - baseW) > 1e-4){
      console.log(...gyeolBoldArgs(['[3D·목] 밑동 폭 ' + (baseW*2*cmPerUnit).toFixed(1) + 'cm → 난간으로 '
        + (capped*2*cmPerUnit).toFixed(1) + 'cm (허용 ' + NECK_SHAPE.minBaseCm + '~'
        + NECK_SHAPE.maxBaseCm + 'cm). ' + (G
          ? '옷깃 실측이 구멍이 아니라 테두리를 재고 있는 것.'
          : '값은 cm 상수인데 난간에 걸렸다 = <b>환산자가 튀었다</b>. 얼굴 랜드마크를 보십시오.')]));
      baseD *= (capped / baseW);
      baseW = capped;
    }
  }
  console.log(...gyeolBoldArgs(['[3D·목] 밑동 ' + (baseW*2*cmPerUnit).toFixed(1) + '×' + (baseD*2*cmPerUnit).toFixed(1)
    + 'cm (폭×깊이) · 기준 ' + (G ? '옷깃 실측' : '<b>두상 자</b>(cm 상수 ÷ 얼굴 환산자 '
    + cmPerUnit.toFixed(1) + 'cm/단위)') + ' · 둘레 약 '
    + (Math.PI * (baseW + baseD) * cmPerUnit).toFixed(0) + 'cm']));
  const neckLen = Math.max(1e-4, neckTopY - neckBotY);
  /* 윗단이 <b>턱 대비</b> 어디인가 — 위 topFromChin 배너의 판정을 코드가 대신한다.
     +면 턱 위(그만큼 아래턱을 목이 먹는다), −면 턱 아래다. */
  if(_chinY != null){
    const upCm = (neckTopY - _chinY) * cmPerUnit;
    const oldCm = (_neckTopOld - _chinY) * cmPerUnit;
    const cutY = _chinY - 0.10;                     // RESULT_HEAD_CUT.chinDrop
    console.log(...gyeolBoldArgs(['[3D·목] 윗단 턱 대비 <b>' + (upCm>=0?'+':'') + upCm.toFixed(1) + 'cm</b>'
      + ' (옛 식이면 ' + (oldCm>=0?'+':'') + oldCm.toFixed(1) + 'cm) · 목 길이 '
      + (neckLen*cmPerUnit).toFixed(1) + 'cm (선언 ' + NECK_LEN_CM + 'cm)'
      + '\n      읽는 법 — 윗단이 턱보다 <b>1cm 넘게 위</b>면 턱밑 목각이 메워져'
      + ' 옆에서 볼 때 얼굴이 앞으로 튀어나온 것처럼 보입니다.'
      + ' 목 길이가 선언값과 많이 다르면 윗단과 밑동이 <b>서로 다른 자</b>를 쓰고 있다는 뜻입니다.'
      + (neckTopY <= cutY + 0.04
          ? '\n      ⚠ 윗단이 스냅샷 오리는 선(턱 −0.10)에 너무 가깝습니다 — 턱 밑에 구멍이 날 수 있으니 topAboveChin을 올리십시오.'
          : '')
      + '\n      되돌리기: NECK_SHAPE.topFromChin=false']));
  }

  const positions = [];
  const colors = [];
  const cBase = skinColor.clone();
  /* ── 목도 <b>제 자리의 살</b>에서 색을 떼온다 (2026-09-13 사용자 지시) ─────
     사용자: "뒷머리 부분이 좀 다른 색이 나왔어. 이마쪽 색이랑 같은 색으로 하든지,
     근처 얼굴색으로 하는 방법으로 해봤으면 좋겠네."

     ── 화면에서 잰 것 ───────────────────────────────────────────────────
     녹화 프레임의 픽셀을 재 보니 색조는 세 면이 <b>이미 같았다</b>:
         얼굴 사진   H 25.0° S 31.4%  V 0.884
         두피면      H 24.9° S 30.4%  V 0.891   ← 얼굴 대비 1.01, 거의 완벽
         어두운 쐐기 H 25.7° S 29.6%  V 0.740   ← 얼굴 대비 <b>0.837</b>
     색조·채도가 같고 <b>밝기만</b> 0.84배다. 색을 잘못 뽑은 게 아니라 곱해서
     어둡게 한 것이고, 0.837은 아래 shadeRear(0.78)~1.0 구간 안이다 = 목이다.
     두피면(paintScalpFromPhoto)은 이미 제 자리 살을 떼오므로 문제가 없었다.

     ── 그런데 원인은 두 겹이다 ───────────────────────────────────────────
     ① 곱하기(shade)      — 이번에 완화한다(아래).
     ② <b>색의 출처가 다르다</b> — 이쪽이 더 근본이다. 두피면은 정점마다 제
        자리의 살을 집는데 목은 <b>평균색 한 개</b>(skinColor)를 받아 썼다.
        평균은 정의상 어느 자리와도 안 맞는 색이다 — 9/9에 두피면이 똑같은
        이유로 "판때기"가 됐고 그때 격자를 도입해 고쳤는데, 목은 그 개편에서
        빠진 채 옛 방식으로 남아 있었다. 이 저장소가 반복하는 그 모양이다:
        <b>한 값을 두 곳이 각자 정하다가 한쪽만 고쳐짐</b>.
     그래서 곱만 손대지 않고 출처를 합친다 — 목 정점도 makeModelSkinSampler로
     제 자리 살을 집는다. 목은 턱 아래라 격자 <b>아래쪽 밖</b>으로 나가므로
     at()이 안으로 물려 <b>턱·목 언저리 살</b>을 집는다(사용자가 말한 "근처 얼굴색").
     되돌리기: NECK_SHAPE.fromField = false (평균색 한 개로 복귀) */
  const neckPhoto = makeNeckPhotoSampler();   // (2026-10-28) 사진의 목을 그대로(위 NECK_PHOTO)
  const sampleSkin = (!neckPhoto && NECK_SHAPE.fromField) ? makeModelSkinSampler() : null;
  const shRear = sampleSkin ? NECK_SHAPE.shadeRearField : NECK_SHAPE.shadeRear;
  const shTop  = sampleSkin ? NECK_SHAPE.shadeTopField  : NECK_SHAPE.shadeTop;
  for(let ri=0; ri<=RING_STEPS; ri++){
    const t = ri/RING_STEPS;                 // 0 = 위(턱), 1 = 아래(옷깃)
    const y = neckTopY + t*(neckBotY-neckTopY);
    /* 굴곡 — 중간을 살짝 오목하게. sin(πt)는 양 끝에서 정확히 0이라
       윗링·밑동 치수를 안 건드리고 <b>가운데만</b> 파인다(C¹이라 각이 안 생긴다). */
    const waistK = 1 - NECK_SHAPE.waist * Math.sin(Math.PI * t);
    /* 위(턱)로 갈수록 좁아지는 테이퍼. 예전엔 옷깃이 없으면 이 자리에서
       interpolateNeckCrossSection(사진 실측)을 폭 0.55×a · 깊이 0.70×c로 클램프해
       썼는데, 그 비대칭이 곧 "앞뒤로 넓은 목"이었다(위 배너). 이제 밑동을 cm로
       내므로 두 경로가 하나다 — 실측 단면은 자기 축이 뭔지 못 밝혀서 뺐다. */
    const halfWidth = baseW * (NECK_SHAPE.taperW + (1-NECK_SHAPE.taperW)*t) * waistK;
    const halfDepth = baseD * (NECK_SHAPE.taperD + (1-NECK_SHAPE.taperD)*t) * waistK;
    // 앞으로 기울임 — 위 링일수록(t=0) 앞으로. 사람 목은 수직이 아니다.
    const cz = NECK_SHAPE.tiltZ * neckLen * (1 - t);
    /* 턱밑 목각 — 위 링일수록 <b>앞면만</b> 뒤로 판다(뒤·옆은 안 건드린다).
       이게 없으면 목 앞면이 턱 바로 밑에서 곧게 떨어져 턱선과 안 이어진다. */
    const throat = NECK_SHAPE.throatSetZ * halfDepth * (1 - t);
    // 승모근 — 아래쪽 뒤편만 부풀린다(위로 갈수록 1로 수렴).
    const nape = 1 + (NECK_SHAPE.napeFull - 1) * t;
    for(let ti=0; ti<=THETA_STEPS; ti++){
      const theta = -Math.PI + (2*Math.PI)*(ti/THETA_STEPS);
      // scalpPointToWorld와 동일한 관례: theta=0에서 z(깊이) 최대, theta=π/2에서 x(폭) 최대
      const ct = Math.cos(theta), st = Math.sin(theta);
      const x = st * halfWidth;
      const z = ct * halfDepth * (ct < 0 ? nape : 1) + cz - (ct > 0 ? throat*ct : 0);
      positions.push(x, y, z);
      /* 무조명이라 형태가 스스로 안 드러난다 — 정점색으로 최소한의 입체감을 굽는다.
         앞(ct=1)이 제일 밝고 뒤가 어둡다. 위(턱 밑)는 원래 그림자 지는 자리라
         살짝 눌러서 사진 턱과의 이음매를 덮는다. */
      const face = (ct + 1) / 2;                                   // 0=뒤, 1=앞
      const k = (shRear + (1-shRear)*face) * (shTop + (1-shTop)*t);
      /* 격자를 쓰면 <b>이 정점 자리</b>의 살이 기준이고, 아니면 예전처럼 평균색. */
      if(neckPhoto){ const cp = neckPhoto(x, y, ct < 0); const kp = 0.97 + 0.03*face; colors.push(cp[0]*kp, cp[1]*kp, cp[2]*kp); continue; }   // 사진 그늘이 이미 있어 형태감만 아주 살짝
      const c = sampleSkin ? sampleSkin(x, y) : [cBase.r, cBase.g, cBase.b];
      colors.push(c[0]*k, c[1]*k, c[2]*k);
    }
  }
  const indices = buildRingGridIndices(RING_STEPS, THETA_STEPS); // buildHeadMesh와 동일한 인덱스 패턴(권취 방향도 동일) — 공용 함수로 정리
  // 바닥 캡: 두상 쪽(윗단)은 buildHeadMesh 최하단 링과 y가 같아 맞물리므로
  // 캡 불필요. 아랫단(어깨쪽, neckAttachPoint)은 지금 화면(두상+목 단독
  // 테스트 — 아직 의상이 안 붙음)에서 뻥 뚫린 구멍으로 보이는 것을 막기
  // 위해 중심점 하나를 추가해 부채꼴로 막는다. 3단계에서 의상이 이 위에
  // 씌워지면 이 캡은 안 보이게 됨(문제 없음).
  const bottomCenterIdx = positions.length/3;
  positions.push(0, neckBotY, 0);
  // 정점색 배열은 position과 <b>길이가 같아야</b> 한다 — 캡 중심도 한 벌 넣는다.
  {
    const c = neckPhoto ? neckPhoto(0, neckBotY, true) : sampleSkin ? sampleSkin(0, neckBotY) : [cBase.r, cBase.g, cBase.b];
    const kc = neckPhoto ? 1 : shRear; colors.push(c[0]*kc, c[1]*kc, c[2]*kc);
  }
  const bottomRingStart = RING_STEPS*(THETA_STEPS+1);
  for(let ti=0; ti<THETA_STEPS; ti++){
    indices.push(bottomRingStart+ti, bottomCenterIdx, bottomRingStart+ti+1);
  }

  const neckGeo = new THREE.BufferGeometry();
  neckGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  neckGeo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 3));
  neckGeo.setIndex(indices);
  neckGeo.computeVertexNormals();
  const neckMesh = new THREE.Mesh(neckGeo, neckMat);
  neckMesh.name = 'neckAttachPoint'; // 3단계에서 의상 메시 정렬 기준점 — buildNeckMesh와 동일한 이름 유지
  return neckMesh;
}

/* ══════════════════════════════════════════════════════════════════
   두피면 = <b>사진 픽셀에서 뽑은 안면 색</b> (2026-09-09 사용자 지시)
   ─────────────────────────────────────────────────────────────────
   사용자: "이마 위쪽으로 안면부가 끝나면서 회색으로 변해 — 두상타원이 드러나서
   그런 거다. 안면라인하고 맞게 두피면을 그리고 안면라인 색상으로 넣어줘."
   이어서: "두피면 색깔은 픽셀에서 뽑아서 넣어. 근데 안면부하고 이어지지 않아 —
   최소한 머리카락 나는 라인 바로 아래까지는 이어지는 두피면이 있어야 돼."

   ── 왜 회색이었나 ────────────────────────────────────────────────
   두 가지가 겹쳤다.
     ① <b>색의 출처가 다르다</b>. 얼굴은 사진 텍스처(buildRealFaceMesh)인데
        두상 구는 maskInf.scalpColor라는 <b>평균값 하나</b>였다. 그 평균은
        얼굴을 못 본 뷰에서 배경·머리 그늘이 섞여 회색으로 내려앉는다
        (03b-mask-memory가 "두피색과 머리색이 너무 가깝다"고 이미 경고를
        찍고 있던 그 값이다).
     ② <b>조명을 받는다</b>. 얼굴은 FACE_MAT.unlit=true라 사진 그대로인데
        두상만 MeshStandardMaterial이라 키/필/앰비언트가 얹혔다. 같은 색을
        넣어도 이마 위에서 한 단 어두워진다.

   ── 고침 ────────────────────────────────────────────────────────
   ① 색을 <b>이 사진의 살 픽셀</b>에서 직접 뽑는다. 새로 사진을 읽지 않는다 —
      maskInf.photoRGB(원본 픽셀)와 reasonMask(1=머리카락)가 이미 있고,
      photoRGBAt/isHairPixelAt가 그 좌표계를 이미 다룬다.
      머리카락 픽셀을 빼고 남은 얼굴 픽셀의 <b>밝기 중상위 구간</b>만 평균낸다
      (눈·눈썹·입·코그늘이 어두운 쪽 꼬리에 몰리므로, 평균이 아니라 구간을
      잡아야 "살 색"이 나온다).
   ② 재질을 무조명으로 — 얼굴과 <b>같은 기준</b>. 사용자: "명암 신경쓰지 말고
      일단 안면부 색상으로 넣어봐."
   ③ 두피면을 얼굴 기준면까지 <b>되돌린다</b>. drawInset(0.985)은 가닥이 구에
      묻히는 z-fighting을 피하려고 구를 1.5% 안으로 넣은 값인데, 얼굴 메쉬는
      안 줄어든 면에 얹히므로 그 1.5%가 곧 <b>얼굴과 두피 사이의 틈</b>이다.
      기하를 줄이는 대신 polygonOffset으로 <b>깊이만</b> 밀어 같은 효과를 낸다 —
      가닥은 살아나고, 두피면은 얼굴이 끝나는 자리(눈썹 위)부터 머리카락 나는
      라인까지 끊김 없이 이어진다.
   되돌리기: SCALP_SKIN.fromPhoto=false · SCALP_SKIN.unlit=false · SCALP_SKIN.depthOffset=false
   ══════════════════════════════════════════════════════════════════ */
const SCALP_SKIN = {
  fromPhoto: true,     // 두피·목 색을 사진 픽셀에서 뽑는다(false면 예전 scalpColor)
  unlit: true,         // 얼굴과 같은 기준 — 조명을 안 받는다
  depthOffset: true,   // drawInset 축소 대신 polygonOffset(기하 그대로 = 얼굴과 안 벌어짐)
  /* ── (2026-09-09 2차) 평균색 한 개 → <b>가장 가까운 살</b>에서 떼오기 ──────────
     사용자: "이마 위도 색깔 그런대로 괜찮아. 그런데 틈은 아직 있고. 눈과 코 사이에
     메워진 부분이 좀 거슬리게 됐네. <b>가장 가까운 피부에서 떼어오는 방식</b>으로
     해봐. 이마 부분은 <b>안면부 가장 상단 픽셀</b>에서 떼오고."

     1차는 얼굴 픽셀의 평균 <b>한 색</b>으로 구 전체를 칠했다. 이마 위는 그럭저럭
     맞았지만, 얼굴 메쉬에 뚫린 구멍(미간·콧대 옆·눈 안쪽)까지 같은 색으로 메워지니
     주변 살결과 톤이 안 맞는 <b>판때기</b>가 됐다. 평균은 정의상 어느 자리와도
     안 맞는 색이다 — 자리마다 다른 색이 필요하다.

     그래서 색을 <b>자리에서</b> 가져온다. 두피면 정점 하나하나를 정면 사진 좌표로
     되돌려(makeFaceProjector의 toImgX/toImgY — 얼굴 메쉬가 쓰는 그 변환의 역),
     그 자리의 살 색을 읽는다. 살이 아니면(머리카락·눈·눈썹·입) 가장 가까운 살로
     번진 값을 읽는다 — 아래 격자의 <b>메움</b>이 그 "가장 가까움"이다.
     이마처럼 격자 <b>위쪽 밖</b>으로 나간 정점은 좌표를 격자 안으로 물리므로
     자연히 <b>얼굴에서 제일 위에 있는 살 픽셀</b>을 집는다(사용자 지시 그대로).

     결과는 정점색이라 삼각형 사이에서 부드럽게 이어진다 — 얼굴 텍스처와 만나는
     자리에서 같은 살 색이 되므로 이음매(틈)가 색으로는 사라진다.
     되돌리기: SCALP_SKIN.field = false (1차의 평균색 한 개로 복귀) */
  field: true,
  gridX: 40, gridY: 56,   // 살 색 격자 해상도(얼굴 영역 위). 정점 1,800개엔 이 정도면 충분
  darkPct: 0.40,          // 이 백분위보다 어두우면 살이 아니다(눈·눈썹·콧구멍·입선)
  fillPasses: 64,         // 빈 칸을 이웃 평균으로 번지게 하는 횟수 = "가장 가까운 살"
  loPct: 0.50,            // (평균색 폴백용) 살 픽셀로 칠 밝기 백분위 구간 아래
  hiPct: 0.88,            // 〃 위 — 하이라이트·안경반사를 버린다
  minSamples: 200,        // 이보다 적게 모이면 안 쓴다(예전 값으로 폴백)
  /* ── 두피면이 <b>얼굴 위로 올라오던 것</b> (2026-09-14 3차) ────────────────
     사용자: "얼굴쪽에 칠해진 메움이 <b>눈까지 타고 올라갔는데</b>, 그거 원인도
     좀 살펴보고 고쳐줘."

     ── 원인: 볼록한 타원체는 <b>오목한 얼굴</b>을 이길 수밖에 없다 ──────────
     두피면은 두개골 타원체(볼록)이고 얼굴은 실측 굴곡이 들어간 면이다.
     사람 얼굴에는 타원체보다 <b>안으로 들어간</b> 자리가 있다 — 눈두덩(안와),
     콧대 옆, 관자놀이. 거기서는 타원체 표면이 얼굴 표면보다 <b>앞</b>에 있고,
     깊이 검사는 앞선 쪽을 그린다. 그래서 눈 안쪽 구석·콧대 옆에 살색 삼각형이
     얹히고, 그 모양이 눈으로 타고 올라간 것처럼 보인다.
     9/09에 drawInset(1.5% 축소)을 polygonOffset으로 바꾼 것과는 <b>무관하다</b> —
     1.5%(≈1mm)든 polygonOffset(깊이 1단위)이든 안와 깊이(≈1cm)는 못 덮는다.
     즉 예전에도 있던 것이고, 얼굴이 커지고 색이 살색이 되면서 눈에 띈 것이다.

     ── 고침: 겨루지 않고 <b>비켜선다</b> ─────────────────────────────────
     깊이로 이기려 들면(오프셋을 키우면) 반대로 정수리에서 가닥이 묻힌다.
     대신 두피면은 <b>얼굴 사진이 불투명하게 덮는 자리에는 아예 안 그린다</b>.
     그 자리는 두피면이 할 일이 없다 — 어차피 얼굴이 다 가리는 곳이고,
     가리지 못하는 경우가 곧 이 버그다.
     판정은 얼굴 메쉬가 쓰는 그 자(faceBoundEllipseNorm + FACE_BOUND_FIT.fadeIn)를
     <b>그대로</b> 쓴다. 페이드 구간(반투명 테두리)은 <b>남긴다</b> — 거기는
     두피면이 뒤를 받쳐야 배경이 안 비친다.
     · 삼각형 <b>셋 다</b> 조건을 만족할 때만 버린다 = 경계에 한 겹이 남아
       이음매가 안 벌어진다.
     · 앞쪽(z>0) 정점만 센다. 뒤통수는 정사영이라 같은 (x,y)로 접히므로,
       z를 안 보면 뒤통수가 통째로 사라진다.
     되돌리기: SCALP_SKIN.keepOffFace = false */
  /* ⚠ (2026-09-16) 기본 <b>off</b> — FACE_SCALP_CONFORM이 대신한다.
     비켜서기(삼각형 삭제)는 얼굴 메쉬에 뚫린 자리(눈·입 구멍, 테두리 페이드,
     머리카락을 오려낸 텍스처)마다 두피면이 없어 <b>머리 속이 비쳤다</b>. 9/14 3차가
     올라간 지 12분 만에 되돌려진 게 그 사고다. 이제는 지우지 않고 두피면 정점을
     얼굴 <b>최종면 바로 뒤</b>로 옮긴다 — 겨루지도 비키지도 않고 붙는다.
     A/B용으로 코드는 남긴다: keepOffFace=true로 두면 예전 비켜서기가 같이 돈다. */
  keepOffFace: false,
  /* ── 뒤통수가 <b>안면보다 밝다</b> (2026-09-14 3차) ────────────────────────
     사용자: "뒷머리 부분이 메워져 있는데, 색이 안면보다는 좀 밝아. 진짜
     크레용에 있는 살색에 가까워."
     맞다. 두피면 색은 <b>정면 사진</b>의 살 격자에서 오고, 뒤통수 정점은
     정사영이라 앞면과 같은 (x,y)로 접혀 <b>정면 밝기</b>를 그대로 받는다.
     게다가 재질이 unlit(얼굴과 같은 기준)이라 조명으로도 안 어두워진다.
     조명은 앞에 있는데 뒤통수가 앞얼굴 밝기로 칠해지니, 돌려 보면 그 면만
     붕 떠서 "크레용 살색"으로 보인다.
     고침: 앞(z=+1)에서 뒤(z=−1)로 가면서 밝기에 완만한 배율을 건다. 색조는
     안 건드린다(같은 사람 피부다) — <b>밝기만</b>이다. 얼굴이 실제로 보이는
     범위(이마 215 ~ 턱 152, 비 0.71)보다 얕게 잡아, 두피면 혼자 튀지도
     과하게 어둡지도 않게 한다.
     되돌리기: SCALP_SKIN.backShade.on = false */
  backShade: { on: true, back: 0.78 },
  neckBand: { on: true, fade: 0.28 },
  /* (2026-10-31b) 뺨·이마 옆 두피면 = <b>그 자리 얼굴 살</b> — 사용자: "얼굴색은 제대로 바뀌어서 목도 괜찮은데, 이제 뺨과 이마 부분색깔을 안면피부에서 따오면 될거 같아."
     paintScalpFromPhoto: 앞을 보는 두피면 정점을 정면 사진에 되쏴 얼굴 테두리 타원(faceBoundEllipseNorm)에서 얼마나 밖인지(t) 재고,
     t ≤ 1 이면 100% · 1 → 1+fade 에 걸쳐 0까지, 얼굴 살 격자(얼굴 타원 안 · 머리카락·눈·눈썹·입·번들 뺀 실제 픽셀)를
     <b>타원 안쪽 inner 자리로 끌어들인 점</b>에서 집어 칠함 → 이마 옆은 이마 살, 뺨 옆은 뺨 살. 평균색 안 씀(칸 색 그대로 · 빈 칸만 좌우 반대쪽·이웃).
     턱 아래는 그 뒤 목 띠(neckBand)가 덮음. 되돌리기 SCALP_SKIN.faceRim.on = false */
  /* (2026-11-03) 귀 위쪽 옆머리 두피면도 <b>얼굴 살</b>로 — 사용자: "귀 위쪽으로의 두피도 아래쪽처럼 얼굴피부를 그냥 씌워줘."
     귀 아래(뺨·턱 옆)는 faceRim·neckBand가 얼굴/목 살을 쓰는데, 귀 위 옆머리는 이마 띠 색 + 뒤쪽 어둡게(backShade)라 회색·보랏빛으로 떠 보였다.
     두상 옆(|단위구 x| sideFrom→sideFull)이고 귀 높이(lm.earY) − below 위인 정점은 그 쪽 얼굴 테두리 살(관자·눈가 옆 실제 픽셀 · 못 찾으면 격자)로 칠함 ·
     backShade 안 곱함(얼굴과 같은 밝기). 정수리 가운데·뒤통수 가운데는 그대로. 끄기 SCALP_SKIN.aboveEar.on = false */
  aboveEar: { on: true, sideFrom: 0.25, sideFull: 0.55, below: 0.06, blend: 0.08 },
  faceRim: { on: true, pixel: true, pixT: 1.0, ringFrac: 0.08, pixHi: 1.15, fullT: 1.22, fade: 0.45, inner: 0.9, NX: 16, NY: 14, frontFrom: 0.05, frontFull: 0.35 },    // (2026-10-31) 턱 아래 두피면 = 사진 목 색 · 그 위 0.28단위(≈5cm)에 걸쳐 섞음 — paintScalpFromPhoto   // 뒤통수(z=−1)에서의 밝기 배율. 앞(z=+1)은 1.0
  /* ── 턱 언저리 두피면·목이 <b>얼굴보다 누렇고 어둡다</b> (2026-09-16) ──────────────
     사용자: "3D 결과보기 턱부분이 깔끔하게 정리됐는데, 컬러가 얼굴컬러랑 좀 차이가 있어서
     얼굴컬러를 참고했으면 좋겠어."
     녹화 프레임(측면)을 재 보니 볼 H20 S29 <b>V73</b> · 턱 얼굴 H26 S33 V61인데
     턱 뒤 두피면 H27~33 S36~37 <b>V51~54</b> · 목 H31~34 S36~37 V51~53이었다.
     색조가 노란 쪽으로 돌고 채도가 진하고 어둡다. 원인은 격자의 <b>물린 가장자리</b>다 —
     턱·옆얼굴 정점은 격자 아래·옆 밖으로 나가 at()이 맨 끝 줄로 물리는데, 그 줄이
     턱선 그림자·귀 앞 머리카락 경계라 살 중에서도 제일 어둡고 진한 칸이다. 2D 메움이
     같은 이유로 관자놀이 V70을 냈던 것(HOLE_FILL.faceTone)과 똑같은 모양이다.
     고침(2D와 같은 방식): 얼굴 가운데 띠의 기준색(sampleScalpSkinColor — 밝기 50~88
     백분위 평균, 이미 있던 폴백색)으로 격자 색을 mix만큼 당긴다. 밝기 차는
     shadeMin~shadeMax 안에서만 살려 턱 밑 그늘 결은 남긴다. makeModelSkinSampler
     <b>한 곳</b>에 거므로 두피면과 목이 같이 따라온다(출처 하나 — 검사 ⑮).
     되돌리기: SCALP_SKIN.faceTone.on = false */
  faceTone: { on: true, mix: 0.75, shadeMin: 0.97, shadeMax: 1.04, loPct: 0.60, hiPct: 0.95 },
  /* (2026-10-26) 두피·목으로 이어지는 띠가 얼굴보다 어둡다 — 사용자: "두피, 목으로 이어지는 띠 색깔이 얼굴색과 달라"
     녹화(곱슬 손님 3D 결과)에서 잰 것: 볼 V93 · 턱 V93 · 턱 밑 띠 V85 · 목 V82~84 — 색조(H20)·채도는 같고 <b>밝기만</b> 약 10% 낮음.
     원인 ① 기준색이 살 밝기 50~88 백분위 평균 = 그늘·턱선까지 섞인 값이라 실제로 보이는 볼·턱보다 어두움
          ② 턱 아래·옆 격자 끝 칸(턱선 그늘)이 하한 0.92배로 눌림 ③ 목 위쪽 그늘 0.96이 또 곱해짐.
     고침: 기준색을 60~95 백분위(밝은 살 = 볼·이마·턱에 보이는 색)로 · 하한 0.92 → 0.97 · 목 위쪽 그늘 0.96 → 1.0(뒤쪽 그늘 0.93은 형태감이라 둠).
     되돌리기: SCALP_SKIN.faceTone.loPct=0.50 · .hiPct=0.88 · .shadeMin=0.92 · NECK_SHAPE.shadeTopField=0.96 */
};
let _scalpSkinCache = undefined;
let _skinFieldCache = undefined;
let _faceToneCache = undefined;   // (2026-10-26) 얼굴 기준색(밝은 살 구간) 캐시
let _faceTone3DLogged = false;   // (2026-09-16) 얼굴톤 로그 1회 — faceToneRef3D
function resetScalpSkinSample(){ _neckPhotoLogged = false; _scalpPhotoLogged = false; _scalpSkinCache = undefined; _faceToneCache = undefined; _skinFieldCache = undefined; _scalpCullLogged = false; _faceTone3DLogged = false; }

/* 이 사진에서 <b>살로 볼 픽셀</b>인가 — 머리카락도 아니고 이목구비도 아닌 자리.
   어두운 쪽 꼬리를 자르는 것으로 눈·눈썹·콧구멍·입선이 한 번에 빠진다
   (얼굴 안에서 살보다 어두운 것은 사실상 그것들뿐이다). */
function _skinRegionOfFront(){
  const inf = state.hairMasks && state.hairMasks.front;
  const lm  = state.landmarks && state.landmarks.front;
  if(!inf || !inf.photoRGB || !lm) return null;
  const W = inf.w, H = inf.h;
  if(!(W > 0 && H > 0)) return null;
  const brow = (typeof lm.browTopY === 'number') ? lm.browTopY : 0.28;
  const chin = (typeof lm.chinY    === 'number') ? lm.chinY    : 0.62;
  const xL   = (typeof lm.lEarX    === 'number') ? lm.lEarX    : 0.28;
  const xR   = (typeof lm.rEarX    === 'number') ? lm.rEarX    : 0.72;
  const cxN  = (xL + xR) / 2, halfN = Math.max(0.03, Math.abs(xR - xL) * 0.34);
  return {
    inf, W, H,
    u0: Math.max(0, cxN - halfN), u1: Math.min(1, cxN + halfN),
    /* 위 끝은 눈썹 조금 위 — 이 손님처럼 앞머리가 있으면 그 위는 전부 머리카락이라
       어차피 살이 없다. 아래 끝은 턱보다 살짝 위(턱선 그림자를 안 물게). */
    v0: Math.max(0, brow * 0.96), v1: Math.min(1, chin * 0.99),
  };
}

/* 얼굴 영역 위의 <b>살 색 격자</b>. 빈 칸(머리카락·이목구비)은 이웃에서 번져
   채우므로, 어느 좌표를 물어도 "가장 가까운 살"의 색이 나온다. */
function buildSkinColorField(){
  if(_skinFieldCache !== undefined) return _skinFieldCache;
  _skinFieldCache = null;
  try{
    if(!SCALP_SKIN.fromPhoto || !SCALP_SKIN.field) return null;
    const R = _skinRegionOfFront();
    if(!R) return null;
    const { inf, W, H, u0, u1, v0, v1 } = R;
    if(!(u1 > u0 && v1 > v0)) return null;

    const x0 = Math.round(u0*W), x1 = Math.round(u1*W);
    const y0 = Math.round(v0*H), y1 = Math.round(v1*H);
    const step = Math.max(1, Math.round(Math.min(x1-x0, y1-y0) / 160));

    // 1패스 — 머리카락이 아닌 픽셀의 밝기 분포에서 "살의 하한"을 정한다
    const lums = [];
    for(let y=y0; y<=y1; y+=step) for(let x=x0; x<=x1; x+=step){
      if(isHairPixelAt(inf, x, y)) continue;
      const c = photoRGBAt(inf, x, y); if(!c) continue;
      lums.push(0.299*c[0] + 0.587*c[1] + 0.114*c[2]);
    }
    if(lums.length < SCALP_SKIN.minSamples) return null;
    lums.sort((a,b)=>a-b);
    const darkCut = lums[Math.floor(lums.length * SCALP_SKIN.darkPct)];

    // 2패스 — 격자 칸마다 살 픽셀 평균
    const GX = Math.max(4, SCALP_SKIN.gridX|0), GY = Math.max(4, SCALP_SKIN.gridY|0);
    const r = new Float32Array(GX*GY), g = new Float32Array(GX*GY), b = new Float32Array(GX*GY);
    const n = new Float32Array(GX*GY);
    for(let y=y0; y<=y1; y+=step) for(let x=x0; x<=x1; x+=step){
      if(isHairPixelAt(inf, x, y)) continue;
      const c = photoRGBAt(inf, x, y); if(!c) continue;
      if(0.299*c[0] + 0.587*c[1] + 0.114*c[2] < darkCut) continue;   // 이목구비
      const gx = Math.min(GX-1, Math.max(0, Math.floor((x - x0) / (x1-x0+1) * GX)));
      const gy = Math.min(GY-1, Math.max(0, Math.floor((y - y0) / (y1-y0+1) * GY)));
      const i = gy*GX + gx;
      r[i]+=c[0]; g[i]+=c[1]; b[i]+=c[2]; n[i]++;
    }
    let filled = 0;
    for(let i=0;i<GX*GY;i++){ if(n[i] > 0){ r[i]/=n[i]; g[i]/=n[i]; b[i]/=n[i]; n[i]=1; filled++; } }
    if(filled < GX*GY*0.10) return null;   // 살이 거의 안 잡혔다 — 폴백이 낫다

    /* 3패스 — <b>번지기</b>. 빈 칸을 채워진 이웃의 평균으로 메우기를 반복한다.
       거리변환을 따로 짜지 않고도 결과가 "가장 가까운 살"이 된다(같은 순서로
       바깥으로 퍼져 나가므로). 얼굴 안의 구멍(눈·입)도, 격자 가장자리도 같이 닫힌다. */
    for(let pass=0; pass<SCALP_SKIN.fillPasses; pass++){
      let changed = 0;
      const nr = r.slice(), ng = g.slice(), nb = b.slice(), nn = n.slice();
      for(let gy=0; gy<GY; gy++) for(let gx=0; gx<GX; gx++){
        const i = gy*GX+gx;
        if(n[i] > 0) continue;
        let sr=0,sg=0,sb=0,k=0;
        if(gx>0   && n[i-1]  >0){ sr+=r[i-1];  sg+=g[i-1];  sb+=b[i-1];  k++; }
        if(gx<GX-1&& n[i+1]  >0){ sr+=r[i+1];  sg+=g[i+1];  sb+=b[i+1];  k++; }
        if(gy>0   && n[i-GX] >0){ sr+=r[i-GX]; sg+=g[i-GX]; sb+=b[i-GX]; k++; }
        if(gy<GY-1&& n[i+GX] >0){ sr+=r[i+GX]; sg+=g[i+GX]; sb+=b[i+GX]; k++; }
        if(k){ nr[i]=sr/k; ng[i]=sg/k; nb[i]=sb/k; nn[i]=1; changed++; }
      }
      if(!changed) break;
      r.set(nr); g.set(ng); b.set(nb); n.set(nn);
    }

    _skinFieldCache = {
      GX, GY, u0, u1, v0, v1, r, g, b,
      /* 정규화 사진 좌표(u,v)의 살 색. 격자 <b>밖</b>이면 안으로 물린다 —
         이마(v < v0)는 그래서 얼굴 맨 윗줄의 살을 집는다. */
      at(u, v){
        const cu = Math.min(this.u1, Math.max(this.u0, u));
        const cv = Math.min(this.v1, Math.max(this.v0, v));
        const fx = (cu - this.u0) / (this.u1 - this.u0) * (this.GX - 1);
        const fy = (cv - this.v0) / (this.v1 - this.v0) * (this.GY - 1);
        const x0i = Math.floor(fx), y0i = Math.floor(fy);
        const x1i = Math.min(this.GX-1, x0i+1), y1i = Math.min(this.GY-1, y0i+1);
        const tx = fx - x0i, ty = fy - y0i;
        const I = (xx,yy)=> yy*this.GX + xx;
        const mix = (A)=>
            A[I(x0i,y0i)]*(1-tx)*(1-ty) + A[I(x1i,y0i)]*tx*(1-ty)
          + A[I(x0i,y1i)]*(1-tx)*ty     + A[I(x1i,y1i)]*tx*ty;
        return [mix(this.r), mix(this.g), mix(this.b)];
      },
    };
    console.log(...gyeolBoldArgs(['[3D·두피색] 살 색 격자 ' + GX + '×' + GY
      + ' · 살로 잡힌 칸 ' + filled + '/' + (GX*GY)
      + ' · 어두운 하한 ' + Math.round(darkCut) + '(밝기 ' + Math.round(SCALP_SKIN.darkPct*100) + '백분위)'
      + '\n    두피면 정점마다 <b>제 자리의 살</b>을 집습니다. 격자 밖(이마 위)은 안으로 물려'
      + ' 얼굴 맨 윗줄 픽셀을 씁니다. 끄기: SCALP_SKIN.field = false']));
    return _skinFieldCache;
  }catch(e){
    FALLBACK.err('12a 두피색 격자 → 평균색 한 개', e);
    return null;
  }
}

/* 평균색 한 개 — 격자를 못 만들었을 때의 폴백이자 목·재질 기본색.
   'rgb(r,g,b)' 또는 null. 정면 마스크만 본다(얼굴이 제일 크게 찍힌 뷰다). */
function sampleScalpSkinColor(loPct, hiPct){
  /* (2026-10-26) 구간을 받으면 따로 계산(얼굴 기준색용 — 캐시도 따로). 안 받으면 예전 그대로. */
  const custom = (typeof loPct === 'number' && typeof hiPct === 'number');
  if(custom){ if(_faceToneCache !== undefined && _faceToneCache.k === loPct + '|' + hiPct) return _faceToneCache.v; }
  else if(_scalpSkinCache !== undefined) return _scalpSkinCache;
  const lo = custom ? loPct : SCALP_SKIN.loPct, hi = custom ? hiPct : SCALP_SKIN.hiPct;
  const save = (v)=>{ if(custom) _faceToneCache = { k: loPct + '|' + hiPct, v }; else _scalpSkinCache = v; return v; };
  save(null);
  try{
    if(!SCALP_SKIN.fromPhoto) return null;
    const R = _skinRegionOfFront();
    if(!R) return null;
    const { inf, W, H, u0, u1, v0, v1 } = R;
    const x0 = Math.max(0, Math.round(u0*W)), x1 = Math.min(W-1, Math.round(u1*W));
    const y0 = Math.max(0, Math.round(v0*H)), y1 = Math.min(H-1, Math.round(v1*H));
    if(!(x1 > x0 && y1 > y0)) return null;
    const step = Math.max(1, Math.round(Math.min(x1-x0, y1-y0) / 90));
    const lum = [], rr = [], gg = [], bb = [];
    for(let y=y0; y<=y1; y+=step) for(let x=x0; x<=x1; x+=step){
      if(isHairPixelAt(inf, x, y)) continue;
      const c = photoRGBAt(inf, x, y); if(!c) continue;
      lum.push(0.299*c[0] + 0.587*c[1] + 0.114*c[2]); rr.push(c[0]); gg.push(c[1]); bb.push(c[2]);
    }
    if(lum.length < SCALP_SKIN.minSamples) return null;
    const idx = lum.map((v,i)=>i).sort((a,b)=> lum[a] - lum[b]);
    const iA = Math.floor(idx.length * lo);
    const iB = Math.min(idx.length, Math.max(iA + 1, Math.floor(idx.length * hi)));
    let r=0,g=0,b=0,n=0;
    for(let k=iA;k<iB;k++){ const i=idx[k]; r+=rr[i]; g+=gg[i]; b+=bb[i]; n++; }
    if(!n) return null;
    return save(`rgb(${Math.round(r/n)},${Math.round(g/n)},${Math.round(b/n)})`);
  }catch(e){
    FALLBACK.err('12a 두피색 사진 실측 → 예전 scalpColor', e);
    return null;
  }
}

/* 두피면 구에 <b>정점색</b>을 입힌다 — 정점 하나하나가 제 자리의 살 색을 집는다.

   왜 정점색인가: 텍스처를 구우려면 UV·해상도·메모리를 새로 정해야 하는데,
   두피면에 필요한 것은 <b>살결 무늬</b>가 아니라 <b>자리마다 다른 톤</b>뿐이다.
   48×36 구면 = 1,813개 정점이면 이마~관자~턱 밑 사이의 톤 변화를 담기에 충분하고,
   삼각형 안에서는 GPU가 보간하므로 결과가 매끄럽다.

   좌표: 정점(단위구) → 모델 좌표(구의 scale·position을 그대로 적용) →
   projector.toImgX/toImgY로 정면 사진의 정규화 좌표. 이 변환은 얼굴 메쉬가
   랜드마크를 올릴 때 쓴 것의 <b>역</b>이라, 얼굴과 두피면이 만나는 자리에서
   두 색이 같은 픽셀에서 나온다 = 이음매가 색으로는 사라진다.

   ⚠ 뒤통수(z<0) 정점은 정사영이라 앞면과 같은 (x,y)로 떨어진다. 그대로 둔다 —
     거기는 어차피 머리카락에 덮이고, 억지로 다른 색을 지어내면 그게 다음 버그다. */
/* ── 모델 좌표 → 그 자리의 살 색 (2026-09-13) ──────────────────────────────
   paintScalpFromPhoto 안에만 있던 세 줄(격자 + 투영기 + at())을 꺼냈다.
   <b>목이 같은 것을 써야 하기 때문</b>이다 — 지금까지 목은 평균색 한 개를
   받아 쓰고 있었고, 그래서 두피면과 색이 갈렸다(아래 NECK_SHAPE.fromField 배너).
   돌려주는 것은 (mx,my) → [r,g,b] 0~1 함수, 못 만들면 null. */
/* 3D 얼굴 기준색 [r,g,b] 또는 null — 격자와 같은 사진·같은 얼굴 영역의 밝은 살 평균.
   (2026-09-16) SCALP_SKIN.faceTone 배너. 뷰당이 아니라 정면 한 장이라 캐시를 따로 안 둔다
   (sampleScalpSkinColor가 이미 캐시한다). */
function faceToneRef3D(){
  const FT = SCALP_SKIN.faceTone;
  if(!FT || !FT.on) return null;
  const css = (typeof FT.loPct === 'number' && typeof FT.hiPct === 'number')
    ? (sampleScalpSkinColor(FT.loPct, FT.hiPct) || sampleScalpSkinColor())
    : sampleScalpSkinColor();
  const m = css && String(css).match(/\d+/g);
  if(!m || m.length < 3) return null;
  const ref = [+m[0], +m[1], +m[2]];
  if(!_faceTone3DLogged){
    _faceTone3DLogged = true;
    console.log(...gyeolBoldArgs(['[3D·두피색·얼굴톤] 얼굴 기준색 rgb(' + ref.join(',') + ') 쪽으로 격자 색을 '
      + Math.round(FT.mix*100) + '% 당깁니다 · 밝기는 ' + FT.shadeMin + '~' + FT.shadeMax + '배 안에서만 살림'
      + '\n    두피면·목(턱 언저리)이 얼굴보다 누렇고 어둡게 보이던 것 — 되돌리기: SCALP_SKIN.faceTone.on=false']));
  }
  return ref;
}
function makeModelSkinSampler(){
  const field = buildSkinColorField();
  if(!field) return null;
  const fm = getFaceMetrics();
  const pr = fm && fm.projector;
  if(!pr || typeof pr.toImgX !== 'function') return null;
  const tone = faceToneRef3D();
  const FT = SCALP_SKIN.faceTone;
  const Lr = tone ? 0.299*tone[0] + 0.587*tone[1] + 0.114*tone[2] : 0;
  return function(mx, my){
    const c = field.at(pr.toImgX(mx), pr.toImgY(my));
    if(tone && Lr > 1){
      /* 얼굴 기준색 쪽으로 당긴다 — 색조·채도는 얼굴을 따르고, 밝기 차는 좁은 범위만 */
      const Lf = 0.299*c[0] + 0.587*c[1] + 0.114*c[2];
      const shT = Math.max(FT.shadeMin, Math.min(FT.shadeMax, Lf / Lr));
      for(let ch=0; ch<3; ch++) c[ch] = c[ch]*(1-FT.mix) + tone[ch]*shT*FT.mix;
    }
    return [
      Math.min(1, Math.max(0, c[0]/255)),
      Math.min(1, Math.max(0, c[1]/255)),
      Math.min(1, Math.max(0, c[2]/255)),
    ];
  };
}

/* (2026-10-28) 목 = 사진의 목을 그대로 — 사용자: "평균값으로 목색을 넣으니까 맨날 얼굴색이랑 차이나.
   사진의 목색을 면적 좀 넓게 떼어서 갖다 붙이던가, 얼굴 평균 말고 어느 정도 범위를 실제 갖다 붙여버려"
   예전: 목 정점 → 얼굴 살 격자(턱 위까지만)를 안으로 물려 집고 → 얼굴 기준색(평균) 쪽으로 75% 당김 = 사실상 평균색 한 개.
   지금: ① 정면 사진에서 턱 아래 목 자리(사람 윤곽 안 · 머리카락 아님 · 얼굴 살과 색이 가까운 픽셀)를 격자(가로 NX × 세로 NY)로 떼어
           목 정점을 정면 사진에 되쏜 자리의 색을 그대로 씀(평균으로 안 당김 · 사진에 있던 그늘·밝기 그대로).
           뒤쪽 정점은 같은 높이·같은 가로 자리의 앞 색(가려서 사진에 없음) × 뒤 그늘.
         ② 목이 안 보이면(긴 머리가 덮음·옷깃이 높음 — 살 칸이 minFrac 미만) 턱 위 얼굴 아래쪽 띠(입~턱)의 실제 픽셀을 가로 자리별로.
         ③ 둘 다 안 되면 예전(살 격자 + 얼굴 기준색). 끄기 NECK_PHOTO.on=false */
var NECK_PHOTO = Object.assign({ on: true, NX: 14, NY: 10, colorTol: 0.16, minFrac: 0.3, rearShade: 0.92, jawBand: 0.22 }, (typeof window !== 'undefined' && window.NECK_PHOTO) || {});
var _neckPhotoLogged = false;
/* (2026-10-28) 사진 살 격자 도구 — 목(makeNeckPhotoSampler)과 두피면(makeScalpPhotoSampler)이 <b>같은 것</b>을 쓴다.
   사람 윤곽 안 · 머리카락 아님 · 얼굴 살과 색조가 가까운 픽셀만 칸에 모으고, 빈 칸은 가장 가까운 칸 색으로 번짐. 평균으로 안 당김. */
function _photoSkinKit(){
  try{
    const inf = state.hairMasks && state.hairMasks.front, lm = state.landmarks && state.landmarks.front;
    if(!inf || !inf.photoRGB || !lm) return null;
    const fm = getFaceMetrics(), pr = fm && fm.projector;
    if(!pr || typeof pr.toImgX !== 'function') return null;
    const W = inf.w, H = inf.h, mw = inf.maskW || W, mh = inf.maskH || H, pm = inf.personMask;
    const chin = (typeof lm.chinY === 'number') ? lm.chinY : 0.62, brow = (typeof lm.browTopY === 'number') ? lm.browTopY : 0.28;
    const xL = (typeof lm.lEarX === 'number') ? lm.lEarX : 0.28, xR = (typeof lm.rEarX === 'number') ? lm.rEarX : 0.72;
    const tone = faceToneRef3D() || (function(){ const m = String(sampleScalpSkinColor() || '').match(/\d+/g); return m && m.length >= 3 ? [+m[0], +m[1], +m[2]] : null; })();
    if(!tone) return null;
    const tL = tone[0] + tone[1] + tone[2];
    function skinLike(c){                                   // 색 비율(밝기 뺀 색조)이 얼굴 살과 가까운가 — 옷·배경 거름
      const L = c[0] + c[1] + c[2]; if(L < 60) return false;
      const d = Math.abs(c[0]/L - tone[0]/tL) + Math.abs(c[1]/L - tone[1]/tL) + Math.abs(c[2]/L - tone[2]/tL);
      return d < NECK_PHOTO.colorTol && L > tL * 0.45 && L < tL * 1.5;
    }
    function personAt(x, y){ if(!pm) return true; const xi = (x * mw / W) | 0, yi = (y * mh / H) | 0; return xi >= 0 && yi >= 0 && xi < mw && yi < mh && pm[yi * mw + xi] > 0; }
    function grid(u0, u1, v0, v1, NX, NY, opt){
      const r = new Float32Array(NX*NY), g = new Float32Array(NX*NY), b = new Float32Array(NX*NY), n = new Float32Array(NX*NY);
      const x0 = Math.round(u0*W), x1 = Math.round(u1*W), y0 = Math.round(v0*H), y1 = Math.round(v1*H), st = Math.max(1, Math.round((x1 - x0) / 120));
      for(let y = y0; y <= y1; y += st) for(let x = x0; x <= x1; x += st){
        if(isHairPixelAt(inf, x, y) || !personAt(x, y)) continue;
        const c = photoRGBAt(inf, x, y); if(!c) continue;
        if(opt && opt.keep){ if(!opt.keep(x / W, y / H, c)) continue; } else if(!skinLike(c)) continue;   // (2026-10-28 c) 두피면은 엄격한 판정(makeScalpPhotoSampler)
        const gx = Math.min(NX-1, Math.max(0, Math.floor((x - x0) / (x1 - x0 + 1) * NX))), gy = Math.min(NY-1, Math.max(0, Math.floor((y - y0) / (y1 - y0 + 1) * NY))), i = gy*NX + gx;
        r[i] += c[0]; g[i] += c[1]; b[i] += c[2]; n[i]++;
      }
      let filled = 0; for(let i = 0; i < NX*NY; i++) if(n[i] >= 2){ r[i] /= n[i]; g[i] /= n[i]; b[i] /= n[i]; n[i] = 1; filled++; } else n[i] = 0;
      /* (2026-10-28 b) 두피면용 정리 — opt가 있을 때만(목은 예전 그대로).
         clean: 살로 잡힌 칸 중 <b>칸끼리의 가운데값</b>(밝기·색조)에서 크게 벗어난 칸(관자놀이 잔머리·눈썹 꼬리·그늘)을 빈 칸으로 — 평균으로 당기는 게 아니라 버리기만 함.
         mirror: 빈 칸은 먼저 <b>좌우 반대쪽 같은 줄</b> 칸(살로 잡힌 것)을 그대로 가져옴 — 한쪽이 앞머리·가르마로 덮여도 반대쪽 살로 양쪽이 같게. */
      let dropped = 0, mirrored = 0, sideL = 0, sideR = 0;
      if(opt && opt.clean && filled >= 4){
        const Ls = [], rs = [], gs = [];
        for(let i = 0; i < NX*NY; i++) if(n[i]){ const L = r[i] + g[i] + b[i]; Ls.push(L); rs.push(r[i]/L); gs.push(g[i]/L); }
        const med = function(A){ const B = A.slice().sort(function(x, y){ return x - y; }); return B[B.length >> 1]; };
        const mL = med(Ls), mr = med(rs), mg = med(gs);
        for(let i = 0; i < NX*NY; i++){ if(!n[i]) continue; const L = r[i] + g[i] + b[i];
          if(L < mL * (opt.lo || 0.85) || L > mL * (opt.hi || 1.2) || Math.abs(r[i]/L - mr) + Math.abs(g[i]/L - mg) > (opt.chroma || 0.035)){ n[i] = 0; dropped++; filled--; } }
      }
      if(opt && opt.mirror){
        const own = n.slice();
        for(let gy = 0; gy < NY; gy++) for(let gx = 0; gx < NX; gx++){ const i = gy*NX + gx, j = gy*NX + (NX - 1 - gx);
          if(own[i]){ if(gx < NX / 2 - 0.5) sideL++; else if(gx > NX / 2 - 0.5) sideR++; continue; }
          if(own[j]){ r[i] = r[j]; g[i] = g[j]; b[i] = b[j]; n[i] = 1; mirrored++; } }
      }
      for(let pass = 0; pass < NX + NY; pass++){                // 빈 칸은 가장 가까운 칸 색으로 번짐
        let ch = 0; const nr = r.slice(), ng = g.slice(), nb = b.slice(), nn = n.slice();
        for(let gy = 0; gy < NY; gy++) for(let gx = 0; gx < NX; gx++){ const i = gy*NX + gx; if(n[i]) continue; let sr = 0, sg = 0, sb = 0, k = 0;
          [[gx-1,gy],[gx+1,gy],[gx,gy-1],[gx,gy+1]].forEach(function(q){ if(q[0] < 0 || q[1] < 0 || q[0] >= NX || q[1] >= NY) return; const j = q[1]*NX + q[0]; if(n[j]){ sr += r[j]; sg += g[j]; sb += b[j]; k++; } });
          if(k){ nr[i] = sr/k; ng[i] = sg/k; nb[i] = sb/k; nn[i] = 1; ch++; } }
        if(!ch) break; r.set(nr); g.set(ng); b.set(nb); n.set(nn);
      }
      return { NX, NY, u0, u1, v0, v1, r, g, b, filled, frac: filled / (NX*NY), dropped, mirrored, sideL, sideR,
        at(u, v){ const cu = Math.min(this.u1, Math.max(this.u0, u)), cv = Math.min(this.v1, Math.max(this.v0, v));
          const fx = (cu - this.u0) / (this.u1 - this.u0) * (this.NX - 1), fy = (cv - this.v0) / (this.v1 - this.v0) * (this.NY - 1);
          const a = Math.floor(fx), c = Math.floor(fy), a1 = Math.min(this.NX-1, a+1), c1 = Math.min(this.NY-1, c+1), tx = fx - a, ty = fy - c, NXl = this.NX;
          const m = function(A){ return A[c*NXl+a]*(1-tx)*(1-ty) + A[c*NXl+a1]*tx*(1-ty) + A[c1*NXl+a]*(1-tx)*ty + A[c1*NXl+a1]*tx*ty; };
          return [m(this.r), m(this.g), m(this.b)]; } };
    }
    return { inf, lm, pr, W, H, chin, brow, xL, xR, grid, personAt };
  }catch(e){ console.warn('[3D·살 격자] 준비 실패', e); return null; }
}
function makeNeckPhotoSampler(){
  try{
    if(!NECK_PHOTO.on) return null;
    const K = _photoSkinKit(); if(!K) return null;
    const { pr, chin, brow, xL, xR, grid } = K;
    const cx = (xL + xR) / 2, hw = Math.abs(xR - xL) * 0.42, faceH = Math.max(0.05, chin - brow);
    // ① 턱 아래 목 — 아래 끝은 살 칸이 끊기는 줄(옷깃)까지, 최대 얼굴 높이의 0.8배
    let src = 'neck', G = grid(Math.max(0, cx - hw), Math.min(1, cx + hw), chin + 0.01, Math.min(1, chin + faceH * 0.8), NECK_PHOTO.NX, NECK_PHOTO.NY);
    if(G.frac < NECK_PHOTO.minFrac){                          // ② 목이 안 보임 → 턱 위 얼굴 아래쪽 띠(입~턱)의 실제 픽셀
      src = 'jaw'; G = grid(Math.max(0, cx - hw * 0.8), Math.min(1, cx + hw * 0.8), chin - faceH * NECK_PHOTO.jawBand, chin - 0.005, NECK_PHOTO.NX, 4);
      if(G.frac < NECK_PHOTO.minFrac) return null;
    }
    if(!_neckPhotoLogged){ _neckPhotoLogged = true;
      console.log('[3D·목 색] ' + (src === 'neck' ? '사진의 목(턱 아래)' : '목이 안 보여 턱 위 얼굴 아래쪽 띠') + '을 ' + G.NX + '×' + G.NY + ' 칸으로 떼어 그대로 붙임 · 살로 잡힌 칸 ' + G.filled + '/' + (G.NX*G.NY) + ' · 평균으로 안 당김 · 끄기 NECK_PHOTO.on=false'); }
    NECK_PHOTO.last = { src: src, filled: G.filled, cells: G.NX * G.NY };
    return function(mx, my, rear){
      const c = G.at(pr.toImgX(mx), src === 'neck' ? pr.toImgY(my) : G.v1);
      const k = rear ? NECK_PHOTO.rearShade : 1;
      return [Math.min(1, Math.max(0, c[0]*k/255)), Math.min(1, Math.max(0, c[1]*k/255)), Math.min(1, Math.max(0, c[2]*k/255))];
    };
  }catch(e){ console.warn('[3D·목 색] 사진에서 못 뗌 — 예전 방식', e); return null; }
}

/* (2026-10-28) 두피면 = 이마 살을 그대로 — 사용자: "목색을 변경했어. 사진에서 목색이 보이면 갖고 오고 있는데 색깔이 괜찮아.
   그래서 이마부터 두상 턱밑으로 이어지는 두피면도 이런 식으로 바꿀 거야. 이마에 가까운 얼굴 피부 쪽에서 떼어와서 칠해줘. 평균값은 안 쓰는 거야."
   예전: 두피면 정점 → 얼굴 살 격자(makeModelSkinSampler)를 안으로 물려 집고 → 얼굴 기준색(밝기 60~95백분위 평균) 쪽으로 75% 당김 = 사실상 평균색.
   지금: 목과 <b>같은 도구</b>(_photoSkinKit)로
         ① 눈썹 위 이마 띠(눈썹 ~ 얼굴 높이 bandH 위, 가로는 얼굴 폭 colW)의 실제 픽셀을 격자(NX×NY)로 떼어
            두피면 정점을 정면 사진에 되쏜 자리의 색을 그대로 씀 — 띠 밖(정수리·옆·뒤·턱밑)은 띠 안으로 물려 <b>가로 자리가 같은 이마 살</b>.
            평균으로 안 당김(faceTone 안 씀). 뒤통수 밝기 배율(backShade)은 그대로.
         ② 이마가 앞머리에 덮여 안 보이면(살 칸 minFrac 미만) 눈썹 바로 아래 띠(cheekBand)의 맨 윗줄 = 이마에 가장 가까운 얼굴 살.
         ③ 둘 다 안 되면 예전(살 격자 + 얼굴 기준색). 끄기 SCALP_PHOTO.on=false */
var SCALP_PHOTO = Object.assign({ on: true, NX: 16, NY: 6, bandH: 0.30, cheekBand: 0.25, colW: 0.75, minFrac: 0.3, clean: true, mirror: true, lo: 0.85, hi: 1.2, chroma: 0.035, chinRow: true }, (typeof window !== 'undefined' && window.SCALP_PHOTO) || {});
/* (2026-10-28 b) "한쪽만 먹히고 반대쪽이랑 턱밑은 적용이 안 됨" 고침
   원인 ① 띠 밖 정점(옆·뒤·턱밑)은 띠의 <b>맨 가장자리 칸</b>으로 물려 집는데, 가장자리 칸은 관자놀이 잔머리·앞머리 그늘·눈썹 꼬리가
          살 판정(색조만 봄)을 통과해 섞이기 쉬움 → 그쪽 옆면·뒤가 어둡게(= 예전처럼) 나옴. 앞머리·가르마가 한쪽만 덮으면 한쪽만 그렇게 됨.
   원인 ② 턱밑 정점은 사진에 되쏘면 이마 띠보다 한참 아래 → 세로는 맨 아랫줄로 물리지만 가로는 그 자리 그대로라 같은 문제 + 뒤통수 배율(backShade)이
          아래를 보는 면(z≈0)에도 걸려 한 단 어두움.
   고침 ① 칸끼리의 가운데값에서 크게 벗어난 칸은 버리고(평균으로 안 당김) · 빈 칸은 <b>좌우 반대쪽 같은 줄</b>의 살 칸을 그대로 → 양쪽이 같은 이마 살
        ② 띠 밖 정점의 가로 자리는 사진 투영이 아니라 <b>두상 위 좌우 위치</b>(단위구 x, −1~+1)로 띠 폭에 펼침 → 옆·뒤·턱밑 모두 양쪽 대칭으로 이마 살
        ③ 턱밑(아래를 보는 면)은 이마 띠 맨 아랫줄(눈썹 바로 위 = 얼굴에 가장 가까운 살) · backShade는 뒤를 보는 면에만(아래 paintScalpFromPhoto)
   되돌리기: SCALP_PHOTO.clean=false · mirror=false (예전 b 이전) · SCALP_PHOTO.on=false (예전 평균 방식) */
/* (2026-10-28 c) "위 사진들처럼 제대로 적용이 안 됨"(정수리 가르마·턱밑이 허옇게 / 이마 가장자리에 갈색 얼룩) 고침
   원인 ① 살 판정이 <b>색조만</b> 봄(얼굴 평균과 색 비율 차 0.16 · 밝기 0.45~1.5배) — 밝은 베이지 배경, 이마 번들거림(하이라이트),
          갈색 머리카락이 모두 통과해 칸에 섞임. 목은 턱 아래가 거의 목·옷뿐이라 괜찮았던 것.
        ② 띠 = 눈썹 위 얼굴 높이 30% 직사각형 → 머리선·관자놀이 머리카락·배경까지 들어감.
        ③ 정수리 정점은 사진에 되쏘면 머리카락 자리 → 띠 <b>맨 윗줄(머리선)</b>으로 물려 집음 = 가장 지저분한 줄.
   고침 ① 띠 대신 <b>얼굴 메쉬 이마 다각형</b>(눈썹 윗선 ~ 얼굴 윤곽 윗선, rawLandmarks) 안 픽셀만 · 머리카락·사람 밖 제외
        ② 픽셀마다 <b>이 사람 얼굴 살 기준</b>(눈썹~코 사이 살 픽셀의 가운데값: 밝기·색조)과 비교 — 밝기 lo~hi배, 색조 차 chroma 안만 통과.
           기준은 거르는 데만 씀(칠하는 색은 통과한 실제 픽셀 그대로 — 평균색 안 씀).
        ③ 띠 밖 정점(정수리·옆·뒤·턱밑)은 이마 <b>아래쪽(눈썹 가까운) nearRow</b> 줄 = 얼굴 피부에 가까운 살. 가로는 두상 좌우 위치(대칭).
        ④ 이마가 앞머리로 가려 살 칸이 모자라면 눈썹~눈 사이(관자놀이·미간) 얼굴 살로.
   되돌리기: SCALP_PHOTO.strict=false (b 방식) */
Object.assign(SCALP_PHOTO, Object.assign({ strict: true, NY: 5, keepLo: 0.84, keepHi: 1.12, keepChroma: 0.03, nearRow: 0.8 }, (typeof window !== 'undefined' && window.SCALP_PHOTO) || {}));
var _scalpPhotoLogged = false;
/* 이마 다각형(MediaPipe 468점) — 눈썹 윗선(오른쪽 끝→왼쪽 끝) + 얼굴 윤곽 윗선(왼쪽→오른쪽) */
var FOREHEAD_POLY_IDX = [70, 63, 105, 66, 107, 9, 336, 296, 334, 293, 300, 251, 284, 332, 297, 338, 10, 109, 67, 103, 54, 21];
function _inPoly(P, x, y){ let r = false; for(let i = 0, j = P.length - 1; i < P.length; j = i++){ const a = P[i], b = P[j];
  if((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1] + 1e-12) + a[0]) r = !r; } return r; }
/* (2026-10-31b) 뺨·이마 옆 두피면용 얼굴 살 격자 — 위 SCALP_SKIN.faceRim 배너.
   거르기 기준은 makeScalpPhotoSampler와 같은 식(눈썹~코 사이 얼굴 살 가운데값 · 밝기 keepLo~keepHi배 · 색조 keepChroma)이고, 칠하는 색은 통과한 실제 픽셀 그대로. */
function makeFaceRimSampler(){
  try{
    const FR = SCALP_SKIN.faceRim;
    if(!FR || !FR.on) return null;
    const K = _photoSkinKit(); if(!K) return null;
    const { inf, lm, pr, W, H, chin, brow, xL, xR, grid, personAt } = K;
    const fb = faceBoundEllipseNorm(lm); if(!fb) return null;
    const faceH = Math.max(0.05, chin - brow);
    const st = Math.max(1, Math.round(W * Math.abs(xR - xL) / 140));
    const Ls = [], rs = [], gs = [];
    for(let y = Math.round(brow * H); y <= Math.round((brow + faceH * 0.6) * H); y += st) for(let x = Math.round(xL * W); x <= Math.round(xR * W); x += st){
      const dx = (x / W - fb.cx) / (fb.rx * 0.8), dy = (y / H - fb.cy) / (fb.ry * 0.85); if(dx*dx + dy*dy > 1) continue;
      if(isHairPixelAt(inf, x, y) || !personAt(x, y)) continue;
      const c = photoRGBAt(inf, x, y); if(!c) continue; const L = c[0] + c[1] + c[2]; if(L < 60) continue;
      Ls.push(L); rs.push(c[0] / L); gs.push(c[1] / L);
    }
    if(Ls.length < 40) return null;
    const ord = Ls.map((v, i) => i).sort((a, b) => Ls[a] - Ls[b]);
    const mid = ord.slice(Math.floor(ord.length * 0.35), Math.floor(ord.length * 0.9));
    const med = A => { const B = A.slice().sort((p, q) => p - q); return B[B.length >> 1]; };
    const refL = med(mid.map(i => Ls[i])), refR = med(mid.map(i => rs[i])), refG = med(mid.map(i => gs[i]));
    const keepIn = 0.97;                                                    // 얼굴 타원 테두리 바로 안쪽까지(그 밖은 배경·머리)
    const opt = { clean: SCALP_PHOTO.clean, mirror: SCALP_PHOTO.mirror, lo: SCALP_PHOTO.lo, hi: SCALP_PHOTO.hi, chroma: SCALP_PHOTO.chroma,
      keep: (u, v, c) => { const dx = (u - fb.cx) / fb.rx, dy = (v - fb.cy) / fb.ry; if(dx*dx + dy*dy > keepIn*keepIn) return false;
        const L = c[0] + c[1] + c[2]; if(L < refL * SCALP_PHOTO.keepLo || L > refL * SCALP_PHOTO.keepHi) return false;
        return Math.abs(c[0] / L - refR) + Math.abs(c[1] / L - refG) <= SCALP_PHOTO.keepChroma; } };
    const u0 = Math.max(0, fb.cx - fb.rx), u1 = Math.min(1, fb.cx + fb.rx), v0 = Math.max(0, fb.cy - fb.ry), v1 = Math.min(1, fb.cy + fb.ry);
    const G = grid(u0, u1, v0, v1, FR.NX, FR.NY, opt);
    if(G.frac < 0.2) return null;
    console.log('[3D·두피색·얼굴 옆] 얼굴 살을 ' + G.NX + '×' + G.NY + ' 칸으로 떼어(살로 잡힌 칸 ' + G.filled + ' · 튀는 칸 버림 ' + G.dropped + ' · 반대쪽에서 ' + G.mirrored + ') 얼굴 테두리 밖 ' + FR.fade + '까지 그 자리 얼굴 살로 칠함 · 평균색 안 씀 · 끄기 SCALP_SKIN.faceRim.on=false');
    SCALP_SKIN.faceRim.last = { filled: G.filled, cells: G.NX * G.NY, dropped: G.dropped, mirrored: G.mirrored, refL: Math.round(refL) };
    const ffA = FR.frontFrom, ffB = Math.max(FR.frontFrom + 1e-3, FR.frontFull);
    /* (2026-10-31c) 테두리 바로 안 <b>실제 픽셀</b> — 사용자(눈가 확대): "눈가라인을 타고 경계가 잇는데 얼굴색이랑 차이가 뚜렷하잖아? 거기서부터 얼굴색을
       (픽셀로 안되면 목처럼 피부일부를 떼서) 적용해야돼." 격자(칸 평균 · 밝기 keepLo~keepHi만 통과)는 그늘진 관자놀이 살을 버려 테두리보다 밝았음.
       이제: 정점을 정면 사진에 되쏜 자리에서 얼굴 가운데 쪽으로 걸어 들어가며(얼굴 메쉬가 불투명한 t ≤ pixT부터) 처음 만나는 살 픽셀(머리카락·사람 밖·
       눈·눈썹·입 상자 아님 · 밝기 0.55~1.3배 · 색조 차 0.07 안)의 둘레 5×5 살 픽셀 평균 = 얼굴 메쉬 테두리에 보이는 그 색. 못 찾으면 격자(목처럼 떼어 온 살). */
    const pad = (bx, k) => bx ? { x0: bx.minX - (bx.maxX - bx.minX) * k, x1: bx.maxX + (bx.maxX - bx.minX) * k, y0: bx.minY - (bx.maxY - bx.minY) * k, y1: bx.maxY + (bx.maxY - bx.minY) * k } : null;
    const ft = lm.features || {}, boxes = [pad(ft.leftEye, 0.35), pad(ft.rightEye, 0.35), pad(ft.leftBrow, 0.2), pad(ft.rightBrow, 0.2), pad(ft.mouth, 0.2)].filter(Boolean);
    const inBox = (u, v) => { for(const q of boxes) if(u >= q.x0 && u <= q.x1 && v >= q.y0 && v <= q.y1) return true; return false; };
    const looseSkin = (x, y) => { if(isHairPixelAt(inf, x, y) || !personAt(x, y)) return null; if(inBox(x / W, y / H)) return null;
      const c = photoRGBAt(inf, x, y); if(!c) return null; const L = c[0] + c[1] + c[2]; if(L < refL * 0.55 || L > refL * (FR.pixHi || 1.15)) return null;
      return Math.abs(c[0] / L - refR) + Math.abs(c[1] / L - refG) <= 0.07 ? c : null; };
    const pixT = FR.pixT || 1.0, pixCache = new Map();
    let nPix = 0, nGrid = 0;
    /* (2026-10-31d) 얼굴 가운데 쪽으로 걸어 들어가던 것 → <b>그 자리 둘레에서 가장 가까운</b> 살 픽셀 — 사용자: "뽀글펌 여자 이마쪽을 보면 미간사이에도 밝게 나와있어."
       앞머리가 덮은 이마(얼굴 텍스처가 머리카락이라 비워진 자리)에서 가운데로 걸어 들어가면 콧등 번들(밝은 살)까지 가서 그 색을 집었음.
       이제 정점 자리(테두리 밖이면 테두리 t=pixT 자리)를 중심으로 고리를 넓혀 가며 처음 나오는 살 픽셀 둘레 5×5 · 번들 빼려고 밝기 상한 1.15배. */
    const ringMax = Math.max(4, Math.round(FR.ringFrac * 2 * fb.rx * W));
    function edgePixel(dx, dy, t){
      const k0 = t > pixT ? pixT / t : 1, cx0 = Math.round((fb.cx + dx * k0 * fb.rx) * W), cy0 = Math.round((fb.cy + dy * k0 * fb.ry) * H);
      const key = (cx0 >> 1) + '|' + (cy0 >> 1);
      if(pixCache.has(key)) return pixCache.get(key);
      let out = null;
      for(let rr = 0; rr <= ringMax && !out; rr += 2){
        const nS = rr ? Math.max(8, Math.round(rr * 2 * Math.PI / 2)) : 1;
        for(let j = 0; j < nS && !out; j++){
          const an = j / nS * 2 * Math.PI, x = Math.round(cx0 + rr * Math.cos(an)), y = Math.round(cy0 + rr * Math.sin(an));
          if(!looseSkin(x, y)) continue;
          let r = 0, g = 0, b = 0, n = 0;
          for(let oy = -2; oy <= 2; oy++) for(let ox = -2; ox <= 2; ox++){ const c = looseSkin(x + ox, y + oy); if(c){ r += c[0]; g += c[1]; b += c[2]; n++; } }
          if(n >= 6) out = [r / n, g / n, b / n];
        }
      }
      pixCache.set(key, out); return out;
    }
    SCALP_SKIN.faceRim.stat = () => ({ pixel: nPix, grid: nGrid });
    /* (2026-11-03) 귀 위 옆머리 두피면 = 그 쪽 얼굴 테두리 살(관자·눈가 옆) — SCALP_SKIN.aboveEar 배너 */
    let nSide = 0;
    const sideSkin = function(mx, my){
      const u = pr.toImgX(mx), v = pr.toImgY(my), sx = u >= fb.cx ? 1 : -1;
      const dy = Math.max(-0.8, Math.min(0.3, (v - fb.cy) / fb.ry)), dx = sx * Math.sqrt(Math.max(0.04, 1 - dy * dy));
      let c = FR.pixel !== false ? edgePixel(dx, dy, 1) : null;
      if(!c) c = G.at(fb.cx + dx * FR.inner * fb.rx, fb.cy + dy * FR.inner * fb.ry);
      nSide++;
      return [Math.min(1, Math.max(0, c[0]/255)), Math.min(1, Math.max(0, c[1]/255)), Math.min(1, Math.max(0, c[2]/255))];
    };
    let earMy = null; try{ if(typeof lm.earY === 'number' && typeof pr.toMeshY === 'function') earMy = pr.toMeshY(lm.earY); }catch(e){ earMy = null; }
    /* mx,my = 메쉬 좌표 · uz = 단위구 z(앞 +1). 돌려 줌: [r,g,b,w] (w=0이면 안 씀) */
    const fn = function(mx, my, uz){
      if(!(uz > ffA)) return null;
      const u = pr.toImgX(mx), v = pr.toImgY(my);
      const dx = (u - fb.cx) / fb.rx, dy = (v - fb.cy) / fb.ry, t = Math.hypot(dx, dy);
      if(!(t < (FR.fullT || 1.22) + FR.fade)) return null;
      const tFull = FR.fullT || 1.22;                                       // 얼굴 메쉬가 사라지는 자리(FACE_BOUND_FIT.fadeOut)까지는 100%
      let w = t <= tFull ? 1 : 1 - (t - tFull) / FR.fade; w = w * w * (3 - 2 * w);
      let wz = Math.min(1, (uz - ffA) / (ffB - ffA)); wz = wz * wz * (3 - 2 * wz); w *= wz;
      if(!(w > 0.001)) return null;
      let c = FR.pixel !== false ? edgePixel(dx, dy, t) : null;
      if(c) nPix++; else {
        nGrid++;
        const k = t > FR.inner ? FR.inner / t : 1;                            // 타원 안쪽으로 끌어들임 — 이마 옆 = 이마 살 · 뺨 옆 = 뺨 살
        c = G.at(fb.cx + dx * k * fb.rx, fb.cy + dy * k * fb.ry);
      }
      return [Math.min(1, Math.max(0, c[0]/255)), Math.min(1, Math.max(0, c[1]/255)), Math.min(1, Math.max(0, c[2]/255)), w];
    };
    fn.side = sideSkin; fn.earMy = earMy; fn.sideN = () => nSide;
    return fn;
  }catch(e){ console.warn('[3D·두피색·얼굴 옆] 얼굴 살을 못 뗌 — 그대로 둠', e); return null; }
}
function makeScalpPhotoSampler(){
  try{
    if(!SCALP_PHOTO.on) return null;
    const K = _photoSkinKit(); if(!K) return null;
    if(!SCALP_PHOTO.strict) return _makeScalpPhotoSamplerB(K);
    const { inf, lm, pr, W, H, chin, brow, xL, xR, grid, personAt } = K;
    const raw = lm.rawLandmarks;
    const faceH = Math.max(0.05, chin - brow);
    // ── 얼굴 살 기준(거르기 전용): 눈썹 ~ 코 사이 · 얼굴 타원 안쪽 · 머리카락 아님 → 어두운 35%(눈·눈썹·그늘)·밝은 10%(번들) 빼고 가운데값
    const fb = faceBoundEllipseNorm(lm);
    const st = Math.max(1, Math.round(W * Math.abs(xR - xL) / 140));
    const Ls = [], rs = [], gs = [];
    for(let y = Math.round(brow * H); y <= Math.round((brow + faceH * 0.6) * H); y += st) for(let x = Math.round(xL * W); x <= Math.round(xR * W); x += st){
      if(fb){ const dx = (x / W - fb.cx) / (fb.rx * 0.8), dy = (y / H - fb.cy) / (fb.ry * 0.85); if(dx*dx + dy*dy > 1) continue; }
      if(isHairPixelAt(inf, x, y) || !personAt(x, y)) continue;
      const c = photoRGBAt(inf, x, y); if(!c) continue; const L = c[0] + c[1] + c[2]; if(L < 60) continue;
      Ls.push(L); rs.push(c[0] / L); gs.push(c[1] / L);
    }
    if(Ls.length < 40) return _makeScalpPhotoSamplerB(K);
    const ord = Ls.map((v, i) => i).sort((a, b) => Ls[a] - Ls[b]);
    const mid = ord.slice(Math.floor(ord.length * 0.35), Math.floor(ord.length * 0.9));
    const med = A => { const B = A.slice().sort((p, q) => p - q); return B[B.length >> 1]; };
    const refL = med(mid.map(i => Ls[i])), refR = med(mid.map(i => rs[i])), refG = med(mid.map(i => gs[i]));
    const skinOk = c => { const L = c[0] + c[1] + c[2]; if(L < refL * SCALP_PHOTO.keepLo || L > refL * SCALP_PHOTO.keepHi) return false;
      return Math.abs(c[0] / L - refR) + Math.abs(c[1] / L - refG) <= SCALP_PHOTO.keepChroma; };
    const opt = { clean: SCALP_PHOTO.clean, mirror: SCALP_PHOTO.mirror, lo: SCALP_PHOTO.lo, hi: SCALP_PHOTO.hi, chroma: SCALP_PHOTO.chroma };
    // ── ① 이마 다각형
    let src = 'foreheadPoly', G = null, u0, u1, v0, v1;
    if(raw && raw.length >= 338){
      const P = FOREHEAD_POLY_IDX.map(k => [raw[k].x, raw[k].y]);
      u0 = Math.min.apply(null, P.map(p => p[0])); u1 = Math.max.apply(null, P.map(p => p[0]));
      v0 = Math.min.apply(null, P.map(p => p[1])); v1 = Math.max.apply(null, P.map(p => p[1]));
      if(u1 - u0 > 0.02 && v1 - v0 > 0.01){
        opt.keep = (u, v, c) => _inPoly(P, u, v) && skinOk(c);
        G = grid(Math.max(0, u0), Math.min(1, u1), Math.max(0, v0), Math.min(1, v1), SCALP_PHOTO.NX, SCALP_PHOTO.NY, opt);
        if(G.frac < SCALP_PHOTO.minFrac) G = null;
      }
    }
    // ── ①' 랜드마크가 없으면 눈썹 위 띠(얼굴 타원 안)
    if(!G){
      src = 'foreheadBand';
      const cx = (xL + xR) / 2, hw = Math.abs(xR - xL) * 0.42 * SCALP_PHOTO.colW;
      u0 = Math.max(0, cx - hw); u1 = Math.min(1, cx + hw); v0 = Math.max(0, brow - faceH * 0.2); v1 = Math.max(0.001, brow - 0.005);
      opt.keep = (u, v, c) => { if(fb){ const dx = (u - fb.cx) / fb.rx, dy = (v - fb.cy) / fb.ry; if(dx*dx + dy*dy > 1) return false; } return skinOk(c); };
      G = grid(u0, u1, v0, v1, SCALP_PHOTO.NX, SCALP_PHOTO.NY, opt);
      if(G.frac < SCALP_PHOTO.minFrac) G = null;
    }
    // ── ② 이마가 가려짐 → 눈썹 ~ 눈 아래 얼굴 살(관자놀이·미간·눈 옆)
    if(!G){
      src = 'belowBrow';
      const cx = (xL + xR) / 2, hw = Math.abs(xR - xL) * 0.42 * SCALP_PHOTO.colW;
      opt.keep = (u, v, c) => skinOk(c);
      G = grid(Math.max(0, cx - hw), Math.min(1, cx + hw), brow, Math.min(1, brow + faceH * SCALP_PHOTO.cheekBand), SCALP_PHOTO.NX, 4, opt);
      if(G.frac < SCALP_PHOTO.minFrac * 0.5) return _makeScalpPhotoSamplerB(K);
    }
    const cxG = (G.u0 + G.u1) / 2, hwG = (G.u1 - G.u0) / 2;
    // 얼굴(눈썹)에 가까운 줄 — 이마면 아래쪽, 눈썹 아래 띠면 위쪽
    const vNear = src === 'belowBrow' ? G.v0 + (G.v1 - G.v0) * (1 - SCALP_PHOTO.nearRow) : G.v0 + (G.v1 - G.v0) * SCALP_PHOTO.nearRow;
    if(!_scalpPhotoLogged){ _scalpPhotoLogged = true;
      console.log('[3D·두피색] ' + ({ foreheadPoly: '이마(얼굴 메쉬 이마 다각형)', foreheadBand: '이마(눈썹 위 띠)', belowBrow: '이마가 가려 눈썹~눈 얼굴' }[src]) +
        ' 살을 ' + G.NX + '×' + G.NY + ' 칸으로 떼어 그대로 칠함 · 살로 잡힌 칸 ' + G.filled + '/' + (G.NX*G.NY) +
        ' · 거르기 기준(얼굴 살 가운데값) 밝기합 ' + Math.round(refL) + ' — 배경·번들거림·머리카락 제외 · 정수리·옆·뒤·턱밑은 눈썹 가까운 줄 · 평균색 안 씀 · 끄기 SCALP_PHOTO.strict=false');
    }
    SCALP_PHOTO.last = { src: src, filled: G.filled, cells: G.NX * G.NY, refL: Math.round(refL), dropped: G.dropped, mirrored: G.mirrored };
    return function(mx, my, ux, uy, uz){
      let u = pr.toImgX(mx), v = pr.toImgY(my);
      const inBand = src !== 'belowBrow' && typeof uz === 'number' && uz > 0.2 && u >= G.u0 && u <= G.u1 && v >= G.v0 && v <= G.v1;
      if(!inBand){
        if(typeof ux === 'number') u = cxG + Math.max(-1, Math.min(1, ux)) * hwG;   // 두상 좌우 위치 → 이마 폭(양쪽 대칭)
        v = vNear;
      }
      const c = G.at(u, v);
      return [Math.min(1, Math.max(0, c[0]/255)), Math.min(1, Math.max(0, c[1]/255)), Math.min(1, Math.max(0, c[2]/255))];
    };
  }catch(e){ console.warn('[3D·두피색] 이마 살을 못 뗌 — 예전 방식', e); return null; }
}
/* (b) 방식 — SCALP_PHOTO.strict=false 또는 기준을 못 만들 때 */
function _makeScalpPhotoSamplerB(K){
  try{
    const { pr, chin, brow, xL, xR, grid } = K;
    const cx = (xL + xR) / 2, hw = Math.abs(xR - xL) * 0.42 * SCALP_PHOTO.colW, faceH = Math.max(0.05, chin - brow);
    const u0 = Math.max(0, cx - hw), u1 = Math.min(1, cx + hw);
    const opt = { clean: SCALP_PHOTO.clean, mirror: SCALP_PHOTO.mirror, lo: SCALP_PHOTO.lo, hi: SCALP_PHOTO.hi, chroma: SCALP_PHOTO.chroma };
    // ① 이마 — 눈썹 바로 위부터 위로 bandH (그 위는 머리카락이면 칸이 비어 아래 살로 번짐)
    let src = 'forehead', G = grid(u0, u1, Math.max(0, brow - faceH * SCALP_PHOTO.bandH), Math.max(0.001, brow - 0.005), SCALP_PHOTO.NX, SCALP_PHOTO.NY, opt);
    if(G.frac < SCALP_PHOTO.minFrac){                         // ② 앞머리로 이마가 안 보임 → 눈썹 바로 아래 얼굴 살
      src = 'belowBrow'; G = grid(u0, u1, brow, Math.min(1, brow + faceH * SCALP_PHOTO.cheekBand), SCALP_PHOTO.NX, 4, opt);
      if(G.frac < SCALP_PHOTO.minFrac) return null;
    }
    const vNear = src === 'forehead' ? G.v1 : G.v0;           // 얼굴(눈썹)에 가장 가까운 줄
    if(!_scalpPhotoLogged){ _scalpPhotoLogged = true;
      console.log('[3D·두피색] ' + (src === 'forehead' ? '이마(눈썹 위) 살' : '이마가 안 보여 눈썹 바로 아래 얼굴 살') + '을 ' + G.NX + '×' + G.NY + ' 칸으로 떼어 그대로 칠함 · 살로 잡힌 칸 ' + G.filled + '/' + (G.NX*G.NY) +
        ' (왼쪽 ' + G.sideL + ' · 오른쪽 ' + G.sideR + ') · 튀는 칸 버림 ' + G.dropped + ' · 반대쪽에서 가져온 칸 ' + G.mirrored +
        ' · 옆·뒤·턱밑은 두상 좌우 위치로 띠에 펼침 · 평균으로 안 당김 · 끄기 SCALP_PHOTO.on=false'); }
    SCALP_PHOTO.last = { src: src, filled: G.filled, cells: G.NX * G.NY, sideL: G.sideL, sideR: G.sideR, dropped: G.dropped, mirrored: G.mirrored };
    /* mx,my = 메쉬 좌표 · ux,uy,uz = 단위구 정점(없으면 예전처럼 사진 투영만) */
    return function(mx, my, ux, uy, uz){
      let u = pr.toImgX(mx), v = src === 'forehead' ? pr.toImgY(my) : vNear;
      if(typeof ux === 'number'){
        const inBand = uz > 0.2 && u >= G.u0 && u <= G.u1 && v >= G.v0 && v <= G.v1;   // 사진에서 이마 띠 안에 보이는 앞면 정점만 제 자리
        if(!inBand){
          u = cx + Math.max(-1, Math.min(1, ux)) * hw;                                   // 두상 좌우 위치 → 띠 폭 (양쪽 대칭)
          if(SCALP_PHOTO.chinRow && uy < 0) v = vNear;                                   // 아래쪽(턱밑·목덜미 위)은 눈썹에 가장 가까운 줄
          else if(src !== 'forehead') v = vNear;
        }
      }
      const c = G.at(u, v);
      return [Math.min(1, Math.max(0, c[0]/255)), Math.min(1, Math.max(0, c[1]/255)), Math.min(1, Math.max(0, c[2]/255))];
    };
  }catch(e){ console.warn('[3D·두피색] 이마 살을 못 뗌 — 예전 방식', e); return null; }
}

function paintScalpFromPhoto(geo, skull, kIn, mat){
  try{
    const photoS = makeScalpPhotoSampler(), photoSkin = !!photoS;
    const sample = photoS || makeModelSkinSampler();   // (2026-10-28) 이마 살 그대로(위 SCALP_PHOTO) → 못 하면 예전
    if(!sample){ FALLBACK.hit('두피', '두피색 단색', '이마 살도 모델 살색도 못 뽑음 → 재질 단색'); return false; }

    const pos = geo.attributes && geo.attributes.position;
    if(!pos) return false;
    const BS = SCALP_SKIN.backShade;
    /* (2026-10-31) 두피 → 턱으로 이어지는 띠에 <b>목 색을 그대로</b> — 사용자: "목 색깔은 사진에서 떼와서
       잘 적용됐어. 그런데 두피와 턱으로 이어지는 띠는 적용이 안됐어. 일단 목색깔을 그대로 적용해봐."
       목(buildRealNeckMesh)이 쓰는 그 사진 목 샘플러(makeNeckPhotoSampler)와 같은 곱(0.97+0.03×앞)으로 칠한다.
       턱+NECK_SHAPE.topAboveChin(=목 윗단) 아래는 목 색 100% · 그 위 SCALP_SKIN.neckBand.fade 단위에 걸쳐 원래 두피색과 섞음.
       되돌리기: SCALP_SKIN.neckBand.on = false */
    const NB = SCALP_SKIN.neckBand;
    let nbChin = null, neckS = null;
    if(NB && NB.on){
      try{ const fm = getFaceMetrics(); const ch = 0.15 - 0.70 * fm.heightFactor; if(isFinite(ch)) nbChin = ch; }catch(e){FALLBACK.err('12a:1611',e)}
      if(nbChin != null){ try{ neckS = makeNeckPhotoSampler(); }catch(e){ neckS = null; } }
    }
    let rimS = null, rimCount = 0; try{ rimS = makeFaceRimSampler(); }catch(e){ rimS = null; }   // (2026-10-31b) 뺨·이마 옆 = 그 자리 얼굴 살(SCALP_SKIN.faceRim)
    const nbFull = nbChin != null ? nbChin + NECK_SHAPE.topAboveChin : 0;
    const nbTop  = nbFull + (NB ? NB.fade : 0);
    let nbCount = 0;
    let aeCount = 0;
    const AE = SCALP_SKIN.aboveEar, AEon = !!(rimS && AE && AE.on && rimS.earMy != null);
    const aeW = new Float32Array(pos.count), rimW = new Float32Array(pos.count);
    const band = [], bandN = [0,0];
    const col = new Float32Array(pos.count * 3);
    for(let i=0;i<pos.count;i++){
      const mx = pos.getX(i) * skull.a * kIn;
      const my = pos.getY(i) * skull.b * kIn + 0.15;   // headMesh.position.y
      const ux = pos.getX(i), uy = pos.getY(i), uz = pos.getZ(i);
      const c = sample(mx, my, ux, uy, uz);   // (2026-10-28 b) 단위구 정점도 넘김 — 사진 살(makeScalpPhotoSampler)이 옆·뒤·턱밑을 좌우 대칭으로 집음(예전 샘플러는 무시)
      /* 앞→뒤 밝기 배율. 정점은 단위구 위라 z가 그대로 "얼마나 앞인가"다.
         색조는 안 건드린다 — 세 채널에 <b>같은 수</b>를 곱한다.
         (2026-10-28 b) 사진 살일 때는 <b>뒤를 보는 면(z<0)에만</b> — 턱밑(z≈0, 아래를 봄)이 한 단 어두워 "안 먹힌 것"처럼 보이던 것 */
      let sh = 1;
      if(BS && BS.on){
        const nz = Math.max(-1, Math.min(1, uz));
        sh = photoSkin ? (nz < 0 ? 1 + (1 - BS.back) * nz : 1) : BS.back + (1 - BS.back) * (0.5 + 0.5*nz);
      }
      let r = c[0]*sh, g = c[1]*sh, b = c[2]*sh;
      /* (2026-11-03b) 귀 위는 여기서 칠하지 않고 무게만 적어 둠 — 아래 두 번째 패스에서 <b>턱–뺨 띠에 실제로 칠해진 색</b>으로 덮음 */
      if(AEon){
        let ws = (Math.abs(ux) - AE.sideFrom) / Math.max(1e-3, AE.sideFull - AE.sideFrom); ws = Math.max(0, Math.min(1, ws));
        let wy = (my - (rimS.earMy - AE.below - AE.blend)) / Math.max(1e-3, AE.blend); wy = Math.max(0, Math.min(1, wy));
        let wa = ws * wy; wa = wa * wa * (3 - 2 * wa);
        aeW[i] = wa;
      }
      if(rimS){ const fc = rimS(mx, my, uz); if(fc){ const w = fc[3]; r = r*(1-w) + fc[0]*w; g = g*(1-w) + fc[1]*w; b = b*(1-w) + fc[2]*w; rimCount++; rimW[i] = w;
        /* 턱–뺨 띠(턱 위 · 귀 아래 · 옆쪽 · 얼굴 살이 거의 다 덮은 정점)의 최종 색을 좌우 따로 모음 */
        if(AEon && w > 0.6 && my < rimS.earMy && (nbChin == null || my > nbChin) && Math.abs(ux) > AE.sideFrom){ band.push(ux, uz, r, g, b); bandN[ux >= 0 ? 0 : 1]++; } } }
      if(neckS && my < nbTop){
        const w = my <= nbFull ? 1 : 1 - (my - nbFull) / Math.max(1e-4, nbTop - nbFull);
        const t = w * w * (3 - 2 * w);
        const nz = Math.max(-1, Math.min(1, uz));
        const cp = neckS(mx, Math.min(my, nbFull), nz < 0);
        const kp = 0.97 + 0.03 * (nz + 1) / 2;          // 목 정점과 같은 곱
        r = r*(1-t) + cp[0]*kp*t; g = g*(1-t) + cp[1]*kp*t; b = b*(1-t) + cp[2]*kp*t;
        nbCount++;
      }
      col[i*3] = r; col[i*3+1] = g; col[i*3+2] = b;
    }
    if(rimCount){ const rs = SCALP_SKIN.faceRim.stat ? SCALP_SKIN.faceRim.stat() : null; console.log('[3D·두피색·얼굴 옆] 뺨·이마 옆 두피면 정점 ' + rimCount + '개에 그 자리 얼굴 살' + (rs ? ' — 테두리 안 실제 픽셀 ' + rs.pixel + ' · 못 찾아 떼어 온 살(격자) ' + rs.grid : '') + ' (끄기 SCALP_SKIN.faceRim.on=false · 픽셀 끄기 .pixel=false)'); }
    /* (2026-11-03b) 귀 위 옆머리 = 턱–뺨 띠와 <b>같은 색</b> — 사용자: "결과가 똑같아서 다시 온거야 … 턱에서 뺨사이 두피 색깔이랑 같아져야돼."
       예전(11-03)은 관자·눈가 옆 테두리 픽셀을 따로 집어(머리카락·눈가 그늘 가까이) 아래 띠와 다른 색이 나왔음.
       이제 위 패스에서 턱–뺨 띠 정점에 최종으로 칠해진 색을 모아, 정점마다 가장 가까운 띠 정점 색 그대로(11-03c) · 얼굴 살(faceRim)이 이미 덮은 만큼은 양보. */
    let aeSrc = '';
    if(AEon){
      /* (2026-11-03c) 평균 안 씀 — 사용자: "평균값으로 넣지 말라 그랬는데". 귀 위 정점마다 <b>같은 쪽 · 앞뒤 자리(z)가 가장 가까운</b> 턱–뺨 띠 정점 하나의 최종 색을 그대로 */
      const nearBand = (ux, uz) => { let bi = -1, bd = 1e9, bo = -1, bdo = 1e9; for(let j = 0; j < band.length; j += 5){ const d = Math.abs(band[j+1] - uz) + 0.25 * Math.abs(Math.abs(band[j]) - Math.abs(ux)); if((band[j] >= 0) === (ux >= 0)){ if(d < bd){ bd = d; bi = j; } } else if(d < bdo){ bdo = d; bo = j; } } const k = bi >= 0 ? bi : bo; return k >= 0 ? [band[k+2], band[k+3], band[k+4]] : null; };
      aeSrc = band.length ? '턱–뺨 띠에서 같은 쪽·같은 앞뒤 자리 정점 색 그대로(띠 정점 +x ' + bandN[0] + ' · −x ' + bandN[1] + ' · 평균 안 씀)' : '띠를 못 찾아 얼굴 테두리 살';
      for(let i=0;i<pos.count;i++){
        let wa = aeW[i] * (1 - rimW[i]); if(!(wa > 0.001)) continue;
        let sc = band.length ? nearBand(pos.getX(i), pos.getZ(i)) : null;
        if(!sc){ const mx = pos.getX(i) * skull.a * kIn, my = pos.getY(i) * skull.b * kIn + 0.15; sc = rimS.side(mx, my); }
        col[i*3] = col[i*3]*(1-wa) + sc[0]*wa; col[i*3+1] = col[i*3+1]*(1-wa) + sc[1]*wa; col[i*3+2] = col[i*3+2]*(1-wa) + sc[2]*wa;
        aeCount++;
      }
    }
    if(aeCount) console.log('[3D·두피색·귀 위] 귀 위 옆머리 두피면 정점 ' + aeCount + '개에 ' + aeSrc + ' (끄기 SCALP_SKIN.aboveEar.on=false)');
    if(nbCount) console.log('[3D·두피색] 턱 띠에 사진 목 색 적용 — 정점 ' + nbCount + '개 (끄기 SCALP_SKIN.neckBand.on=false)');
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    /* 정점색은 재질색과 <b>곱해진다</b> — 재질색을 흰색으로 두지 않으면 두 번 어두워진다. */
    mat.vertexColors = true;
    mat.color = new THREE.Color(0xffffff);
    mat.needsUpdate = true;
    cullScalpUnderFace(geo, skull, kIn);
    return true;
  }catch(e){
    FALLBACK.err('12a 두피 정점색 → 단색', e);
    return false;
  }
}

/* 얼굴 사진이 <b>불투명하게</b> 덮는 자리의 두피면 삼각형을 버린다.
   위 SCALP_SKIN.keepOffFace 배너 참고. 실패하면 아무것도 안 바꾸고 돌아간다 —
   두피면이 통째로 사라지는 것보다 눈 위 삼각형이 남는 편이 덜 나쁘다. */
let _scalpCullLogged = false;
function cullScalpUnderFace(geo, skull, kIn){
  try{
    if(!SCALP_SKIN.keepOffFace) return;
    /* 얼굴 메쉬가 <b>실제로</b> 붙는 경우에만 비켜선다. 폴백(평면 데칼)이나
       랜드마크 실패면 덮어 줄 얼굴이 없으므로, 비켜서면 그냥 구멍이 난다. */
    const fm = getFaceMetrics();
    const lm = fm && fm.lm;
    const pr = fm && fm.projector;
    const bound = faceBoundEllipseNorm(lm);
    if(!bound || !pr || typeof pr.toImgX !== 'function' || !FACE_BOUND_FIT.on) return;
    if(!(state.landmarks && state.landmarks.front && state.landmarks.front.rawLandmarks)) return;

    const pos = geo.attributes.position;
    const idx = geo.getIndex();
    if(!idx) return;
    const opaque = new Uint8Array(pos.count);      // 1 = 앞면이고 얼굴이 불투명한 자리
    const fadeIn = FACE_BOUND_FIT.fadeIn;
    let nOpaque = 0;
    for(let i=0;i<pos.count;i++){
      if(pos.getZ(i) <= 0) continue;               // 뒤통수 — 정사영으로 접히니 절대 안 센다
      const u = pr.toImgX(pos.getX(i) * skull.a * kIn);
      const v = pr.toImgY(pos.getY(i) * skull.b * kIn + 0.15);
      const dx = (u - bound.cx) / bound.rx, dy = (v - bound.cy) / bound.ry;
      if(Math.sqrt(dx*dx + dy*dy) <= fadeIn){ opaque[i] = 1; nOpaque++; }
    }
    const src = idx.array;
    const keep = [];
    let dropped = 0;
    for(let t=0; t<src.length; t+=3){
      const a = src[t], b = src[t+1], c = src[t+2];
      // 셋 다 얼굴 밑일 때만 버린다 — 경계에 한 겹을 남겨 이음매를 닫는다
      if(opaque[a] && opaque[b] && opaque[c]){ dropped++; continue; }
      keep.push(a, b, c);
    }
    if(!keep.length || dropped === 0) return;      // 전부 버릴 상황이면 손대지 않는다
    geo.setIndex(keep);
    if(!_scalpCullLogged){
      _scalpCullLogged = true;
      console.log(...gyeolBoldArgs(['[3D·두피면] 얼굴이 불투명한 자리에서 <b>비켜섰습니다</b> — 삼각형 '
        + (src.length/3) + ' → ' + (keep.length/3) + '개(버림 ' + dropped + ' · 앞면 정점 ' + nOpaque + '개)'
        + '\n      볼록한 두개골 타원체는 <b>오목한 얼굴</b>(안와·콧대 옆·관자놀이)보다 앞에 서므로'
        + ' 깊이 검사에서 이깁니다 — 그게 눈 위로 올라오던 살색 삼각형의 정체입니다.'
        + ' 깊이로 겨루는 대신(오프셋을 키우면 정수리에서 가닥이 묻힙니다) 그 자리를 비웁니다.'
        + '\n      페이드 구간(반투명 테두리)은 <b>남깁니다</b> — 거기는 두피면이 뒤를 받쳐야 배경이 안 비칩니다.'
        + ' 되돌리기: SCALP_SKIN.keepOffFace=false']));
    }
  }catch(e){ console.warn('[3D·두피면] 얼굴 밑 삼각형 정리 실패(그대로 둡니다):', e && e.message); }
}

/* ── 목 ↔ 두상 이음 (2026-12-25) ─────────────────────────────────────────────
   사용자: "gnm 수정하기 전에는 목이 원통형이 아니라 매끈하게 이어지는 모습이었는데, 지금 원통형에 머리를 얹은 식으로 바뀌었어"
   원인: 목(기둥)은 그대로인데 GNM 두상(65)이 목덜미·아래쪽에서 들어감 → 목 윗단 높이의 두상이 목보다 좁아져
     예전엔 두상 속에 묻혀 있던 <b>기둥 윗테두리</b>가 밖으로 드러남.
   지금: 옆·뒤에서 목 기둥 → 두상 면을 한 곡면으로 이음. 아래는 목 기둥 면·목 색, 위는 두상 면·두상 색에서 끝남(두 끝 기울기도 맞춤).
     앞(턱 밑)은 안 건드림. 두상·목·헤어 자료는 그대로. 끄기 NECK_BLEND.on=false(3D 다시 열기) */
var NECK_BLEND = Object.assign({ on: true, downCm: 3, overCm: 1.2, maxUpCm: 8, from: 50, full: 85, rows: 14, cols: 96, last: null }, (typeof window !== 'undefined' && window.NECK_BLEND) || {});
function buildNeckBlendMesh(neckMesh, headMesh){
  if(!NECK_BLEND.on || !neckMesh || !headMesh) return null;
  const NP = neckMesh.geometry.attributes.position, NC = neckMesh.geometry.attributes.color;
  const HP = headMesh.geometry.attributes.position, HC = headMesh.geometry.attributes.color, hs = headMesh.scale, hy = headMesh.position.y;
  const TH = 24, ROW = TH + 1, RS = Math.floor((NP.count - 1) / ROW) - 1;       // buildRealNeckMesh의 고리 격자
  if(RS < 1 || !NC) return null;
  let cm = 16.4; try{ const r = faceRulerCmPerUnit(getFaceMetrics()); if(r && r.x > 1) cm = r.x; }catch(e){FALLBACK.err('12a:neckBlend',e)}
  let T = null; try{ if(typeof GNM_SKULL !== 'undefined' && GNM_SKULL.on && GNM_SKULL.shape) T = GNM_SKULL.table(); }catch(e){FALLBACK.err('12a:neckBlendT',e)}
  const yT = NP.getY(0), yB = NP.getY(RS * ROW), y0 = Math.max(yB, yT - NECK_BLEND.downCm / cm);
  /* 목 기둥 면 — 기둥 격자를 그대로 보간(식을 두 벌로 안 둠) */
  const neckAt = (f, y, A, k) => {
    const v = Math.max(0, Math.min(RS - 1e-6, (yT - y) / (yT - yB) * RS)), i = v | 0, a = v - i, u = Math.min(TH - 1e-6, f * TH), j = u | 0, b = u - j;
    const g = (r, c) => A.array[(r * ROW + c) * 3 + k];
    return (g(i, j) * (1 - b) + g(i, j + 1) * b) * (1 - a) + (g(i + 1, j) * (1 - b) + g(i + 1, j + 1) * b) * a;
  };
  /* 두상 면 — 높이 y, 수평 방향 (dx,dz)에서 축까지의 거리. 두상 밖 높이면 0 */
  const headR = (dx, dz, y) => {
    const yy = y - hy, inside = r => { const x = dx * r, z = dz * r, rho = Math.sqrt(x*x/(hs.x*hs.x) + yy*yy/(hs.y*hs.y) + z*z/(hs.z*hs.z)); return rho < (T ? GNM_SKULL.kAt(x, yy, z, T) : 1); };
    if(!inside(1e-4)) return 0;
    let lo = 1e-4, hi = 1.5 * Math.max(hs.x, hs.z); for(let i = 0; i < 22; i++){ const m = (lo + hi) / 2; if(inside(m)) lo = m; else hi = m; }
    return lo;
  };
  const smooth = t => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
  const headCol = (x, y, z) => { let bd = 1e9, bi = 0; for(let i = 0; i < HP.count; i++){ const a = HP.getX(i)*hs.x - x, b = HP.getY(i)*hs.y + hy - y, c = HP.getZ(i)*hs.z - z, d = a*a + b*b + c*c; if(d < bd){ bd = d; bi = i; } }
    const m = headMesh.material.color; return HC ? [HC.getX(bi)*m.r, HC.getY(bi)*m.g, HC.getZ(bi)*m.b] : [m.r, m.g, m.b]; };
  const N = NECK_BLEND.cols, M = NECK_BLEND.rows, P = [], C = [], I = [], ups = [];
  let gapMax = 0;
  for(let j = 0; j <= N; j++){
    const f = j / N, nx = neckAt(f, y0, NP, 0), nz = neckAt(f, y0, NP, 2), r0 = Math.hypot(nx, nz), dx = nx / r0, dz = nz / r0;
    const w = smooth((Math.abs(Math.atan2(dx, dz)) * 180 / Math.PI - NECK_BLEND.from) / (NECK_BLEND.full - NECK_BLEND.from));
    /* 만나는 높이 — 두상이 목보다 overCm 넓어지는 곳 */
    const yEnd = yT + NECK_BLEND.maxUpCm / cm, st = 0.1 / cm; let y1 = yT; while(y1 < yEnd && headR(dx, dz, y1) < r0 + NECK_BLEND.overCm / cm) y1 += st;
    const r1 = headR(dx, dz, y1), h = y1 - y0, e = 0.3 / cm;
    let m1 = (headR(dx, dz, y1 + e) - headR(dx, dz, y1 - e)) / (2 * e); m1 = Math.max(0, Math.min(m1, 2.8 * Math.max(0, r1 - r0) / h));
    ups.push(y1);
    const hc = headCol(dx * r1, y1, dz * r1);
    for(let i = 0; i <= M; i++){
      const t = i / M, y = y0 + h * t, t2 = t * t, t3 = t2 * t;
      const rb = (2*t3 - 3*t2 + 1) * (r0 + 0.002) + (3*t2 - 2*t3) * (r1 - 0.002) + (t3 - t2) * h * m1;
      const rh = headR(dx, dz, y), under = r0 * 0.96, r = under + (rb - under) * w;   // 앞쪽으로 가며 목·두상 속으로 묻힘
      if(w > 0.99 && rh > 0 && y > yT) gapMax = Math.max(gapMax, r - rh);
      P.push(dx * r, y, dz * r);
      const s = smooth(t); for(let k = 0; k < 3; k++) C.push(neckAt(f, Math.min(y, yT), NC, k) * (1 - s) + hc[k] * s);
    }
  }
  for(let j = 0; j < N; j++) for(let i = 0; i < M; i++){ const a = j * (M + 1) + i, b = a + M + 1; I.push(a, b, a + 1, b, b + 1, a + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3)); g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3)); g.setIndex(I); g.computeVertexNormals();
  const mat = neckMesh.material.clone(); mat.side = THREE.DoubleSide;
  const mesh = new THREE.Mesh(g, mat); mesh.name = 'neckBlend';
  const back = ups[0];
  NECK_BLEND.last = { backUpCm: (back - yT) * cm, sideUpCm: (ups[N >> 2] - yT) * cm, gapCm: gapMax * cm };
  console.log('[3D·목 이음] 목 → 두상을 한 곡면으로 — 목 윗단 위로 뒤 ' + NECK_BLEND.last.backUpCm.toFixed(1) + 'cm · 옆 ' + NECK_BLEND.last.sideUpCm.toFixed(1) + 'cm에서 두상과 만남 · 두상 면 밖으로 최대 ' + NECK_BLEND.last.gapCm.toFixed(1) + 'cm (끄기 NECK_BLEND.on=false)');
  return mesh;
}

// 절차적 두상: 타원(스케일된 구)으로 두상 근사. getFaceMetrics()가 뽑아낸 실측
// 종횡비/좌표 변환(projector)과 실제 두피색(skinColorCss)을 반영해서 "이 사람
// 사진에서 뽑을 수 있는 정보는 최대한 쓴" 근사치로 만든다. 여전히 진짜 3D
// 스캔은 아니고 절차적 근사(placeholder)라는 성격 자체는 그대로.
// (2026-07-12: 너무 길어서 다루기 힘들다는 지적으로 두상/목/귀/이목구비 4개
// 함수로 분리 — 각 부위 로직 자체는 한 글자도 안 바꾸고 그대로 옮김.)
function buildProceduralHead(skinColorCss){ // faceMetrics 인자 제거 — 내부에서 getFaceMetrics()로 다시 얻음
  const group = new THREE.Group();
  /* (2026-09-09) 색의 출처는 <b>사진 픽셀</b>이 1순위다 — 위 SCALP_SKIN 배너 참고.
     못 뽑으면 호출부가 준 예전 값(maskInf.scalpColor)으로 폴백한다. */
  const sampled = sampleScalpSkinColor();
  let skinColor = new THREE.Color(sampled || skinColorCss || '#E8C39E');
  // (2026-07-17) "검은 베레모"의 어두운 색 원인 방지: 샘플링된 두피색이
  // 지나치게 어두우면(머리카락 픽셀이 섞여 샘플된 경우) 살구톤으로 폴백 —
  // 두상이 헤어처럼 검게 칠해지는 것을 막음.
  if((skinColor.r + skinColor.g + skinColor.b) / 3 < 0.30) skinColor = new THREE.Color('#E0B294');
  /* 얼굴과 <b>같은 기준</b>: 사진이 들어간 면은 조명을 안 받는다(FACE_MAT.unlit).
     두피면도 그 사진에서 뽑은 색이므로 같은 취급을 해야 이마 위에서 한 단
     어두워지지 않는다. 사용자: "명암 신경쓰지 말고 일단 안면부 색상으로." */
  const headMat = SCALP_SKIN.unlit
    ? new THREE.MeshBasicMaterial({ color: skinColor })
    : new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.85, metalness: 0 });
  /* 기하를 줄이는 대신 <b>깊이만</b> 뒤로 민다 — 가닥이 구에 안 묻히면서도
     두피면이 얼굴 기준면과 같은 자리에 남는다(둘 사이에 틈이 안 생긴다). */
  if(SCALP_SKIN.depthOffset){
    headMat.polygonOffset = true;
    headMat.polygonOffsetFactor = 1;
    headMat.polygonOffsetUnits = 1;
  }

  // (2026-07-17) "검은 베레모" 수정 — 기존 buildHeadMesh(실루엣 실측 단면
  // 스택)는 상부 단면 실측에 머리카락 실루엣이 섞여 두상 윗부분이 헤어
  // 폭만큼 옆으로 퍼졌음(베레모 모양의 진짜 원인). 두개골 표시는 헤어
  // 가닥·헐이 기준으로 쓰는 것과 동일한 실측 타원체(적도 반폭 a, 세로 b,
  // 반깊이 cD, 중심 y=0.15)로 교체 — 헤어 헐이 정의상 이 면 바깥에 있으므로
  // 두개골이 헤어 밖으로 삐져나올 수 없음. buildHeadMesh 함수 자체는
  // 이 파일 관례대로 참고용으로 남김(호출만 제거).
  /* (2026-08-17 c) getHeadEllipsoid() → getDisplaySkullEllipsoid().
     위 2026-07-17 주석의 "헤어 헐이 정의상 이 면 바깥에 있으므로 두개골이
     헤어 밖으로 삐져나올 수 없음"은 <b>그때는</b> 맞았다 — 그 시점엔 두피면이
     따로 없어서 헐과 두개골이 같은 값이었기 때문이다(그게 곧 "한 껍질" 문제).
     2026-08-01에 getScalpEllipsoid가 생기며 둘이 갈라졌는데 이 줄만 헐에
     남아 있었고, 그래서 최종 3D에서 살구색 구가 모발 겉면까지 부풀어
     가닥을 통째로 삼켰다. 상세는 getDisplaySkullEllipsoid 주석. */
  /* (2026-08-18) 그리는 구만 <b>뿌리 면 안쪽</b>으로 — 근거는 HAIR_SCALP3D.drawInset
     주석. 여기 scale에만 곱한다: getDisplaySkullEllipsoid가 돌려주는 값 자체를
     줄이면 얼굴 기준면·목 이음매까지 딸려 움직인다(8/17 c가 겪은 방식). */
  const skull = getDisplaySkullEllipsoid();
  /* (2026-09-09) depthOffset을 쓰면 <b>기하는 안 줄인다</b>. drawInset의 목적은
     z-fighting 회피 하나뿐이었고, 그건 위 polygonOffset이 대신한다. 줄이지 않는
     쪽이 얼굴 기준면(ellipsoidZ × FACE_Z_TO_SKULL)과 정확히 같은 면이라
     "안면부하고 이어지지 않는다"가 여기서 닫힌다. */
  const kIn = SCALP_SKIN.depthOffset
            ? 1
            : ((HAIR_SCALP3D.applyToHead && HAIR_SCALP3D.drawInset > 0)
                ? HAIR_SCALP3D.drawInset : 1);
  const headGeo = new THREE.SphereGeometry(1, 96, 72);   // (2026-09-16 2차) 48×36 → 96×72 — 오목한 얼굴 밑에서 삼각형이 뚫고 나오지 않게(FACE_SCALP_CONFORM)
  paintScalpFromPhoto(headGeo, skull, kIn, headMat);
  try{ if(typeof GNM_SKULL !== 'undefined') GNM_SKULL.shapeHead(headGeo); }catch(e){FALLBACK.err('12a:gnm',e)}   // (2026-12-25) 뒤통수·목덜미 굴곡(65-gnm-skull.js)
  const headMesh = new THREE.Mesh(headGeo, headMat);
  headMesh.scale.set(skull.a*kIn, skull.b*kIn, skull.c*kIn);
  headMesh.position.set(0, 0.15, 0);
  headMesh.name = 'skullEllipsoid';
  group.add(headMesh);
  try{ if(typeof GNM_EAR !== 'undefined') GNM_EAR.addTo(group, headMesh, skull); }catch(e){FALLBACK.err('12a:ear',e)}   // (2026-12-25) 귀(66-gnm-ear.js)
  /* [진단] 그리는 구가 뿌리 면보다 얼마나 안쪽인가 — 이 여유가 0이면 가닥이
     구와 같은 평면이라 z-fighting으로 묻힌다(2026-08-18). 모발 두께와 나란히
     찍어서 "너무 파고들지도, 붙지도 않았는가"를 한 줄로 본다. */
  try{
    const hull = getHeadEllipsoid();
    const gapW = skull.a*(1-kIn), gapT = skull.b*(1-kIn);
    console.log(...gyeolBoldArgs(['[3D·두개골 여유] 그리는 구 ×' + kIn
      + ' → 뿌리 면과의 틈 옆 ' + gapW.toFixed(4) + ' · 위 ' + gapT.toFixed(4) + ' 모델단위'
      + ' | 모발 두께 옆 ' + (hull.a-skull.a).toFixed(4) + ' · 위 ' + (hull.b-skull.b).toFixed(4)
      + '\n    틈이 0이면 <b>가닥이 구에 묻힙니다</b>(후두부 상단이 제일 먼저 — 거기가'
      + ' 가닥이 두피를 접선으로 제일 길게 타고 가는 자리라서).'
      + ' 틈이 모발 두께에 근접하면 반대로 구가 너무 안쪽이라 가닥 사이로 배경이 비칩니다.'
      + ' HAIR_SCALP3D.drawInset=1 로 두면 예전 동작.']));
  }catch(e){FALLBACK.err('12a:1819',e)}

  // 버그 수정(2026-07-14, 계속) → 재추가(같은 날, 실측 목 메쉬로 교체):
  // 실기기 피드백 "목이랑 그 위쪽으로 연결된 부위가 중간에 버티고 있어서
  // 걸린다, 저기에 의지하고 있는 게 없다"를 받고 한 번은 완전히 뺐었음
  // (buildNeckMesh가 고정 반지름 원통이라 "아무 근거 없이 뜬 막대"처럼
  // 보였던 게 진짜 원인 — neckAttachPoint 자체가 문제가 아니라 실측 없는
  // 임의 형태였던 게 문제). 이후 사용자 요청: "목과 잠깐 배제해놓은
  // 안면부위들 3D에 적용해줘" — extractHairMask STEP 1.5(personMask)로
  // 그 사람 실제 목/어깨 실루엣을 재서 buildRealNeckMesh(위, 실측 단면
  // 기반)로 교체 재추가. 이제는 "아무 근거 없이 뜬 막대"가 아니라 그 사람
  // 사진에서 실측한 폭/깊이를 반영한 형태라 다시 붙여도 된다는 판단.
  // buildOutfitPlaceholderMesh 등 나머지 코드는 neckMesh 객체를 직접
  // 참조하지 않고 고정 좌표(y=-1.15)만 쓰므로(코드 전수 확인 완료) 이
  // 교체는 3단계 의상 부착 로직에 영향 없음.
  // ⚠ 정직한 한계: 아직 실기기 재확인 전. personMask 실측이 실패한
  // 경우(bodySegmenter 로드 실패 등) computeNeckCrossSections의 최후
  // 폴백(예전 고정 반지름)으로 자동 전환되므로 최악의 경우에도 예전
  // 수준으로만 돌아갈 뿐 깨지지는 않지만, 실측이 잘 됐을 때와 폴백일 때
  // 시각적 차이가 있는지는 실기기에서 확인 필요.
  const neckMesh = buildRealNeckMesh(skinColor);
  group.add(neckMesh);
  try{ const nb = buildNeckBlendMesh(neckMesh, headMesh); if(nb) group.add(nb); }catch(e){FALLBACK.err('12a:neckBlend',e)}   // (2026-12-25) 목 ↔ 두상 이음

  // 버그 수정(2026-07-14): 귀 메쉬 제거 — "얼굴이랑 뒤통수 사이에 살구색
  // 덩어리가 붙어있다"는 실기기 피드백의 정체가 이거였음. buildEarMeshes는
  // 오늘/어제 작업(실측 두상 단면, 얼굴 랜드마크 메쉬)과 무관하게 훨씬 예전
  // (3D 처음 만들 때)부터 있던 코드로, 실측 귀 형태가 아니라 임의로 뭉갠
  // 작은 구 두 개일 뿐이고 Z좌표도 고정값(0.02, 앞뒤 거의 정중앙)이라
  // 위치도 부정확했음. 실측 기반이 아닌 임의 덩어리라 위치를 고치는 대신
  // 제거하는 쪽으로 결정(사용자 승인).
  // buildEarMeshes(widthFactor, heightFactor, projector, lm, headMat).forEach(ear=>group.add(ear));

  // (2026-07-17 정리) 절차적 이목구비(buildFaceDetailGroup)는 씬에 추가되지
  // 않는 그룹을 만들어 visible만 껐다 켜던 완전한 잔재라 함수째 삭제 —
  // 얼굴은 buildRealFaceMesh(실측 468 랜드마크)/buildFacePhotoDecal(폴백)이 담당.
  return { group, headMesh };
}

function loadImageAsync(src){
  return new Promise((resolve,reject)=>{
    const img = new Image();
    img.onload = ()=>resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

// 실측 촬영 사진(state.shots.front) 자체를 두상 앞면에 얇게 띄운 평면에
// 입혀서 "그 사람 얼굴처럼 보이는" 효과를 낸다. 구면에 직접 UV 투영하는
// 진짜 텍스처 매핑은 왜곡·이음새 위험이 커서 채택하지 않음 — 대신 캔버스
// 상에서 destination-in + radial gradient로 가장자리를 페더 처리해 두상
// 피부색과 하드엣지 없이 섞이게 함. 위치/크기는 makeFaceProjector와 동일한
// 실측 기준점(눈/귀/턱)으로 정렬하므로 촬영 각도·얼굴 크기가 달라도 자동
// 정렬됨. 알려진 한계: 평면이라 옆모습으로 회전하면 거의 안 보임(정면
// 전용 효과) — 나중에 진짜 두상 3D 스캔(.glb)으로 바뀌면 이 로직 자체가
// 통째로 필요 없어짐.
/* ── 진짜 3D 얼굴 메쉬(2026-07-13 착수, 같은 날 재작업) ──
   지적: "얼굴이 중요하지" — 지금까지 buildFacePhotoDecal()은 평면 사진 한
   장을 두상 표면에 살짝 띄운 것(그래서 옆에서 보면 거의 안 보임). 실제로는
   MediaPipe가 468개 랜드마크 전부에 x,y,z(깊이)를 주는데 그중 10여 개
   이름 붙은 점만 뽑아 쓰고 나머지는 버리고 있었음. 여기서부터 실제로
   468개 전부와, MediaPipe 공식 삼각형 연결정보(FACE_MESH_TRI_V, 위쪽에서
   canonical_face_model.obj를 직접 받아 파싱)를 써서 그 사람 실제 얼굴
   입체 형태를 반영한 진짜 3D 메쉬를 만든다.
   UV(텍스처 좌표)는 FACE_MESH_UV(캐노니컬 모델 자체의 uv — 표준 "얼굴 펼침"
   참조 텍스처용, 우리처럼 그 사람 실제 사진을 그대로 씌우는 경우엔 안 맞음)
   대신, 각 랜드마크 "자기 자신의 이미지 좌표"를 그대로 UV로 씀.

   ── 재작업(같은 날, 실기기 확인 후) ──
   1차 버전은 깊이(z)를 "고정 상수(Z_BASE) + 실측 굴곡"으로만 계산했는데,
   실기기에서 얼굴 전체가 두상(타원체)에서 한참 동떨어져 붕 뜬 채로 나옴
   — 미세 보정 문제가 아니라 애초에 "두상이 실제로 어디 있는지"와 무관한
   임의의 상수를 썼던 게 근본 원인("추정하지 말고 두상 좌표값을 직접
   비교해서 위치를 잡아라"는 지적).
   해결: buildHeadMesh가 두상을 만드는 실제 수식 — 단위구를
   (0.78·wf, 1·hf, 0.85·wf)로 스케일한 타원체, y로 0.15 이동 — 을 그대로
   가져와서, 각 랜드마크의 실측 (x,y) 위치에서 "그 타원체 표면이 실제로
   어디 있는지"(surfaceZ)를 역산(귀 배치 buildEarMeshes가 이미 같은
   방식으로 표면 반경을 역산하던 것과 동일한 원리, 다만 여기선 X,Y 둘 다
   고려한 완전한 버전). 그 다음 "얼굴을 두상 위에 별도로 얹는" 대신,
   "경계(귀·이마 언저리)에서는 두상 표면에 정확히 붙고, 중심(코 등)으로
   갈수록 실측 굴곡이 살아나게 이어붙이는" 방식으로 재설계 — 사용자 지시:
   "얼굴메쉬와 헤어입체이미지도 결국 조합할 거니, 지금의 타원형 두상
   한 덩어리처럼 취급되게 하라". 경계 필터링에 이미 쓰던 타원(0=중심,
   1=경계)의 거리 제곱을 그대로 블렌드 가중치로 재사용(경계에서 정확히
   0이 되어 두상 표면값과 매끄럽게 이어짐, 새 파라미터 추가 없음):
     surfaceZ(그 점의 실제 두상 표면 위치) + blendWeight(중심=1~경계=0) × reliefZ(실측 굴곡)
   ※ 그래도 남는 한계: reliefZ 자체의 부호/배율(Z_SIGN/Z_DEPTH_SCALE)은
   MediaPipe 공식 문서 기준으로 정한 것이라 브라우저에서 실제로 렌더링해
   봐야 최종 확인 가능. */
/* 얼굴이 <b>어떻게</b> 붙었는지의 기록 (2026-08-22). 스틸 한 장으로는 입체 메쉬와
   평면 데칼을 못 가른다 — 돌려 봐야 안다. 그래서 숫자로 남긴다.
   진단정보 패널 맨 위에 같이 찍는다(폰엔 콘솔이 없다). */
/* (2026-08-31) 세 칸 추가 — sideYaw/reliefGain/reliefCm.
   "판때기" 진단에 필요한 것은 <b>얼마나 평평한가</b>가 아니라 <b>왜 평평한가</b>였다.
   zRange만 보면 원인이 ① 측면 실측이 굴곡을 덮어썼다 ② 굴곡 자체가 작다 중
   어느 쪽인지 못 가른다 — 그래서 그 둘을 각각 숫자로 남긴다. */
/* ── 얼굴 경계 타원 — <b>단일 출처</b> (2026-09-14 3차) ──────────────────────
   원래 이 계산은 buildRealFaceMesh <b>안에만</b> 있었다. 그런데 두피면도 같은
   자를 봐야 한다 — "얼굴 사진이 불투명하게 덮고 있는 자리"를 알아야 그 위에
   안 그릴 수 있기 때문이다(아래 SCALP_SKIN.keepOffFace 배너).
   두 곳이 각자 같은 식을 적으면 한쪽만 고쳐지는 것이 이 저장소의 단골 실패라,
   식은 여기 한 번만 둔다. 돌려주는 값은 <b>정규 이미지 좌표</b>(0~1)다.
   ⚠ 산술은 옮기기 전과 한 글자도 다르지 않다. */
const FACE_BOUND_FIT = {
  on: true,
  keepT:   1.22,  // 이 t까지 삼각형을 살린다(1.0=예전). 눈썹(t≈1.0)에 여유를 준다
  fadeIn:  1.06,  // 여기까지는 <b>완전 불투명</b> — 눈썹이 절대 흐려지지 않게 1.0보다 크게
  fadeOut: 1.22,  // 여기서 알파 0 — keepT와 같게 두면 살린 삼각형이 정확히 다 사라진다
  /* (2026-12-14) 이마를 올린다 — MediaPipe 이마 꼭대기(10번)가 이 t에 오도록 위끝을 올림(fadeIn~fadeOut 안이면
     이마 끝도 뺨처럼 흐려지며 두피면에 이어짐). 사용자: "이마는 좀 더 올라가야 될거 같아 … 뺨처럼 끝처리가
     두상타원과 잘 이어지게". 올리기만 하고 내리지는 않음. null = 예전(눈썹 위 ×0.90) */
  foreheadT: 1.15,
};
function faceBoundEllipseNorm(lm){
  if(!lm) return null;
  const eyeCX = ((lm.features && lm.features.leftEye
                   ? (lm.features.leftEye.minX + lm.features.leftEye.maxX)/2 : 0.5)
               + (lm.features && lm.features.rightEye
                   ? (lm.features.rightEye.minX + lm.features.rightEye.maxX)/2 : 0.5)) / 2;
  const cx = lm.features ? eyeCX : 0.5;
  let topY = (lm.browTopY != null ? lm.browTopY : 0.28) * 0.90;
  const botY = (lm.chinY    != null ? lm.chinY    : 0.60) * 1.10;
  /* 이마 올리기(FACE_BOUND_FIT.foreheadT) — 점 10이 t=T가 되는 위끝: cy−y10 = T·1.08·h, h=(bot−top)/2
     → h = (bot−y10)/(1+1.08T) · top = bot − 2h. 위로만(작은 y로만) 옮긴다. */
  const T = FACE_BOUND_FIT && FACE_BOUND_FIT.foreheadT;
  const p10 = lm.rawLandmarks && lm.rawLandmarks.length >= 468 && lm.rawLandmarks[10];
  if(T && p10 && isFinite(p10.y) && p10.y < topY){
    const h = (botY - p10.y) / (1 + 1.08*T);
    const top2 = botY - 2*h;
    if(isFinite(top2) && top2 < topY && top2 > 0) topY = top2;
  }
  return {
    cx,
    cy: (topY + botY) / 2,
    ry: Math.max(0.05, (botY - topY) / 2 * 1.08),
    rx: Math.max(0.05, Math.abs((lm.rEarX != null ? lm.rEarX : 0.78)
                              - (lm.lEarX != null ? lm.lEarX : 0.22)) * 0.56 * 1.08),
  };
}

/* 얼굴 z 보정 스위치. 최상위에 둔다 — 안쪽 함수들이 클로저로 보고, 검사도 본다. */
/* ══════════════════════════════════════════════════════════════════
   [얼굴 돌려 맞추기] (2026-12-02) 옆 사진 한 장으로 각도 확인 — <b>지금은 기록만</b>(동작 안 바꿈)
   ─────────────────────────────────────────────────────────────────
   사용자: "각도가 확실한지는 어떻게 알아?" · "각도투표는 반대편 얼굴이 안 보일 경우를 대비해서 만든 거야"
   생각: 눈·코·입 사이 간격·폭·높이는 정면 사진이 이미 정함. 옆 사진이 새로 주는 건 깊이(z)뿐.
     → 정면 얼굴(MediaPipe 468점 x·y·z)을 yaw·pitch만 바꿔 가며 돌려서, 옆 사진의 <b>보이는 쪽</b> 점
       (가운데선 + 가까운 쪽 눈·눈썹·입꼬리)에 2D 닮음변환(배율·회전·이동)으로 맞춤. 어긋남이 가장 작은 yaw가 답.
     · 반대편 얼굴은 안 씀(가까운 쪽은 옆 사진에서 코끝↔눈꼬리 거리가 먼 쪽)
     · 어긋남은 눈→턱 길이로 나눈 %(사진 크기와 무관)
     · 굴곡 날카로움 = 최적 ±10°에서 어긋남이 얼마나 커지나 — 작으면(평평) 이 사진으로는 각도를 못 가림(85~90° 근처)
   한계: 정면 MediaPipe z가 틀리면 그 오차가 각도에 섞임 · 부호 관례는 앱(getViewYawDeg)에 맞춰 찍음
   끄기 FACE_YAW_FIT.on=false · 다시 찍기 FACE_YAW_FIT.run(true)
   (2026-12-03) + 닮음 윤곽(배율·롤·이동·각도 다 풂) · 비교 표 VIEW_FIT_COMPARE() · 끄기 FACE_YAW_FIT.sim=false
   ══════════════════════════════════════════════════════════════════ */
var FACE_YAW_FIT = (typeof window !== 'undefined' && window.FACE_YAW_FIT) || { on: true, last: {}, _sig: '' };
(function(){
  const MID = [10, 151, 9, 8, 168, 6, 197, 195, 5, 4, 1, 2, 0, 13, 14, 17, 18, 200, 199, 175, 152];
  const SIDE_R = [33, 133, 159, 145, 70, 105, 107, 61, 40, 91, 129, 49];     // 사진 속 왼쪽(손님 오른쪽)
  const SIDE_L = [263, 362, 386, 374, 300, 334, 336, 291, 270, 321, 358, 279]; // 사진 속 오른쪽(손님 왼쪽)
  function pts(lm){ const W = lm.imgW || 1, H = lm.imgH || 1; return lm.rawLandmarks.map(p=>p ? [p.x*W, p.y*H, p.z*W] : null); }
  /* 2D 닮음변환 최소제곱 잔차(RMS) — A를 B에 맞춤 */
  function simRes(A, B){
    const n = A.length; let ax=0, ay=0, bx=0, by=0;
    for(let i=0;i<n;i++){ ax+=A[i][0]; ay+=A[i][1]; bx+=B[i][0]; by+=B[i][1]; }
    ax/=n; ay/=n; bx/=n; by/=n;
    let sxx=0, sxy=0, saa=0;
    for(let i=0;i<n;i++){ const u=A[i][0]-ax, v=A[i][1]-ay, p=B[i][0]-bx, q=B[i][1]-by; sxx += u*p + v*q; sxy += u*q - v*p; saa += u*u + v*v; }
    const a = sxx/saa, b = sxy/saa; let e = 0;
    for(let i=0;i<n;i++){ const u=A[i][0]-ax, v=A[i][1]-ay, X = a*u - b*v + bx, Y = b*u + a*v + by; e += (X-B[i][0])**2 + (Y-B[i][1])**2; }
    return Math.sqrt(e/n);
  }
  function fitView(F, S, idx, scaleS){
    const A0 = idx.map(i=>F[i]), B = idx.map(i=>[S[i][0], S[i][1]]);
    let cx=0, cy=0, cz=0; A0.forEach(p=>{ cx+=p[0]; cy+=p[1]; cz+=p[2]; }); cx/=A0.length; cy/=A0.length; cz/=A0.length;
    const C = A0.map(p=>[p[0]-cx, p[1]-cy, p[2]-cz]);
    const curve = [];
    let best = { e: Infinity, yaw: 0, pitch: 0 };
    for(let yw=-100; yw<=100; yw+=1){
      const ty = yw*Math.PI/180, c = Math.cos(ty), s = Math.sin(ty);
      let eY = Infinity;
      for(let pt=-20; pt<=20; pt+=4){
        const tp = pt*Math.PI/180, cp = Math.cos(tp), sp = Math.sin(tp);
        const A = C.map(p=>{ const x = c*p[0] + s*p[2], z = -s*p[0] + c*p[2]; return [x, cp*p[1] - sp*z]; });
        const e = simRes(A, B);
        if(e < eY) eY = e;
        if(e < best.e) best = { e, yaw: yw, pitch: pt };
      }
      curve.push(eY);
    }
    const at = d=>{ const k = Math.round(Math.max(-100, Math.min(100, d))) + 100; return curve[k] / scaleS; };
    return { yaw: best.yaw, pitch: best.pitch, res: best.e/scaleS, at, sharp: (Math.min(at(best.yaw-10), at(best.yaw+10)) - best.e/scaleS) };
  }
  /* ── (2026-12-02b) 윤곽으로 맞추기 — 옆 사진 <b>MediaPipe 점이 아니라 사람 윤곽(픽셀)</b>에 ──────────
     옆 사진 MediaPipe 점은 각도가 크면 자기 표준 얼굴을 ~30°로 끼워 맞춘 추측이라 PnP와 같은 답이 나옴(위 결과 29°/−33°).
     여기선 정면 468점을 돌린 얼굴의 <b>앞쪽 옆선</b>(미간→코끝→입→턱, 줄마다 가장 앞으로 나온 점)을
     옆 사진 사람 윤곽의 앞쪽 경계(얼굴 안에서 바깥으로 훑어 배경을 만나는 곳)에 맞춤.
     · 옆 사진 점은 세로 자리 잡기(미간·턱 높이)와 얼굴 앞쪽 방향(코가 눈보다 어느 쪽)에만 씀
     · 이마는 앞머리에 잘 가려 미간 아래만 · 머리카락을 먼저 만난 줄은 뺌
     · 가로 위치는 모르므로 줄별 차의 중앙값으로 빼고 <b>모양</b>(코가 입·턱보다 얼마나 나왔나)만 비교
     · 코 높이(정면 z 배율)는 각도와 섞임(가짜 실험: 같이 풀면 9~13° 틀림 · 1배 고정이면 60→60 · 40→44 · 75→78) → 기본 1배 고정 · 같이 풀기 FACE_YAW_FIT.zks=[0.7,1,1.4] */
  function outlineFit(F, S, ls, mi, a){
    if(!mi || !mi.maskW || !mi.personMask) return { why: '사람 윤곽 없음' };
    const w = mi.maskW, h = mi.maskH, kx = w / (ls.imgW || w), ky = h / (ls.imgH || h);
    const at = (x, y)=>{ if(!(x >= 0 && y >= 0 && x < w && y < h)) return -1; const k = (y|0)*w + (x|0);
      if(mi.reasonMask && mi.reasonMask[k] === 1) return 2; return mi.personMask[k] ? 1 : 0; };
    const P = i=>[S[i][0]*kx, S[i][1]*ky];
    const eyeMid = [(P(33)[0] + P(263)[0])/2, (P(33)[1] + P(263)[1])/2], nose = P(1);
    const dir = nose[0] >= eyeMid[0] ? 1 : -1;                 // 얼굴 앞쪽 = 코가 눈보다 나온 쪽
    const yT = P(168)[1], yB = P(152)[1], L = yB - yT;
    if(!(L > 10)) return { why: '미간→턱이 너무 짧음' };
    const NR = 24, rows = [];
    let hairRows = 0;
    for(let r=0; r<NR; r++){
      const t = (r + 0.5) / NR, y = yT + t*L;
      let x = eyeMid[0], edge = null;
      if(at(x, y) !== 1) x = nose[0] - dir*2;                 // 눈 가운데가 머리면 코 안쪽에서
      for(let n=0; n < w*0.25; n++){
        const c = at(x + dir*n, y);
        if(c === 1) continue;
        if(c === 0) edge = x + dir*(n - 0.5);
        else if(c === 2) hairRows++;
        break;
      }
      if(edge != null) rows.push({ t, e: edge * dir });       // dir 곱해 "앞으로 클수록 큼"
    }
    if(rows.length < 8) return { why: '쓸 줄 ' + rows.length + '개(머리카락 ' + hairRows + ')' };
    // 정면 얼굴 가운데 맞춤
    let cx=0, cy=0, cz=0; F.forEach(p=>{ if(p){ cx+=p[0]; cy+=p[1]; cz+=p[2]; } }); cx/=F.length; cy/=F.length; cz/=F.length;
    const C = F.map(p=>p ? [p[0]-cx, p[1]-cy, p[2]-cz] : null);
    const curve = new Array(201).fill(Infinity);
    let best = { e: Infinity, yaw: 0, pitch: 0, zk: 1 };
    const prof = new Float32Array(NR), cnt = new Uint8Array(NR);
    for(const zk of (FACE_YAW_FIT.zks || [1])) for(let yw=-100; yw<=100; yw+=1){
      const ty = yw*Math.PI/180, c = Math.cos(ty), s = Math.sin(ty);
      for(let pt=-12; pt<=12; pt+=4){
        const tp = pt*Math.PI/180, cp = Math.cos(tp), sp = Math.sin(tp);
        const proj = i=>{ const p = C[i]; const z0 = p[2]*zk, x = c*p[0] + s*z0, z = -s*p[0] + c*z0; return [x, cp*p[1] - sp*z]; };
        const pT = proj(168), pB = proj(152), Lm = pB[1] - pT[1];
        if(!(Lm > 1e-6)) continue;
        const sc = L / Lm;
        prof.fill(-Infinity); cnt.fill(0);
        for(let i=0; i<C.length; i++){ if(!C[i]) continue; const q = proj(i), t = (q[1] - pT[1]) / Lm;
          const r = Math.floor(t*NR); if(r < 0 || r >= NR) continue;
          const xx = q[0]*sc*dir;                               // 사진 쪽 방향 맞춤(앞으로 클수록 큼) — 부호는 아래서 양쪽 다 봄
          if(xx > prof[r]){ prof[r] = xx; cnt[r] = 1; } }
        for(const sg of [1, -1]){                                // 돌리는 방향 관례 모름 → 양쪽
          const d = [];
          if(sg === -1){ prof.fill(-Infinity); for(let i=0; i<C.length; i++){ if(!C[i]) continue; const q = proj(i), t = (q[1] - pT[1]) / Lm;
            const r = Math.floor(t*NR); if(r < 0 || r >= NR) continue; const xx = -q[0]*sc*dir; if(xx > prof[r]) prof[r] = xx; } }
          rows.forEach(o=>{ const r = Math.min(NR-1, Math.floor(o.t*NR)); if(isFinite(prof[r])) d.push(o.e - prof[r]); });
          if(d.length < 8) continue;
          const sd = d.slice().sort((p,q)=>p-q), med = sd[sd.length>>1];
          let e = 0; d.forEach(v=>{ e += (v - med)**2; }); e = Math.sqrt(e/d.length) / L;
          const key = sg * yw;
          if(e < curve[key+100]) curve[key+100] = e;
          if(e < best.e) best = { e, yaw: key, pitch: pt, zk };
        }
      }
    }
    if(!isFinite(best.e)) return { why: '맞출 수 없음' };
    const atY = d=>curve[Math.round(Math.max(-100, Math.min(100, d))) + 100];
    const sharp = Math.min(atY(best.yaw-10), atY(best.yaw+10)) - best.e;
    return { yaw: best.yaw, pitch: best.pitch, zk: best.zk, res: best.e, at: atY, sharp, rows: rows.length, hairRows };
  }
  /* ── (2026-12-03) 닮음 윤곽 맞춤 — 미간→턱 길이로 크기를 고정하지 않고 <b>배율·롤·가로·세로·yaw·pitch</b>를 다 풀어 맞춤 ──────
     사용자: "단순히 미간에서 턱으로 이어지는 라인을 맞추기만 하는게 아니라, 사진을 확대 축소 회전하는 과정을 다 써서 일치시킨 다음에 각도를 재봐야"
     위 outlineFit 은 옆 사진 MediaPipe 미간·턱 점으로 크기·세로 자리를 정함 → 옆 사진이 크게 돌면 그 점이 표준 얼굴 추측(~30°)이라 크기부터 틀림
     여기선 옆 사진 점은 <b>처음 자리</b>(배율 1·세로 0)로만 쓰고, 배율 ×0.8~1.2 · 롤 ±12° · 세로 ±20%(미간→턱) 를 같이 찾음 · 가로는 줄별 차의 중앙값
     맞추는 선 = 정면 468점을 돌린 얼굴의 앞쪽 옆선(이마 조금 위 ~ 턱, 30칸) ↔ 사람 윤곽 앞쪽 경계(머리카락에 막힌 줄은 뺌)
     기록만 · 끄기 FACE_YAW_FIT.sim=false */
  if(FACE_YAW_FIT.sim == null) FACE_YAW_FIT.sim = true;
  function simOutlineFit(F, S, ls, mi){
    if(!mi || !mi.maskW || !mi.personMask) return { why: '사람 윤곽 없음' };
    const w = mi.maskW, h = mi.maskH, kx = w / (ls.imgW || w), ky = h / (ls.imgH || h);
    const at = (x, y)=>{ if(!(x >= 0 && y >= 0 && x < w && y < h)) return -1; const k = (y|0)*w + (x|0);
      if(mi.reasonMask && mi.reasonMask[k] === 1) return 2; return mi.personMask[k] ? 1 : 0; };
    const P = i=>[S[i][0]*kx, S[i][1]*ky];
    const eyeMid = [(P(33)[0] + P(263)[0])/2, (P(33)[1] + P(263)[1])/2], nose = P(1);
    const dir = nose[0] >= eyeMid[0] ? 1 : -1;
    const yT = P(168)[1], yB = P(152)[1], L = yB - yT;
    if(!(L > 10)) return { why: '미간→턱이 너무 짧음' };
    // 사진 쪽: 줄마다 얼굴 앞쪽 경계(가로 px) — NaN = 못 씀(머리카락·사진 밖·사람 아님)
    const y0 = Math.max(0, Math.floor(yT - 0.45*L)), y1 = Math.min(h - 1, Math.ceil(yB + 0.25*L));
    const edge = new Float32Array(y1 - y0 + 1).fill(NaN);
    let nEdge = 0, nHair = 0;
    for(let y=y0; y<=y1; y++){
      let x = eyeMid[0]; if(at(x, y) !== 1) x = nose[0] - dir*2; if(at(x, y) !== 1) continue;
      for(let n=0; n < w*0.3; n++){
        const c = at(x + dir*n, y);
        if(c === 1) continue;
        if(c === 0){ edge[y - y0] = (x + dir*(n - 0.5)) * dir; nEdge++; }
        else if(c === 2) nHair++;
        break;
      }
    }
    if(nEdge < 0.3*(y1 - y0)) return { why: '앞쪽 경계 줄 ' + nEdge + '개(머리카락 ' + nHair + ')' };
    const edgeAt = Y=>{ const r = Math.round(Y) - y0; return r >= 0 && r < edge.length ? edge[r] : NaN; };
    let cx=0, cy=0, cz=0, nF=0; F.forEach(p=>{ if(p){ cx+=p[0]; cy+=p[1]; cz+=p[2]; nF++; } }); cx/=nF; cy/=nF; cz/=nF;
    const C = F.map(p=>p ? [p[0]-cx, p[1]-cy, p[2]-cz] : null);
    const NB = 30, T0 = -0.35, T1 = 1.0;
    const bu = new Float32Array(NB), bv = new Float32Array(NB), bOk = new Uint8Array(NB);
    const d = new Float32Array(NB);
    function prof(yw, pt, sg){            // 돌린 얼굴 앞쪽 옆선 → (앞으로 u, 아래로 v) 미간 기준 · 미간→턱 = 1
      const ty = yw*Math.PI/180, c = Math.cos(ty), s = Math.sin(ty), tp = pt*Math.PI/180, cp = Math.cos(tp), sp = Math.sin(tp);
      const pr = p=>{ const x = c*p[0] + s*p[2], z = -s*p[0] + c*p[2]; return [x, cp*p[1] - sp*z]; };
      const pT = pr(C[168]), pB = pr(C[152]), Lm = pB[1] - pT[1];
      if(!(Lm > 1e-6)) return false;
      bOk.fill(0); bu.fill(-Infinity);
      for(let i=0; i<C.length; i++){ if(!C[i]) continue; const q = pr(C[i]), t = (q[1] - pT[1]) / Lm;
        const b = Math.floor((t - T0) / (T1 - T0) * NB); if(b < 0 || b >= NB) continue;
        const u = sg * (q[0] - pT[0]) / Lm;
        if(u > bu[b]){ bu[b] = u; bv[b] = t; bOk[b] = 1; } }
      return true;
    }
    /* 한 자세(배율 k·롤 r·세로 tyv)의 어긋남 — <b>모델 크기(L·k)로 나눔</b>: px로 재면 작게 줄일수록 어긋남도 작아져 배율이 늘 하한으로 붙음 */
    function evalPose(k, r, tyv){
      const cr = Math.cos(r), sr = Math.sin(r), S2 = L*k;
      let n = 0, tot = 0;
      for(let b=0; b<NB; b++){ if(!bOk[b]) continue; tot++;
        const u = bu[b]*S2, v = bv[b]*S2;                 // u = 앞(+dir 쪽), v = 아래
        const X = (u*dir)*cr - v*sr, Y = (u*dir)*sr + v*cr + yT + tyv;
        const E = edgeAt(Y); if(!isFinite(E)) continue;
        d[n++] = E - X*dir; }
      if(n < 10 || n < 0.5*tot) return null;
      const sd = Array.prototype.slice.call(d, 0, n).sort((p,q)=>p-q), med = sd[n>>1];
      let e = 0; for(let i=0; i<n; i++) e += (d[i] - med)**2;
      return { e: Math.sqrt(e/n) / S2 + 0.03*(1 - n/tot), k, roll: r*180/Math.PI, ty: tyv/L, tx: med*dir/L, n, tot };
    }
    function fitPose(fine){               // 거친 격자 → 그 둘레 촘촘히
      let best = null;
      const take = o=>{ if(o && (!best || o.e < best.e)) best = o; };
      for(let k=0.8; k<=1.2001; k+=0.1) for(let r=-12; r<=12; r+=4) for(let t=-0.2; t<=0.2001; t+=0.05) take(evalPose(k, r*Math.PI/180, t*L));
      if(best && fine){ const b0 = best;
        for(let k=b0.k-0.075; k<=b0.k+0.0751; k+=0.025) for(let r=b0.roll-3; r<=b0.roll+3.01; r+=1.5) for(let t=b0.ty-0.05; t<=b0.ty+0.0501; t+=0.025)
          if(k >= 0.75 && k <= 1.25) take(evalPose(k, r*Math.PI/180, t*L)); }
      return best || { e: Infinity };
    }
    const curve = new Array(96).fill(Infinity);
    let best = { e: Infinity };
    const tryYaw = (m, fine, pts)=>{ for(const sg of [1, -1]) for(const pt of pts){
        if(!prof(m, pt, sg)) continue;
        const r = fitPose(fine); if(r.e < curve[m]) curve[m] = r.e;
        if(r.e < best.e) best = Object.assign(r, { yaw: m, pitch: pt, sg }); } };
    for(let m=0; m<=93; m+=3) tryYaw(m, false, [-10, 0, 10]);
    const m0 = best.yaw, p0 = best.pitch;
    for(let m=Math.max(0, m0-4); m<=Math.min(95, m0+4); m++) tryYaw(m, true, [p0-5, p0, p0+5]);
    if(!isFinite(best.e)) return { why: '맞출 수 없음' };
    for(let m=1; m<96; m++) if(!isFinite(curve[m]) && isFinite(curve[m-1])) curve[m] = curve[m-1];
    for(let m=94; m>=0; m--) if(!isFinite(curve[m]) && isFinite(curve[m+1])) curve[m] = curve[m+1];
    const atM = v=>curve[Math.max(0, Math.min(95, Math.round(Math.abs(v))))];
    const sharp = Math.min(atM(best.yaw-10), atM(best.yaw+10)) - best.e;
    return { yaw: best.yaw, pitch: best.pitch, k: best.k, roll: best.roll, tx: best.tx, ty: best.ty, res: best.e, at: atM, curve,
             sharp, used: best.n, bins: best.tot, rows: nEdge, hairRows: nHair };
  }
  FACE_YAW_FIT.run = function(force){
    if(!FACE_YAW_FIT.on) return null;
    const L = state.landmarks || {}, lf = L.front;
    if(!lf || !lf.rawLandmarks || lf.rawLandmarks.length < 468) return null;
    const sig = ['left','right'].map(a=>L[a] && L[a].rawLandmarks ? a + (L[a].rawLandmarks[1].x).toFixed(4) : '-').join('|') + lf.rawLandmarks[1].x.toFixed(4)
      + ['left','right'].map(a=>{ try{ return '|' + getViewYawDeg(a).toFixed(0); }catch(e){ return '|-'; } }).join('');   // (2026-12-25) 판정에 쓰는 각도도 열쇠에 — 빠져 있어 각도가 바로잡힌 뒤에도 옛 판정을 썼음
    if(!force && sig === FACE_YAW_FIT._sig) return FACE_YAW_FIT.last;
    FACE_YAW_FIT._sig = sig; FACE_YAW_FIT.last = {};
    const F = pts(lf), rows = [];
    ['left','right'].forEach(a=>{
      const ls = L[a]; if(!ls || !ls.rawLandmarks || ls.rawLandmarks.length < 468 || ls._silhouette) return;
      const S = pts(ls);
      const dd = (i,j)=>Math.hypot(S[i][0]-S[j][0], S[i][1]-S[j][1]);
      const nearR = dd(1,33) > dd(1,263);                      // 코끝에서 먼 쪽 눈꼬리 = 카메라 쪽 얼굴
      const idx = MID.concat(nearR ? SIDE_R : SIDE_L).filter(i=>F[i] && S[i]);
      const scaleS = Math.max(1, Math.hypot(S[168][0]-S[152][0], S[168][1]-S[152][1]));   // 미간→턱
      const r = fitView(F, S, idx, scaleS);
      let fused = null, pnp = null; try{ fused = getViewYawDeg(a); }catch(e){FALLBACK.err('12a:2178',e)} if(typeof ls.poseYawDeg === 'number') pnp = ls.poseYawDeg;
      /* 부호: 앱 관례로 — 투표·PnP 부호와 반대로 나오면 뒤집어 읽음(돌리는 방향 관례 차이) */
      const ref = (fused != null && fused !== 0) ? fused : pnp;
      const flip = ref != null && Math.sign(ref) !== Math.sign(r.yaw) && r.yaw !== 0;
      const yawApp = flip ? -r.yaw : r.yaw, conv = d=> d == null ? null : (flip ? -d : d);
      const pc = v=> v == null ? '-' : (v*100).toFixed(1) + '%';
      FACE_YAW_FIT.last[a] = { yaw: yawApp, pitch: r.pitch, res: r.res, sharp: r.sharp, nPts: idx.length, near: nearR ? 'R' : 'L',
                               resAtFused: fused != null ? r.at(conv(fused)) : null, resAtPnp: pnp != null ? r.at(conv(pnp)) : null, fused, pnp };
      rows.push('  ' + a + ': 돌려 맞춘 yaw <b>' + yawApp + '°</b>(위아래 ' + r.pitch + '°) · 어긋남 ' + pc(r.res)
        + ' | 투표 ' + (fused != null ? fused.toFixed(1) + '°에서 ' + pc(fused != null ? r.at(conv(fused)) : null) : '-')
        + ' · PnP ' + (pnp != null ? pnp.toFixed(1) + '°에서 ' + pc(r.at(conv(pnp))) : '-')
        + ' | 날카로움 +' + pc(r.sharp) + (r.sharp < 0.005 ? ' ⚠ 평평 — 이 사진으로는 각도를 못 가림' : '')
        + ' · 점 ' + idx.length + '(가운데선 + ' + (nearR ? '사진 왼쪽' : '사진 오른쪽') + ' 얼굴)' + (flip ? ' · 부호 뒤집어 읽음' : ''));
      /* 윤곽으로 맞추기 */
      try{
        const O = outlineFit(F, S, ls, state.hairMasks && state.hairMasks[a], a);
        FACE_YAW_FIT.last[a].outline = O;
        if(O.why) rows.push('    윤곽: 못 함 — ' + O.why);
        else {
          /* 부호: 윤곽은 돌리는 방향을 양쪽 다 봤으므로 투표·PnP 부호 쪽으로 읽음(|각|이 답) */
          const sgn = ref != null ? Math.sign(ref) || 1 : Math.sign(O.yaw) || 1, Y = Math.abs(O.yaw) * sgn;
          const atA = d=> d == null ? null : Math.min(O.at(Math.abs(d)), O.at(-Math.abs(d)));
          O.yawApp = Y; O.resAtFused = atA(fused); O.resAtPnp = atA(pnp);
          rows.push('    <b>윤곽</b>(사람 윤곽 · MediaPipe 옆 점 안 씀): yaw <b>' + Y + '°</b>(위아래 ' + O.pitch + '° · 코 높이 ×' + O.zk + ') · 어긋남 ' + pc(O.res)
            + ' | 투표에서 ' + pc(O.resAtFused) + ' · PnP에서 ' + pc(O.resAtPnp)
            + ' | 날카로움 +' + pc(O.sharp) + (O.sharp < 0.005 ? ' ⚠ 평평' : '')
            + ' · 쓴 줄 ' + O.rows + '/24' + (O.hairRows ? '(머리카락에 막힌 줄 ' + O.hairRows + ')' : ''));
        }
      }catch(eO){ rows.push('    윤곽: 실패 ' + (eO && eO.message)); }
      /* (2026-12-03) 닮음 윤곽 — 배율·롤·이동까지 풀고 각도 */
      if(FACE_YAW_FIT.sim) try{
        const Q = simOutlineFit(F, S, ls, state.hairMasks && state.hairMasks[a]);
        FACE_YAW_FIT.last[a].sim = Q;
        if(Q.why) rows.push('    닮음 윤곽: 못 함 — ' + Q.why);
        else {
          const sgn = ref != null ? Math.sign(ref) || 1 : 1, Y = Q.yaw * sgn;
          Q.yawApp = Y; Q.resAtFused = fused != null ? Q.at(fused) : null; Q.resAtPnp = pnp != null ? Q.at(pnp) : null;
          // 점 맞춤(위 r)과 합친 판정 — 각자 최솟값으로 나눠 더함(|각| 기준)
          let jm = 0, je = Infinity;
          const pAt = m=>Math.min(r.at(m), r.at(-m)), pMin = Math.max(1e-6, r.res), qMin = Math.max(1e-6, Q.res);
          for(let m=0; m<=95; m++){ const e = pAt(m)/pMin + Q.at(m)/qMin; if(e < je){ je = e; jm = m; } }
          Q.joint = jm * sgn;
          rows.push('    <b>닮음 윤곽</b>(배율·롤·이동·각도 다 풂): yaw <b>' + Y + '°</b>(위아래 ' + Q.pitch + '°) · 배율 ×' + Q.k.toFixed(2)
            + ' · 롤 ' + (Q.roll >= 0 ? '+' : '') + Q.roll.toFixed(0) + '° · 세로 ' + (Q.ty*100).toFixed(0) + '% · 가로 ' + (Q.tx*100).toFixed(0) + '%(미간→턱 대비)'
            + ' · 어긋남 ' + pc(Q.res) + ' | 투표에서 ' + pc(Q.resAtFused) + ' · PnP에서 ' + pc(Q.resAtPnp)
            + ' | 날카로움 +' + pc(Q.sharp) + (Q.sharp < 0.005 ? ' ⚠ 평평' : '') + ' · 쓴 칸 ' + Q.used + '/' + Q.bins
            + (Q.hairRows ? ' · 머리카락에 막힌 줄 ' + Q.hairRows : '')
            + '\n      점+닮음윤곽 합친 yaw <b>' + Q.joint + '°</b>'
            + ' · 각도별 어긋남 ' + [15,30,45,60,75,90].map(m=>m + '°:' + pc(Q.at(m))).join(' '));
        }
      }catch(eQ){ rows.push('    닮음 윤곽: 실패 ' + (eQ && eQ.message)); }
    });
    if(rows.length) console.log('[얼굴 돌려 맞추기] 정면 얼굴을 돌려 옆 사진의 보이는 점에 맞춤 — <b>기록만</b>(동작 안 바꿈 · 끄기 FACE_YAW_FIT.on=false)\n' + rows.join('\n')
      + '\n  읽는 법 — 어긋남은 미간→턱 길이 대비. 투표 각도에서의 어긋남이 최적보다 많이 크면 투표가 틀렸을 가능성. 날카로움이 작으면 각도를 못 가림.');
    try{ if(rows.length) VIEW_FIT_COMPARE(); }catch(eC){FALLBACK.err('12a:2232',eC)}
    return FACE_YAW_FIT.last;
  };
  if(typeof window !== 'undefined') window.FACE_YAW_FIT = FACE_YAW_FIT;
})();

/* [옆 사진 맞춤 비교] (2026-12-03) 각도·크기를 재는 방법들을 한 표로 — 얼굴 기준과 헐 기준을 따로 · 기록만
   콘솔: VIEW_FIT_COMPARE() (헐 맞춤 뒤 자동으로 한 번 찍음) */
function VIEW_FIT_COMPARE(){
  const L = (typeof FACE_YAW_FIT !== 'undefined' && FACE_YAW_FIT.last) || {};
  const Hs = (typeof HULL_ALIGN !== 'undefined' && HULL_ALIGN.last && HULL_ALIGN.last.sim) || null;
  const f = v=> v == null || !isFinite(v) ? '   -  ' : ((v > 0 ? '+' : '') + Math.round(v) + '°').padStart(6);
  const out = ['[옆 사진 맞춤 비교] 얼굴 기준 각도 vs 헐 기준 배율·롤 (기록만 — 지금 쓰는 각도는 「적용」 = 축(뚜렷할 때) 아니면 PnP)',
    '  사진   적용   PnP  점맞춤  윤곽  닮음윤곽(배율·롤)      점+닮음 | 헐 회전 맞춤: 피치·롤·배율·겹침↑'];
  ['left', 'right', 'back'].forEach(a=>{
    const r = L[a] || {}, O = r.outline || {}, Q = r.sim || {}, h = Hs && Hs.by && Hs.by[a];
    let fused = r.fused; if(fused == null && a !== 'back'){ try{ fused = getViewYawDeg(a); }catch(e){FALLBACK.err('12a:2248',e)} }
    const qs = Q.yawApp != null ? f(Q.yawApp) + ' ×' + Q.k.toFixed(2) + ' ' + (Q.roll >= 0 ? '+' : '') + Q.roll.toFixed(0) + '°' : '      -      ';
    out.push('  ' + a.padEnd(5) + f(fused) + f(r.pnp) + f(r.yaw) + f(O.yawApp) + '  ' + qs.padEnd(20) + f(Q.joint)
      + ' | ' + (h ? '피치 ' + (h.pitch > 0 ? '+' : '') + (h.pitch||0).toFixed(1) + '° 롤 ' + (h.roll > 0 ? '+' : '') + h.roll.toFixed(1) + '° ×' + h.k.toFixed(2) + ' +' + (h.gain*100).toFixed(1) + '%p' + (h.sure ? ' 믿을 만' : '') : '- (HULL_ALIGN.check())'));
  });
  out.push('  읽는 법 — 점맞춤 = 옆 사진 MediaPipe 점(옆이 크면 표준 얼굴 추측이라 ~30°로 끌림) · 윤곽 = 미간→턱 자 고정 · 닮음윤곽 = 배율·롤·이동까지 풂(35° 아래는 앞 경계가 뺨이라 약함)'
    + ' · 헐 배율이 ×0.9/×1.1 끝이면 얼굴 자와 머리 실루엣이 어긋남');
  console.log(out.join('\n'));
  return out;
}
if(typeof window !== 'undefined') window.VIEW_FIT_COMPARE = VIEW_FIT_COMPARE;

const FACE_Z_FIX = { matchBaseline: true, trustWeighted: true };
/* (2026-10-27) 360 옆얼굴 윤곽으로 정중선 깊이 — buildRealFaceMeshBase의 prof360Map 주석 참고.
   sigmaCm: 정중선 보정을 좌우로 퍼뜨리는 폭 · minScore: 옆모습 점수(13b profileOf) 하한 · pairFrac: 두 번째 사진도 쓸 점수 비 */
var FACE_PROFILE360 = (typeof window !== 'undefined' && window.FACE_PROFILE360) || { on: true, sigmaCm: 1.8, minScore: 0.03, pairFrac: 0.7 };
/* ── 옆 사진으로 얼굴 깊이 재기 (2026-12-25) ─────────────────────────────────
   사용자: "각도에 맞게 점을 쓰지 않았으니 … 실제 얼굴과는 차이가 날 수 있어" · "케이스 바이 케이스로 넣지 말고, 규칙으로"
   ① 정면 얼굴의 옆선을 사진 윤곽에 <b>통째로</b>(배율·기울기·위아래·앞뒤만) 맞추고, 그래도 남는 차이만 깊이로 봄(fitSideOutline).
      일부 점이 크게 달라도 안 끌리는 비용(log)이라 코·턱을 따로 빼거나 하지 않음. 360 사진·기본 좌우 사진 같은 식.
   ② 사진 한 장은 한 방법으로만 — 그 각도에서 이마·코·입·턱 선이 얼굴의 맨 앞(윤곽)이면 윤곽, 아니면 얼굴 점(기존 경로).
   잰 값(GNM 머리 60개 · 기울기 ±7° · 배율·높이 오차 · 1/3은 이마 가림): 코 0.129→0.060cm · 턱 0.230→0.109cm.
   끄기 FACE_OUTLINE.on=false(기본 좌우 사진은 예전처럼 점만) */
var FACE_OUTLINE = (typeof window !== 'undefined' && window.FACE_OUTLINE) || { on: true, sigmaCm: 0.15, minSeen: 0.6, minFit: 0.7, minMid: 0.8 };
function fitSideOutline(A, F, s0, opt){
  const n=A.length, sg=opt.sigma||0.15, w=new Float64Array(n);
  let U=0,Y=0; for(const a of A){U+=a.u/n;Y+=a.y/n;}
  for(let j=0;j<n;j++){ const a=A[Math.max(0,j-1)], b=A[Math.min(n-1,j+1)]; w[j]=Math.min(1,Math.hypot(b.u-a.u,b.y-a.y)/2); }
  const at=(q,u,y)=>{ const s=s0*Math.exp(q[0]),c=Math.cos(q[1]),d=Math.sin(q[1]),du=u-U,dy=y-Y; return [s*(c*du-d*dy)+q[2]*s0, s*(d*du+c*dy)+(q[3]+Y)*s0]; };
  const res=(q,j)=>{ const p=at(q,A[j].u,A[j].y), f=F(p[1]), h=0.25*s0, f1=F(p[1]-h), f2=F(p[1]+h); if(!(f===f)||!(f1===f1)||!(f2===f2)) return NaN; const m=(f2-f1)/(2*h); return (p[0]-f)/s0/Math.sqrt(1+m*m); };
  const pr=[1/0.04,1/(10*Math.PI/180),0,1/0.7];
  const cost=q=>{ let c=0,W=0; for(let j=0;j<n;j++){ const r=res(q,j); if(!(r===r)) continue; W+=w[j]; c+=w[j]*Math.log(1+(r/sg)**2); } for(let k=0;k<4;k++) c+=0.5*(q[k]*pr[k])**2*0.25; return W>0?c+ (opt.W0-W)*0.7:1e9; };
  opt.W0=w.reduce((a,b)=>a+b,0);
  let best=null;
  for(const ty of [-1,0,1]) for(const th of [-0.15,0,0.15]){
    const q=[0,th,0,ty], off=[]; for(let j=0;j<n;j++){ const p=at(q,A[j].u,A[j].y), f=F(p[1]); if(f===f) off.push((f-p[0])/s0); } if(off.length<6) continue; off.sort((a,b)=>a-b); q[2]=off[off.length>>1];
    let st=[0.02,0.05,0.2,0.3], c=cost(q);
    for(let it=0;it<60&&st[3]>0.004;it++){ let ok=false; for(let k=0;k<4;k++) for(const g of [1,-1]){ const t=q.slice(); t[k]+=g*st[k]; const e=cost(t); if(e<c){ c=e; for(let k2=0;k2<4;k2++) q[k2]=t[k2]; ok=true; st[k]*=1.3; break; } } if(!ok) st=st.map(v=>v/2); }
    if(!best||c<best.c) best={c,q};
  }
  if(!best) return null;
  const q=best.q, dz=A.map(a=>{ let u=a.u; for(let i=0;i<8;i++){ const p=at(q,u,a.y), f=F(p[1]); if(!(f===f)) return NaN; u+=0.7*(f-p[0])/s0; if(Math.abs(u-a.u)>4) return NaN; } return u-a.u; });
  let I=0,W=0; for(let j=0;j<n;j++){ const r=res(q,j); if(r===r){ W+=w[j]; if(Math.abs(r)<2*sg) I+=w[j]; } }
  return { dz, q, inl: W?I/W:0, seen: W/opt.W0 };
}
/* 이 각도에서 정중선이 얼굴의 맨 앞인 비율(정면 얼굴 점을 돌려서) */
function midlineOutlineFrac(yawDeg){
  const R = state.landmarks && state.landmarks.front && state.landmarks.front.rawLandmarks; if(!R || R.length < 468) return 0;
  const t = Math.abs(yawDeg) * Math.PI / 180, sn = Math.sin(t), cs = Math.cos(t), fm = state.hairMasks && state.hairMasks.front, ar = fm ? fm.h / fm.w : 1;
  const cx = (R[234].x + R[454].x) / 2, tol = 0.02 * Math.abs(R[454].x - R[234].x), M = [151,9,8,168,6,197,195,5,4,1,2,164,0,17,18,200,199,175];
  let ok = 0; for(const m of M){ const u = -R[m].z * sn; let mx = -1e9; for(let i = 0; i < 468; i++) if(Math.abs(R[i].y - R[m].y) * ar < tol) mx = Math.max(mx, -R[i].z * sn + Math.abs(R[i].x - cx) * cs); if(mx - u <= 2 * tol) ok++; }
  return ok / M.length;
}
function sideOutlineProfile(a){
  if(!FACE_OUTLINE.on || typeof VIEWS360 === 'undefined' || !VIEWS360._profileOf) return { why: '꺼짐' };
  const mi = state.hairMasks && state.hairMasks[a]; if(!mi) return { why: a + ' 사진 없음' };
  const yaw = Math.abs(getViewYawDeg(a)), fr = midlineOutlineFrac(yaw);
  if(fr < FACE_OUTLINE.minMid) return { why: a + ' ' + yaw.toFixed(0) + '°는 뺨이 윤곽(점으로 잼)' };
  if(!mi.personMask) return { why: a + ' 사람 윤곽 없음' };
  let pr = null; try{ pr = VIEWS360._profileOf(mi); }catch(e){FALLBACK.err('12a:outline',e)}
  return pr && pr.score > 0 && pr.chin > 0 ? { key: a, yaw, ratio: 0, prof: pr } : { why: a + ' 옆얼굴 선 못 찾음' };
}
function sideByOutline(a){ return !!sideOutlineProfile(a).prof; }
function baseSideProfiles(){
  const r = ['left','right'].map(sideOutlineProfile);
  return { out: r.filter(q => q.prof).sort((p, q) => q.prof.score - p.prof.score), why: r.filter(q => q.why).map(q => q.why) };
}
if (FACE_PROFILE360.maxCm == null) FACE_PROFILE360.maxCm = 1.5;   // (2026-10-28) 한 점 보정 상한 — 넘으면 그 옆 사진 안 씀
/* ── 측면 깊이 가중치 (2026-09-07) ────────────────────────────────────────
   사용자: "3D 결과보기에서 미간이 함몰돼 굴곡이 졌다."
   자리가 여기다. 예전 주석은 이렇게 적혀 있었다 —
     "가중평균은 신뢰도를 정규화해 버리므로(합으로 나눈다) trust를 confidence에
      섞으면 사라진다."
   <b>좌우 trust가 같을 때만</b> 맞는 말이다. 이 손님은 좌 50.8°(trust 0.79) ·
   우 41.2°(trust 0.31)로 크게 다르다. 다르면 정규화해도 <b>상대 가중</b>은 남는다 —
   사라지는 건 공통 배율뿐이다. 그래서 지금은 41°짜리(정중선 깊이를 사실상 못 보는
   뷰)가 realZ 평균에 <b>온전한 무게</b>로 들어가고, 정작 보정 크기는 좋은 쪽 trust
   0.79로 곱해진다. 못 믿는 값을 믿는 배율로 쓰는 셈이다.
   그 결과가 정중선(이마 10·미간 168)에서 realZ가 얕게 나오고
   map[i] = realZ − frontZ 가 음수 → <b>함몰</b>. 로그가 이미 재고 있던
   "이마 −0.139, 미간 −0.097"이 이 몫이다.
   고침: 상대 가중을 confidence × trust 로 둔다. 각도가 깊이를 못 보는 뷰는
   그만큼만 말하게 한다. 전체 배율(_profileTrust)은 건드리지 않는다 — 한 번에
   하나만 바꾼다.
   ⚠ 이 함수를 <b>바깥으로 뺀 이유</b>는 테스트가 부를 수 있게 하기 위해서다.
     클로저 안에 있으면 하네스에서 못 잡고, 못 잡으면 다음 세션이 또 눈으로 맞춘다.
   되돌리기: FACE_Z_FIX.trustWeighted = false */
function sideDepthWeight(s){
  if(!s) return 0;
  const c = (typeof s.confidence === 'number' && isFinite(s.confidence)) ? s.confidence : 0;
  if(FACE_Z_FIX && FACE_Z_FIX.trustWeighted === false) return c;
  const t = (typeof s.trust === 'number' && isFinite(s.trust)) ? s.trust : 0;
  return c * t;
}
/* 하네스가 부를 수 있게 노출한다 — 클로저 안에 두면 검사에서 못 잡는다. */
if(typeof globalThis !== 'undefined') globalThis.__sideDepthWeight = sideDepthWeight;

const FACE_BUILD = { path: '-', why: '', zRange: null, zMin: null, zMax: null,
                     sideHits: 0, ellA: null, ellC: null,
                     sideYaw: {}, reliefGain: null, reliefCm: null, cmPerUnit: null };
/* (2026-11-08) 정면 얼굴 메쉬를 머리카락과 같은 두상 축으로(아래 buildRealFaceMeshBase 끝) — axes 'yaw' | 'all' · minDeg 이하면 안 돌림 */
/* (2026-12-07) 기본 'all' + 정면 카메라 R(57 롤·yaw → 59 2차 맞춤) 그대로 — 머리카락·삼각측량과 같은 카메라. 예전(yaw만) axes='yaw' */
var FACE_FRONT_POSE = { on: true, axes: 'all', useCamR: true, minDeg: 1, last: null };
async function buildRealFaceMeshBase(faceMetrics){
  FACE_BUILD.sideYaw = {}; FACE_BUILD.reliefGain = null;
  FACE_BUILD.reliefCm = null; FACE_BUILD.cmPerUnit = null;
  const lm = faceMetrics.lm;
  const src = state.shots && state.shots.front;
  // rawLandmarks가 없으면(폴백 추정 랜드마크 등, 예전 세션 캐시 데이터 포함)
  // 스킵 — 호출부에서 buildFacePhotoDecal로 자동 대체됨(신규 실패 모드 아님).
  /* ⚠ 여태 여기서 <b>조용히</b> 빠져나갔다. 그러면 화면엔 평면 데칼이 걸리는데
     로그도 화면 표시도 없어서, 사용자는 "3D 얼굴"을 보고 있다고 믿게 된다.
     이유를 남기고 나간다. */
  if(!src){ FACE_BUILD.path = 'decal'; FACE_BUILD.why = '정면 사진 없음';
            FALLBACK.hit('얼굴', '평면 데칼', '정면 사진 없음 → 입체 얼굴 대신 평면 그림'); return null; }
  if(!lm.rawLandmarks || lm.rawLandmarks.length < 468){
    FACE_BUILD.path = 'decal';
    FACE_BUILD.why = '랜드마크 원본 ' + (lm.rawLandmarks ? lm.rawLandmarks.length : 0) + '개(468 필요)';
    FALLBACK.hit('얼굴', '평면 데칼', FACE_BUILD.why + ' → 입체 얼굴 대신 평면 그림');
    return null;
  }

  let img;
  try{ img = await loadImageAsync(src); }
  catch(e){ FACE_BUILD.path = 'decal'; FACE_BUILD.why = '사진 로드 실패';
            FALLBACK.err('12a 얼굴 사진 로드 → 평면 데칼', e); return null; }

  const raw = lm.rawLandmarks;
  const vertCount = 468;
  const projector = faceMetrics.projector;
  const widthFactor = faceMetrics.widthFactor, heightFactor = faceMetrics.heightFactor;

  // 얼굴 메쉬 Z(깊이)는 두상 타원 방정식 ellipsoidZ로 구한다 — getHeadEllipsoid의
  // 반경(a,b,c)을 쓰므로 두상 돔·헤어 투영면과 정확히 같은 표면 위에 얹힌다
  // (얼굴-두피 경계가 어긋나지 않는 이유). 이 방정식은 머리카락 유무와 무관하게
  // 모든 (x,y)에서 정의되므로 턱처럼 실측이 없는 높이에서도 특이값이 안 생긴다.
  // ※ 교훈(좌표 규약 참고): front 얼굴 메쉬에는 실측 회전을 적용하지 않는다 —
  //   두상 시스템 전체가 front를 곧 월드 기준으로 취급하므로, 여기에 회전을
  //   또 걸면 이중 적용이 돼 "코가 목 위 막대기 끝에 매달린" 회귀가 났었다.
    const { a: ELL_A, b: ELL_B, c: ELL_C } = getHeadEllipsoid();
  // 얼굴 전용 타원 폭: 전역 ELL_A는 두상 적도(이 사람은 턱 높이라 좁게 잡힘)에서
  // 나오는데, 얼굴 메쉬는 관자놀이까지 그보다 넓게 퍼진다. ELL_A가 얼굴보다 좁으면
  // 얼굴 바깥 정점이 ellipsoidZ의 "타원 밖(inside>1)" 분기로 빠져 z≈0(평평한 옆벽)이
  // 돼 옆으로 펼쳐진다(실기기 증상). → 얼굴의 실제 최대 폭(아래 pre-pass에서 측정)까지
  // 폭을 넓혀 얼굴이 곡면을 타고 감기게 한다. 전역 두상/스컬/헤어 투영은 그대로 유지.
  // (12차) 얼굴 타원 폭을 두상 폭 쪽으로 얼마나 되돌릴지 — 아래 widened 주석 참고.
  // ⚠ const는 TDZ가 있어 <b>쓰는 곳보다 위</b>에 있어야 한다(같은 함수 스코프다).
  const FACE_WIDTH_FIT = { blend: 1.0 };
  let ellAForFace = ELL_A;
  function ellipsoidZ(localX, yLocal){
    const inside = (localX/ellAForFace)*(localX/ellAForFace) + (yLocal/ELL_B)*(yLocal/ELL_B);
    return ELL_C * Math.sqrt(Math.max(0.02, 1 - Math.min(1, inside))); // 완전히 벗어난 점도 살짝의 표면값은 갖게(0 방지)
  }

  /* ══════════════════════════════════════════════════════════════════
     얼굴 기준면에 <b>두개골의 자</b>를 쓴다 (2026-09-13 — ②의 정면돌파)
     ─────────────────────────────────────────────────────────────────
     9/13 실기기 로그가 판정을 확정했다:
         자 대조: 폭 0.417/0.363 = ×0.870 · 세로 0.633/0.595 = ×0.939 · 깊이 ×0.870
         → <b>② 두 타원이 다른 자</b> · 틈↔반지름² 상관 <b>0.99</b> · 최대/최소 ×65.5
     상관 0.99는 "틈이 반지름²의 <b>함수</b>"라는 뜻이다. 그건 깊이 손잡이
     (FACE_Z_TO_SKULL)로는 원리상 못 닫는다 — 그 손잡이는 면 전체를 <b>상수배</b>
     할 뿐이라, 자리마다 다른 양을 줄 수가 없다. [고친 뒤] 로그가 예고한 그대로
     나왔다: 중앙값은 +0.0031로 0에 붙었는데 <b>최소 −0.0173 · 최대 +0.0564</b>로
     부호가 갈렸다. 위 (나)가 "부호가 갈리면 이 손잡이는 되돌릴 자리"라고 미리
     적어 둔 자리다. → FACE_Z_SKULL_FIT.on = false (아래).

     ── 사용자가 본 두 증상이 이 부호에 그대로 들어 있다 ────────────────────
       가운데(|x|≤0.11) <b>−0.0149</b>(−0.29cm) = 이마 한가운데선 얼굴이 두개골
         <b>안</b>에 있다 → 두개골 면이 얼굴을 뚫고 나온다 = "두상에 칠하는 부분이
         <b>미간과 양 눈썹</b>을 침범"
       가장자리(|x|≥0.21) <b>+0.0249</b>(+0.48cm) = 바깥은 얼굴이 앞 → 벌어진 틈
     원인 하나(자가 다름)가 안쪽에선 <b>침범</b>으로, 바깥쪽에선 <b>틈</b>으로 보인 것이다.

     ── 왜 이제는 폭·세로를 바꿔도 되는가 (8/31의 splay 걱정이 지워진다) ──────
     같은 로그 한 줄이 답이다:
         [진단·얼굴폭] ELL_A=0.417 | 얼굴 실제 최대폭=<b>0.363</b>
                       → 얼굴 타원폭=0.417 <b>(변화 없음)</b>
                       | 얼굴 최대세로=<b>0.595</b> vs ELL_B=0.633
     · 얼굴 최대폭  0.363 = skull.a <b>0.363</b>
     · 얼굴 최대세로 0.595 = skull.b <b>0.595</b>
     우연이 아니다. getScalpEllipsoid는 a를 getFaceHalfWidthMesh()(=얼굴 반폭)로,
     b를 "눈→턱 자"로 잡는다 — <b>두개골 타원의 폭·세로는 원래 얼굴에서 나온 값</b>이다.
     즉 얼굴은 두개골 타원에 정확히 <b>내접</b>한다. 게다가 FACE_WIDTH_FIT의 넓힘은
     이 손님에게 이미 <b>아무 일도 안 하고 있었다</b>("변화 없음"). 그러니 이건 얼굴을
     좁히는 게 아니라 <b>제 자에 돌려놓는</b> 것이고, splay(정점이 inside>1로 나가
     z가 바닥치는 증상)는 내접에서는 정의상 안 난다. 남는 위험은 테두리(inside≈1)에서
     √의 기울기가 −∞로 가는 것뿐이라, 바닥 클램프 대신 <b>접선 연장</b>으로 잇는다.

     ── ellipsoidZ는 <b>한 글자도 안 건드린다</b> ──────────────────────────
     ⚠ 위 FACE_Z_TO_SKULL 주석이 이미 경고해 둔 자리다 — ellipsoidZ는
       frontEstimatedZOf에서 <b>잔차의 기준</b>으로도 쓰인다. 그걸 바꾸면 deltaZ가
       정확히 그만큼 어긋나 측면 실측이 있는 222/468 정점만 옛 면으로 끌려간다
       (= 얼굴이 두 조각으로 찢어진다). 그래서 <b>기준면 전용</b> 함수를 따로 만들고,
       갈아끼우는 곳은 baseTerm <b>한 줄</b>뿐이다.

     ── 한 번에 다 바꾸지 않는다 ──────────────────────────────────────
     사용자가 말한 자리는 <b>이마</b>다. 그래서 자 교체를 이마에서 1, 눈썹 아래로
     0이 되게 세로로 섞는다(smoothstep). 관자놀이·턱은 한 점도 안 움직인다
     = 실루엣 충격 없음. 얼굴 전체를 두개골 자로 보내려면 browBlend=false.
     되돌리기: FACE_RULER_FIT.on = false (산술까지 예전과 동일) */
  const FACE_RULER_FIT = {
    on: true,          // false면 예전과 <b>산술까지 동일</b> — 이게 되돌리기다
    /* (2026-11-09c) true → false — 얼굴 전체(관자놀이·뺨·턱까지)를 두개골 자로. 사용자: "다른 넓게 퍼진 머리를 가진 손님이 찍혔을 때 얼굴 떨어질까봐"
       이마만 섞으면 눈썹 아래는 머리카락 헐 폭(ELL_A)을 기준면으로 씀 — 웨이브 헐 0.593 = 얼굴 반폭 0.366의 1.62배 → 관자놀이·뺨 기준면이 두개골보다 넓고 앞으로 펴져 판때기처럼 뜸.
       11/7까지는 HEAD_WIDTH_GUARD(헐 폭을 얼굴×1.15로 자름 · 11/8 끈 가림 장치)가 이걸 가렸음. 얼굴은 머리카락이 아니니 헐을 안 씀.
       머리가 두상에 붙은 손님은 헐≈두개골이라 거의 그대로. 되돌리기 FACE_RULER_FIT.browBlend=true */
    browBlend: false,  // true=이마만 · false=얼굴 전체를 두개골 자로
    fullFrac: 0.15,    // 얼굴 y범위의 위 15%까지는 두개골 자 100% (SCALP_SEAM.bandFrac과 같은 자)
    zeroFrac: 0.45,    // 위에서 45% 아래부터는 옛 자 100% — 대략 눈썹~눈 사이
    edgeT:    0.94,    // 테두리 접선 연장 시작점 (t=√inside)
    seamBias: 0.004,   // 이마에서 얼굴을 두개골보다 이만큼 <b>앞</b>에 (≈0.08cm) · 0이면 끔
  };
  /* 아래 pre-pass가 채운다 — 이 함수들은 vertex loop에서만 불리므로 순서 문제 없다. */
  let _faceYTop = 0, _faceYBot = 0, _rulerSk = null;
  /* 0 = 옛 자(헐) · 1 = 두개골 자. 새 경계선을 만들지 않으려고 <b>아래 이마 바닥</b>도
     같은 가중치를 쓴다. */
  function faceRulerBlend(yLocal){
    if(!FACE_RULER_FIT.on || !_rulerSk) return 0;
    if(!FACE_RULER_FIT.browBlend) return 1;
    const span = _faceYTop - _faceYBot;
    if(!(span > 1e-6)) return 0;
    const d = (_faceYTop - yLocal) / span;          // 0 = 맨 위 … 1 = 턱
    const den = Math.max(1e-6, FACE_RULER_FIT.zeroFrac - FACE_RULER_FIT.fullFrac);
    const s = Math.min(1, Math.max(0, (FACE_RULER_FIT.zeroFrac - d) / den));
    return s*s*(3 - 2*s);                          // smoothstep — C¹이라 이음선이 안 생긴다
  }
  /* 눈높이(메쉬 로컬 y) — FACE_PROFILE_BASE가 이 아래만 편다 */
  const _eyeYLocalForProfile = (lm && lm.eyeY != null && projector) ? (projector.toMeshY(lm.eyeY) - 0.15) : null;
  function faceProfileY(yLocal){
    const P = FACE_PROFILE_BASE;
    if(!P.on || _eyeYLocalForProfile == null || yLocal >= _eyeYLocalForProfile) return yLocal;
    return _eyeYLocalForProfile + (yLocal - _eyeYLocalForProfile) * P.flatBelowEye;
  }
  /* 얼굴 <b>기준면 전용</b> 자. 반환 단위는 ellipsoidZ와 같다(ELL_C 기준) — 밖에서
     ×FACE_Z_TO_SKULL 하면 정확히 skull.c·√(1−(x/skull.a)²−(y/skull.b)²)가 된다.
     두개골 면과 <b>같은 식·같은 자</b>이므로 기준면끼리의 틈은 항등적으로 0이다. */
  function faceBaseZLocal(localX, yLocal){
    /* (2026-09-16) 눈 아래는 세로 곡률을 편다 — 위 FACE_PROFILE_BASE 배너 */
    yLocal = faceProfileY(yLocal);
    const w = faceRulerBlend(yLocal);
    if(w <= 0) return ellipsoidZ(localX, yLocal);   // 예전 그대로
    const t2 = (localX/_rulerSk.a)*(localX/_rulerSk.a) + (yLocal/_rulerSk.b)*(yLocal/_rulerSk.b);
    const t = Math.sqrt(t2), t0 = FACE_RULER_FIT.edgeT;
    let f;
    if(t <= t0){
      f = Math.sqrt(1 - t2);
    } else {
      /* 접선 연장 — t0에서의 값과 기울기로 곧게 잇는다. 바닥 클램프가 만들던
         <b>옆벽</b>(z가 뚝 떨어져 옆으로 펼쳐지는 것)이 안 생긴다. */
      const f0 = Math.sqrt(1 - t0*t0);
      f = Math.max(0.141, f0 - (t0/f0)*(t - t0));   // 0.141 = √0.02 · 옛 바닥과 같은 값
    }
    return ellipsoidZ(localX, yLocal)*(1 - w) + (ELL_C * f)*w;
  }

  // 깊이(z) 굴곡 부호: MediaPipe 공식 문서 기준 "z가 작을수록(더 음수) 카메라에
  // 가까움" — 우리 좌표계는 +Z가 보는 사람 쪽이라 이론상 -1이 맞음. 이전
  // 세션엔 옛 headSurfaceZ 기준 실기기 테스트에서 "코가 함몰돼 보인다"며 1로
  // 뒤집었었는데, 이번엔 그 자리를 ellipsoidZ로 교체한 뒤 실기기에서 정반대로
  // "코가 안으로 들어갔다"는 피드백 — 즉 부호가 맞는 함수가 바뀌었으므로
  // 이론값(-1)으로 되돌림.
  /* 얼굴 z 보정 스위치 (2026-08-18 k-4) — matchBaseline은 frontEstimatedZOf 주석 참고. */
  const Z_SIGN = -1;
  const Z_DEPTH_SCALE = 1.0; // 굴곡이 너무 약하거나 세면 조정

  /* ── 얼굴을 <b>그려지는 두개골</b> 위로 (2026-08-17 c) ────────────────────
     위에서 두개골 구를 헐(머리카락 겉면) → 두피면으로 줄였다. 얼굴 z의 <b>기준면</b>은
     여전히 ELL_C(헐 깊이)라서, 그대로 두면 얼굴만 모발 두께만큼(실기기 환산 약 3.6cm)
     앞에 뜬 채 남는다 — 두개골을 고치다가 얼굴을 띄우는 새 버그를 만드는 셈이다.
     그래서 <b>기준면 성분만</b> 같은 비율로 옮긴다:
         localZ = ellipsoidZ×k + 굴곡 + 측면보정      (k = 두개골 깊이 / 헐 깊이)
     · 기준면만 곱하는 이유 — 굴곡(MediaPipe relief)과 측면 실측 보정은 "기준면에서
       얼마나 벗어났는가"라는 <b>잔차</b>다. 잔차까지 k배 하면 코가 29% 납작해진다
       (이 파일의 미해결 목록에 "얼굴이 평평"이 이미 있다 — 그 반대로 가야 한다).
     · frontEstimatedZOf는 <b>안 건드린다</b>. 거기서 나오는 deltaZ는 realZ와 같은
       헐 기준에서 뺀 잔차라, 여기서 k를 안 태워야 잔차의 의미가 유지된다.
       (만약 ellipsoidZ 자체를 줄였다면 deltaZ가 정확히 그만큼 커져서 측면 실측이
        있는 정점 222/468개만 도로 헐로 끌려간다 — 얼굴이 두 조각으로 찢어진다.)
     · ELL_A/ELL_B는 그대로 둔다. ELL_B를 두피면 세로로 줄이면 턱 정점의
       (yLocal/ELL_B)가 1에 닿아 ellipsoidZ가 0 바닥으로 붕괴한다(=위 주석의
       "옆벽 splay"가 세로로 재현). 폭 확장 로직과 같은 이유로 손대지 않는다.
     applyToHead=false면 k=1 — 예전과 <b>산술까지 동일</b>하다. */
  let FACE_Z_TO_SKULL = 1;
  try{
    const _sk = getDisplaySkullEllipsoid();
    if(_sk && ELL_C > 1e-6 && _sk.c > 0) FACE_Z_TO_SKULL = _sk.c / ELL_C;
  }catch(e){FALLBACK.err('12a:2483',e)}

  // ── 경계 타원(얼굴 중심~바깥) — 필터링과 블렌드 가중치 둘 다에 재사용 ──
  // 귀·관자놀이처럼 정면 사진에서 옆으로 많이 꺾인 부분은 원근 때문에 아주
  // 좁은 픽셀 폭에 눌려 찍히므로, 잘 찍힌 얼굴 중심부만 메쉬로 살린다.
  /* (2026-09-14 3차) 식은 faceBoundEllipseNorm 한 곳에만 둔다 — 두피면이
     같은 자를 봐야 해서 꺼냈다. 값은 옮기기 전과 동일하다. */
  const _fb = faceBoundEllipseNorm(lm) || { cx:0.5, cy:0.44, rx:0.31, ry:0.20 };
  const boundCX = _fb.cx, boundCY = _fb.cy, boundRY = _fb.ry, boundRX = _fb.rx;
  function distSqFromBound(idx){
    const p = raw[idx];
    const dx = (p.x - boundCX) / boundRX, dy = (p.y - boundCY) / boundRY;
    return dx*dx + dy*dy; // 0=정중앙, 1=경계선 위, 1보다 크면 경계 밖
  }
  function inFaceBound(idx){ return distSqFromBound(idx) <= 1; }

  /* ══════════════════════════════════════════════════════════════════
     얼굴 테두리가 <b>눈썹을 물고 계단으로 잘린다</b> (2026-09-14)
     ─────────────────────────────────────────────────────────────────
     사용자: "3D 안면 왼쪽 눈썹 부분이 좀 떨어져있고 안면부 끝부분이 좀
     파이면서 잘렸어."
     두 증상이지만 원인은 <b>한 줄</b>이다 — 아래 삼각형 필터의

         if(inFaceBound(a) && inFaceBound(b) && inFaceBound(c))

     ① <b>왜 눈썹이 떨어지나</b>
        경계 타원은 boundTopY = browTopY×0.90 로 <b>눈썹 바로 위</b>에서 천장을
        친다. 타원은 천장 근처에서 급격히 좁아지므로, 눈썹 <b>높이</b>에서
        허용되는 가로 반폭이 이미 눈썹 바깥 끝과 거의 같다. 실제로 재 보면
          dy=(browTopY−boundCY)/boundRY ≈ −0.80 → dy²≈0.64
          남는 가로 예산 |dx| ≤ √0.36 ≈ 0.60 → 화면좌표로 ≈0.20
        눈썹 바깥 끝이 정확히 그 ≈0.20 자리다. 즉 <b>경계선이 눈썹을 지나간다</b>.
        경계선 위에서 정점 하나만 밖으로 나가도 그 삼각형이 통째로 빠지므로,
        눈썹 바깥쪽이 본체에서 <b>뜯겨 나간 조각</b>처럼 보인다.

     ② <b>왜 끝이 파이면서 잘리나</b>
        "셋 다 안이어야 살린다"는 <b>전부-아니면-전무</b>라, 남는 테두리는
        타원이 아니라 MediaPipe 삼각망을 따라가는 <b>계단</b>이 된다. 게다가
        얼굴 셸은 열린 면(DoubleSide)이라, 그 계단 단면이 배경과 머리카락을
        배경으로 실루엣에 그대로 드러난다 = "파였다".
        (돌려 보면 잘린 틈으로 <b>반대쪽 눈썹의 뒷면</b>이 비치는데, 사용자가
         "떨어져 있다"고 본 두 번째 눈썹 조각이 바로 그것이다.)

     ── 고침: 자르는 자리와 보이는 자리를 <b>분리</b>한다 ──────────────────
        · 삼각형은 t=√distSq 가 keepT 까지 살린다 → 경계선이 눈썹을 지나가도
          눈썹은 한 겹 <b>안쪽</b>에 들어와 온전히 붙어 있다.
        · 대신 fadeIn→fadeOut 구간에서 정점 알파를 1→0으로 깎는다 → 계단
          단면은 그려지기 전에 <b>투명해져</b> 사라진다. 실루엣이 폴리곤이
          아니라 페이드로 끝난다.
        · 확장 구간은 blendWeight = max(0, 1−distSq) 가 이미 0이라 <b>굴곡·측면
          보정이 안 들어가고 기준 타원면 그대로</b>다. 즉 넓혀도 원근으로
          뭉개진 귀·관자놀이 픽셀이 튀어나올 일이 없다(위 경계 주석의 걱정).

     ⚠ inFaceBound(t≤1)는 <b>한 글자도 안 건드린다</b>. 얼굴폭 pre-pass·z진단·
       이마이음매가 전부 그 자를 쓰기 때문이다 — 그걸 같이 넓히면 ellAForFace와
       FACE_Z_TO_SKULL 재맞춤까지 동시에 움직여서, 한 번에 하나만 바꾼다는
       이 파일의 원칙을 깬다. 여기서 새로 생기는 것은 <b>삼각형 보존 범위와
       알파</b> 둘뿐이다.
     되돌리기: FACE_BOUND_FIT.on = false (산술까지 예전과 동일) */
  /* (2026-09-14 3차) FACE_BOUND_FIT는 <b>최상위</b>로 옮겼다 — 두피면이
     "얼굴이 불투명한 자리"를 알아야 해서(fadeIn을 그쪽에서도 읽는다).
     값은 그대로다. 위 faceBoundEllipseNorm 옆에 있다. */
  function faceBoundT(idx){ return Math.sqrt(distSqFromBound(idx)); }
  /* 정점 알파 — fadeIn 이전 1, fadeOut 이후 0, 사이는 smoothstep(선형보다 테두리가
     덜 띠처럼 보인다). on=false면 항상 1이라 재질이 예전과 동일해진다. */
  function faceEdgeAlpha(idx){
    if(!FACE_BOUND_FIT.on) return 1;
    const t = faceBoundT(idx);
    const a = FACE_BOUND_FIT.fadeIn, b = FACE_BOUND_FIT.fadeOut;
    if(!(b > a)) return t <= a ? 1 : 0;
    const u = clamp((t - a) / (b - a), 0, 1);
    return 1 - u*u*(3 - 2*u);
  }

  // ── 얼굴 전용 타원 폭 확정 (splay 방지) ──
  // 실제 메쉬에 들어가는(경계 안) 정점들의 localX 최대치를 재서, ELL_A가 그보다
  // 좁으면 얼굴 폭(+3% 여유)까지 넓힌다. 이러면 모든 얼굴 정점이 타원 안(inside≤1)에
  // 들어와 곡면을 타고 감긴다. yLocal도 세로로 벗어나면 같은 옆벽이 생기므로 함께 반영.
  {
    let faceMaxX = 0, faceMaxY = 0, _yT = -Infinity, _yB = Infinity;
    for(let i=0;i<vertCount;i++){
      if(!inFaceBound(i)) continue;
      const p = raw[i];
      const lx = Math.abs(projector.toMeshX(p.x));
      const lyS = projector.toMeshY(p.y) - 0.15;   // <b>부호 있는</b> 값 — 자 섞기에 필요
      const ly = Math.abs(lyS);
      if(lx > faceMaxX) faceMaxX = lx;
      if(ly > faceMaxY) faceMaxY = ly;
      if(lyS > _yT) _yT = lyS;
      if(lyS < _yB) _yB = lyS;
    }
    _faceYTop = _yT; _faceYBot = _yB;
    try{
      const _s0 = getDisplaySkullEllipsoid();
      _rulerSk = (_s0 && _s0.a > 1e-6 && _s0.b > 1e-6 && _s0.c > 1e-6) ? _s0 : null;
    }catch(e){ _rulerSk = null; }
    /* ── 얼굴이 두상보다 <b>넓은 타원</b>에 감긴다 (2026-08-31 12차) ───────────
       사용자: "폼파두르 적용 버전을 보니까 얼굴이 원래 두상타원에서 좀 뜨네."
       원인은 이 줄이다. 얼굴 메쉬는 여기서 넓힌 ellAForFace에 감기는데, 실제로
       <b>그려지는</b> 두개골·두피·헤어 투영은 전부 원래 ELL_A를 쓴다(바로 아래
       주석이 "전역 두상/스컬/헤어 투영은 그대로 유지"라고 스스로 적어 놨다).
       두 면이 다르면 얼굴이 두상 실루엣 밖으로 부풀어 <b>뜬 것처럼</b> 보인다 —
       한 값(두상 폭)을 두 곳이 각자 쓰는, 이 파일 작업원칙 (3)의 위반이다.

       지금 당장 ELL_A로 되돌리면 <b>옆벽 splay</b>가 되살아난다(관자놀이 정점이
       타원 밖으로 나가 z가 바닥쳐 옆으로 펼쳐진다 — 위 주석의 그 증상). 그래서
       두 실패 사이를 잇는 손잡이를 둔다:
         blend = 1 → 지금까지와 <b>산술까지 동일</b>(얼굴 폭까지 넓힘, splay 없음, 뜸)
         blend = 0 → 두상과 같은 폭(안 뜸, splay 위험)
       실기기에서 뜨는 정도를 보고 이 숫자 하나만 내리면 된다. 근본 해결은 두상
       폭 자체를 얼굴 실측까지 넓히는 것인데, 그건 헤어 투영·두피면까지 같이
       움직이는 일이라 별도 항목으로 둔다. */
    const widened = ELL_A + (Math.max(ELL_A, faceMaxX * 1.03) - ELL_A) * FACE_WIDTH_FIT.blend;
    console.log('[진단·얼굴폭] ELL_A(두상 적도폭)='+ELL_A.toFixed(3)
      +' | 얼굴 실제 최대폭='+faceMaxX.toFixed(3)
      +' → 얼굴 타원폭='+widened.toFixed(3)
      +(widened>ELL_A+1e-4 ? ' (넓혀서 splay 방지)' : ' (변화 없음)')
      +' | 얼굴 최대세로='+faceMaxY.toFixed(3)+' vs ELL_B='+ELL_B.toFixed(3));
    ellAForFace = widened;
    /* 자 교체가 실제로 걸렸는지, 그리고 <b>내접이 맞는지</b>를 한 줄로 남긴다 —
       tMax가 1을 넘으면 얼굴이 두개골 타원 밖으로 나간 것이라 접선 연장이 일한다. */
    if(FACE_RULER_FIT.on && _rulerSk){
      const tMax = Math.sqrt((faceMaxX/_rulerSk.a)**2 + (faceMaxY/_rulerSk.b)**2);
      console.log(...gyeolBoldArgs(['[얼굴 기준면·자] <b>두개골 자로 교체</b> — 폭 '
        + ellAForFace.toFixed(3) + '→' + _rulerSk.a.toFixed(3)
        + ' · 세로 ' + ELL_B.toFixed(3) + '→' + _rulerSk.b.toFixed(3)
        + ' (깊이는 이미 ×' + (ELL_C>1e-6 ? (_rulerSk.c/ELL_C).toFixed(3) : '—') + ')'
        + (FACE_RULER_FIT.browBlend
            ? '\n      섞는 범위: 얼굴 y범위 위 ' + (FACE_RULER_FIT.fullFrac*100).toFixed(0)
              + '%까지 100% → ' + (FACE_RULER_FIT.zeroFrac*100).toFixed(0) + '%에서 0%'
              + ' (그 아래 관자놀이·턱은 <b>한 점도 안 움직입니다</b>)'
            : '\n      얼굴 <b>전체</b>에 적용(browBlend=false)')
        + '\n      얼굴 최대 t=' + tMax.toFixed(3)
        + (tMax <= 1.0001 ? ' ≤ 1 → <b>내접</b>. splay 위험 없음'
                          : ' > 1 → 테두리 ' + FACE_RULER_FIT.edgeT + ' 밖은 접선 연장으로 잇습니다')
        + '\n      되돌리기: FACE_RULER_FIT.on=false']));
    }
  }

  // ── 좌/우 측면 사진 기반 코/턱/이마 깊이(Z) 실측 보정(2026-07-14 추가) ──
  // 사용자 요청: "측면 사진의 z값등의 정보를 이용해서 안면세부조정하는 기능을
  // 추가해봐" — 이전 세션에 "좌/우 사진으로 깊이 실측 보정(추천)"으로 골라
  // 뒀다가 목/정수리 버그가 우선순위에서 앞서 미뤄뒀던 바로 그 작업.
  // 배경: 위 reliefZLocal(=Z_SIGN*p.z*...)은 front 사진 한 장에서 MediaPipe가
  // 추정한 z값을 쓰는데, 이건 모노큘러(단안) 추정치라 "코가 실제로 얼마나
  // 튀어나왔는지" 같은 절대 돌출량은 원래 부정확하기로 알려져 있음(2D 이미지
  // 한 장만으로는 깊이가 근본적으로 모호함 — 이게 정면 얼굴 사진만으로 깊이를
  // 재는 것의 이론적 한계).
  // 반면 좌/우 측면 사진에서는 다름 — 카메라를 옆에서 보고 있으니 얼굴의
  // 앞뒤 깊이(코가 얼마나 앞으로 나왔는지)가 이미지의 좌우 위치로 "직접"
  // 나타남(정면에서는 안 보이던 정보가 옆에서는 보임). 이 원리는 이미
  // projectImagePointToHead(헤어 가닥 뿌리를 좌/우 실측 회전으로 투영하는,
  // 이미 실기기로 확인된 함수)가 쓰고 있는 것과 동일 — 그 함수를 그대로
  // 재사용해서 "코끝·턱끝·이마" 세 지점(이 파일이 이미 detectFaceLandmarks
  // 에서 nose/chin/forehead로 쓰는 바로 그 랜드마크 인덱스 1/152/10 — 새
  // 인덱스를 추측하지 않고 이미 검증된 것만 사용)의 좌/우 사진 속 실제
  // 위치를 실측 회전으로 월드 좌표까지 투영해서 "실측 Z"를 얻는다.
  // 이 실측 Z와, 지금 이 함수가 정면 사진만으로 그 같은 지점에 매기고 있는
  // Z(=ellipsoidZ+reliefZLocal) 사이의 차이(deltaZ)를 계산해서, 그 지점
  // 주변에만(가우시안 감쇠) 국소적으로 더해준다 — 코 하나만 실측이 어긋나도
  // 얼굴 전체가 아니라 코 주변만 밀리게.
  // ⚠ 정직한 한계: (1) 좌/우 사진 둘 다 없거나 포즈 신뢰도가 낮으면(옆모습이
  // 잘 안 찍혔거나 랜드마크 감지 실패) 그 지점은 조용히 보정을 건너뛰고
  // 기존 방식 그대로 씀 — 실패해도 깨지지 않음. (2) 그림자·안경·헤어 등으로
  // 측면 랜드마크 자체가 부정확할 수 있어, 위 목(neck) 버그 때와 같은
  // 이유로 deltaZ를 ±0.6*ELL_C로 clamp해서 오탐이 코를 스파이크처럼
  // 튀어나오게 만드는 것을 막음. (3) 아직 실기기 재확인 전.
  const PROFILE_DEPTH_ANCHORS = [
    { idx: 1,   label: '코끝' },   // detectFaceLandmarks의 nose=lm[1]과 동일 인덱스
    { idx: 152, label: '턱끝' },   // 〃 chin=lm[152]
    { idx: 10,  label: '이마' },   // 〃 forehead=lm[10]
  ];
  const PROFILE_DEPTH_FALLOFF_SIGMA = 0.18; // 보정 영향 반경(메쉬 로컬 단위) — ELL_A(대략 0.3~0.4)의 절반 수준

  // ── (2026-07-19) 측면 실측 깊이를 얼굴 "전체 정점"으로 확장 ──
  // 사용자 지적: outputFacialTransformationMatrix(실측 회전)를 헤어에는 4장
  // 전부 적용하면서 얼굴은 front 단안 z만 쓰고 측면 실측은 코·턱·이마 3점에만
  // 쓰고 있었음 — "안 쓸 거면 헤어처럼 전체를 같은 방식으로 통합하면 연결부위
  // 문제가 없다". 그 통합의 올바른 형태: front 자체엔 회전을 걸지 않되(막대기
  // 버그 방지 — front는 월드 기준 유지), 깊이(z)만은 465개 나머지 정점도
  // 좌/우 측면 실측(projectImagePointToHead, 헤어와 동일 경로)으로 받아온다.
  // 안전장치는 3앵커 버전과 동일하게 전 정점에 적용:
  //   · 측면 신뢰도<0.5(어림 각도)면 그 뷰 스킵
  //   · 측면 투영이 타원 밖(귀 너머 등)이면 그 정점 스킵(null 반환)
  //   · 좌/우가 크게 어긋나면(오탐) 그 정점 스킵
  //   · deltaZ는 ±0.6*ELL_C로 clamp(스파이크 방지)
  //   · 측면 실측이 없는 정점은 조용히 front 방식 유지(실패해도 안 깨짐)
  // 3앵커 방식(가우시안 확산)과 달리 정점별 직접 실측이라, 실측이 있는
  // 정점은 그 값을 직접 쓰고 없는 정점만 front로 폴백 — 확산 겹침이 없다.
  // 반환: 정점 idx → deltaZ 맵(Float32Array, NaN=측면 실측 없음→front 유지).
  const USE_FULL_PROFILE_DEPTH = true; // 문제 생기면 false로 → 기존 3앵커 방식
  let _fullProfileHitCount = 0; // [진단용] 측면 실측이 실제 적용된 정점 수
  /* ── (2026-07-26 중복 통합) 측면 실측 깊이 공통 로직 ──────────────────
     computeFullProfileDepthMap(전 정점)과 computeProfileDepthCorrections(3앵커)이
     "정면 추정 Z 계산 → 좌/우 실측 Z 수집 → 모순 검사 → 신뢰도 가중 평균"이라는
     같은 절차를 각자 복제하고 있었다. 식·상수·판정 임계 전부 동일했으므로 아래
     3개로 뽑아 양쪽이 같이 쓴다. 동작 변경 없음.
     ※ usableSideViews는 루프 중 state가 안 바뀌므로 한 번만 구해 공유해도 동일. */
  /* ── 측면 깊이를 <b>믿을 수 있는 각도</b>인가 (2026-08-31) ────────────────────
     여태 이 게이트는 getViewPoseConfidence만 봤다. 그런데 그 값이 말하는 것은
     "포즈 행렬이 PnP로 풀렸는가"이지 "<b>깊이를 잴 만큼 돌아갔는가</b>"가 아니다 —
     정면에 가까운 사진도 랜드마크만 잘 잡히면 신뢰도가 그냥 1.00으로 나온다.
     (이 손님 실기기 로그: left yaw <b>26.7°</b> 신뢰도 1.00 / right <b>−22.2°</b> 신뢰도 1.00.)

     그 각도에서 projectImagePointToHead가 돌려주는 z는 사실상 <b>두상 타원면 그 자체</b>다.
     옆으로 안 돌아갔으니 사진에 새 깊이 정보가 없고, 함수는 이미지 점을 두상 표면에
     쏘아 맞히는 일을 할 뿐이기 때문이다. 그런데 아래 합성은 실측이 있는 정점의 z를
     그 값으로 <b>덮어쓴다</b>(map[i] = 실측Z − 정면Z 를 더하면 최종 z = 실측Z).
     결과 — 코·이마 굴곡이 통째로 지워지고 얼굴이 타원면에 밀착한 <b>가면</b>이 된다.
     실기기에서 "얼굴이 판때기로 나온다"고 보이던 것이 바로 이것이다.
     경계 안 정점 468개 중 측면 실측이 걸리는 것이 200개 넘으므로, 얼굴 한가운데가
     통째로 이 경로를 탄다.

     이 파일은 <b>이미 알고 있었다</b> — 아래 [얼굴 z·항별] 로그 문구에 "깊이를
     재려면 80~90°가 필요합니다"라고 적어 놓고, 정작 게이트는 각도를 안 봤다.
     한쪽(로그)만 고쳐지고 다른 쪽(판정)은 안 고쳐진, 이 파일의 단골 모양이다.

     고침: 각도로 한 번 더 거른다. 35° 미만이면 그 뷰는 깊이용으로 아예 안 쓰고,
     35~55°는 선형으로 깎아 <b>부분만</b> 반영한다.
     ※ 상한을 55°로 잡은 이유(사용자 지적, 8/31): "45도 이상 되면 좀만 더 돌아가도
       <b>반대편 얼굴이 안 보여서</b>" — 즉 이 앱이 실제로 받을 수 있는 측면 사진은
       45°언저리가 천장이다. 이론상 이상적인 80~90°를 상한으로 잡으면 신뢰도가
       <b>영원히 1에 못 닿아</b> 게이트가 사실상 항상 걸린 것과 같아진다. 잴 수 있는
       범위 안에서 눈금을 매겨야 그 안의 차이가 의미를 갖는다.
     걸러진 경우 그 정점은 조용히 front 방식(타원면+굴곡)을 유지한다 — 예전에도
     측면이 없으면 그렇게 동작했으므로 새 실패 모드가 아니다.
     되돌리기: PROFILE_YAW_GATE.on = false */
  const PROFILE_YAW_GATE = { on: true, minDeg: 35, fullDeg: 55 };
  let _profileTrust = 0;   // [진단용] 실제로 먹은 측면 깊이 신뢰도(0~1)
  function usableSideViews(){
    try{ if(typeof FACE_YAW_FIT !== 'undefined') FACE_YAW_FIT.run(); }catch(eY){ FALLBACK.err('12a 얼굴 돌려 맞추기(FACE_YAW_FIT)', eY); }
    const sides = ['left','right'].map(angle=>{
      const lmSide = state.landmarks && state.landmarks[angle];
      if(!lmSide || !lmSide.rawLandmarks || lmSide.rawLandmarks.length < 468){ if(state.shots && state.shots[angle]) FALLBACK.hit('얼굴', angle + ' 측면보정 뺌', '옆 사진 얼굴 점 없음'); return null; }
      const confidence = getViewPoseConfidence(angle);
      if(confidence < 0.5){ FALLBACK.hit('얼굴', angle + ' 측면보정 뺌', '각도 신뢰도 ' + confidence + ' (어림 각도)'); return null; }   // 어림 각도로는 이 보정에 부적합
      const yawAbs = Math.abs(getViewYawDeg(angle));
      if(sideByOutline(angle)){                                       // (2026-12-25) FACE_OUTLINE 배너 ② — 이 사진은 윤곽으로 잼
        FACE_BUILD.sideYaw[angle] = { yawAbs, trust: 0, outline: true };
        console.log('[얼굴 깊이 재는 법] ' + angle + ' ' + yawAbs.toFixed(0) + '° → 옆얼굴 윤곽(코·입이 윤곽선인 각도)');
        return null;
      }
      /* (2026-12-06f) 35~55° 문턱은 타원체 면 투영 시절 것(옆일수록 덜 틀림). 삼각측량은 40°에서도 사진 1px → 깊이 ×1.56px라
         그 문턱이 1848(39°/−47°)의 보정을 ×0.2~0.6으로 깎아 "여자는 변화가 없는 거 같아"의 한 몫. 삼각측량이면 15~30°로 */
      const G = (FACE_SIDE_TRI.on && typeof HAIR_CAM_FIT !== 'undefined' && HAIR_CAM_FIT.triZ) ? { minDeg: FACE_SIDE_TRI.gateMin ?? 15, fullDeg: FACE_SIDE_TRI.gateFull ?? 30 } : PROFILE_YAW_GATE;
      const trust = PROFILE_YAW_GATE.on
        ? clamp((yawAbs - G.minDeg)
                / Math.max(1e-6, G.fullDeg - G.minDeg), 0, 1)
        : 1;
      FACE_BUILD.sideYaw[angle] = { yawAbs, trust };   // 진단 패널이 읽어 간다
      if(trust <= 0){ FALLBACK.hit('얼굴', angle + ' 측면보정 뺌', 'yaw ' + yawAbs.toFixed(0) + '° — 너무 정면이라 깊이 못 잼'); return null; }   // 이 각도로는 깊이를 못 잰다 → front 유지
      if(trust < 1) FALLBACK.hit('얼굴', angle + ' 측면보정 약하게', 'yaw ' + yawAbs.toFixed(0) + '° → 보정량 ×' + trust.toFixed(2) + '만 반영(PROFILE_YAW_GATE)');
      /* (2026-12-02c) 옆 사진 MediaPipe 점이 쓰는 각도와 안 맞으면 깊이로 안 씀 — FACE_YAW_FIT 배너.
         실측(곱슬 손님): 윤곽은 57°/−58°(투표 61.6°/−54.4°와 맞음)인데 옆 사진 점은 29°/−33° 얼굴 모양 →
         그 점을 60°로 되쏘면 이마·턱이 3cm씩 끌려 나와 얼굴이 평평해짐. 각도가 아니라 <b>점</b>을 의심.
         규칙: 쓰는 각도에서의 점 어긋남 ÷ 점이 제일 잘 맞는 각도의 어긋남 > maxRatio 이면 이 사진은 측면 보정에서 뺌.
         끄기 FACE_YAW_FIT.gate=false · 문턱 FACE_YAW_FIT.maxRatio */
      if(FACE_YAW_FIT && FACE_YAW_FIT.gate !== false){
        const q = FACE_YAW_FIT.last && FACE_YAW_FIT.last[angle];
        if(q && q.res > 0 && q.resAtFused != null){
          const ratio = q.resAtFused / q.res, lim = FACE_YAW_FIT.maxRatio || 1.5;
          FACE_BUILD.sideYaw[angle].lmRatio = ratio;
          if(ratio > lim){
            FACE_BUILD.sideYaw[angle].gated = true;
            FALLBACK.hit('얼굴', angle + ' 측면보정 뺌', '옆 사진 점이 ' + q.yaw + '° 얼굴 모양 · 쓰는 각도와 어긋남 ×' + ratio.toFixed(2) + ' (FACE_YAW_FIT.gate)');
            console.log('[얼굴 측면 점 검사] ' + angle + ': <b>측면 보정에서 뺌</b> — 옆 사진 점이 ' + q.yaw + '° 얼굴 모양인데 쓰는 각도는 '
              + (q.fused != null ? q.fused.toFixed(1) : '?') + '° (어긋남 ' + (q.resAtFused*100).toFixed(1) + '% vs ' + (q.res*100).toFixed(1) + '% · ×' + ratio.toFixed(2) + ' > ×' + lim + ')'
              + ' → 이 사진 점으로 깊이를 재면 얼굴이 평평해짐 · 정면 굴곡 유지 (끄기 FACE_YAW_FIT.gate=false)');
            return null;
          }
        }
      }
      return { angle, raw: lmSide.rawLandmarks, confidence, trust };
    }).filter(Boolean);
    /* 가중평균은 신뢰도를 정규화해 버리므로(합으로 나눈다) trust를 confidence에
       섞으면 사라진다. 그래서 <b>보정량 자체</b>에 곱할 스칼라로 따로 들고 있는다. */
    _profileTrust = sides.reduce((m,s)=>Math.max(m, s.trust), 0);
    return sides;
  }
  /* 정면 사진만으로 매겼을 Z(비교 기준) + 그 지점의 메쉬 로컬 좌표
     ── ⚠ 이 값은 <b>아래 합성식과 글자 그대로 같아야</b> 한다 (2026-08-18 k-4) ──
     측면 보정은 절대값이 아니라 <b>차</b>로 저장된다: map[i] = 실측Z − frontZ.
     그리고 합성은 localZ = 기준면 + 굴곡 + map[i] 다. 그래서 여기서 뺀 기준과
     저기서 더하는 기준이 <b>같을 때만</b> localZ = 실측Z가 된다.
     그런데 2026-08-17 c가 합성식에만 FACE_Z_TO_SKULL(=두개골깊이/헐깊이)을
     곱하고 <b>이쪽은 안 곱했다</b>. 그러면 측면으로 잰 정점이
         실측Z − 타원면z×(1−k)
     에 앉는다. k=0.871이면 얼굴 한가운데(타원면z≈0.5)에서 <b>1.25cm 함몰</b>이다.
     실기기 로그의 "이마가 두상 표면보다 안쪽"이 이 몫이다.
     한 값(기준면)을 두 곳이 각자 쓰다가 한쪽만 고쳐진 것 — 작업원칙 (3) 그 자체이고,
     이 파일이 2026-08-09에 앵커/관측으로 똑같이 겪은 모양이다.
     되돌리기: FACE_Z_FIX.matchBaseline = false */
  function frontEstimatedZOf(p){
    const localX = projector.toMeshX(p.x);
    const yLocal = projector.toMeshY(p.y) - 0.15;
    const dx = (p.x - boundCX) / boundRX, dy = (p.y - boundCY) / boundRY;
    const frontBlend = Math.max(0, 1 - (dx*dx+dy*dy));   // distSqFromBound와 같은 식(확인함)
    const kBase = FACE_Z_FIX.matchBaseline ? FACE_Z_TO_SKULL : 1;
    return { localX, yLocal,
             frontZ: ellipsoidZ(localX, yLocal) * kBase + frontBlend * (Z_SIGN * p.z * projector.bX * Z_DEPTH_SCALE) };
  }
  // 좌/우 실측 Z의 신뢰도 가중 평균. 둘이 모순되거나 쓸 값이 없으면 null.
  // (좌/우가 서로 부호가 다르거나 크게 어긋나면 평균이 둘 다 못 믿는 값을 만든다 —
  //  "둘 다 안 믿는다"가 "잘못 합친 값을 믿는다"보다 안전)
  /* (2026-11-08) 측면 사진에서 <b>안 보이는 쪽</b> 정점은 깊이로 안 씀 — 사용자: "직모남자와 웨이브 여자에서 얼굴 왼쪽(화면 오른쪽) 끝부분이 떨어져서 접혀 있어"
     두 손님 다 측면 실측이 먹은 경우(직모 316정점 · 웨이브 104정점 — 웨이브는 오른쪽 감지 실패라 왼쪽 사진 한 장), 측면이 안 먹은 곱슬(0정점)은 멀쩡.
     MediaPipe는 가려진 반대쪽 뺨 랜드마크도 지어내서 468개를 다 줌 → 그 점을 그 사진으로 되쏘면 엉뚱한 깊이 → 뺨 끝 정점만 앞뒤로 튀어 접힘.
     지금: 정점의 (정면에서 어림한) 두상 위 방향이 그 사진 카메라를 얼마나 보는지(13b projectToCam과 같은 식: −sinθ·x/a + cosθ·z/c)로
       minFacing 미만이면 그 사진은 빼고, fullFacing까지는 무게·보정량을 선형으로 줄임(이웃 정점끼리 단차 없게). 되돌리기 SIDE_FACING.on=false */
  const SIDE_FACING = (typeof globalThis !== 'undefined' && globalThis.SIDE_FACING) || { on: true, minFacing: 0.15, fullFacing: 0.45, cut: 0 };
  if(typeof globalThis !== 'undefined') globalThis.SIDE_FACING = SIDE_FACING;
  SIDE_FACING.cut = 0;
  let _sideVis = 1;                 // 마지막 sideMeasuredZ의 보이는 정도(0~1) — 보정량에 곱함
  function sideFacing(angle, fe){
    /* (2026-12-07) 반영 비율(usableSideViews)과 같은 각도 — 예전엔 여기만 PnP를 따로 읽어 두 판정이 다른 각도를 썼음 */
    let yd = 0; try{ yd = getViewYawDeg(angle); }catch(e){ return 1; }
    const th = yd * Math.PI/180, nx = fe.localX / Math.max(1e-6, ELL_A), nz = Math.max(0, fe.frontZ) / Math.max(1e-6, ELL_C);
    const nl = Math.hypot(nx, nz) || 1;
    return (-Math.sin(th) * nx + Math.cos(th) * nz) / nl;
  }
  /* (2026-12-06e) 측면 실측 = 삼각측량(정면 점 시선 × 옆 사진 같은 점) — 사용자: 단발 여자 "코라인이 좀 납작" · 남자 "오른쪽 얼굴이 안으로"
     예전 실측은 옆 사진 점 하나를 그 사진 시선으로 <b>두상 타원체 겉면</b>에 쏜 z(projectImagePointToHead) — 타원체보다 앞에 있는 코·광대는 늘 타원체 면으로 끌려 들어감.
     1831·1848(여자): 코끝 측면보정 −0.086~−0.096(−1.7cm) · 같은 사진 삼각측량은 코가 눈꼬리보다 4.7~5.7cm 앞(MediaPipe 4.6cm)과 맞음.
     카메라는 59 HAIR_CAM_FIT이 맞춘 것(헤어와 같은 카메라). 절대 깊이(시선 방향 기준)는 사진 두 장으로 못 정하므로 정면 추정과의 차의 중앙값을 빼서 맞춤 — 모양(코 대 볼)만 씀.
     되돌리기 FACE_SIDE_TRI.on=false */
  /* (2026-12-06g) 사용자: "왜 다 턱들이 튀어나왔어" — 턱 측면보정 +0.294/+0.353(5.7/6.8cm 앞) · 왼뺨 −0.228/−0.284(4.4/5.5cm 뒤).
     얼굴 윤곽 점(턱끝 152·뺨 234/454 등 FACE_OVAL)은 MediaPipe가 <b>그 사진에서 보이는 테두리</b>에 놓음 — 45° 사진의 턱 테두리는
     정면의 턱끝과 다른 살 위 점이라 같은 점으로 삼각측량하면 깊이가 수 cm 틀림. 윤곽 점은 안 씀(안쪽 점: 눈·코·입·눈썹만) →
     윤곽은 정면 추정 + 이웃 보정 번짐으로. 남은 점도 정면 추정과 maxCm 넘게 다르면 버리고 배지에 셈 */
  /* (2026-12-07) 기본 켬 — 기록으로 유효 확인된 경로(롤·피치 세운 카메라 + 삼각측량). 타원체 면 투영은 FACE_SIDE_TRI.on=false 로만 */
  const FACE_SIDE_TRI = (typeof globalThis !== 'undefined' && globalThis.FACE_SIDE_TRI) || { on: true, minVis: 0.6, skipOval: true, maxCm: 2.5 };
  const FACE_OVAL_IDX = new Set([10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109]);
  if(typeof globalThis !== 'undefined') globalThis.FACE_SIDE_TRI = FACE_SIDE_TRI;
  const _triByView = {}, _triWarned = {};
  /* 최종 메쉬와 같은 기준(faceBaseZLocal × FACE_Z_TO_SKULL + 굴곡) — 예전 frontEstimatedZOf는 헐 타원체 기준이라
     측면보정을 "타원체 기준 차"로 재고 "두개골 기준면" 위에 더해 턱(타원체가 아래서 급히 물러나는 자리)이 +5~7cm 튀어나왔음 */
  function preZOf(i){
    const p = raw[i]; const lx = projector.toMeshX(p.x), ly = projector.toMeshY(p.y) - 0.15;
    return faceBaseZLocal(lx, ly) * FACE_Z_TO_SKULL + Math.max(0, 1 - distSqFromBound(i)) * (Z_SIGN * p.z * projector.bX * Z_DEPTH_SCALE);
  }
  function triFor(angle){
    if(!FACE_SIDE_TRI.on || typeof HAIR_CAM_FIT === 'undefined' || !HAIR_CAM_FIT.triZ) return null;
    if(_triByView[angle] !== undefined) return _triByView[angle];
    /* (2026-12-07) 메쉬는 정면 사진(카메라) 틀로 짓고 마지막에 정면 카메라 R로 세움 → 깊이도 카메라 틀(시선 깊이 t). 정면 R을 못 쓰면 예전(모델 z) */
    const camFrame = !!(HAIR_CAM_FIT.triT && FACE_FRONT_POSE.on && FACE_FRONT_POSE.useCamR && HAIR_CAM_FIT.frontR && HAIR_CAM_FIT.frontR());
    let z = null; try{ z = camFrame ? HAIR_CAM_FIT.triT(angle) : HAIR_CAM_FIT.triZ(angle); }catch(e){ z = null; }
    if(!z || z.length < vertCount){ _triByView[angle] = null; return null; }
    const diffs = [];
    for(let i=0;i<vertCount;i++){ if(!raw[i] || !(z[i] === z[i])) continue; const fe = frontEstimatedZOf(raw[i]);
      const f = sideFacing(angle, fe), vis = (f - SIDE_FACING.minFacing) / Math.max(1e-6, SIDE_FACING.fullFacing - SIDE_FACING.minFacing);
      if(vis >= FACE_SIDE_TRI.minVis) diffs.push(preZOf(i) - z[i]); }
    if(diffs.length < 40){ _triByView[angle] = null; return null; }
    diffs.sort((a,b)=>a-b); const off = diffs[diffs.length>>1], out = new Float64Array(vertCount);
    const cmU = (typeof modelCmPerUnit === 'function' ? modelCmPerUnit() : 19.3) || 19.3, lim = (FACE_SIDE_TRI.maxCm ?? 2.5) / cmU;
    let nOval = 0, nFar = 0;
    for(let i=0;i<vertCount;i++){
      out[i] = z[i] + off;
      if(FACE_SIDE_TRI.skipOval && FACE_OVAL_IDX.has(i)){ out[i] = NaN; nOval++; continue; }
      if(raw[i] && out[i] === out[i] && Math.abs(out[i] - preZOf(i)) > lim){ out[i] = NaN; nFar++; }
    }
    if(nFar > vertCount * 0.1) FALLBACK.hit('얼굴', angle + ' 삼각측량 크게 어긋남', nFar + '점이 정면 추정과 ' + (FACE_SIDE_TRI.maxCm ?? 2.5) + 'cm 넘게 달라 뺌 — 카메라·점 대응 의심');
    _triByView[angle] = out; FACE_SIDE_TRI.last = FACE_SIDE_TRI.last || {}; FACE_SIDE_TRI.last[angle] = { off, n: diffs.length, oval: nOval, far: nFar };
    return out;
  }
  function sideMeasuredZ(idx, sides){
    const perView = [];
    _sideVis = 1;
    const fe = SIDE_FACING.on && raw[idx] ? frontEstimatedZOf(raw[idx]) : null;
    let visMax = 0;
    for(const s of sides){
      const sidePt = s.raw[idx];
      if(!sidePt) continue;
      let vis = 1;
      if(fe){
        const f = sideFacing(s.angle, fe);
        vis = clamp((f - SIDE_FACING.minFacing) / Math.max(1e-6, SIDE_FACING.fullFacing - SIDE_FACING.minFacing), 0, 1);
        if(vis <= 0){ SIDE_FACING.cut++; continue; }   // 그 사진에선 가려진 자리 — 지어낸 랜드마크
      }
      const tri = triFor(s.angle);
      /* 삼각측량 실패 시 타원체 면으로 몰래 대신하지 않음(그게 문제를 가려 왔음) — 이 사진은 보정에서 빼고 경고. 예전 방식은 FACE_SIDE_TRI.on=false 로만 */
      if(!tri && FACE_SIDE_TRI.on){ if(!_triWarned[s.angle]){ _triWarned[s.angle]=1; FALLBACK.hit('얼굴', s.angle + ' 측면보정 못 함', '삼각측량 실패(카메라/랜드마크) — 이 사진은 빼고 정면 추정 깊이 그대로'); } continue; }
      const world = tri ? { z: tri[idx] } : projectImagePointToHead(s.angle, sidePt.x, sidePt.y, widthFactor, heightFactor);
      if(!world || !(world.z === world.z)) continue;              // 타원 밖 → 이 뷰선 실측 불가
      perView.push({ z: world.z, confidence: s.confidence, trust: s.trust, w: sideDepthWeight(s) * vis });
      if(vis > visMax) visMax = vis;
    }
    if(!perView.length) return null;
    _sideVis = fe ? visMax : 1;
    if(perView.length === 2){
      const [a,b] = perView;
      const disagree = Math.abs(a.z - b.z) > 1.2*ELL_C || (a.z*b.z < 0 && Math.abs(a.z)>0.15*ELL_C && Math.abs(b.z)>0.15*ELL_C);
      if(disagree) return null;
    }
    const wSum = perView.reduce((s,v)=>s+v.w, 0);
    if(!(wSum > 0)) return null;        // 무게가 0이면 평균이 정의되지 않는다
    const zSum = perView.reduce((s,v)=>s+v.z*v.w, 0);
    return zSum / wSum;
  }
  const _triTarget = new Float64Array(vertCount).fill(NaN), _triW = new Float64Array(vertCount);
  function computeFullProfileDepthMap(){
    const map = new Float32Array(vertCount).fill(NaN);
    const sides = usableSideViews();
    if(!sides.length){ FALLBACK.hit('얼굴', '측면 사진 없음', '쓸 만한 옆 사진이 없어 얼굴 깊이는 전부 MediaPipe 정면 추정'); return map; }
    for(let i=0;i<vertCount;i++){
      if(distSqFromBound(i) > 1) continue; // 얼굴 경계 밖(뺨 끝·귀)은 front 유지(측면서도 원근으로 뭉개짐)
      const realZ = sideMeasuredZ(i, sides);
      if(realZ === null) continue;         // 측면 실측 없음/모순 → front 유지(NaN)
      if(FACE_SIDE_TRI.on && Object.keys(_triByView).some(k => _triByView[k])){ _triTarget[i] = realZ; _triW[i] = _profileTrust * _sideVis; }
      // (2026-08-31) 각도 신뢰도만큼만 반영 — 위 PROFILE_YAW_GATE 주석 참고.
      map[i] = clamp((realZ - frontEstimatedZOf(raw[i]).frontZ) * _profileTrust * _sideVis,
                     -0.6*ELL_C, 0.6*ELL_C);
      _fullProfileHitCount++;
    }
    return map;
  }
  function computeProfileDepthCorrections(){
    const out = [];
    const sides = usableSideViews();
    if(!sides.length) return out; // 좌/우 둘 다 없거나 신뢰도 낮음 — 보정 없이 기존 방식 유지
    PROFILE_DEPTH_ANCHORS.forEach(anchor=>{
      const { localX, yLocal, frontZ } = frontEstimatedZOf(raw[anchor.idx]);
      const realZ = sideMeasuredZ(anchor.idx, sides);
      if(realZ === null) return;    // 실측 불가/좌우 모순 — 이 지점은 보정 건너뜀
      out.push({ idx: anchor.idx, localX, yLocal,
                 // (2026-08-31) 전체맵과 <b>같은</b> 신뢰도 계수를 쓴다(두 경로가
                 // 갈리면 얼굴에 또 단차가 생긴다 — 아래 "세로 2줄" 항목 참고).
                 deltaZ: clamp((realZ - frontZ) * _profileTrust * _sideVis, -0.6*ELL_C, 0.6*ELL_C) });
    });
    return out;
  }
  const profileDepthCorrections = computeProfileDepthCorrections();
  const fullProfileDepthMap = USE_FULL_PROFILE_DEPTH ? computeFullProfileDepthMap() : null;
  /* 코끝(1)·턱(152)·이마(10)·미간(168)·왼뺨(234) 다섯 자리만 항별로 들여다본다.
     전 정점을 찍으면 로그가 못 읽을 만큼 길어지고, 이 다섯이면 앞뒤가 갈린다. */
  const _ZDBG = { 1:null, 152:null, 10:null, 168:null, 234:null };
  /* (2026-09-12) 정점마다 <b>기준면 항만</b> 따로 남긴다 — [이마이음매]가 쓴다.
     _ZDBG는 다섯 점뿐이라 윗줄 전체를 못 본다. 468칸 Float32 = 1.9KB. */
  const _faceBaseZ = new Float32Array(vertCount).fill(NaN);

  /* ── 굴곡 배율을 <b>cm 자</b>로 맞춘다 (2026-08-31) ──────────────────────────
     Z_DEPTH_SCALE = 1.0은 "MediaPipe z를 그대로 쓴다"는 뜻인데, MediaPipe의 z는
     <b>축척이 정의돼 있지 않다</b>(공식 문서도 "x와 대략 같은 축척"까지만 말한다).
     사람·촬영거리·모델 버전마다 진폭이 달라서 상수 하나로는 어떤 손님은 코가 서고
     어떤 손님은 안 선다 — 위 게이트를 고쳐 굴곡이 <b>지워지지 않게</b> 만들어도,
     남은 굴곡이 원래 작으면 화면은 여전히 판때기다.

     그래서 상수를 고정하지 말고 <b>결과를 재서</b> 맞춘다. 경계 안 정점의 굴곡
     분포에서 (상위 2% − 중앙값)을 "코가 뺨보다 얼마나 나왔나"로 보고,
     faceRulerCmPerUnit이 주는 cm/단위로 환산해서 목표(성인 평균 코 돌출 ≈2.0cm)에
     못 미치면 그만큼만 키운다.
     · <b>줄이지는 않는다</b>(gain ≥ 1) — 원래 충분히 나온 얼굴을 이 보정이 뭉개면
       안 된다. 이 함수가 고치려는 증상은 "평평하다" 한 방향뿐이다.
     · 상한 3배 — 잡티·안경 반사로 z가 튀는 얼굴에서 코가 폭발하는 것을 막는 안전선.
     · 중앙값을 기준으로 삼는 이유: 평균은 코 하나에 끌려간다. 얼굴 대부분은
       뺨·이마라 중앙값이 곧 "굴곡 0인 면"이다.
     ⚠ 이 배율은 <b>굴곡 항에만</b> 걸린다. 기준면(타원면)에 걸면 두상 자체가
       앞뒤로 늘어나 두피·헤어 투영면과 어긋난다(FACE_Z_TO_SKULL 주석과 같은 이유).
     되돌리기: FACE_RELIEF_FIX.on = false */
  const FACE_RELIEF_FIX = { on: true, targetCm: 2.0, maxGain: 3.0 };
  let reliefGain = 1, _reliefCmBefore = null;
  if(FACE_RELIEF_FIX.on){
    const rs = [];
    for(let i=0;i<vertCount;i++){
      if(!inFaceBound(i)) continue;
      rs.push(Z_SIGN * raw[i].z * projector.bX * Z_DEPTH_SCALE);
    }
    if(rs.length > 20){
      rs.sort((a,b)=>a-b);
      const med = rs[Math.floor(rs.length*0.50)];
      const hi  = rs[Math.floor(rs.length*0.98)];
      let cmPerUnit = 16.4;                       // 자 계산 실패 시 이 파일의 통상값
      try{ const r = faceRulerCmPerUnit(faceMetrics); if(r && r.x > 1) cmPerUnit = r.x; }catch(e){FALLBACK.err('12a:2920',e)}
      _reliefCmBefore = Math.max(0, hi - med) * cmPerUnit;
      if(_reliefCmBefore > 0.05){
        reliefGain = clamp(FACE_RELIEF_FIX.targetCm / _reliefCmBefore, 1, FACE_RELIEF_FIX.maxGain);
      }
    }
  }

  /* ── (2026-10-27) 360 옆얼굴 윤곽으로 정중선 깊이 ─────────────────────────
     사용자: "안면을 그릴 때 90도 사진도 포함시켜서 좀 더 정밀한 안면이 나오도록."
     좌·우 기준 사진은 ±34° 안팎이라 위 PROFILE_YAW_GATE(35~55°)에 걸려 측면 깊이를 못 씀 → 지금까지 얼굴 깊이는
     정면 사진의 MediaPipe z(굴곡)뿐이었음. 360 세트에는 진짜 옆모습이 있는데, 옆모습에서는 얼굴 인식이 안 잡혀(랜드마크 없음)
     위 측면 경로(sideMeasuredZ)로는 못 씀.
     그래서 랜드마크 대신 <b>사람 윤곽의 앞쪽 선</b>(= 옆얼굴 선: 이마·미간·코·입술·턱)을 씀(13b VIEWS360.faceProfiles).
       세로 맞추기 = 정수리(사람 윤곽 맨 위)와 턱(옆선이 목으로 가파르게 들어가는 줄)을 정면의 정수리·턱 랜드마크에 맞춤
                    (턱을 못 믿으면 VIEWS360 배율) — 옆 사진 1px = 정면 k px
       깊이     = 그 줄의 앞쪽 끝 × k → 정면 투영기와 같은 자(bX)로 메쉬 단위
       기준     = 깊이의 원점은 모르므로 정중선 정점들에서 "지금 깊이 − 옆선 깊이"의 중앙값만큼 옮김(얼굴 전체 위치는 그대로,
                  코 높이·입술·턱 끝의 <b>모양</b>만 옆선으로)
       퍼뜨리기 = 정중선에서 잰 보정을 같은 높이의 정점에 좌우 가우시안(sigmaCm)으로 · 얼굴 경계에서는 0(두피와 이음매 유지)
     앞쪽 끝이 머리카락인 줄(앞머리가 이마를 덮음)은 안 씀. 진단: [360 뷰] 콘솔 VIEWS360.lines() · FACE_BUILD.prof360
     끄기 FACE_PROFILE360.on = false */
  function zTermsNoP360(i){
    const p = raw[i];
    const localX = projector.toMeshX(p.x);
    const yLocal = projector.toMeshY(p.y) - 0.15;
    const reliefZLocal = Z_SIGN * p.z * projector.bX * Z_DEPTH_SCALE * reliefGain;
    const blendWeight = Math.max(0, 1 - distSqFromBound(i));
    let pc = 0;
    if(fullProfileDepthMap && !Number.isNaN(fullProfileDepthMap[i])) pc = fullProfileDepthMap[i];
    else for(let k=0;k<profileDepthCorrections.length;k++){
      const c = profileDepthCorrections[k];
      const ddx = localX - c.localX, ddy = yLocal - c.yLocal;
      pc += Math.exp(-(ddx*ddx+ddy*ddy) / (2*PROFILE_DEPTH_FALLOFF_SIGMA*PROFILE_DEPTH_FALLOFF_SIGMA)) * c.deltaZ;
    }
    return { localX, yLocal, z: faceBaseZLocal(localX, yLocal) * FACE_Z_TO_SKULL + blendWeight * reliefZLocal + pc };
  }
  const prof360Map = (function(){
    FACE_BUILD.prof360 = null;
    const P = (typeof FACE_PROFILE360 !== 'undefined') ? FACE_PROFILE360 : null;
    if(!P || !P.on){ FACE_BUILD.prof360 = { why: '꺼짐(FACE_PROFILE360.on=false)' }; return null; }
    let list = null;
    try{ list = (typeof VIEWS360 !== 'undefined' && VIEWS360.faceProfiles) ? VIEWS360.faceProfiles() : null; }catch(e){ list = null; }
    let why = [];
    if(!list || !list.length){ const B = baseSideProfiles(); list = B.out; why = B.why; }
    if(!list.length){ FACE_BUILD.prof360 = { why: '윤곽으로 잴 사진 없음 — ' + why.join(' · ') }; console.log('[얼굴 옆윤곽] ' + FACE_BUILD.prof360.why); return null; }
    const fmk = state.hairMasks && state.hairMasks.front;
    const ref = (typeof VIEWS360 !== 'undefined') ? (VIEWS360.ref || VIEWS360._measure(fmk)) : null;
    if(!fmk || !ref || !(ref.top >= 0) || typeof lm.chinY !== 'number'){ FACE_BUILD.prof360 = { why: '정면 정수리·턱을 못 잼' }; return null; }
    const fw = fmk.w, fh = fmk.h, topF = ref.top, chinF = lm.chinY * fh;
    if(!(chinF - topF > 8)){ FACE_BUILD.prof360 = { why: '정면 정수리→턱이 너무 짧음' }; return null; }
    const best = list[0].prof.score;
    const use = list.filter(q => q.prof.score >= (P.minScore || 0) && q.prof.score >= best * (P.pairFrac || 0.7)).slice(0, 2);
    if(!use.length){ FACE_BUILD.prof360 = { why: '옆모습답지 않음(점수 ' + best.toFixed(3) + ' < ' + P.minScore + ')' }; return null; }
    const MID = [10,151,9,8,168,6,197,195,5,4,1,19,94,2,164,0,11,12,13,14,15,16,17,18,200,199,175,152];
    const cur = MID.map(zTermsNoP360);
    const views = [], capped = [];
    let cmU0 = 16.4; try{ const r0 = faceRulerCmPerUnit(faceMetrics); if(r0 && r0.x > 1) cmU0 = r0.x; }catch(e){FALLBACK.err('12a:2975',e)}
    use.forEach(q => {                                               // (2026-12-25) 규칙 하나 — 위 FACE_OUTLINE 배너 ①
      const pr = q.prof, kFront = projector.bX / fw * cmU0;           // 정면 1px = kFront cm
      let k = (chinF - topF) / Math.max(1e-6, (pr.chin - pr.top) * pr.ky), kSrc = '정수리·턱';
      if(!(k > 0.5 && k < 2.5) && q.ratio > 0){ k = q.ratio; kSrc = '360 배율'; }
      if(!(k > 0.5 && k < 2.5)) return;
      const sn = Math.sin((q.yaw || 90) * Math.PI / 180), s0 = 1 / (k * kFront);   // 옆 사진 px / cm
      const A = MID.map((idx, j) => ({ u: cur[j].z * cmU0 * sn, y: (raw[idx].y * fh - topF) * kFront }));
      const F = y => { const yr = (pr.top * pr.ky + y) / pr.ky, y0 = Math.floor(yr), fr = yr - y0; if(y0 < 0 || y0 + 1 >= pr.mh || pr.HF[y0] || pr.HF[y0+1]) return NaN; return (pr.F[y0] * (1 - fr) + pr.F[y0+1] * fr) * pr.kx; };
      const R = fitSideOutline(A, F, s0, { sigma: FACE_OUTLINE.sigmaCm });
      if(!R || R.seen < FACE_OUTLINE.minSeen || R.inl < FACE_OUTLINE.minFit){ capped.push(q.key + ' 윤곽이 얼굴에 안 맞음' + (R ? '(보임 ' + Math.round(R.seen*100) + '% · 맞음 ' + Math.round(R.inl*100) + '%)' : '')); return; }
      const mx = R.dz.reduce((m, v) => v === v ? Math.max(m, Math.abs(v / sn)) : m, 0);
      if(P.maxCm > 0 && mx > P.maxCm){ capped.push(q.key + ' ' + mx.toFixed(1) + 'cm'); return; }   // (2026-10-28) 옆모습 아님
      views.push({ key: q.key + ' 기울기 ' + (R.q[1] * 180 / Math.PI).toFixed(1) + '°', kSrc, k: k / Math.exp(R.q[0]), zs: R.dz.map((v, j) => cur[j].z + v / sn / cmU0) });
    });
    if(!views.length){ FACE_BUILD.prof360 = { why: capped.length ? '뺌(상한 ' + P.maxCm + 'cm) — ' + capped.join(' · ') : '옆 사진 줄을 정면에 못 맞춤(배율 범위 밖·앞머리)' }; return null; }
    let cmU = cmU0;
    const lim = 0.6 * ELL_C, samp = [];
    MID.forEach((idx, j) => {
      let s = 0, n = 0; views.forEach(v => { if(v.zs[j] === v.zs[j]){ s += v.zs[j]; n++; } });
      if(!n) return;
      samp.push({ y: cur[j].yLocal, x: cur[j].localX, d: clamp(s / n - cur[j].z, -lim, lim), idx });
    });
    if(samp.length < 6){ FACE_BUILD.prof360 = { why: '맞춘 정중선 점 ' + samp.length + '개(6 필요)' }; return null; }
    samp.sort((a, b) => b.y - a.y);
    function at(y){                                                   // 높이로 보간(위→아래)
      if(y >= samp[0].y) return samp[0];
      const L = samp[samp.length - 1]; if(y <= L.y) return L;
      for(let t = 0; t + 1 < samp.length; t++){
        const A = samp[t], B = samp[t+1];
        if(y <= A.y && y >= B.y){ const u = (A.y - y) / Math.max(1e-9, A.y - B.y); return { x: A.x + (B.x - A.x) * u, d: A.d + (B.d - A.d) * u }; }
      }
      return L;
    }
    const sg = (P.sigmaCm || 1.8) / cmU, map = new Float32Array(vertCount);
    for(let i = 0; i < vertCount; i++){
      const bw = Math.max(0, 1 - distSqFromBound(i)); if(!(bw > 0)) continue;
      const lx = projector.toMeshX(raw[i].x), yl = projector.toMeshY(raw[i].y) - 0.15, m = at(yl), dx = lx - m.x;
      map[i] = m.d * bw * Math.exp(-dx * dx / (2 * sg * sg));
    }
    const ds = samp.map(q => Math.abs(q.d)).sort((a, b) => a - b), nz = samp.filter(q => q.idx === 1)[0];
    FACE_BUILD.prof360 = { used: views.map(v => v.key + '(' + v.kSrc + ' ×' + v.k.toFixed(2) + ')').join(' + ') + (capped.length ? ' (뺌: ' + capped.join(' · ') + ')' : ''), n: samp.length,
      medCm: (ds[ds.length >> 1] * cmU).toFixed(2), maxCm: (ds[ds.length - 1] * cmU).toFixed(2), noseCm: nz ? (nz.d * cmU).toFixed(2) : '-' };
    console.log('[얼굴 옆윤곽] ' + FACE_BUILD.prof360.used + ' · 정중선 ' + samp.length + '점 · 보정 중앙 ' + FACE_BUILD.prof360.medCm + 'cm · 최대 ' + FACE_BUILD.prof360.maxCm + 'cm · 코끝 ' + FACE_BUILD.prof360.noseCm + 'cm');
    return map;
  })();

  const positions = new Float32Array(vertCount*3);
  const uvs = new Float32Array(vertCount*2);
  for(let i=0;i<vertCount;i++){
    const p = raw[i];
    // localX/yLocal: 두상 중심(0, 0.15, 0) 기준 로컬 좌표(회전 전) — projectImagePointToHead
    // 와 동일하게 "그 뷰가 정면이라고 가정했을 때"의 평면좌표를 먼저 구한다.
    const localX = projector.toMeshX(p.x);
    const yLocal = projector.toMeshY(p.y) - 0.15;
    const surfaceZLocal = ellipsoidZ(localX, yLocal);
    // (2026-08-31) reliefGain — 위 FACE_RELIEF_FIX 주석 참고. 기본값은 1이라
    // 그 스위치를 끄면 예전과 <b>산술까지 동일</b>하다.
    const reliefZLocal = Z_SIGN * p.z * projector.bX * Z_DEPTH_SCALE * reliefGain;
    // 블렌드: 경계(distSq=1)에서 0(=타원 표면값 그대로, 이음새 없이 밀착),
    // 중심(distSq=0)에서 1(=실측 굴곡 전부 반영). 필터링에 쓰는 것과 같은
    // 타원이라 딱 경계선에서 자연스럽게 표면값과 일치함.
    const blendWeight = Math.max(0, 1 - distSqFromBound(i));
    // 좌/우 측면 실측 보정. 전체맵(USE_FULL_PROFILE_DEPTH)에 이 정점의 직접
    // 실측이 있으면 그 값을 그대로 쓰고(정점별 실측 우선), 없으면 기존 3앵커
    // 가우시안 확산으로 폴백 — 확산은 실측이 아예 없던 정점을 코/턱/이마
    // 실측의 "번짐"으로 근사하던 것이므로, 직접 실측이 있으면 확산보다 정확.
    /* ⚠ 미해결 (2026-07-27, 세부작업으로 미룸) — 얼굴에 <b>세로로 진한 띠 2줄</b>.
       사용자: "안에서 작업할 때도 세로로 좀 진한 부분이 있었어. 2군데 정도."
       (밖에서 찍을 때 생기는 흩뿌린 잡티와는 다른, 이전부터 있던 증상이다.)
       원인은 바로 아래 분기다. 정점마다 깊이 보정을 <b>두 가지 다른 공식</b>으로
       구한다 — 측면에서 직접 실측된 정점은 그 값을 그대로, 아닌 정점은 3앵커
       가우시안 확산으로. 두 값이 경계에서 이어지지 않아 <b>깊이에 단차</b>가 생기고,
       그 주름이 빛을 다르게 받아 띠로 보인다.
       실측 정점은 좌·우 측면 사진이 볼 수 있는 영역이라, 그 경계가 양 볼을 따라
       세로로 내려온다 → 정확히 "세로 2줄"(로그: 측면 실측 기여 정점 222/468).
       고칠 방향: 분기로 값을 고르지 말고 <b>보정값 배열을 먼저 다 만든 뒤</b>
       메쉬 인접(FACE_MESH_TRI_V로 만든 이웃 관계)으로 몇 회 라플라시안 평활을
       걸어 단차를 녹인다. 어느 쪽이 실측인지 구분할 필요 없이 경계만 부드러워진다. */
    let profileCorrectionZ = 0;
    if(fullProfileDepthMap && !Number.isNaN(fullProfileDepthMap[i])){
      profileCorrectionZ = fullProfileDepthMap[i];
    } else {
      for(let k=0;k<profileDepthCorrections.length;k++){
        const c = profileDepthCorrections[k];
        const ddx = localX - c.localX, ddy = yLocal - c.yLocal;
        const w = Math.exp(-(ddx*ddx+ddy*ddy) / (2*PROFILE_DEPTH_FALLOFF_SIGMA*PROFILE_DEPTH_FALLOFF_SIGMA));
        profileCorrectionZ += w * c.deltaZ;
      }
    }
    /* (2026-08-17 c) 기준면만 두개골로 옮긴다 — 근거는 위 FACE_Z_TO_SKULL 주석.
       (2026-09-13) 깊이뿐 아니라 <b>폭·세로도</b> 두개골 자로 — 위 FACE_RULER_FIT 주석.
       surfaceZLocal(헐 자)은 그대로 둔다: frontEstimatedZOf의 잔차 기준이라 건드리면
       측면 실측 정점만 옛 면으로 끌려간다. */
    const baseSurf = faceBaseZLocal(localX, yLocal);
    const baseTerm = baseSurf * FACE_Z_TO_SKULL;
    const reliefTerm = blendWeight * reliefZLocal;
    if(_triTarget[i] === _triTarget[i]) profileCorrectionZ = clamp((_triTarget[i] - baseTerm - reliefTerm) * _triW[i], -0.6*ELL_C, 0.6*ELL_C);   // 실측 정점: 최종 z = 실측 z (같은 기준으로 차)
    const localZ = baseTerm + reliefTerm + profileCorrectionZ + (prof360Map ? prof360Map[i] : 0);   // (2026-10-27) 360 옆얼굴 윤곽
    /* [진단] 세 항을 따로 남긴다 — "코가 나온 건가 이마가 들어간 건가"를
       눈이 아니라 숫자로 가른다. 타원면z와의 차가 곧 함몰/돌출 깊이다. */
    _faceBaseZ[i] = baseTerm;
    if(_ZDBG[i] !== undefined) _ZDBG[i] = { surf: baseSurf, surfHull: surfaceZLocal, base: baseTerm,
      relief: reliefTerm, prof: profileCorrectionZ, z: localZ,
      measured: !!(fullProfileDepthMap && !Number.isNaN(fullProfileDepthMap[i])) };
    // front는 회전 없이 그대로 월드 좌표로 씀 — 위 되돌림 항목 참고(회전을
    // 걸면 코처럼 튀어나온 점이 지렛대처럼 크게 밀려서 "막대기에 매달린"
    // 모양이 됨. 나머지 두상 시스템도 front 자신의 실측 회전은 쓰지 않음).
    positions[i*3+0] = localX;
    positions[i*3+1] = yLocal + 0.15; // 중심 오프셋 복원
    positions[i*3+2] = localZ;
    uvs[i*2+0] = p.x;
    uvs[i*2+1] = 1 - p.y; // 이미지 y(아래로 증가) → UV v(위로 증가) 반전
  }
  /* ══════════════════════════════════════════════════════════════════
     [이마이음매] 얼굴 윗줄과 두개골 구 사이가 뜨는가 (2026-09-12)
     ─────────────────────────────────────────────────────────────────
     사용자: "두상이랑 안면부의 이마랑 이어지는 게 당연한 거거덩? 근데 어느쪽이
     잘못되어잇는건지 간격이 떠."
     같은 말을 8/17에도 하셨고("두피면 색깔은 픽셀에서 뽑아서 넣어. 근데 안면부하고
     이어지지 않아"), 9/09에도 하셨다("이마 위도 색깔 그런대로 괜찮아. <b>그런데
     틈은 아직 있고</b>"). 두 번 다 <b>색</b>만 고쳤다 — 위 SCALP_SKIN 배너가
     "이음매(틈)가 <b>색으로는</b> 사라진다"고 스스로 적어 둔 그대로다.

     이번엔 고치기 전에 <b>잰다</b>. 재는 것은 딱 하나 — 얼굴 메쉬 맨 윗줄
     정점에서, 같은 (x,y)의 두 표면 z가 얼마나 벌어지는가:
         얼굴면  = surfaceZLocal × FACE_Z_TO_SKULL   (여기서 쓴 기준면 그대로)
         두개골면 = skull.c·kIn · √(1 − (x/(a·kIn))² − (y/(b·kIn))²)
     ⚠ 굴곡(relief)·측면보정은 <b>일부러 뺀다</b>. 그건 기준면에서 벗어난 잔차라
       이마에서도 0이 아니고, 섞으면 "면이 어긋난 것"과 "이마가 원래 들어간 것"을
       못 가른다. 우리가 묻는 건 두 <b>기준면</b>이 같은 면인가다.

     읽는 법 — 이게 이 로그의 전부다:
       · 틈이 어디서나 <b>일정</b>하고 skull.c×(1−kIn)과 같다 → drawInset이 살아
         있는 것(①). depthOffset이 안 먹은 것이니 그 스위치 한 줄이다.
       · 틈이 자리마다 다르고 <b>이마 꼭대기(가운데 위)에서 제일 크다</b> → 두 타원이
         서로 다른 자인 것(②). 얼굴은 ellAForFace(넓힌 폭)·ELL_B·ELL_C를 쓰고
         두개골은 skull.a/b/c를 쓴다 — 깊이(c)만 FACE_Z_TO_SKULL로 맞췄고 폭·세로는
         안 맞췄다. 곡률이 센 이마 꼭대기에서 그 차가 제일 크게 벌어진다.
       · 틈이 <b>음수</b>면 얼굴이 두개골 <b>안으로</b> 들어간 것 — 그러면 화면에
         보이는 띠는 틈이 아니라 두개골 면이 얼굴을 뚫고 나온 것이다.
     ── 9/12 로그를 읽고 나서 (2026-09-13) ─────────────────────────────
     실기기 로그:
         [이마이음매] 얼굴 윗줄 <b>5점</b> · 틈 중앙값 +0.0074 (0.14cm)
                      (최소 0.0025 · 최대 0.0190) · + = 얼굴이 두개골보다 앞
           가운데(|x|<0.09) 0.0034 · 가장자리(|x|>0.20) <b>NaN</b>
           → "일정한 틈입니다(가운데·가장자리 차 NaN)"
     ⚠ 이 판정은 <b>틀렸다</b>. 그리고 틀린 이유가 위 "읽는 법"이 아니라
       <b>재는 쪽</b>에 있었다 — 세 군데다.
       ① 띠가 종이처럼 얇았다. band = yTopMost − |yTopMost|×0.15는 "위에서 15%"가
          아니라 "<b>원점에서의 거리</b>의 15%"다. 얼굴 윗줄이 원점 근처면 띠가
          0에 수렴한다 → 표본 5점.
       ② 가장자리 칸이 비었다. |x| > skull.a×0.55 = 0.20인데, 그 5점은 이마
          꼭대기라 |x|가 0.09를 겨우 넘는다 → out=[] → gOut=<b>NaN</b>.
       ③ NaN이 판정을 삼켰다. `spread > |med|×0.30`은 spread가 NaN이면 <b>false</b>라,
          "못 가른다"가 조용히 "<b>일정한 틈</b>"으로 떨어진다. 못 잰 것을
          쟀다고 말한 자리다.
     그 5점만 봐도 답은 이미 나와 있었다: <b>최소 0.0025 → 최대 0.0190</b>은 7.6배다.
     일정한 틈이 7.6배로 변할 수는 없다. 가운데 0.0034 < 중앙값 0.0074도 같은 말이다
     — 틈은 <b>중심에서 멀수록 커진다</b>. 그게 ②의 지문이다.

     숫자로도 닫힌다. 같은 로그에서 ELL_A=0.417 · ellAForFace=0.417 ·
     FACE_Z_TO_SKULL=0.870이고, 판정이 쓴 문턱에서 skull.a = 0.20/0.55 ≈ 0.364.
     즉 skull.a/ellAForFace = 0.873 ≈ 0.870 — 두피 타원은 헐 타원을 <b>세 축 모두</b>
     0.87배 한 닮은꼴이다. 그런데 얼굴 기준면은 깊이만 0.87배 하고 폭·세로는
     헐 것을 그대로 쓴다:
         얼굴면  = skull.c·√(1 − (x/ellA)²   − (y/ELL_B)²)
         두개골면 = skull.c·√(1 − (x/skull.a)² − (y/skull.b)²)
     반지름이 0이 아닌 한 앞쪽이 항상 크다 = 얼굴이 늘 <b>앞</b>이고, 중심에서
     멀수록 벌어진다. 로그의 부호(+)·경향(중심<중앙값<최대)과 정확히 같다.
     ⇒ ①(drawInset)도 "기준면이 통째로 밀림"도 아니다. <b>②, 두 타원이 다른 자</b>다.

     ── 그래서 무엇을 고쳤나 ───────────────────────────────────────────
     (가) <b>재는 쪽</b>을 먼저 고친다 — 위 ①②③. 띠를 얼굴 y 범위로 잡고,
          가운데/가장자리를 <b>표본 자신의 |x| 범위</b>로 가르고(빌 수 없다),
          NaN이면 "못 가름"이라고 말하게 한다. 덤으로 틈과 반지름의 상관을
          같이 찍는다 — ②를 가리키는 건 결국 그 상관이다.
     (나) 그럼에도 <b>진단이 시킨 대로 먼저 해 본다</b> — FACE_Z_TO_SKULL이다
          (사용자: "진단값 틀린 건 알겠는데, 수치상 크지 않으니까 일단 해보고
          아니면 되돌릴 거라고"). 근거가 있다: 틈 중앙값 0.0074는 <b>0.14cm</b>이고,
          k를 그만큼 내리는 데 드는 값은 0.870→약 0.853 — 얼굴 한가운데 함몰도
          같은 0.14cm다. 눈으로 안 보일 크기라 <b>싸게 시험할 수 있는 가설</b>이다.
          ⚠ 단, ②가 맞다면 이 손잡이로는 <b>중앙값만</b> 0이 된다. 틈이 반지름을
            따라가므로 가운데는 <b>음수</b>(얼굴이 두개골 안으로)가 되고 가장자리는
            여전히 <b>양수</b>로 남는다. 그래서 아래 "고친 뒤" 로그는 중앙값이 아니라
            <b>최소·최대의 부호</b>를 보라 — 둘 다 0 근처면 ③(통째 밀림)이 맞았던
            것이고, 부호가 갈리면 ②가 맞고 이 손잡이는 되돌릴 자리다.
     (다) 고치기 전/후를 <b>같은 자로 두 번</b> 잰다. 로그 두 줄이 곧 검증이다. */
  const FACE_Z_SKULL_FIT = {
    /* (2026-09-13) <b>껐다</b>. 위 (나)가 "부호가 갈리면 되돌릴 자리"라고 적어 뒀고,
       [고친 뒤] 로그가 최소 −0.0173 · 최대 +0.0564로 정확히 그렇게 나왔다.
       이제 자 자체를 맞췄으므로(FACE_RULER_FIT) 이 손잡이는 <b>할 일이 없다</b> —
       켜 두면 이미 0인 틈을 중앙값 기준으로 또 밀어 이마를 도로 함몰시킨다.
       자 맞춤이 실패했을 때만 비교용으로 잠깐 켜 본다. */
    on: false,         // false면 예전과 <b>산술까지 동일</b> — 이게 되돌리기다
    mode: 'measured',  // 'measured' = 윗줄 틈에서 역산 · 'manual' = k를 직접 지정
    manualK: 0.853,    // mode:'manual'일 때 쓸 FACE_Z_TO_SKULL 절대값
    maxAdjust: 0.06,   // 안전대 — k를 6%보다 크게는 못 움직인다(폭주 방지)
    bandFrac: 0.15,    // 진단용 "윗줄" = 얼굴 y범위의 위 15%
  };
  const SCALP_SEAM = FACE_Z_SKULL_FIT;   // 아래 진단이 쓰는 bandFrac 한 곳만 공유
  /* 재는 일을 함수로 뺐다 — 고치기 전/후에 같은 자를 두 번 대려면 한 벌이어야 한다. */
  function measureForeheadSeam(when){
    try{
      const _sk = getDisplaySkullEllipsoid();
      const _kIn = SCALP_SKIN.depthOffset
                 ? 1
                 : ((HAIR_SCALP3D.applyToHead && HAIR_SCALP3D.drawInset > 0)
                     ? HAIR_SCALP3D.drawInset : 1);
      if(!(_sk && _sk.a > 1e-6 && _sk.b > 1e-6 && _sk.c > 1e-6)) return null;
      const sa = _sk.a*_kIn, sb = _sk.b*_kIn, sc = _sk.c*_kIn;
      /* 윗줄 = 얼굴 <b>y 범위</b>의 위 bandFrac. (옛 식은 원점 거리 기준이라
         얼굴이 원점 근처면 띠가 0으로 수렴했다 — 9/12의 5점이 그 자리다.) */
      let yTop = -Infinity, yBot = Infinity;
      for(let i=0;i<vertCount;i++){
        if(!inFaceBound(i)) continue;
        const yl = positions[i*3+1] - 0.15;
        if(yl > yTop) yTop = yl;
        if(yl < yBot) yBot = yl;
      }
      if(!isFinite(yTop) || !isFinite(yBot) || !(yTop - yBot > 1e-6)) return null;
      const band = yTop - (yTop - yBot)*SCALP_SEAM.bandFrac;
      const rows = [];
      for(let i=0;i<vertCount;i++){
        if(!inFaceBound(i)) continue;
        const lx = positions[i*3+0], yl = positions[i*3+1] - 0.15;
        if(yl < band) continue;
        const faceBase = _faceBaseZ[i];
        if(!isFinite(faceBase)) continue;
        const inside = (lx/sa)*(lx/sa) + (yl/sb)*(yl/sb);
        if(inside >= 1) continue;                  // 두개골 구 밖 — 비교 불가
        const skullZ = sc * Math.sqrt(1 - inside);
        rows.push({ i, lx, yl, u: inside, gap: faceBase - skullZ });
      }
      const cm = (typeof modelCmPerUnit === 'function' ? modelCmPerUnit() : null);
      const asCm = v => (cm && isFinite(v)) ? ' (' + (v*cm).toFixed(2) + 'cm)' : '';
      if(rows.length < 6){
        console.warn('[이마이음매' + (when ? '·' + when : '') + '] 윗줄 표본 '
          + rows.length + '점 — 6점 미만이라 <b>판정하지 않습니다</b>'
          + '(얼굴 윗줄이 두개골 구 밖으로 나갔거나 띠가 너무 얇습니다).');
        return null;
      }
      const gaps = rows.map(r=>r.gap).sort((a,b)=>a-b);
      const med = gaps[gaps.length>>1];
      const lo = gaps[0], hi = gaps[gaps.length-1];
      /* 가운데/가장자리를 <b>표본 자신의 |x| 범위</b>로 가른다 — skull.a로 가르면
         이마 꼭대기 표본에서는 가장자리 칸이 통째로 빈다(9/12의 NaN). */
      let xMax = 0;
      for(const r of rows) if(Math.abs(r.lx) > xMax) xMax = Math.abs(r.lx);
      const mid = rows.filter(r => Math.abs(r.lx) <= xMax*0.34);
      const out = rows.filter(r => Math.abs(r.lx) >= xMax*0.66);
      const avg = arr => arr.length ? arr.reduce((s,r)=>s+r.gap,0)/arr.length : NaN;
      const gMid = avg(mid), gOut = avg(out);
      /* ── 좌·우를 <b>따로</b> 잰다 (2026-09-13) ──────────────────────────────
         사용자: "정면에서 볼 때 왼쪽은 거의 붙었는데 <b>오른쪽은 조금 떨어졌어</b>."
         지금까지 이 로그는 |x|로만 갈라서 좌우를 <b>합쳐</b> 버렸다 — 비대칭이
         있어도 평균 안에서 사라진다. 못 재는 것을 쟀다고 말하지 않기 위해 나눈다.
         ⚠ 읽는 법: 기준면끼리의 차라 자를 맞추면 좌·우 <b>둘 다</b> 0이 된다.
           그런데도 화면이 비대칭이면 원인은 기준면이 아니라 <b>측면보정</b>이다 —
           이 손님은 좌 50.8°(trust 0.79) · 우 41.2°(trust <b>0.31</b>)로 두 뷰의
           신뢰도가 2.5배 다르다(위 sideDepthWeight 주석의 그 값). */
      const gL = avg(rows.filter(r => r.lx < 0));
      const gR = avg(rows.filter(r => r.lx > 0));
      const lrGap = Math.abs(gL - gR);
      const spread = Math.abs(gMid - gOut);
      /* ②의 진짜 지문: 틈이 <b>중심에서 멀수록</b> 커지는가. 상관계수 하나면 된다. */
      let rGapU = NaN;
      {
        const n = rows.length;
        let su=0, sg=0; for(const r of rows){ su+=r.u; sg+=r.gap; }
        const mu=su/n, mg=sg/n;
        let suu=0, sgg=0, sug=0;
        for(const r of rows){ const du=r.u-mu, dg=r.gap-mg; suu+=du*du; sgg+=dg*dg; sug+=du*dg; }
        if(suu > 1e-18 && sgg > 1e-18) rGapU = sug/Math.sqrt(suu*sgg);
      }
      const insetGap = _sk.c*(1-_kIn);             // ①이라면 이 값과 같아야 한다
      const ratio = (hi !== 0 && lo !== 0 && lo > 0) ? (hi/lo) : NaN;
      /* 판정 — NaN은 <b>판정하지 않는다</b>. 못 잰 것을 쟀다고 말하지 않기 위해. */
      let verdict;
      if(!(Math.abs(med) > 1e-4)){
        verdict = '두 기준면이 <b>이미 같습니다</b>'
                + (when ? ' — 이음매가 닫혔습니다' : ' — 화면의 띠는 기하가 아니라 색·재질 쪽입니다(SCALP_SKIN)');
      } else if(_kIn < 1 && Math.abs(med - insetGap) < Math.abs(med)*0.25){
        verdict = '<b>① drawInset</b>입니다 — 틈이 skull.c×(1−kIn)=' + insetGap.toFixed(4)
                + '과 같습니다. SCALP_SKIN.depthOffset=true로 두면 닫힙니다';
      } else if(isFinite(rGapU) && rGapU > 0.6){
        verdict = '<b>② 두 타원이 다른 자</b>입니다 — 틈이 중심에서 멀수록 커집니다'
                + '(틈↔반지름² 상관 ' + rGapU.toFixed(2) + (isFinite(ratio) ? ' · 최대/최소 ×' + ratio.toFixed(1) : '') + ').'
                + ' 깊이(c)만 FACE_Z_TO_SKULL로 맞췄고 폭(ellAForFace=' + ellAForFace.toFixed(3)
                + ' vs skull.a=' + _sk.a.toFixed(3) + ')·세로(ELL_B=' + ELL_B.toFixed(3)
                + ' vs skull.b=' + _sk.b.toFixed(3) + ')는 안 맞췄습니다';
      } else if(isFinite(spread) && spread > Math.abs(med)*0.30){
        verdict = '<b>② 두 타원이 다른 자</b>입니다 — 가운데와 가장자리가 ' + spread.toFixed(4)
                + asCm(spread) + '만큼 <b>다르게</b> 벌어집니다';
      } else if(!isFinite(spread) || !isFinite(rGapU)){
        verdict = '<b>못 가릅니다</b> — 표본이 한쪽에 몰려 가운데·가장자리가 갈리지 않습니다'
                + '(gMid=' + gMid.toFixed(4) + ' gOut=' + gOut.toFixed(4) + '). 판정을 보류합니다';
      } else {
        verdict = '<b>일정한 틈</b>입니다(가운데·가장자리 차 ' + spread.toFixed(4)
                + ' · 틈↔반지름² 상관 ' + rGapU.toFixed(2) + ')'
                + ' — drawInset은 아닌데(kIn=' + _kIn + ') 기준면이 통째로 밀려 있습니다.'
                + ' FACE_Z_TO_SKULL=' + FACE_Z_TO_SKULL.toFixed(3) + '을 의심하세요';
      }
      console.log(...gyeolBoldArgs(['[이마이음매' + (when ? '·' + when : '') + '] 얼굴 윗줄 ' + rows.length + '점'
        + ' · 틈 중앙값 <b>' + (med>=0?'+':'') + med.toFixed(4) + '</b>' + asCm(med)
        + ' (최소 ' + lo.toFixed(4) + ' · 최대 ' + hi.toFixed(4) + ')'
        + ' · + = 얼굴이 두개골보다 <b>앞</b>'
        + '\n      가운데(|x|≤' + (xMax*0.34).toFixed(2) + ') ' + gMid.toFixed(4) + asCm(gMid)
        + ' · 가장자리(|x|≥' + (xMax*0.66).toFixed(2) + ') ' + gOut.toFixed(4) + asCm(gOut)
        + '\n      좌(x<0) ' + gL.toFixed(4) + asCm(gL) + ' · 우(x>0) ' + gR.toFixed(4) + asCm(gR)
        + ' · <b>좌우차 ' + lrGap.toFixed(4) + '</b>' + asCm(lrGap)
        + (isFinite(lrGap) && lrGap > 0.004
            ? ' ⚠ 기준면이 좌우로 기울었습니다'
            : ' — 기준면은 좌우 대칭. 화면이 비대칭이면 <b>측면보정</b>(좌 trust 0.79 vs 우 0.31)입니다')
        + ' · 그리는 구 ×' + _kIn + ' → drawInset이 만들 틈 ' + insetGap.toFixed(4)
        + '\n      자 대조: 폭 ' + ellAForFace.toFixed(3) + '/' + _sk.a.toFixed(3)
        + ' = ×' + (ellAForFace>1e-6 ? (_sk.a/ellAForFace).toFixed(3) : '—')
        + ' · 세로 ' + ELL_B.toFixed(3) + '/' + _sk.b.toFixed(3)
        + ' = ×' + (ELL_B>1e-6 ? (_sk.b/ELL_B).toFixed(3) : '—')
        + ' · 깊이 ×' + FACE_Z_TO_SKULL.toFixed(3) + ' (깊이만 맞춰져 있으면 ②)'
        + '\n      → ' + verdict
        + '\n      굴곡·측면보정은 뺀 <b>기준면끼리</b>의 차입니다.']));
      return { rows: rows.length, med, lo, hi, gMid, gOut, rGapU };
    }catch(e){ console.warn('[이마이음매] 측정 실패:', e && e.message); return null; }
  }

  /* 이 줄은 vertex loop <b>뒤</b>라, 자 맞춤(FACE_RULER_FIT)은 이미 들어가 있다.
     이름을 그렇게 바꾼다 — "고치기 전"이라고 적어 두면 다음 세션이 또 속는다. */
  const _seamBefore = measureForeheadSeam(FACE_RULER_FIT.on ? '자 맞춘 뒤' : '고치기 전');

  /* ── 이마에서 얼굴이 두개골 <b>뒤로</b> 못 가게 (2026-09-13) ──────────────────
     자를 맞추면 <b>기준면끼리</b>는 항등적으로 0이다. 그런데 화면에 그려지는 것은
     기준면 + 굴곡 + 측면보정이다. 정중선 이마·미간은 그 잔차가 음수로 잡히는
     자리라(9/07 주석: "이마 −0.139 · 미간 −0.097"), 기준면을 맞춰도 얼굴만 살짝
     안으로 들어가 두개골 살구색이 <b>미간·눈썹 위로</b> 비친다 — 사용자가 본 그 증상.
     그래서 이마 밴드에서만 <b>바닥</b>을 둔다: 두개골 면 + seamBias 아래로는 안 내려간다.
     위로는 자유라 눈썹뼈 돌출·코는 그대로 산다. 가중치는 자 섞기와 <b>같은</b>
     smoothstep을 쓴다 — 경계선을 하나 더 만들지 않기 위해서다.
     되돌리기: FACE_RULER_FIT.seamBias = 0 */
  if(FACE_RULER_FIT.on && _rulerSk && FACE_RULER_FIT.seamBias > 0){
    let lifted = 0, maxLift = 0, seen = 0;
    for(let i=0;i<vertCount;i++){
      if(!inFaceBound(i)) continue;
      const lx = positions[i*3+0], yl = positions[i*3+1] - 0.15;
      const w = faceRulerBlend(yl);
      if(w <= 1e-3) continue;
      seen++;
      const u = (lx/_rulerSk.a)*(lx/_rulerSk.a) + (yl/_rulerSk.b)*(yl/_rulerSk.b);
      if(u >= 1) continue;                       // 두개골 구 밖 — 바닥이 없다
      const floorZ = _rulerSk.c*Math.sqrt(1-u) + FACE_RULER_FIT.seamBias*w;
      const z = positions[i*3+2];
      if(z < floorZ){
        const lift = (floorZ - z)*w;
        positions[i*3+2] = z + lift;
        if(_ZDBG[i] !== undefined) _ZDBG[i].z += lift;
        lifted++;
        if(lift > maxLift) maxLift = lift;
      }
    }
    const _cm2 = (typeof modelCmPerUnit === 'function' ? modelCmPerUnit() : null);
    console.log(...gyeolBoldArgs(['[이마 바닥] 이마 밴드 ' + seen + '점 중 <b>' + lifted
      + '점</b>을 두개골 면 위로 올렸습니다 (최대 ' + maxLift.toFixed(4)
      + (_cm2 ? ' = ' + (maxLift*_cm2).toFixed(2) + 'cm' : '') + ')'
      + '\n      = 두개골 살구색이 <b>미간·눈썹</b>을 덮던 자리를 막는 것입니다.'
      + ' 0점이면 이미 안 덮고 있었다는 뜻이라 그대로 두면 됩니다.'
      + '\n      되돌리기: FACE_RULER_FIT.seamBias=0']));
  }

  /* ── FACE_Z_TO_SKULL 되맞춤 (2026-09-13) ─────────────────────────────
     9/12 진단이 시킨 대로 <b>이 손잡이 하나만</b> 움직여 본다. 얼굴 기준면 전체를
     같은 비율로 재는 것이라, 아래 loop는 결국 "FACE_Z_TO_SKULL을 k×fit으로 다시
     계산했다면 나왔을 값"과 산술이 같다(기준면만 곱한다 — 굴곡·측면보정은 기준면에서의
     <b>잔차</b>라 손대지 않는다. 잔차까지 곱하면 코가 납작해진다는 위 주석 그대로다).

     fit은 손으로 정하지 않는다 — 윗줄에서 잰 <b>두개골면/얼굴면 비</b>의 중앙값이다.
     그래야 "0.14cm 만큼 내린다"가 눈대중이 아니라 측정에서 나온 값이 된다.
     안전대(maxAdjust)를 넘으면 <b>적용하지 않고</b> 숫자만 남긴다 — 진단이 이상한
     값을 뱉었을 때 얼굴을 통째로 밀어 버리는 것보다 아무것도 안 하는 쪽이 낫다. */
  if(FACE_Z_SKULL_FIT.on){
    try{
      const _sk = getDisplaySkullEllipsoid();
      if(_sk && _sk.a > 1e-6 && _sk.b > 1e-6 && _sk.c > 1e-6){
        let yTop = -Infinity, yBot = Infinity;
        for(let i=0;i<vertCount;i++){
          if(!inFaceBound(i)) continue;
          const yl = positions[i*3+1] - 0.15;
          if(yl > yTop) yTop = yl;
          if(yl < yBot) yBot = yl;
        }
        const span = yTop - yBot;
        const band = yTop - span*FACE_Z_SKULL_FIT.bandFrac;
        const ratios = [];
        if(isFinite(span) && span > 1e-6){
          for(let i=0;i<vertCount;i++){
            if(!inFaceBound(i)) continue;
            const lx = positions[i*3+0], yl = positions[i*3+1] - 0.15;
            if(yl < band) continue;
            const fb = _faceBaseZ[i];
            if(!isFinite(fb) || Math.abs(fb) < 1e-6) continue;
            const u = (lx/_sk.a)*(lx/_sk.a) + (yl/_sk.b)*(yl/_sk.b);
            if(u >= 1) continue;                       // 두개골 구 밖 — 비교 불가
            ratios.push((_sk.c*Math.sqrt(1-u)) / fb);  // 두개골면 ÷ 얼굴면
          }
        }
        let fit = NaN;
        if(FACE_Z_SKULL_FIT.mode === 'manual'){
          fit = (FACE_Z_TO_SKULL > 1e-6) ? (FACE_Z_SKULL_FIT.manualK / FACE_Z_TO_SKULL) : NaN;
        } else if(ratios.length >= 6){
          ratios.sort((a,b)=>a-b);
          fit = ratios[ratios.length>>1];
        }
        const kNew = FACE_Z_TO_SKULL * fit;
        const _cm = (typeof modelCmPerUnit === 'function' ? modelCmPerUnit() : null);
        if(!isFinite(fit)){
          console.warn('[이마이음매·k되맞춤] 윗줄 표본 ' + ratios.length
            + '점 — 역산할 수 없어 <b>적용하지 않습니다</b>(FACE_Z_TO_SKULL='
            + FACE_Z_TO_SKULL.toFixed(3) + ' 그대로).');
        } else if(Math.abs(1 - fit) > FACE_Z_SKULL_FIT.maxAdjust){
          console.warn('[이마이음매·k되맞춤] 역산값이 안전대를 넘었습니다 — ×'
            + fit.toFixed(4) + '(FACE_Z_TO_SKULL ' + FACE_Z_TO_SKULL.toFixed(3)
            + '→' + kNew.toFixed(3) + ', 허용 ±'
            + (FACE_Z_SKULL_FIT.maxAdjust*100).toFixed(0) + '%). <b>적용하지 않습니다</b>.');
        } else {
          let maxShift = 0, n = 0;
          for(let i=0;i<vertCount;i++){
            const fb = _faceBaseZ[i];
            if(!isFinite(fb)) continue;
            const shift = fb * (1 - fit);              // 기준면만 줄인다 = k를 바꾼 것과 동치
            positions[i*3+2] -= shift;
            _faceBaseZ[i]     = fb - shift;
            if(_ZDBG[i] !== undefined){ _ZDBG[i].base -= shift; _ZDBG[i].z -= shift; }
            n++;
            if(Math.abs(shift) > Math.abs(maxShift)) maxShift = shift;
          }
          console.log(...gyeolBoldArgs(['[이마이음매·k되맞춤] FACE_Z_TO_SKULL <b>'
            + FACE_Z_TO_SKULL.toFixed(3) + ' → ' + kNew.toFixed(3) + '</b> (×' + fit.toFixed(4)
            + ' · 윗줄 ' + ratios.length + '점의 두개골면÷얼굴면 중앙값)'
            + '\n      기준면만 곱했습니다 — 굴곡·측면보정(잔차)은 그대로라 코 돌출은 안 변합니다.'
            + ' 정점 ' + n + '개 · 최대 이동 ' + maxShift.toFixed(4)
            + (_cm ? ' (' + (maxShift*_cm).toFixed(2) + 'cm)' : '')
            + '\n      ⚠ 읽는 법 — 아래 [고친 뒤]에서 <b>중앙값이 아니라 최소·최대의 부호</b>를 보세요.'
            + ' 둘 다 0 근처면 이 손잡이가 맞았던 것이고, 최소가 <b>음수</b>·최대가 <b>양수</b>로'
            + ' 갈리면 ②(두 타원이 다른 자)라 이 손잡이로는 못 닫습니다.'
            + '\n      되돌리기: FACE_Z_SKULL_FIT.on=false (산술까지 예전과 동일)'
            + ' · 이 값을 굳히려면 mode:\'manual\' · manualK=' + kNew.toFixed(3)]));
        }
      }
    }catch(e){ console.warn('[이마이음매·k되맞춤] 실패:', e && e.message); }
    measureForeheadSeam('k까지 고친 뒤');
  }

  /* 삼각형 보존 — 위 FACE_BOUND_FIT 배너 참고.
     keepT=1이면 t≤1 이 곧 inFaceBound라 <b>예전과 산술까지 동일</b>하다. */
  const _keepT = FACE_BOUND_FIT.on ? FACE_BOUND_FIT.keepT : 1;
  const filteredTriV = [];
  let _triOld = 0;
  for(let t=0; t<FACE_MESH_TRI_V.length; t+=3){
    const a=FACE_MESH_TRI_V[t], b=FACE_MESH_TRI_V[t+1], c=FACE_MESH_TRI_V[t+2];
    if(inFaceBound(a) && inFaceBound(b) && inFaceBound(c)) _triOld++;
    const tMaxTri = Math.max(faceBoundT(a), faceBoundT(b), faceBoundT(c));
    if(tMaxTri <= _keepT) filteredTriV.push(a,b,c);
  }
  /* 정점 알파 — 확장 구간만 깎는다. 얼굴 본체는 전부 1이라 사진이 흐려지지 않는다. */
  const faceAlpha = new Float32Array(vertCount);
  for(let i=0;i<vertCount;i++) faceAlpha[i] = faceEdgeAlpha(i);
  {
    /* 눈썹이 실제로 <b>불투명 구간 안</b>에 들어왔는지 한 줄로 남긴다 —
       이게 fadeIn을 넘으면 눈썹이 반투명해지므로 fadeIn을 키워야 한다는 신호다.
       (MediaPipe 눈썹 정점: 왼 46/53/52/65/55 · 오른 285/295/282/283/276) */
    const BROW_L = [46,53,52,65,55], BROW_R = [285,295,282,283,276];
    const tOf = arr => Math.max(...arr.map(faceBoundT));
    const tL = tOf(BROW_L), tR = tOf(BROW_R);
    const drop = i => (faceBoundT(i) > _keepT);
    const lostL = BROW_L.filter(drop).length, lostR = BROW_R.filter(drop).length;
    console.log(...gyeolBoldArgs(['[얼굴 테두리] 삼각형 ' + _triOld + ' → <b>'
      + (filteredTriV.length/3) + '</b>개 (keepT=' + _keepT.toFixed(2)
      + ' · 페이드 ' + FACE_BOUND_FIT.fadeIn.toFixed(2) + '→' + FACE_BOUND_FIT.fadeOut.toFixed(2) + ')'
      + '\n      눈썹 바깥끝 t — 왼 <b>' + tL.toFixed(2) + '</b> · 오른 <b>' + tR.toFixed(2) + '</b>'
      + ' (빠진 정점 왼 ' + lostL + ' · 오른 ' + lostR + ')'
      + '\n      읽는 법 — t가 <b>fadeIn(' + FACE_BOUND_FIT.fadeIn.toFixed(2) + ')보다 크면</b>'
      + ' 그 눈썹이 반투명해집니다. 그때는 fadeIn·fadeOut·keepT를 같은 양만큼 올리세요.'
      + ' 예전(전부-아니면-전무)에서는 t>1.00이면 아예 <b>뜯겨 나갔습니다</b>.'
      + '\n      되돌리기: FACE_BOUND_FIT.on=false']));
  }

  // [진단용] 얼굴 입체감 수치 — 경계 안(inFaceBound) 정점들의 z 범위.
  // 평평하면 zRange가 작고, 입체적이면 큼. 코끝(1)·턱(152)·이마(10) 개별 z도.
  {
    let zMin=Infinity, zMax=-Infinity;
    for(let i=0;i<vertCount;i++){
      if(!inFaceBound(i)) continue;
      const z = positions[i*3+2];
      if(z<zMin) zMin=z; if(z>zMax) zMax=z;
    }
    const zAt = idx => positions[idx*3+2].toFixed(3);
    /* ── 이 값을 <b>화면에서도</b> 볼 수 있어야 한다 (2026-08-22) ────────────────
       사용자: "그게 아니라 정면 사진이 <b>평면으로 걸려</b> 있었던 거야."
       나는 스크린샷만 보고 "얼굴이 한 덩어리로 붙었다 = 좋아졌다"고 읽었는데,
       사용자는 돌려 보고 <b>평면</b>이라는 걸 알았다. 정면 스틸로는 못 가른다.
       그리고 지금 이 파일은 두 경로 중 <b>어느 쪽이 실제로 화면에 올라갔는지</b>를
       아무 데도 안 남긴다 — buildRealFaceMesh가 null을 반환하면 호출부가 조용히
       평면 데칼로 바꿔 달고 끝이다. 그래서 <b>본 사람도 만든 사람도</b> 모른다.
       두 가지를 기록한다:
         path   — 실제로 붙은 것이 입체 메쉬인가 평면 데칼인가
         zRange — 메쉬라면 얼마나 <b>입체</b>인가. 이게 0에 가까우면 메쉬인데도
                  평면이라는 뜻이고, 그때 원인은 ellipsoidZ 붕괴다(두상 폭이
                  얼굴보다 좁으면 관자놀이 정점이 타원 밖으로 나가 z가 바닥친다 —
                  두상 폭 하한 문제와 <b>같은 뿌리</b>). */
    FACE_BUILD.path = 'mesh';
    FACE_BUILD.zRange = zMax - zMin;
    FACE_BUILD.zMin = zMin; FACE_BUILD.zMax = zMax;
    FACE_BUILD.sideHits = _fullProfileHitCount || 0;
    FACE_BUILD.ellA = ellAForFace; FACE_BUILD.ellC = ELL_C;
    FACE_BUILD.why = '';
    // (2026-08-31) 원인 구분용 — 위 FACE_BUILD 선언부 주석 참고.
    FACE_BUILD.reliefGain = reliefGain;
    FACE_BUILD.reliefCm   = (_reliefCmBefore != null) ? _reliefCmBefore * reliefGain : null;
    try{ FACE_BUILD.cmPerUnit = faceRulerCmPerUnit(faceMetrics).x; }catch(e){FALLBACK.err('12a:3501',e)}
  if(FACE_PROFILE_BASE.on && _eyeYLocalForProfile != null){
    const _chinYL = (lm && lm.chinY != null) ? projector.toMeshY(lm.chinY) - 0.15 : null;
    if(_chinYL != null){
      const before = ellipsoidZ(0, _chinYL) * FACE_Z_TO_SKULL;
      const after = faceBaseZLocal(0, _chinYL) * FACE_Z_TO_SKULL;
      const glab = faceBaseZLocal(0, _eyeYLocalForProfile) * FACE_Z_TO_SKULL;
      const cm = (typeof modelCmPerUnit === 'function') ? modelCmPerUnit() : null;
      const f = v => v.toFixed(3) + (cm ? '(' + (v*cm).toFixed(1) + 'cm)' : '');
      console.log('[얼굴 옆선·기준면] 눈높이 아래 세로 곡률 ×' + FACE_PROFILE_BASE.flatBelowEye
        + ' · 턱 기준면 ' + before.toFixed(3) + ' → ' + after.toFixed(3)
        + ' · 눈높이선에서 턱까지 물러남 ' + f(Math.max(0, glab - before)) + ' → ' + f(Math.max(0, glab - after))
        + ' (굴곡 제외) · 되돌리기 FACE_PROFILE_BASE.on=false');
    }
  }
    console.log(`[얼굴 입체감] z범위=${(zMax-zMin).toFixed(3)} (min${zMin.toFixed(3)}~max${zMax.toFixed(3)}) | 코끝=${zAt(1)} 턱=${zAt(152)} 이마=${zAt(10)}`);
    console.log(`[얼굴 측면보정] 전체정점 실측=${USE_FULL_PROFILE_DEPTH ? '켜짐' : '꺼짐(3앵커만)'} | 측면 실측 기여 정점=${_fullProfileHitCount||0}개 | 그 사진에서 가려진 쪽이라 뺀 표 ${SIDE_FACING.cut}개(SIDE_FACING.on=${SIDE_FACING.on}) | 실측 방식 ${Object.keys(_triByView).map(k=>k + ' ' + (_triByView[k] ? '삼각측량(맞춘 카메라 · 기준 차 ' + ((FACE_SIDE_TRI.last[k].off)*(typeof modelCmPerUnit==='function'?modelCmPerUnit():19)).toFixed(1) + 'cm · 표 ' + FACE_SIDE_TRI.last[k].n + ' · 윤곽 점 뺌 ' + FACE_SIDE_TRI.last[k].oval + ' · ' + (FACE_SIDE_TRI.maxCm ?? 2.5) + 'cm 넘게 달라 뺌 ' + FACE_SIDE_TRI.last[k].far + ')' : '타원체 면 투영(예전)')).join(' · ') || '없음'} (끄기 FACE_SIDE_TRI.on=false)`);
    /* ── [얼굴 z·항별] 세 항을 따로 찍는다 (2026-08-18 k-4) ─────────────────
       사용자: "정면얼굴을 측면과 z값 대조해서 조금 더 낫게 만들어보자."
       그러려면 먼저 <b>어느 항이 얼마나 미는지</b>가 보여야 한다. 눈으로는
       "코가 크다"로 보이지만 숫자로는 <b>이마가 들어간</b> 것일 수 있다 —
       실제로 그랬다(이마가 타원면보다 안쪽). 그 판별을 이 줄이 한다. */
    const _NM = { 1:'코끝', 152:'턱', 10:'이마', 168:'미간', 234:'왼뺨' };
    const _rows = [];
    for(const k in _ZDBG){
      const d = _ZDBG[k]; if(!d) continue;
      const surfK = d.surf * FACE_Z_TO_SKULL;
      _rows.push('  ' + (_NM[k]||k) + (d.measured ? ' [측면실측]' : ' [정면추정]')
        + ' 타원면 ' + d.surf.toFixed(3) + ' → 기준 ' + d.base.toFixed(3)
        + ' | 굴곡 ' + (d.relief>=0?'+':'') + d.relief.toFixed(3)
        + ' | 측면보정 ' + (d.prof>=0?'+':'') + d.prof.toFixed(3)
        + ' = <b>' + d.z.toFixed(3) + '</b>'
        + '  (타원면 대비 ' + (d.z - d.surf >= 0 ? '+' : '') + (d.z - d.surf).toFixed(3)
        + (d.z < d.surf ? ' 함몰' : ' 돌출') + ')');
    }
    if(_rows.length){
      console.log(...gyeolBoldArgs(['[얼굴 z·항별] 기준면계수 FACE_Z_TO_SKULL=' + FACE_Z_TO_SKULL.toFixed(3)
        + ' · 기준 맞춤 ' + (FACE_Z_FIX.matchBaseline ? '<b>ON</b>' : 'OFF(예전)') + '\n' + _rows.join('\n')
        + '\n  읽는 법 — [측면실측] 정점은 최종 z가 <b>실측 z와 같아야</b> 합니다(차를 더하는 구조라서).'
        + ' 그런데 기준 맞춤이 OFF면 타원면z×(1−k)만큼 <b>일괄 함몰</b>합니다(k=' + FACE_Z_TO_SKULL.toFixed(3)
        + '이면 얼굴 한가운데서 약 ' + ((1-FACE_Z_TO_SKULL)*0.5*19.33).toFixed(1) + 'cm).'
        + '\n  ON인데도 함몰이 남으면 그건 <b>측면 각도</b> 문제입니다 — 이 손님은 yaw 34°/−31°라'
        + ' 실루엣 가장자리가 코·이마가 아니라 뺨입니다(깊이를 재려면 80~90°가 필요).']));
    }
  }

  /* (2026-11-08) 정면 얼굴도 머리카락과 <b>같은 두상 축</b>으로 — 사용자: "한장짜리 펌 앞머리 … 하트 모양 이마를 잡고는 있는데, 계속 이마 중간이 아니야. 헐각도가 좀 돌아간 거 아닌지"
     잰 값(디버그 0915 · 정면 yaw 11°): 머리카락 쪽(13c 헐·13b 리프트·17b 다시 기르기 카메라)은 정면 사진도 실측 포즈 R(yaw 10.8°)로 두상 축에 되돌림 —
       사진의 하트(이마 창)를 정면 카메라로 되쏘면 두상 x ≈ 0, 다시 기른 가닥의 앞머리 틈도 x ≈ −0.01(사진과 일치 · 되쏜 그림이 사진 구멍과 겹침).
     그런데 이 얼굴 메쉬만 위 "front = 월드" 규약대로 회전을 안 걸어, 코가 사진 픽셀 그대로 x ≈ +0.065(≈1.2cm)에 앉음 →
       3D에서 하트가 코보다 한쪽으로 밀려 보임(헐이 돈 게 아니라 얼굴과 머리카락이 서로 다른 축). 이마 높이 기준 어긋남 ≈ z·sin(yaw).
     지금: 정면 얼굴 정점을 projectImagePointToHead(머리 뿌리 투영)와 <b>같은 식</b> R^T로 두상 축에 돌림 — 사진 위 하트↔코 관계가 3D에서도 그대로.
     yaw가 작으면(|yaw| < minDeg) 안 돌림. pitch·roll까지 같이 돌리려면 FACE_FRONT_POSE.axes='all'. 되돌리기 FACE_FRONT_POSE.on=false */
  try{
    const FP = (typeof FACE_FRONT_POSE !== 'undefined') ? FACE_FRONT_POSE : null;
    if(FP && FP.on && typeof composeRotationZYX === 'function' && typeof applyRotationTranspose3 === 'function'){
      const yawD = getViewYawDeg('front') || 0;
      const pitD = FP.axes === 'all' ? (getViewPitchDeg('front') || 0) : 0;
      const rolD = FP.axes === 'all' ? (getViewRollDeg('front') || 0) : 0;
      /* (2026-12-07) 머리카락(13c)·삼각측량이 쓴 정면 카메라 R을 그대로 — 각도 함수를 다시 조합하면 VIEW_FIX·이음새·2차 맞춤 몫이 빠질 수 있음 */
      let camR = null; try{ if(FP.axes === 'all' && FP.useCamR && typeof HAIR_CAM_FIT !== 'undefined' && HAIR_CAM_FIT.frontR) camR = HAIR_CAM_FIT.frontR(); }catch(e){ camR = null; }
      if(camR || Math.abs(yawD) >= FP.minDeg || Math.abs(pitD) >= FP.minDeg || Math.abs(rolD) >= FP.minDeg){
        const rot = camR || composeRotationZYX(yawD*Math.PI/180, pitD*Math.PI/180, rolD*Math.PI/180);
        FP.src = camR ? '정면 카메라 R' : '각도 함수';
        const v = new THREE.Vector3();
        const nx0 = positions[1*3];                                   // MediaPipe 1번 = 코끝
        for(let i=0;i<vertCount;i++){
          v.set(positions[i*3], positions[i*3+1] - 0.15, positions[i*3+2]);
          const r = applyRotationTranspose3(rot, v);
          positions[i*3] = r.x; positions[i*3+1] = r.y + 0.15; positions[i*3+2] = r.z;
        }
        const nx1 = positions[1*3];
        FP.last = { yaw: yawD, pitch: pitD, roll: rolD, noseX0: nx0, noseX1: nx1 };
        console.log('[얼굴·두상 축] 정면 얼굴을 머리카락과 같은 축으로 — yaw ' + yawD.toFixed(1) + '°'
          + (FP.axes === 'all' ? ' · pitch ' + pitD.toFixed(1) + '° · roll ' + rolD.toFixed(1) + '°' : '')
          + ' · 코끝 x ' + nx0.toFixed(3) + ' → ' + nx1.toFixed(3) + ' (0에 가까울수록 앞머리 하트가 이마 가운데)'
          + ' · 되돌리기 FACE_FRONT_POSE.on=false');
      }
    }
  }catch(e){FALLBACK.err('12a [얼굴·두상 축] 실패 — 예전처럼 회전 없이',e)}

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aFaceAlpha', new THREE.BufferAttribute(faceAlpha, 1));
  geo.setIndex(new THREE.BufferAttribute(new Uint32Array(filteredTriV), 1));
  geo.computeVertexNormals();

  const MAX_DIM = 1024;
  let dw=img.width, dh=img.height;
  if(Math.max(dw,dh) > MAX_DIM){ const s=MAX_DIM/Math.max(dw,dh); dw=Math.round(dw*s); dh=Math.round(dh*s); }
  const canvas = document.createElement('canvas');
  canvas.width=dw; canvas.height=dh;
  canvas.getContext('2d').drawImage(img,0,0,dw,dh);
  /* (2026-09-16) 머리카락 픽셀을 투명하게 — 위 FACE_HAIR_CUT 배너 */
  let _hairCut = false;
  if(FACE_HAIR_CUT.on && FACE_BOUND_FIT.on){
    try{
      const hc = state.hairCanvases && state.hairCanvases.front;
      if(hc && hc.width > 0){
        const cx2 = canvas.getContext('2d');
        cx2.save();
        cx2.globalCompositeOperation = 'destination-out';
        if(FACE_HAIR_CUT.blurPx > 0) cx2.filter = 'blur(' + FACE_HAIR_CUT.blurPx + 'px)';
        cx2.drawImage(hc, 0, 0, dw, dh);
        cx2.restore();
        /* (2026-12-14) 머리카락 자리를 <b>이 얼굴 살로 덮는다</b> — 위 FACE_HAIR_CUT.fill 배너.
           눈·입 되살림보다 <b>먼저</b> — 넓힌 마스크가 눈꼬리에 닿아도 아래에서 원본 눈이 다시 얹힌다. */
        if(FACE_HAIR_CUT.fill) try{ faceHairCutFillSkin(cx2, img, hc, lm, dw, dh, FACE_HAIR_CUT.fill); }
        catch(e){ console.warn('[3D·얼굴·살 메움] 실패(뚫린 그대로):', e && e.message); }
        /* (2차) 눈·눈썹·입은 오리지 않는다 — 세그 가드가 빠뜨린 한 픽셀이라도 거기 뚫리면
           얼굴 한가운데 살이 비친다. 원본을 그 타원에만 다시 얹는다. */
        const F = lm && lm.features;
        if(F){
          cx2.save();
          cx2.beginPath();
          for(const key of (FACE_HAIR_CUT.fill ? ['leftEye','rightEye','mouth'] : ['leftBrow','rightBrow','leftEye','rightEye','mouth'])){   // (12-14) 메울 때는 눈썹 둘레 머리카락을 되살리지 않음
            const bb = F[key]; if(!bb) continue;
            const ex = (bb.minX+bb.maxX)/2*dw, ey = (bb.minY+bb.maxY)/2*dh;
            const rx = Math.max(4, (bb.maxX-bb.minX)/2*dw*1.6), ry = Math.max(4, (bb.maxY-bb.minY)/2*dh*2.2);
            cx2.moveTo(ex+rx, ey); cx2.ellipse(ex, ey, rx, ry, 0, 0, Math.PI*2);
          }
          cx2.clip();
          cx2.drawImage(img, 0, 0, dw, dh);
          cx2.restore();
        }
        _hairCut = true;
      }
    }catch(e){ console.warn('[3D·얼굴] 머리카락 오려내기 실패(원본 텍스처 그대로):', e && e.message); }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;

  /* ══════════════════════════════════════════════════════════════
     얼굴이 <b>뜬다</b> — 사진에 조명을 한 번 더 걸고 있었다 (2026-08-22)
     ─────────────────────────────────────────────────────────────
     사용자(새 남자 사진): "3D에서 얼굴이 뜨네."
     결과 화면에서 얼굴 중앙선을 세로로 훑어 재 봤다:
       이마·콧대  RGB(255,255,255)  ← <b>완전히 날아간 흰색</b>
       목        RGB(254,211,176)  ← 빨강이 254에 붙어 아예 평평
     사진 텍스처에는 <b>촬영 당시의 조명이 이미 들어 있다.</b> 그런데 이 메쉬가
     MeshStandardMaterial이라 장면 조명(키 0.9 + 필 0.35 + 앰비언트 0.55)을
     한 번 더 받는다. 밝은 피부는 곱해지는 순간 255를 넘어 잘리고, 잘리면
     얼굴의 굴곡이 통째로 사라져 <b>납작한 흰 가면</b>이 된다 — 화장이 뜬 그 모양이다.

     ⚠ 폴백 경로(buildFacePhotoDecal)는 <b>이미 MeshBasicMaterial</b>(무조명)을
       쓰고 있었다. 같은 판단이 두 곳에 있고 한쪽만 맞았던, 이 파일의 단골 모양이다.
     고침: 사진이 들어간 면은 조명을 안 받는다. 절차적 두개골·목은 자기 조명이
     필요하므로 그대로 둔다(그쪽은 구운 빛이 없다).
     되돌리기: FACE_MAT.unlit = false */
  const mat = FACE_MAT.unlit
    ? new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide })
    : new THREE.MeshStandardMaterial({ map: texture, roughness:0.8, metalness:0, side: THREE.DoubleSide });
  /* 테두리 페이드 — 위 FACE_BOUND_FIT 배너의 ②. 계단 단면을 <b>그리기 전에</b>
     투명하게 만든다. 재질을 갈아끼우지 않고 셰이더 한 줄만 덧댄 이유는,
     unlit/lit 두 갈래(FACE_MAT.unlit)에 같은 처리가 한 번에 걸리게 하기 위해서다.
     ⚠ depthWrite는 <b>켠 채로</b> 둔다. 끄면 페이드 띠가 반투명이 되는 대신
       얼굴 전체가 머리카락 뒤로 밀려 그려지는 큰 회귀가 난다(불투명 본체가
       깊이를 안 남기므로). 띠가 얇아서 정렬 문제는 눈에 안 띈다. */
  if(FACE_BOUND_FIT.on){
    mat.transparent = true;
    mat.onBeforeCompile = (shader)=>{
      shader.vertexShader = 'attribute float aFaceAlpha;\nvarying float vFaceAlpha;\n'
        + shader.vertexShader.replace('void main() {', 'void main() {\n\tvFaceAlpha = aFaceAlpha;');
      shader.fragmentShader = 'varying float vFaceAlpha;\n'
        + shader.fragmentShader.replace(
            '#include <dithering_fragment>',
            '#include <dithering_fragment>\n'
          + '\tif(vFaceAlpha < 0.02) discard;   // 완전히 사라진 띠는 깊이도 안 남긴다\n'
          + '\tgl_FragColor.a *= vFaceAlpha;\n'
          /* (2026-09-16) 오려낸 머리카락 자리도 깊이를 안 남긴다 — 안 그러면 뒤의 두피면이 가려진다 */
          + '\tif(gl_FragColor.a < 0.03) discard;');
    };
    /* onBeforeCompile은 캐시 키에 안 들어가므로, 같은 형태의 재질과 프로그램이
       섞이지 않게 키를 따로 준다(three의 정석). */
    mat.customProgramCacheKey = () => 'gyeolFaceEdgeFade2';
    mat.needsUpdate = true;
  }

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'realFaceMesh';
  mesh.userData.hairCut = _hairCut;
  return mesh;
}
/* (옛 37 폰 다이어트 ⑤) 얼굴 메쉬가 붙는 약속을 잡아 둠 — 3D 장면을 다 붙은 뒤 한꺼번에 보여 주려고 */
function buildRealFaceMesh(){
  const r = buildRealFaceMeshBase.apply(this, arguments);
  if(typeof MOBILE_DIET !== 'undefined') MOBILE_DIET.noteFace(0, r);
  return r;
}

async function buildFacePhotoDecalBase(faceMetrics){
  const src = state.shots && state.shots.front;
  // 실측 랜드마크 없인 정렬 기준점이 없어 위치가 부정확해짐 — 추정치로
  // 억지로 배치하면 오히려 더 어색해서, 이 경우엔 스킵하고 절차적
  // 이목구비(faceDetailGroup)를 그대로 보여주는 쪽이 낫다고 판단.
  if(!src || !state.landmarks || !state.landmarks.front) return null;

  let img;
  try{ img = await loadImageAsync(src); }
  catch(e){ console.warn('데칼용 이미지 로드 실패:', e); return null; }

  const MAX_DECAL_DIM = 512; // 원본 캡처(최대 1024)보다 작게 — 데칼은 성능보다 정렬이 중요하지 해상도는 이 정도로 충분
  let dw = img.width, dh = img.height;
  if(Math.max(dw,dh) > MAX_DECAL_DIM){ const s = MAX_DECAL_DIM/Math.max(dw,dh); dw=Math.round(dw*s); dh=Math.round(dh*s); }

  const canvas = document.createElement('canvas');
  canvas.width = dw; canvas.height = dh;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, dw, dh);

  const lm = faceMetrics.lm;
  if(!lm.features) return null; // features bbox 없으면(폴백 랜드마크) 페더 중심도 못 잡음

  const eyeCX = (
    (lm.features.leftEye.minX + lm.features.leftEye.maxX)/2 +
    (lm.features.rightEye.minX + lm.features.rightEye.maxX)/2
  ) / 2;
  const cx = eyeCX * dw;
  // 세로 범위는 일부러 browTopY(눈썹 위) 아래로만 잡는다 — 그 위(이마~헤어라인)는
  // 앞머리/잔머리가 걸쳐 있을 확률이 높은 영역이라, 거기까지 사진을 그대로 오려
  // 붙이면 실제 사용자 사진에서 이마에 어두운 머리카락 얼룩이 번져 보이는
  // 사고가 나기 쉬움(합성 테스트 이미지로 재현·확인함). 대신 눈썹선을 상단
  // 경계로 고정해 어떤 헤어스타일/앞머리 사진이 와도 항상 안전하게 동작.
  const topY = lm.browTopY * dh;
  const botY = lm.chinY * dh * 1.06; // 턱 아래 살짝 여유
  const cy = (topY + botY) / 2;
  const halfH = (botY - topY) / 2;
  const ry = Math.max(4, halfH * 0.92); // 상단이 browTopY보다 살짝 더 안쪽에 오도록 여유
  const rx = Math.max(4, Math.abs(lm.rEarX - lm.lEarX) * dw * 0.56);

  ctx.globalCompositeOperation = 'destination-in';
  const grad = ctx.createRadialGradient(cx, cy, Math.min(rx,ry)*0.35, cx, cy, Math.max(rx,ry));
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.7, 'rgba(255,255,255,0.9)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI*2); ctx.fill();
  ctx.globalCompositeOperation = 'source-over';

  // 캔버스 전체(=사진 전체, 배경/어깨/여백 포함)를 그대로 평면 텍스처로 쓰면
  // 두상보다 훨씬 큰 평면이 나옴(사진 속 얼굴이 프레임의 일부만 차지하므로).
  // 페더 타원을 살짝 여유 있게 감싸는 만큼만 잘라내서, 평면 크기가 항상
  // "얼굴 크기"에 비례하게(=두상 크기와 같은 축척으로) 만든다.
  const cropHalfW = rx * 1.05, cropHalfH = ry * 1.15;
  const cropX0 = Math.max(0, cx - cropHalfW), cropY0 = Math.max(0, cy - cropHalfH);
  const cropX1 = Math.min(dw, cx + cropHalfW), cropY1 = Math.min(dh, cy + cropHalfH);
  const cropW = Math.max(1, Math.round(cropX1 - cropX0)), cropH = Math.max(1, Math.round(cropY1 - cropY0));

  const faceCanvas = document.createElement('canvas');
  faceCanvas.width = cropW; faceCanvas.height = cropH;
  faceCanvas.getContext('2d').drawImage(canvas, cropX0, cropY0, cropW, cropH, 0, 0, cropW, cropH);

  const texture = new THREE.CanvasTexture(faceCanvas);
  texture.needsUpdate = true;

  // 두상 로컬 좌표계에서 픽셀당 월드유닛 크기 — 세로 기준점(눈~턱) 아핀변환의
  // 기울기(bY)를 그대로 재사용해 크롭된 얼굴 영역을 두상과 같은 축척으로 배치.
  const worldPerPixel = faceMetrics.projector.bY / dh;
  const planeW = cropW * worldPerPixel;
  const planeH = cropH * worldPerPixel;

  const mat = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(planeW, planeH), mat);
  plane.name = 'facePhotoDecal';
  /* 여기까지 왔다는 건 <b>평면</b>이 화면에 걸린다는 뜻이다. 확정 시점에 기록한다
     (위 스킵 지점에서 이미 적었더라도, 실제로 붙은 것이 이것임을 여기서 확정). */
  FACE_BUILD.path = 'decal';
  if(!FACE_BUILD.why) FACE_BUILD.why = '입체 메쉬가 null을 반환';
  FALLBACK.hit('얼굴', '평면 데칼 붙음', FACE_BUILD.why);
  FACE_BUILD.zRange = 0;   // 평면이므로 정의상 0
  plane.position.set(
    faceMetrics.projector.toMeshX((cropX0+cropX1)/2 / dw),
    faceMetrics.projector.toMeshY((cropY0+cropY1)/2 / dh),
    /* (2026-08-17 c) 0.92*widthFactor는 두상이 고정 상수 타원(0.85*wf)이던 시절의
       값이라, 실측 두상이 생긴 뒤로는 근거 없는 숫자로 남아 있었다. 그리는 두개골의
       실제 깊이 바로 앞에 놓는다 — 두개골이 두피면으로 줄어든 지금은 특히,
       이 상수를 두면 데칼만 허공에 뜬다. 실측 실패 시에만 옛 값으로 폴백. */
    (()=>{ try{ return getDisplaySkullEllipsoid().c * 1.02; }
           catch(e){ FALLBACK.err('12a 데칼 깊이(옛 상수 0.92)', e); return 0.92 * faceMetrics.widthFactor; } })()
  );
  return plane;
}
function buildFacePhotoDecal(){
  const r = buildFacePhotoDecalBase.apply(this, arguments);
  if(typeof MOBILE_DIET !== 'undefined') MOBILE_DIET.noteFace(1, r);
  return r;
}

/* ── 스캘프(두피) 좌표계 ──
   phi: 정수리(top)=0에서 목쪽으로 갈수록 커지는 극각(라디안). 0=정수리,
   π/2(1.57)=귀 높이(적도), π(3.14)=턱 밑. 대략 0~2.5 사용.
   theta: 정면(+Z 방향)=0 기준 방위각. +/- 로 좌우 대칭, π=정후면.
   실측 헤어라인 데이터가 아니라 "6개 섹션이 두상 어디쯤 위치하는지"를
   대략적으로 근사한 배치표 — 진짜 헤어라인 인식 데이터가 3D에도 연동되면
   교체될 자리표시자였음. (2026-07-17 정리: 이 배치표를 쓰던 절차 생성 3D
   경로는 삭제됨 — 지금 이 표의 유일한 살아있는 소비자는 HEAD_PHI_BANDS
   (phiRange들에서 두상 단면 측정 밴드를 파생, 아래 참고). 단일 출처 원칙
   때문에 표 자체는 유지.)
   ※ 버그 수정 이력(theta): center±spread를 섹션마다 눈대중으로 잡다 보니
   side(최대 약 78°)와 occipital/nape(최소 약 120°) 사이 약 42° 구간에
   어느 섹션도 안 걸치는 빈 틈이 있었음 — 실기기 스크린샷에서 "귀 뒤쪽
   대각선으로 대머리 띠"가 그대로 보임. 아래 값은 각 섹션 경계가 서로
   살짝씩 겹치도록(빈틈 없이) 다시 계산한 것 — 오른쪽 반원(0~180°) 기준
   front 0~39°, temple 26~60°, side 51~103°, occipital/nape 94~180°로
   이어지게 함(왼쪽은 자동 대칭). */
/* ── MediaPipe 공식 캐노니컬 얼굴 메쉬 토폴로지(2026-07-13 추가) ──
   진짜 3D 얼굴 메쉬 구축용. MediaPipe 공식 저장소(github.com/google-ai-edge/
   mediapipe, mediapipe/modules/face_geometry/data/canonical_face_model.obj)
   에서 직접 받아서 파싱: 정점 468개(=랜드마크 인덱스와 1:1 대응), UV좌표
   468개, 삼각형 898개. 정점 위치 자체(v 라인)는 "캐노니컬(범용) 얼굴 형태"
   라 그 사람 얼굴이 아니라서 안 씀 — 여기 쓰는 건 UV(468개)와 삼각형
   연결정보(v/vt 인덱스 쌍, 898*3=2694개)뿐. 실제 정점 위치는 그 사람
   본인의 랜드마크 감지 결과(state.landmarks.front.rawLandmarks)로 매 실행
   시 새로 채움 — buildRealFaceMesh() 참고. */
