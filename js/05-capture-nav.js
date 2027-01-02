/* ══════════════════════════════════════════════════════════
   05-capture-nav.js — 화면 전환 · 촬영 · 실시간 각도 가이드
   원본 index.html 8140~9176행. 클래식 스크립트이므로 로드 순서가 곧
   실행 순서다 — index.html의 <script src> 순서를 바꾸지 말 것.
   ══════════════════════════════════════════════════════════ */
/* ════════════════════════════════════════
   NAVIGATION
════════════════════════════════════════ */
/* (2026-10 · 옛 34-skip-result.js) 2D 결과(result) 단계를 건너뛰고 조정 → 3D 두상으로 바로 — 5단계 → 4단계(navTo 첫머리 참고).
   result 항목은 화면 자체는 남아 있어 그대로 둔다. 번역은 18 I18N. */
const STAGE_NAMES={capture:'1/4 · 촬영',style:'2/4 · 스타일',adjust:'3/4 · 조정',result:'4/5 · 결과',model3d:'4/4 · 3D두상'};

// nav-* 탭의 disabled를 해제 (진행 단계에 따라 잠금 해제)
function unlockTab(id){ const t=document.getElementById('nav-'+id); if(t) t.disabled=false; }

// 'style' 화면 최초 진입 시 실행되는 AI 분석 파이프라인
// (세그멘터 대기 → 각도별 랜드마크/헤어마스크 추출 → 뷰 매핑 → Claude 분석 요청)
function runStyleAnalysisPipeline(){
  // (옛 40 GPU 다이어트 ②) 분석용 모델을 내려놓았으면 다시 올라올 때까지 기다렸다가 → runStyleAnalysisPipelineBase
  return GPU_DIET._pipe(this, arguments);
}
async function runStyleAnalysisPipelineBase(){
  // segmenter가 아직 로딩 중이면 잠깐 대기 (최대 6초)
  if(!segmenterReady && !segmenterError){
    showAI('모델 로딩 중…', 'Hair Segmentation 준비 중');
    let waited = 0;
    while(!segmenterReady && !segmenterError && waited < 6000){
      await new Promise(r=>setTimeout(r,300)); waited+=300;
    }
  }
  if(segmenter){
    const validAngles = ANGLES.filter(a=>state.shots[a]);
    let done = 0;
    for(const a of validAngles){
      showAI(
        `머리카락 추출 중… ${done+1}/${validAngles.length}`,
        `${ANGLE_LABELS[a]} 처리 중`
      );
      // Face Landmarker: 랜드마크를 먼저 감지해야 extractHairMask에서
      // 얼굴 위치 기반으로 정확한 제거 영역을 잡을 수 있음 (정면/측면 모두 대응)
      /* (2026-10-25b) 여기서 바로 재지 않고 "재 달라"고만 표시 — 추출(03b extractHairMaskCore)이 머리 키우기(SUBJECT_ZOOM) 뒤에 잼.
         예전: 여기서 원본으로 한 번 재고, 키우면 키운 사진으로 또 잼(360 세트 정면·우·후면 = 두 번 · 얼굴 없는 뒤 사진은 3번 시도 ×2).
         사용자: "360도를 촬영한 걸 돌리는데, 4장 분석을 먼저한 다음에 다시 10장을 분석" — 4장은 기준 사진이라 빼지 못하지만 겹친 얼굴 재기는 뺌 */
      if(faceLandmarkerReady){
        if(!state._lmWant) state._lmWant = {};
        state._lmWant[a] = true;
      }
      await extractHairMask(a);
      if(faceLandmarkerReady){
        refineSectionBoundaries(a);
      }
      done++;
    }
    hideAI();
  }
  /* (2026-08-29) 여기서 analyzeWithClaude()를 부르던 것을 걷어냈다. 이 파이프라인이
     하는 일은 이제 <b>세그멘테이션 + 랜드마크</b>뿐이고, 그건 조정 화면의 재료라
     스타일 추천과 무관하게 계속 필요하다. 플래그는 "재료가 준비됐다"는 뜻이다. */
  stylePrepDone = true;
}

// 화면 전환의 순수 DOM 작업만 담당: .screen/.nav-tab active 토글, 단계 라벨, currentScreen 갱신
function activateScreen(name){
  // (옛 40 GPU 다이어트 ②) 촬영 화면으로 돌아오면 내려놓았던 분석 모델을 다시 올림
  if(typeof GPU_DIET !== 'undefined') GPU_DIET._beforeActivate(name);
  document.querySelectorAll('.screen').forEach(s=>s.classList.remove('active'));
  document.getElementById('screen-'+name).classList.add('active');
  document.querySelectorAll('.nav-tab').forEach(t=>t.classList.remove('active'));
  const tab = document.getElementById('nav-'+name);
  if(tab) tab.classList.add('active');
  document.getElementById('stageLabel').innerHTML='단계 <b>'+STAGE_NAMES[name]+'</b>';
  const _prev = currentScreen;
  currentScreen = name; // 먼저 업데이트
  // 촬영 화면을 벗어나면 실시간 각도 가이드 루프를 멈춰야 함(카메라 프레임을
  // 계속 detect하면 다른 화면의 3D 렌더링과 CPU를 다툼).
  if(typeof syncLiveGuide === 'function') syncLiveGuide();
  /* 조정·결과 화면을 <b>벗어날 때</b> 스크래치를 돌려준다 (2026-08-23).
     그 두 화면만 풀을 크게 쓴다. 들어올 때가 아니라 나갈 때 하는 이유는,
     다음 화면(특히 3D 결과보기)이 WebGL 자원을 요구하기 <b>전에</b> 자리를
     비워 줘야 크롬이 남의 백킹스토어를 회수하지 않기 때문이다. */
  if(_prev !== name && (_prev === 'adjust' || _prev === 'result')){
    try{ trimScratchMemory(_prev + '→' + name); }catch(e){}
    try{ trimDerivedCanvases(state.currentViewAngle, _prev + '→' + name); }catch(e){}
  }
  // (옛 37 폰 다이어트 ③) 3D 결과 화면을 나가면 장면(헤어·얼굴·의상) GPU 버퍼 반납 · 조정 화면이면 3D 헤어 미리 만들기
  if(typeof MOBILE_DIET !== 'undefined') MOBILE_DIET.afterActivate(_prev, name);
  // (옛 38 진단 도구 ①) 촬영 화면 밖에서는 카메라를 끄고, 돌아오면 다시 켬
  if(typeof DIAG_TOOLS !== 'undefined') DIAG_TOOLS.afterActivate(name);
  // (옛 40 GPU 다이어트 ②) 조정·3D 화면에 들어가면 잠시 뒤 분석 모델 내려놓기
  if(typeof GPU_DIET !== 'undefined') GPU_DIET._afterActivate(name);
  // (옛 43) 조정 화면에 들어오면 3D 장면 준비
  if(typeof ADJUST3D !== 'undefined') ADJUST3D._afterActivate(name);
  // (옛 53) 조정 화면을 떠나면 3D 빗질 모드 끔
  if(typeof COMB3D !== 'undefined') COMB3D._afterUi('activateScreen', name);
  if(typeof FLY_TRIM !== 'undefined') FLY_TRIM._patchRender();   // (옛 55)
  if(typeof PHOTO_CHECK !== 'undefined') PHOTO_CHECK._afterActivate(name);   // (옛 60) 조정 화면 밖이면 원본 대조 닫기
}
/* 탭이 뒤로 가면(다른 앱·화면 잠금) 어차피 아무것도 안 그린다. 폰에서 백그라운드
   탭은 메모리 압박 때 <b>제일 먼저</b> 회수 대상이 되므로, 돌려줄 수 있는 것을
   미리 돌려주면 돌아왔을 때 백지가 될 확률이 준다. */
document.addEventListener('visibilitychange', ()=>{
  if(document.visibilityState === 'hidden'){
    try{ trimScratchMemory('탭 숨김'); }catch(e){}
    try{ trimDerivedCanvases(state.currentViewAngle, '탭 숨김'); }catch(e){}
  }
});

// 상태텍스트: 현재 진단 중인 항목(각도 탭 vs 실측 3D 포즈)만 남김.
// 마스크픽셀/랜드마크진단/배경가드 등 세그멘테이션 관련 긴 로그(state._diagLog)는
// 지금 확인 대상이 아니라서 제거 — 필요해지면 그때 다시 노출.
// 버그 수정: 예전엔 이 로직이 setupAdjustScreen() 안에 인라인으로 있어서 조정 화면
// "최초 진입" 시점에만 계산됐음 — 각도 탭(정면/좌측/우측/후면) 전환 핸들러는 이 함수를
// 다시 호출하지 않아서, 탭을 바꿔도 화면엔 항상 최초 진입 당시의 각도(front) 값이
// 그대로 남아있었음(실제 계산은 각도별로 맞게 되고 있었는데 "표시"만 고정된 버그).
// → 독립 함수로 분리해서 화면 진입 시점과 탭 전환 시점 둘 다에서 호출되게 함.
function updateSegStatus(){
  const angle = state.currentViewAngle;
  const el = document.getElementById('segStatus');
  if(!el) return;
  const lm = state.landmarks && state.landmarks[angle];
  if(lm && typeof lm.poseYawDeg === 'number'){
    el.textContent = `[${ANGLE_LABELS[angle]}] poseYaw:${lm.poseYawDeg.toFixed(1)}° pitch:${(lm.posePitchDeg??0).toFixed(1)}° roll:${(lm.poseRollDeg??0).toFixed(1)}° (근사yaw:${lm.yaw.toFixed(2)})`;
  } else if(lm){
    el.textContent = `[${ANGLE_LABELS[angle]}] 포즈행렬 없음 — 근사yaw:${lm.yaw.toFixed(2)}만 사용`;
  } else {
    // 랜드마크가 없어도 셔터 시점 라이브 실측이 있으면 그 값이 실제로 쓰이는 각도다
    const cap = getCapturePose(angle);
    el.textContent = cap
      ? `[${ANGLE_LABELS[angle]}] 랜드마크 없음 — 촬영시점 실측 사용 yaw:${cap.yawDeg.toFixed(1)}° pitch:${(cap.pitchDeg??0).toFixed(1)}° roll:${(cap.rollDeg??0).toFixed(1)}°`
      : `[${ANGLE_LABELS[angle]}] 랜드마크 없음 — 슬롯 기본각 ${(ASSUMED_YAW_DEG[angle] ?? 0)}° 가정`;
  }
}

// 'adjust' 화면 진입 시 셋업: 디버그 토글 상태 동기화, 세그멘테이션 상태 표시,
// 섹션 탭 구성, globalCurl 슬라이더 동기화, 프리뷰 렌더
function setupAdjustScreen(){
  const _omPending = ORIG_MQ._beforeSetupAdjust();   // (옛 58) 원본을 보던 중 사진이 바뀌었으면 원본으로 되돌릴 준비(17b)
  const _rgPending = state.pendingSpecId;   // (옛 42) 끝에서 씀
  unlockTab('adjust'); renderAngleSwitch('angleSwitch');
  bindAdjustViewGestures(); syncAdjustZoomUI();   // (2026-08-08) 확대/이동 손잡이
  /* ── 빗질은 화면에 들어올 때마다 <b>꺼진 채로</b> 시작한다 (2026-08-30 2차) ──
     사용자: "comb 디폴트 값 on으로 되어 있어." 선언은 false인데 화면에서는 켜져
     있었다 — 둘 다 사실이다. COMB.on을 <b>false로 되돌리는 곳이 한 군데도 없었기</b>
     때문이다. 한 번 켜면 스타일을 바꿔도 마네킹을 리셋해도 그대로 켜져 있고
     (mannequinReset은 획만 지우고 모드는 안 껐다), 그래서 다음 진입 때 "원래
     켜져 있는 것"으로 보인다. 선언 기본값은 <b>처음 한 번</b>만 뜻이 있고
     그 뒤로는 아무 뜻이 없었던 것이다.
     ⚠ 이건 이 파일이 반복해서 당한 "값이 코드에 있다고 쓰이는 게 아니다"의
       상태(state) 판이다. 기본값은 선언이 아니라 <b>매번 그 값이 되는 자리</b>가
       있어야 기본값이다. */
  COMB.on = false; syncCombBtn();
  /* ── 3D 미리보기도 <b>매번 그 값이 되는 자리</b>가 필요하다 (2026-09-13) ─────
     바로 위 COMB.on 배너와 같은 이유다. state.use3DAdjust를 true로 바꿔도
     패널을 여는 코드는 toggle3DAdjust 안의 showDevMini3D(true) 하나뿐이라,
     버튼을 아무도 안 누르면 <b>상태는 ON인데 화면엔 패널이 없다</b>.
     여기서 상태 → 화면을 맞춘다. 손님 앞에서 껐다면 그 세션 동안은 꺼진 채로
     남는다(state를 안 덮어쓰고 화면만 맞추므로). */
  sync3DPreviewPanel();
  syncMannequinBtn();                             // 마네킹 초기화 상태 표시(스타일 화면에서 정해져 들어온다)
  const maskBtn = document.getElementById('maskDebugToggle');
  if(maskBtn){
    maskBtn.classList.toggle('on', state.debugShowMask);
    maskBtn.textContent = state.debugShowMask ? '마스크 보기' : '가닥 보기';
  }
  const rawBtn = document.getElementById('rawDebugToggle');
  if(rawBtn){
    rawBtn.classList.toggle('on', state.debugShowRaw);
    rawBtn.textContent = state.debugShowRaw ? '스타일 보기' : '원본 결 보기';
  }
  const styleTag = document.getElementById('adjustStyleTag');
  if(styleTag && state.debugShowRaw){
    styleTag.textContent = '원본 결 (스타일 미적용)';
  }
  updateSegStatus();
  buildGyPanel();
  setTimeout(()=>drawAdjustPreview(),80);

  /* ── (2026-08-29) 스타일 화면에서 고른 스펙을 <b>여기서</b> 건다 ──────────
     스펙 역산(solveSectionLengthForTipY / ...ForCm)은 state.hair3Dneutral의 실제
     가닥을 이분탐색으로 돌려서 끝 높이를 재는 것이라 3D 모델이 있어야 한다.
     스타일 화면에는 그 모델이 없으므로 예약만 해 두고 조정 화면에서 푼다.
     모델이 아직 없으면 applyStyleSpecAndRender가 buildNeutralHair3D를 부르고
     콜백에서 자기를 다시 부른다(_retried 경로) — 여기서 따로 기다릴 필요 없다.
     ⚠ specAppliedId를 비우고 부른다: 같은 id면 applyStyleSpecAndRender가
       <b>토글로 해제</b>하는 함수라, 안 비우면 방금 고른 스타일이 곧바로 풀린다. */
  const pend = state.pendingSpecId;
  if(pend){
    state.pendingSpecId = null;
    state.specAppliedId = null;
    setTimeout(()=>{
      try{ applyStyleSpecAndRender(pend); }
      catch(e){ console.warn('[스타일스펙] 스타일 화면에서 예약한 스펙 적용 실패:', e); }
    }, 120);
  }
  // (옛 42) 마네킹이 꺼져 있으면(스타일을 안 골랐거나 껐으면) 바로 다시 기른 머리(17b REGROW)
  REGROW._afterSetupAdjust(_rgPending);
  ORIG_MQ._afterSetupAdjust(_omPending);   // (옛 58)
}

/* ==========================================================================
 * PHOTO_CHANGE (옛 49-photo-change.js) — 사진이 바뀌면 사람(얼굴·두상·머리)도 바뀌게
 *
 * 자리: 05, navTo 바로 앞. navTo 맨 앞에서 await PHOTO_CHANGE._beforeNav(name) · startNewCustomer(18) 맨 앞 PHOTO_CHANGE._forget() · perfPanelLines(18) 끝 줄
 *
 * 증상 (2026-10-04 사용자): 다른 사람 사진을 올렸는데 조정 화면의 사람이 그대로.
 *
 * 원인: 사진에서 만든 것들(머리 영역 · 3D 머리 모델 · 두상 치수 · 얼굴)을 비우는 자리가
 *   [새로 시작]과 360° 세트 불러오기뿐이었습니다.
 *     · [업로드](handleFileUpload)는 사진만 갈아 끼우고 아무것도 안 비움 —
 *       머리 영역 다시 뽑기(stylePrepDone)조차 안 켜져서 예전 사람의 분석이 그대로 남음.
 *     · [재촬영] · [저장된 사진 쓰기]는 머리 영역은 다시 뽑지만 3D 머리 모델(state.hair3Dneutral)은 안 비움.
 *   3D 모델은 "없을 때만" 새로 만들고, 조정 화면 3D(43번)는 그 모델이 바뀔 때만 두상·얼굴을 다시 만들기 때문에
 *   예전 사람이 그대로 보였습니다. (예전 2D 조정 화면은 사진을 직접 그려서 사진만 바뀌어 보였음.)
 *
 * 고침: 사진을 넣는 길이 여러 갈래라 길마다 고치지 않고, 촬영 화면을 떠날 때 한 군데서 확인합니다.
 *   4장 사진의 지문이 지난번 분석 때와 다르면 →
 *     사진에서 만든 것 전부 비움([새로 시작]과 같은 목록 — 사진·랜드마크·고른 스타일은 그대로 둠)
 *     → 머리 영역·랜드마크 다시 분석 → 3D 모델·두상·얼굴은 조정 화면이 새로 만듦.
 *   고른 스타일이 있으면 새 사람 두상에 맞춰 다시 겁니다(길이를 새 두상 기준으로 다시 풂).
 *
 * 끄기: PHOTO_CHANGE.on=false
 * ========================================================================== */
var PHOTO_CHANGE = (function () {
  'use strict';
  var W = window, TAG = '[사진 바뀜]';
  var P = Object.assign({ on: true }, W.PHOTO_CHANGE || {});
  var S = P.stats = { resets: 0, lastAt: null, lastAngles: '' };
  var doneSig = null;                                 // 지난번에 분석을 맡긴 사진들의 지문(각도별)

  function angles() { try { return ANGLES; } catch (e) { return ['front', 'left', 'right', 'back']; } }
  function sigOf(s) {
    if (!s) return '';
    var n = s.length, m = n >> 1;
    return n + ':' + s.slice(m, m + 24) + ':' + s.slice(-40);
  }
  function sigs() {
    var o = {};
    angles().forEach(function (a) { var s = null; try { s = state.shots && state.shots[a];
      if (s && state._zoomedShot && state._zoomedShot[a] === s && state._zoomFrom && state._zoomFrom[a]) s = state._zoomFrom[a];   // (2026-10-25) 머리 키우기(03b)로 바뀐 건 "사진이 바뀜"이 아님
    } catch (e) {} o[a] = sigOf(s); });
    return o;
  }
  function changed(now) {
    if (!doneSig) return angles().filter(function (a) { return now[a]; });
    return angles().filter(function (a) { return now[a] !== doneSig[a]; });
  }
  function tryDo(fn) { try { fn(); } catch (e) {} }

  /* 사진에서 만든 것 전부 비움 */
  function resetDerived(which, first) {
    angles().forEach(function (a) {
      ['hairCanvases', 'hairMasks', 'baseCanvases', 'baseFillCanvases'].forEach(function (k) { tryDo(function () { if (state[k]) state[k][a] = null; }); });
    });
    tryDo(function () { stylePrepDone = false; });
    tryDo(function () { state.hair3D = null; state.hair3Dneutral = null; state._model3DCrownY = null; });
    tryDo(function () { state.strandPaths = {}; state.neutralStrandPaths = null; state._viewCalHealTried = {}; });
    tryDo(function () { state.hairField3D = null; state.hairOcc3D = null; state.hairIdentity = null; });
    tryDo(function () { if (typeof resetScalpSkinSample === 'function') resetScalpSkinSample(); });
    tryDo(function () { HAIR_IDENTITY._refSkinCss = null; });
    tryDo(function () { if (typeof combClear === 'function') combClear(); });
    tryDo(function () { for (var k in _viewMaskCache) delete _viewMaskCache[k]; });
    tryDo(function () { state.aiOutfitRecommendation = null; });
    tryDo(function () { _garmentNeckOpening = null; });
    tryDo(function () { if (typeof resetBodyBase === 'function') resetBodyBase(); });
    tryDo(function () { if (typeof resetBodyBase === 'function') resetBodyBase(); });
    tryDo(function () { resetResultScreenCache(); });
    tryDo(function () { _headCrossSectionCache = null; });
    tryDo(function () { _headVerticalRadiusCache = null; });
    tryDo(function () { _headEllipsoidLogged = false; });
    tryDo(function () { _headWidthGuardLogged = false; });
    tryDo(function () { resetSkinGraft(); });
    tryDo(function () { angles().forEach(function (a) { delete _graftLogged[a]; delete _plateLogged[a]; }); });
    tryDo(function () { _silhouetteAnchorCache = {}; });
    // 다시 기르기(42): 잰 기준·마네킹 되돌리기 값은 예전 사람 것
    tryDo(function () { var G = W.REGROW; if (G) { G.base = null; G.mqSnap = null; G.failedFor = null; G.model = null; G.src = null; } });
    tryDo(function () { if (typeof ADJ_CACHE !== 'undefined' && ADJ_CACHE.bump) ADJ_CACHE.bump(); });
    // 3D 장면에 남아 있는 예전 사람(두상·얼굴·머리)을 바로 치움 — 새 모델이 될 때까지 예전 얼굴이 보이지 않게
    tryDo(function () {
      if (typeof model3D === 'undefined' || !model3D || !model3D.initialized) return;
      var g = model3D.headGroup;
      while (g.children.length) { var c = g.children[0]; g.remove(c); tryDo(function () { disposeObject3D(c); }); }
      tryDo(function () { if (W.GPU_DIET && W.GPU_DIET.markDirty) W.GPU_DIET.markDirty(); });
    });
    // 고른 스타일은 새 두상 기준으로 다시 걸리게
    tryDo(function () {
      state.specAppliedId = null; state._specUndo = null;
      var st = state.selectedStyle;
      if (st && st.specId && typeof MANNEQUIN !== 'undefined' && MANNEQUIN.on) state.pendingSpecId = st.specId;
    });
    if (first) return;                               // 첫 분석 — 비울 것이 없었음(세지 않음)
    S.resets++; S.lastAt = new Date().toTimeString().slice(0, 8); S.lastAngles = which.join(',');
    console.log(TAG + ' ' + which.join(',') + ' 사진이 바뀜 — 머리 영역·3D 모델·두상·얼굴을 비우고 다시 만듭니다');
  }

  /* navTo(05) 맨 앞에서 부름 — 사진이 바뀌었으면 비우고, 조정·3D로 바로 가면 다시 분석 */
  P._beforeNav = async function (screen) {
    var needPrep = false;
    if (screen !== 'capture' && W.PREP_EARLY && W.PREP_EARLY.p) { try { await W.PREP_EARLY.p; } catch (e) {} }   // (2026-10-28) 미리 시작한 분석이 끝날 때까지
    try {
      if (P.on && screen !== 'capture') {
        var now = sigs(), ch = changed(now), any = angles().some(function (a) { return now[a]; });
        if (any && ch.length) {
          var first = !doneSig;
          resetDerived(ch, first);
          doneSig = now;
          needPrep = screen !== 'style';             // 'style'로 가면 원래 흐름이 분석을 돌림
          if (!first) try { if (typeof showToast === 'function') showToast('사진이 바뀌어 새로 분석합니다'); } catch (e) {}
        } else if (!any) doneSig = null;
      }
    } catch (e) { console.warn(TAG + ' 확인 실패', e); }
    if (needPrep) {                                   // 아래 탭으로 조정·결과·3D에 바로 간 경우
      try { if (typeof runStyleAnalysisPipeline === 'function') await runStyleAnalysisPipeline(); }
      catch (e) { console.warn(TAG + ' 다시 분석 실패', e); }
    }
  };
  // [새로 시작]은 사진까지 지우므로 지문도 비움 — startNewCustomer(18) 맨 앞
  P._forget = function () { doneSig = null; };

  P._panelLine = function () {   // perfPanelLines(18) 끝
    return TAG + ' ' + (P.on ? '켜짐' : '꺼짐') + ' · 사진이 바뀌어 전부 다시 만든 횟수 ' + S.resets +
      (S.lastAt ? ' (마지막 ' + S.lastAt + ' · ' + S.lastAngles + ')' : '');
  };

  console.log(TAG + ' 설치 — 촬영 화면을 떠날 때 사진이 지난번과 다르면 사진에서 만든 것을 전부 다시 만듭니다. 끄기 PHOTO_CHANGE.on=false');
  return P;
})();

/* (2026-10-28) PREP_EARLY — 360 촬영을 끝내자마자 사진 분석을 시작(다음 화면으로 넘어갈 때까지 기다리지 않음)
   사용자: "사진 찍고 나서 하는 가닥맞춤·사진맞춤을 12장 다 골라낸 뒤에 뒤쪽에서 바로 시작할 수 있지 않나"
   [끝내기] → 4장 슬롯에 넣음(SHOT360.applySet) → 바로 PHOTO_CHANGE 확인(사진 지문 기록) + runStyleAnalysisPipeline(4장 + 360 추가 사진)
   스타일 화면으로 넘어갈 때는 진행 중인 분석을 기다렸다가 씀(두 번 돌지 않음). 끄기 PREP_EARLY.on=false */
var PREP_EARLY = (function(){
  var P = Object.assign({ on: true, p: null, n: 0, ms: 0 }, window.PREP_EARLY || {});
  P.start = function(why){
    if(!P.on || P.p) return P.p;
    var t0 = performance.now();
    P.p = (async function(){
      try{
        await PHOTO_CHANGE._beforeNav('style');          // 사진 지문을 지금 남김(넘어갈 때 다시 비우지 않게) · 'style'이라 여기서는 분석 안 돌림
        if(!stylePrepDone) await runStyleAnalysisPipeline();
        P.n++; P.ms = Math.round(performance.now() - t0);
        console.log('[미리 분석] ' + (why || '') + ' 끝내자마자 사진 분석 — ' + P.ms + 'ms');
      }catch(e){ console.warn('[미리 분석] 실패 — 넘어갈 때 다시 합니다', e); }
    })();
    var pp = P.p; pp.then(function(){ if(P.p === pp) P.p = null; });
    return pp;
  };
  return P;
})();

async function navTo(name){
  ORIG_MQ._navBegin();   // (옛 58) 옮기기 시작할 때 원본을 보던 중이었는지(17b) — 끝나면 비움
  try{
  /* (옛 49) 촬영 화면을 떠날 때 사진이 지난번과 다르면 사진에서 만든 것을 전부 비우고 다시 만듦(위 PHOTO_CHANGE) */
  await PHOTO_CHANGE._beforeNav(name);
  /* (옛 34) 2D 결과 단계 없음 — 기존 코드(결과 보기 버튼·음성 명령 '결과/완료' 등)가 navTo('result')를 불러도 3D 화면으로 */
  if(name==='result') name = 'model3d';
  if(name==='style'){
    unlockTab('style');
    if(!stylePrepDone && PREP_EARLY.p){ try{ await PREP_EARLY.p; }catch(e){} }   // (2026-10-28) 미리 시작한 분석
    if(!stylePrepDone){ await runStyleAnalysisPipeline(); }
  }
  if(name==='capture'){ stopVoice(); }

  activateScreen(name);

  // currentScreen 업데이트 후 렌더 (블랭크 수정)
  if(name==='adjust'){ setupAdjustScreen(); }
  if(name==='result'){ setTimeout(()=>setupResultScreen(),80); }
  if(name==='model3d'){ unlockTab('model3d'); setTimeout(()=>setupModel3DScreen(),80); }
  // (옛 50) 스타일·조정 화면에 들어오면 어깨(몸통 메쉬)를 미리 잼(13a SHOULDER)
  SHOULDER._afterNav(name);
  } finally { ORIG_MQ._navEnd(); }
}

/* ════════════════════════════════════════
   CAPTURE
════════════════════════════════════════ */
const video = document.getElementById('video');
const camOffMsg = document.getElementById('camOffMsg');
let cameraStream = null;

async function initCamera(){
  if(typeof SHOT360 !== 'undefined' && SHOT360._overlayOpen()) return;   // (옛 45) 360° 촬영 덮개가 떠 있으면 앞 카메라를 켜지 않음
  try{
    cameraStream = await navigator.mediaDevices.getUserMedia({video:{facingMode:'user',width:{ideal:1920},height:{ideal:2560}},audio:false});
    video.srcObject=cameraStream;
    video.style.display='block';
    camOffMsg.style.display='none';
    // 카메라가 붙은 뒤에야 실시간 각도 가이드를 돌릴 수 있음
    video.addEventListener('loadeddata', ()=>{ if(typeof syncLiveGuide==='function') syncLiveGuide(); }, { once:true });
    if(typeof syncLiveGuide==='function') syncLiveGuide();
  }catch(e){
    camOffMsg.innerHTML='카메라에 접근할 수 없습니다.<br><span style="font-size:11px;">아래 "업로드" 버튼을 이용해주세요.</span>';
    camOffMsg.style.display='';
  }
}

/* ==========================================================================
 * SHOT360 (옛 45-shot360.js) — 360° 촬영 (도와주는 사람이 폰을 들고 손님 둘레를 한 바퀴)
 *
 * 자리: 05, initCamera 바로 뒤. initCamera 맨 앞에서 SHOT360._overlayOpen()이면 앱 앞 카메라를 켜지 않음.
 *
 * 설계(2026-10-03~04 사용자와 정함):
 *   · 폰(후면 카메라)을 손님 머리로 향한 채 한 바퀴 돌며 연속 촬영.
 *   · 폰 회전 센서로 "지금 몇 도 돌았나"를 재서, 일정 각도마다 한 장씩 자동으로 뽑습니다(기본 30° 간격 12장 + ±45° 2장).
 *     각도 근처에서 여러 장 중 가장 선명한 것을 남깁니다(걸으면서 찍으면 흔들리므로).
 *   · 화면에 보여 주고 지금 흐름에 넣는 것은 4장(정면 0° · 좌 +45° · 우 −45° · 후면 180°) — 기존 슬롯에 그대로 들어갑니다.
 *     나머지는 "정보용"으로 state.shots360에 들고 있습니다(13b VIEWS360이 맞는 것만 형태 계산에 넣음).
 *   · (2026-11-29 정리) 사용자: "45도까지는 측정이 가능하니까 거기에 맞는 사진을 쓰고 나머지 5장은 가속도 센서와 프레임을 활용해서
 *       원하는 각도 인근의 프레임을 5개 뽑은 다음에 가장 적당한 사진을 한장 뽑으면 돼 … 프레임이 있다는 거는 그 중 깨끗한 것도 쓰지만,
 *       몇 장을 겹침으로 해서 노이즈 제거도 하려고 한 거야."
 *     ① 정면·좌 45°·우 45° = 얼굴로 잰 장(frontSeek · sideSeek) — 이제 이 장들도 바로 뒤 연속 프레임을 겹쳐 잡음을 줄임(예전엔 한 장 그대로).
 *     ② 나머지 5장(뒤 180° · ±90° · ±135°) = 센서(회전량·두 정면/±45° 기준점으로 고친 각도)로 그 각도 근처 프레임 nearN(5)장을 모아
 *        가장 적당한 한 장(선명도 · 겹쳐 만든 장 우대 · 목표 각도와 가까움 · 정면과 같은 카메라 상태)을 고름 — 예전엔 센서로 가장 가까운 한 장.
 *     ③ 뒤쪽 띠 프레임(|각도| ≥ stripBurstFrom)도 연속 프레임을 겹치고 머리 조각을 둠 — ②에서 띠 프레임이 뽑혀도 잡음 제거·조각이 있게.
 *     끄기: 고르기 SHOT360.nearN=1(가장 가까운 장) · 얼굴 장 겹치기 SHOT360.faceBurst=false · 띠 겹치기 SHOT360.stripBurst=false
 *   · 좌/우 판정: 폰이 도는 방향(센서)만으로는 "손님의 왼쪽인지"가 기기마다 뒤집힐 수 있어,
 *     촬영 초반 얼굴이 보이는 구간에서 얼굴 각도(기존 얼굴 인식)와 맞춰 자동으로 정합니다. [좌우 바꾸기]로 뒤집을 수 있습니다.
 *   · 세트 저장: 이 기기에 저장(다음에 불러오기) · 파일로 내보내기(.json — 개발 때 그대로 보내 주면 됨) · 가져오기.
 *   · 센서가 없는 기기(노트북)는 [수동 찍기] — 버튼을 누를 때마다 다음 각도 칸에 한 장.
 *
 * 촬영 요령(화면에도 안내): 손님 정면에서 [시작] → 머리가 타원 안에 오게 유지 → 천천히 한 바퀴(15~20초) →
 *   출발점에 돌아오면 [완료]. 손님은 고개·머리카락을 움직이지 않습니다.
 *
 * 끄기: SHOT360.on=false (버튼 숨김 — 새로고침)
 * ========================================================================== */
var SHOT360 = (function () {
  'use strict';
  var W = window, TAG = '[360 촬영]';
  var Q = Object.assign({
    on: true,
    stepDeg: 30,          // 뽑는 간격
    extra: [45, 135],     // 추가로 뽑는 각도(±) — (2026-11-01) 45: 좌·우 기준 사진(sideDeg) 칸 · [] → [135]: 8장 세트의 뒤쪽 중간(±135°) 후보. 촬영은 30° 칸 + ±135°(정면을 다시 잡아도 고를 후보가 있게) · 세트에 남기는 건 keep8   // (2026-10-25c) [45,-45] → 없음
    /* (2026-11-01) 8장 세트 — 사용자: "360촬영한거 8장으로 줄일거야. 시간만 오래 걸리고, 실제 결과가 정밀하다는 느낌이 없어. 기존 4장에다가 90도하고 뒷편 중간중간 하나씩"
       세트를 넣을 때(applySet) 기준 4장(정면·좌·우·뒤)을 고른 뒤, 추가 사진은 진짜 0° 기준 ±90° · ±135°에 가장 가까운 장(keepTol° 안)만 남김 → 4 + 4 = 8장.
       예전(30° 간격 12장): 추가 8장 분석 17.3초(로그 0930). 끄기 SHOT360.keep8=false */
    keep8: true, keepDeg: [90, -90, 135, -135], keepTol: 20,
    tolDeg: 7,            // 목표 각도 ± 이만큼 안에서 뽑음
    maxSide: 1280,        // 저장 해상도(긴 변)
    jpeg: 0.9,
    slowDegPerSec: 50,    // 이보다 빨리 돌면 "천천히"
    maxTries: 12,         // 한 각도에서 바꿔 보는 횟수 — (2026-10-25) 4 → 12(나중 장을 받으려고)
    /* (2026-10-25) 나중에 찍힌 장을 우선 — 360 세트 08:40(.json): 0° 칸이 [시작]을 누른 순간의 멀리서 찍힌 전신 사진(머리 ~60px)이라 얼굴 인식 0개 ·
       정면 자가 무너져 추가 10장이 다 빠짐. 사람들은 멀리서 시작해 다가가며 도는데, 예전 규칙은 "더 선명해야(1.1배) 바꿈"이라 처음 장이 남았고
       선명도(화면 가운데 윤곽 세기)는 멀리서 찍은 전신 사진이 오히려 높게 나옴. 이제 같은 칸을 laterMs 넘게 지나 다시 지나가면,
       선명도가 기존의 laterRel배 이상이기만 하면 나중 장으로 바꿈(출발점으로 돌아오며 찍힌 정면이 들어감). 끄기 SHOT360.laterRel=0 */
    laterMs: 1500, laterRel: 0.7,
    /* (2026-10-25f) 촬영 중 정면 찾기 — 사용자: "0도 근처에서 연속촬영된 프레임들을 분석해서 정면사진을 찾으라는 거지. 거기서부터는 30도씩 돌고"
       센서 0° ± frontSeekDeg 안을 지나는 동안 frontSeekMs마다 영상 한 장을 긴 변 640px로 줄여 얼굴 각도를 잼(재시도 없음).
       얼굴이 잡히고 |yaw| + 0.5·|pitch|가 가장 작은 장을 정면으로 따로 둠(처음 지날 때든 한 바퀴 돌고 돌아올 때든).
       [끝내기] 때: 그 장의 센서 각도 − 얼굴 yaw = 진짜 0° → 모든 장의 각도를 그 기준으로 다시 매기고, 그 장을 정면 칸(front:true)에 넣음.
       세트를 넣을 때(applySet) 12장 얼굴을 다시 재지 않음(정면이 표시돼 있으면). 끄기 SHOT360.frontSeek=false */
    frontSeek: true, frontSeekDeg: 35, frontSeekMs: 400, frontSeekPx: 640,
    /* (2026-11-08) 연속 프레임 평균 — 사용자: "연속 몇 장 평균 … 시간 오래 안 걸리면 360 촬영에 넣으면 되겠다"
       칸 사진을 뽑을 때 바로 뒤 burstN−1프레임을 더 받아(영상 스트림 그대로 · 손님·촬영자 할 일 없음), 작은 흑백 사본(긴 변 burstSmall px) 가운데 부분으로
       첫 장 대비 평행이동을 찾아(±burstShift px · 소수점까지) 원본 크기에서 맞춰 평균 → 센서 잡음 약 1/√N.
       어긋남이 큰 프레임(맞춘 뒤 차이가 가장 작은 프레임의 burstRej배 초과)·흐린 프레임(선명도 첫 장의 burstSharp배 미만)은 뺌 · 2장 미만이면 첫 장 그대로.
       평균은 setTimeout으로 뒤에서(링 화면 안 멈춤) · [끝내기] 때 남은 건 바로 마무리. 끄기 SHOT360.burst=false */
    burst: true, burstN: 4, burstSmall: 200, burstShift: 8, burstRej: 1.6, burstSharp: 0.6,
    sign: 0,              // +1/-1 = 좌우 고정 · 0 = 자동(얼굴 각도로 정함, 못 정하면 기본 -1)
    /* (2026-11-16 loop) 0°↔360° 맞추기 + 회전량 기준 — 사용자: "시간만 따지면 빠르게 돈 부분과 느리게 돈 부분은 차이가 생기기 때문에 가속도 적용하기로 한건데"
       ① 회전량 R: 자이로(devicemotion.rotationRate)를 중력 방향(세로축)으로 투영해 적분 — 방위(나침반) 접힘·튐 없이 실제로 돈 양.
          자이로가 없거나 방위와 안 맞으면 접지 않은 방위 누적으로 대신. 자이로 배율·부호는 방위 누적에 한 번 맞춤(전체 기울기만 · 구간 모양은 자이로).
       ② 띠 프레임: 칸(30°)과 별도로 R이 stripDeg 돌 때마다 한 장 — 시간이 아니라 돈 양마다라 빨리 돈 구간도 촘촘함.
       ③ 정면을 바퀴마다 따로 잼(출발 때 · 한 바퀴 돌아왔을 때). 두 정면의 얼굴 yaw로 진짜 회전량(360 + yaw 차)을 알고,
          센서 회전량과의 차(표류)를 <b>회전량 비례</b>로 나눠 모든 장의 각도를 고침: 각도 = yaw0 + (R − R0) × (진짜/센서).
       ④ 고친 각도로 정면·±45°·뒤·±90°·±135°를 고름(time6 대신 keep8). 돌아온 정면이 없으면 예전(time6) 그대로.
       끄기 SHOT360.loop=false · 자이로 끄기 SHOT360.gyro=false · 진단 state.shots360.loop */
    loop: true, gyro: true, stripDeg: 10, loopScaleMin: 0.8, loopScaleMax: 1.25,
    /* (2026-12-29 over) 한 바퀴 + 30° — 사용자: "약 30도 더 찍어야 한 링이 꽉 차도록 … 0도와 360도가 일치하는 걸 확인하도록"
       예전: 마지막 칸(330°)의 ±7° 안에만 들면 링이 다 차서, 센서로 약 323°에서 "다 찍었어요"가 뜸 → 360° 정면을 안 찍고 끝나 0°↔360° 맞추기를 못 함.
       이제: 센서로 360 + overDeg 만큼 돌아야 맨 위(0°) 칸이 초록이 되고 링이 꽉 참(그 전에는 주황) · 그 전에 [끝내기]를 누르면 한 번 물어봄.
       겹쳐 도는 구간에서는 0° 칸 말고 이미 찍힌 칸은 안 바꿈.
       [끝내기] 뒤 출발 정면과 돌아온 정면을 비교해 센서가 어긋난 양이 closeTol° 안이면 "0° = 360° 일치"(결과: state.shots360.close).
       끄기(예전 그대로) SHOT360.overDeg=null */
    overDeg: 30, closeTol: 15,
    /* (2026-12-22 pc360) PC용 세트 — 사용자: "핸드폰에서 촬영하니까 미리 처리해두기 좋은 것들 … 처리하고 pc에서 작업할수 있도록"
       켜면(주소 ?pc360=1 또는 SHOT360.pc=true) [시작]부터 [끝내기]까지 카메라 영상을 그대로 녹화(MediaRecorder — 폰 하드웨어 인코더, 앱 화면 부담 거의 없음)하고,
       pcStripDeg° 돌 때마다 "녹화 몇 ms 시점에 폰 방향(deviceorientation alpha·beta·gamma + 화면 회전) · 방위 누적 · 자이로 회전량"만 숫자로 적음.
       (12-22 pc360c) 사용자: "실제 촬영해보니까 끝내기가 안된다 … 아예 반응이 없어" — 예전엔 5°마다 2560px 프레임을 떠서 압축 → 화면 처리를 다 잡아먹어 터치가 안 먹힘.
       이제 촬영 중엔 프레임을 하나도 안 뜸 · 프레임 추출은 PC(read_pc.py · ffmpeg)가 그 시점들로 영상에서 뽑음.
       [끝내기] 후 [PC용 영상] · [PC용 정보] 두 파일을 받아 같은 폴더에 두고 PC 도구로. 평소에는 꺼짐(예전 그대로) */
    pc: true, pcStripDeg: 5, pcBitrate: 30000000,   // (12-22 pc360d) 기본 켬
    /* (12-23 shake) 사용자: "손에 들고 하니까 꽤 흔들린다 … 어떻게 보정보완할지" · "어차피 쓰일 수 있는거면 그렇게 하자"
       자이로(rotationRate)에서 부드러운 회전 흐름(0.4초 평균)을 뺀 나머지 = 손 떨림 세기. 단위가 기기마다 달라 이번 촬영의 평소(중앙값) 대비 배수로 씀.
       칸 사진: 평소의 shakeRel배보다 흔들리면 이미 찍힌 칸은 안 바꾸고, 빈 칸은 각도 창 끝 가까이 갈 때까지 기다림 · PC용: 20회/초 흔들림 기록 → PC가 덜 흔들린 프레임을 고름 */
    shake: true, shakeRel: 1.5,
    /* (11-16 loop2) ±45°도 얼굴로 잼 — 사용자: "+-45도는 얼굴로 재야지. 1차 센서각도 체크도 될거고"
       촬영 중 센서 |각도| sideSeekLo~Hi를 지나는 동안 얼굴 yaw가 ±45°에 가장 가까운 장을 바퀴·방향마다 둠.
       [끝내기] 때 0°(출발)·±45°·360°(돌아옴) 얼굴 각도를 기준점으로 회전량→각도를 <b>구간마다</b> 맞춤(구간 안은 돈 양 비례).
       기준점마다 센서 각도(두 정면으로 맞춘 직선)와 얼굴 각도 차를 잼 = 1차 센서 체크 · anchorTol°를 넘으면 그 기준점은 안 씀(얼굴 오인식). */
    sideSeekLo: 25, sideSeekHi: 70, anchorTol: 20,
    /* (2026-11-16 hd) 머리 조각을 영상 원래 해상도로 따로 보관 + 연속 프레임을 구역마다 맞춰 촘촘한 격자에 쌓기
       사용자: "머리 영역만 원본 해상도로 저장 — 배경문제가 사라지니까 더 유용" · "연속 프레임을 평균 대신 해상도로" · "다 적용해두고, 나중에 안되는 부분을 수정"
       ① 영상 요청을 videoW×videoH(기기가 주는 가장 가까운 크기)로 — 프레임을 꺼내는 방식은 그대로(스틸 촬영 아님). 끄기 SHOT360.hiVideo=false(예전 1920×1080)
       ② 칸 사진(긴 변 maxSide로 줄인 전체 사진)은 예전 그대로 두고, 안내 윤곽 둘레(가로 화면 가운데 ±hdSide · 위 hdUp ~ 아래 hdDown, 윤곽 폭 대비)를
          영상 픽셀 그대로 잘라 frame.hd = { url, x, y, w, h(영상 좌표 상자), vw, vh(영상 크기), fw, fh(칸 사진 크기), k(조각 px ÷ 영상 px), n(쌓은 장 수), sr } 로 같이 둠.
          조각이 hdMaxPx를 넘으면 그만큼만 줄임. 분석(03b)은 머리 키우기·결 원본 해상도 읽기에서 이 조각이 덮는 자리는 조각 픽셀을 씀(안 덮는 자리는 예전 원본).
       ③ 연속 프레임(burstN장)의 조각을 구역(hdBlock px)마다 따로 맞춘 뒤(폰이 돌아서 머리 앞·가장자리가 다르게 움직임) hdSr배(결과가 hdSrMaxPx 이하가 되게) 격자에 쌓음.
          배율이 hdSrMin 미만이면(조각이 이미 큼) 쌓지 않고 가장 선명한 한 장 그대로 — 합성 시험: 1배에 쌓으면 한 장보다 가는 무늬가 줄고(대비 0.97 → 0.84), 1.3배부터 한 장을 키운 것보다 나음(2배: 0.45 → 0.71).
          쌓기는 hdSliceMs씩 끊어 뒤에서(링 화면 안 멈춤) · 밀린 일이 hdQueue개면 그 칸은 한 장 그대로 · [끝내기] 때 남은 건 바로 마무리.
       끄기 SHOT360.hd=false(조각 없음 = 예전 그대로) · 쌓기만 끄기 SHOT360.hdSr=1 · 진단 콘솔 "[360 촬영] 머리 조각" 줄 · state.shots360.frames[i].hd */
    hiVideo: true, videoW: 3840, videoH: 2160,
    /* (12-25 shutter) 셔터를 짧게 고정해 번짐을 줄임 — 사용자: "한 바퀴를 35~40초로 천천히 돌기 → 사람들한테 이걸 강요할 수는 없어"
       측정(12-25 의자, 24초에 한 바퀴): 연속 장 사이 이동 중앙 21px(4K) · 기록된 노출 25ms(1/40초)면 한 장에 8~9px 번짐. ISO는 55로 여유가 있었음.
       shutter 목표 분모(120 = 1/120초, 국내 60Hz 조명의 깜빡임 주기와 같아 줄무늬가 안 생김) · 모자란 밝기는 ISO로(shutterIso까지) → 그래도 모자라면 shutterSlow(1/60초)까지
       → 그래도 어두우면 자동 노출로 돌아감. 못 쓰는 기기(아이폰 등)는 예전 그대로 자동. 끄기 SHOT360.shutter=0 또는 주소 ?shutter=0 · 다른 값 ?shutter=200
       결과는 PC용 정보 파일의 cam.shutter, 렌즈 이름은 cam.lens
       (12-29 shutchk) 요청만 하고 끝내지 않고 카메라가 알려 주는 실제 노출을 다시 읽어 확인(shutterTol = 같은 값으로 볼 오차 15%).
       다른 값으로 잡히면 그 셔터에 맞춰 ISO를 다시 계산 · shutterSlow(1/60초)보다 느리면 다시 요청, 그래도 안 되면 자동 노출 · 도는 중에 풀리면 다시 잡음.
       cam.shutter의 exposure·iso는 이제 실제 값, 요청 값은 asked, 확인 여부는 checked(false = 기기가 값을 안 알려 줌) */
    shutter: 120, shutterSlow: 60, shutterIso: 800, shutterTol: 0.15,
    hd: true, hdSide: 0.46, hdUp: 0.25, hdDown: 2.1, hdMaxPx: 1500000, hdJpeg: 0.95,
    hdSr: 2, hdSrMin: 1.25, hdSrMaxPx: 3000000, hdBlock: 48, hdR1: 3, hdFlat: 1.5, hdRej: 1.6, hdLam: 0.08, hdQueue: 2, hdSliceMs: 10,
    /* (12-23 post) 촬영 중에는 녹화 + 각도 기록만 — 사용자: "촬영부하때문에 처리한거야. 분석해줘" → "1번 처리해봐"
       측정(4K 녹화 26.5초): 영상 4.2장/초 · 1초 넘는 공백 9번 · 화면 갱신 1.7회/초. 프레임 뜨기·연속프레임 받기/평균·머리 조각·얼굴 재기가 촬영과 같은 때 돌아서.
       이제 [시작]~[끝내기]는 MediaRecorder 녹화와 각도 숫자(angLog)만. [끝내기] 뒤 카메라를 끄고 그 녹화를 다시 돌리며, 프레임마다 그 시각의 각도를 되돌려 놓고
       예전과 <b>같은</b> 고르기(칸·띠·정면·±45°)와 겹치기·조각 쌓기를 함(pickAt). 겹치기는 그 칸을 지나간 뒤 마지막 후보만 한 번 → 원본 프레임이 메모리에 안 쌓임(많아야 3묶음).
       postRate 다시 돌리는 배속 · postSlotMs 칸 근처에서 선명도를 재는 간격(영상 시간) · postRearDeg 띠 겹치기는 뒤쪽 5각도(±90·±135·180) ± 이만큼만.
       postHdDeg 머리 조각 쌓기는 얼굴로 고른 정면·±45°와 뒤쪽 5각도(± 이만큼) 칸만 — 나머지 칸·띠는 조각 한 장 그대로(정리 시간의 절반이 쌓기).
       못 쓰는 경우(녹화·requestVideoFrameCallback 없음 · 수동 찍기)는 예전처럼 촬영 중 처리. 끄기 SHOT360.post=false 또는 주소 ?post=0 */
    burstKeep: 0.6,   // (12-24 blur) edgeOf 참고
    post: true, postRate: 2, postSlotMs: 80, postRearDeg: 15, postHdDeg: 12,
    /* (2026-11-29) 위 머리말 ①②③ */
    nearN: 5, nearStackBonus: 0.15, nearAnglePen: 0.3, faceBurst: true, stripBurst: true, stripBurstFrom: 70
  }, W.SHOT360 || {});
  if (!Q.on) return;

  var DB = 'gyeol-shot360', STORE = 'sets', KEY = 'last';
  function now() { try { return performance.now(); } catch (e) { return Date.now(); } }
  function wrap(d) { d = ((d + 180) % 360 + 360) % 360 - 180; return d === -180 ? 180 : d; }
  /* (12-22 toast) 사용자: "끝내기 버튼 원래 안먹게 되어 있는거 같아" — 앱 안내(#toast)는 z-index 50, 360 촬영 화면은 9998이라 촬영 중 안내가 전부 가려졌음
     ("사진이 모자랍니다"도 안 보여 버튼이 반응 없는 것처럼 보임) → 촬영 화면이 열려 있으면 그 위에 띄움 */
  var ovToastEl = null, ovToastT = null;
  function toast(t) {
    try {
      if (ov && ov.parentNode) {
        if (!ovToastEl || ovToastEl.parentNode !== ov) {
          ovToastEl = document.createElement('div');
          ovToastEl.style.cssText = 'position:absolute;left:50%;bottom:96px;transform:translateX(-50%);max-width:88vw;padding:10px 16px;border-radius:12px;background:rgba(20,16,12,.92);border:1px solid #C98A4B;color:#f3eadf;font:600 14px/1.45 system-ui,sans-serif;text-align:center;z-index:2;pointer-events:none;transition:opacity .2s;opacity:0;';
          ov.appendChild(ovToastEl);
        }
        ovToastEl.textContent = t; ovToastEl.style.opacity = '1';
        clearTimeout(ovToastT); ovToastT = setTimeout(function () { if (ovToastEl) ovToastEl.style.opacity = '0'; }, 3200);
        return;
      }
      if (typeof showToast === 'function') showToast(t);
    } catch (e) {}
  }

  /* 목표 각도(센서 기준 raw 각도 — 부호를 뒤집어도 같은 집합) */
  function targets() {
    var a = [], d, i;
    for (d = -180 + Q.stepDeg; d <= 180; d += Q.stepDeg) a.push(wrap(d));
    (Q.extra || []).forEach(function (x) { x = wrap(x); if (a.indexOf(x) < 0) a.push(x); if (a.indexOf(wrap(-x)) < 0) a.push(wrap(-x)); });
    a.sort(function (x, y) { return x - y; });
    return a;
  }

  /* ── 폰이 향한 방위(후면 카메라가 보는 방향) ──────────────────────────── */
  function headingOf(e) {
    if (e == null || e.alpha == null || e.beta == null || e.gamma == null) return null;
    var k = Math.PI / 180, a = e.alpha * k, b = e.beta * k, g = e.gamma * k;
    var cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
    // 기기 -Z축(후면 카메라)이 땅 좌표에서 향하는 방향 → 수평 성분의 방위
    var vx = -(cA * sG + sA * sB * cG), vy = -(sA * sG - cA * sB * cG);
    if (Math.hypot(vx, vy) < 0.15) return null;         // 폰이 하늘/바닥을 봄 — 방위를 못 정함
    return Math.atan2(vx, vy) / k;
  }

  /* ── 세트 저장(IndexedDB) ─────────────────────────────────────────────── */
  function idb(mode, fn) {
    return new Promise(function (res, rej) {
      try {
        var r = indexedDB.open(DB, 1);
        r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
        r.onerror = function () { rej(r.error); };
        r.onsuccess = function () {
          var db = r.result, t = db.transaction(STORE, mode), out = fn(t.objectStore(STORE));
          t.oncomplete = function () { res(out && out.result !== undefined ? out.result : undefined); db.close(); };
          t.onerror = function () { rej(t.error); db.close(); };
        };
      } catch (e) { rej(e); }
    });
  }
  Q.saveSet = function (set) { return idb('readwrite', function (s) { return s.put(set, KEY); }); };
  Q.loadSet = function () { return idb('readonly', function (s) { return s.get(KEY); }).catch(function () { return null; }); };
  /* (2026-12-22 pc360) PC용 세트는 따로('pc' 키) — 앱 세트를 덮지 않음 */
  /* (12-22 pc360d) 사용자: "나중에 동시에 켜는 상황일 수 있으니 아예 그렇게 테스트해보자" — 기본으로 켬(기존 8장 분석과 같이 돎). 끄기: 주소 ?pc360=0 또는 SHOT360.pc=false */
  function pcOn() { try { if (/[?&]pc360=0\b/.test(location.search)) return false; } catch (e) {} return Q.pc !== false; }
  Q.pcOn = pcOn;
  Q.savePc = function (set) { return idb('readwrite', function (s) { return s.put(set, 'pc'); }); };
  Q.loadPc = function () { return idb('readonly', function (s) { return s.get('pc'); }).catch(function () { return null; }); };

  /* ── 세트 → 기존 4장 슬롯 ─────────────────────────────────────────────── */
  function nearest(frames, deg, maxOff) {
    var best = null, bd = 1e9;
    frames.forEach(function (f) { var d = Math.abs(wrap(f.deg - deg)); if (d < bd) { bd = d; best = f; } });
    return best && bd <= maxOff ? best : null;
  }
  /* set.frames[].deg 는 앱 기준 각도(+ = 손님의 왼쪽이 보이는 쪽) */
  /* (옛 52) 세트를 넣기 전후 — 360 추가 사진 지문·센서 각도를 포즈로(13b VIEWS360) */
  Q.applySet = function (set) {
    if (typeof VIEWS360 !== 'undefined') VIEWS360._beforeApplySet();
    var p = Promise.resolve(applySetCore.apply(Q, arguments));
    return typeof VIEWS360 !== 'undefined' ? p.then(function (ok) { return VIEWS360._afterApplySet(set, ok); }) : p;
  };
  /* (2026-10-25c) 정면 = 첫 장(센서 0°)이 아니라 얼굴 랜드마크가 다 잡히고 얼굴 각도가 0°에 가장 가까운 장.
     사용자: "정면사진이 무조건 첫장이야? 랜드마크가 다 찍힌 장을 정면으로 봐야지" · "30도에서 랜드마크 잡아주고, 나머지 각도에서 보충"
     실측(360 세트 08:40): 0°·30° 칸 = [시작] 직후 멀리서 찍힌 전신 사진(얼굴 못 찾음) · -30° 칸 = 가까운 얼굴(yaw -28°).
     ① 세트 모든 장에서 얼굴을 한 번씩 잼(긴 변 640px · 재시도 없음 · 사본 바로 반납 — 01 quickFaceLandmarks). 결과는 frame._fy에 둠(다시 안 잼)
     ② 정면 = |얼굴 yaw| 최소(faceTieDeg 안이면 얼굴이 큰 장 → 선명한 장)
     ③ 진짜 0° = 그 장의 센서 각도 − 얼굴 yaw · 좌·우 = 0° ± sideDeg(30) · 뒤 = 0° + 180 에 가장 가까운 장
     얼굴이 한 장도 안 잡히면 예전 규칙(센서 0°·±45°·180°). 결과는 set._pick (13b VIEWS360이 같은 것을 씀) */
  Q.sideDeg = Q.sideDeg || 45;   // (2026-11-01) 30 → 45 — 사용자: "랜드마크가 확인되어야 하기 때문에 45~50도 되어야 돼" · 촬영 칸 ±45°(extra) Q.faceTieDeg = Q.faceTieDeg || 8;
  /* (2026-11-04 fready) 저장된 세트를 불러올 때 얼굴 모델(01 faceLandmarker)이 아직 로딩 중이면 quickFaceLandmarks가 바로 null을 줘서
     8장 전부 "얼굴 못 찾음" → 센서 규칙으로 떨어졌음(실사 360 0838: 05는 0장, 바로 뒤 13b는 -17°·-33° 등 다 찾음).
     고침: ① 모델이 준비될 때까지 기다린 뒤 잼(최대 Q.faceWaitMs, 로드 실패면 안 기다림) ② 모델이 안 준비된 채 받은 null은 저장하지 않음(다음에 다시 잼) */
  Q.faceWaitMs = Q.faceWaitMs || 20000;
  function faceReady() { return typeof faceLandmarkerReady !== 'undefined' && faceLandmarkerReady && typeof faceLandmarker !== 'undefined' && !!faceLandmarker; }
  function waitFace() {
    if (faceReady()) return Promise.resolve(true);
    var t0 = Date.now();
    try { if (typeof showAI === 'function') showAI('얼굴 모델 준비 중…', '저장된 사진의 정면을 찾기 전'); } catch (e) {}
    return new Promise(function (res) {
      (function poll() {
        if (faceReady()) { res(true); return; }
        if (window.__lmDiag || Date.now() - t0 > Q.faceWaitMs) { console.warn(TAG + ' 얼굴 모델이 준비되지 않아(' + (window.__lmDiag || ((Date.now() - t0) / 1000).toFixed(0) + '초') + ') 센서 각도로 고름'); res(false); return; }
        setTimeout(poll, 200);
      })();
    });
  }
  function scanFaces(set) {
    if (typeof quickFaceLandmarks !== 'function') return Promise.resolve();
    return waitFace().then(function (ready) { if (ready) return scanFacesNow(set); });
  }
  function scanFacesNow(set) {
    var fr = set.frames.filter(function (f) { return f && f.url && f._fy === undefined; }), i = 0;
    function one() {
      if (i >= fr.length) return Promise.resolve();
      var f = fr[i++];
      try { if (typeof showAI === 'function') showAI('정면 사진 찾는 중… ' + i + '/' + fr.length, Math.round(f.deg) + '° 사진 얼굴 확인'); } catch (e) {}
      return quickFaceLandmarks(f.url, 640).then(function (r) { if (r == null && !faceReady()) return; try { Object.defineProperty(f, '_fy', { value: r, writable: true, configurable: true, enumerable: false }); } catch (e) { f._fy = r; } }, function () {}).then(one);
    }
    return one().then(function () { try { if (typeof hideAI === 'function') hideAI(); } catch (e) {} });
  }
  /* (2026-11-04 fpick) 좌·우·뒤 = 센서로 후보를 고른 뒤 <b>얼굴 각도</b>로 한 장 — 사용자: "±45°·180°에 가까운 프레임을 선택한 다음 그 중에서 얼굴각도로 가장 해당 각도에 맞는 장을 고르라고 했어"
     ① 후보 = 진짜 0° 기준 센서 각도가 목표 ± maxOff 안인 장 ② 후보 중 얼굴 yaw가 잡힌 장이 있으면 |얼굴 yaw − 목표| 최소인 장
     ③ 얼굴 잡힌 후보가 없으면(뒤 등) 센서로 가장 가까운 장(예전 그대로). 끄기 SHOT360.pickByFace = false */
  function byFace(frames, zero, target, maxOff) {
    var want = wrap(zero + target);
    if (Q.pickByFace === false) return nearest(frames, want, maxOff);   // (11-10) 같은 카메라 상태 거르기는 아래 후보에서
    var cand = frames.filter(function (f) { return f && Math.abs(wrap(f.deg - want)) <= maxOff; });
    /* (2026-11-10) 정면과 <b>같은 카메라 상태</b>(프레임 크기·배율)인 장만 — 사용자: "왜 그렇게 다른 사진이 나오지?" · 실사 1707: 왼쪽만 450×800(9:16 · 머리 1cm에 9.2px)
     *  나머지 600×800(3:4 · 12.5~14.6px) — 거리로는 가로세로 비가 안 바뀜 = 그 순간 카메라가 다른 모드(렌즈·배율·다시 열림). 결 필터(파장 4px)가 머리카락 무늬를 덜 읽어 옆머리 결이 엉킴.
     *  같은 상태 후보가 하나라도 있으면 그중에서만 고름(없으면 예전처럼 전부). 크기를 모르는 옛 세트는 그대로. 끄기 SHOT360.sameCam=false */
    var ref = Q._refCam;
    if (Q.sameCam !== false && ref && ref.w) {
      var same = cand.filter(function (f) { return f.w === ref.w && f.h === ref.h && (f.zoom == null || ref.zoom == null || Math.abs(f.zoom - ref.zoom) < 1e-3); });
      if (same.length && same.length < cand.length) console.log(TAG + ' ' + target + '° 칸 — 정면과 카메라 상태(' + ref.w + '×' + ref.h + (ref.zoom != null ? ' · 배율 ' + ref.zoom : '') + ')가 다른 후보 ' + (cand.length - same.length) + '장 뺌');
      if (same.length) cand = same;
    }
    var best = null, bd = 1e9;
    cand.forEach(function (f) {
      if (!f._fy || typeof f._fy.yaw !== 'number') return;
      var d = Math.abs(wrap(f._fy.yaw - target)); if (d < bd) { bd = d; best = f; }
    });
    if (!best && cand.length) { cand.forEach(function (f) { var d = Math.abs(wrap(f.deg - want)); if (d < bd) { bd = d; best = f; } }); if (best) return best; }   // (11-10) 얼굴 없는 칸도 같은 카메라 상태 후보 중 센서로 가장 가까운 장
    if (best) { console.log(TAG + ' ' + target + '° 칸 — 후보 ' + cand.length + '장 중 얼굴 ' + best._fy.yaw.toFixed(0) + '°인 장(센서 ' + Math.round(wrap(best.deg - zero)) + '°)'); return best; }
    return nearest(frames, want, maxOff);
  }
  /* (2026-11-29) 뒤·±90°·±135° — 센서 각도로 목표 근처 nearN장을 모아 가장 적당한 한 장 (머리말 ②) */
  function pickNear(frames, want, tol, label) {
    var cand = frames.filter(function (f) { return f && !f.front && !f.sideAnchor && Math.abs(wrap(f.deg - want)) <= tol; })
      .sort(function (a, b) { return Math.abs(wrap(a.deg - want)) - Math.abs(wrap(b.deg - want)); });
    var ref = Q._refCam;
    if (Q.sameCam !== false && ref && ref.w) {
      var same = cand.filter(function (f) { return f.w === ref.w && f.h === ref.h && (f.zoom == null || ref.zoom == null || Math.abs(f.zoom - ref.zoom) < 1e-3); });
      if (same.length) cand = same;
    }
    cand = cand.slice(0, Math.max(1, Q.nearN | 0));
    if (!cand.length) return null;
    var mx = 0; cand.forEach(function (f) { if ((f.sharp || 0) > mx) mx = f.sharp || 0; });
    var best = null, bs = -1e9, why = [];
    cand.forEach(function (f) {
      var off = Math.abs(wrap(f.deg - want)), st = f.burst > 1 ? f.burst : 1;
      var sc = (mx > 0 ? (f.sharp || 0) / mx : 0) + (st > 1 ? Q.nearStackBonus : 0) - Q.nearAnglePen * off / Math.max(1, tol);
      why.push(Math.round(wrap(f.deg - want)) + '°/선명 ' + (mx > 0 ? Math.round(100 * (f.sharp || 0) / mx) : 0) + '%' + (st > 1 ? '/겹침 ' + st : '') + (f.strip ? '/띠' : ''));
      if (sc > bs) { bs = sc; best = f; }
    });
    console.log(TAG + ' ' + label + ' 칸 — 근처 ' + cand.length + '장(' + why.join(' · ') + ') 중 ' + Math.round(wrap(best.deg - want)) + '° 장' + (best.burst > 1 ? '(' + best.burst + '장 겹침)' : '(한 장)') + ' (끄기 SHOT360.nearN=1)');
    return best;
  }
  function pickFrames(set) {
    Q._refCam = null;
    var fr0 = set.frames.filter(function (f) { return f && f.front; })[0];
    if (fr0) {                                                         // (2026-10-25f) 촬영 중 찾은 정면
      Q._refCam = fr0.w ? { w: fr0.w, h: fr0.h, zoom: fr0.zoom } : null;
      var yw = typeof fr0.faceYaw === 'number' ? fr0.faceYaw : 0, z0 = wrap(fr0.deg - yw), rest0 = set.frames.filter(function (f) { return f !== fr0; });
      try { if (!fr0._fy) Object.defineProperty(fr0, '_fy', { value: { yaw: yw, ecN: 0 }, writable: true, configurable: true, enumerable: false }); } catch (e) {}
      return { front: fr0, left: byFace(rest0, z0, Q.sideDeg, 20), right: byFace(rest0, z0, -Q.sideDeg, 20), back: pickNear(rest0, wrap(z0 + 180), 35, '180°'), zero: z0, by: 'capture' };
    }
    var faces = set.frames.filter(function (f) { return f && f._fy && typeof f._fy.yaw === 'number'; }), front = null;
    faces.forEach(function (f) {
      if (!front) { front = f; return; }
      var a = Math.abs(f._fy.yaw), b = Math.abs(front._fy.yaw);
      if (a < b - Q.faceTieDeg) front = f;
      else if (a <= b + Q.faceTieDeg && ((f._fy.ecN || 0) > (front._fy.ecN || 0) * 1.1 || (Math.abs((f._fy.ecN || 0) - (front._fy.ecN || 0)) <= (front._fy.ecN || 0) * 0.1 && (f.sharp || 0) > (front.sharp || 0)))) front = f;
    });
    if (!front) {
      var old = { front: nearest(set.frames, 0, 20), left: nearest(set.frames, 45, 25), right: nearest(set.frames, -45, 25), back: nearest(set.frames, 180, 35), zero: 0, by: 'sensor' };
      return old;
    }
    Q._refCam = front.w ? { w: front.w, h: front.h, zoom: front.zoom } : null;
    var zero = wrap(front.deg - front._fy.yaw), rest = set.frames.filter(function (f) { return f !== front; });
    return { front: front, left: byFace(rest, zero, Q.sideDeg, 20), right: byFace(rest, zero, -Q.sideDeg, 20), back: pickNear(rest, wrap(zero + 180), 35, '180°'), zero: zero, by: 'face' };
  }
  Q._pickFrames = pickFrames;
  function applySetCore(set) {
    if (!set || !set.frames || !set.frames.length) { toast('360 세트가 비어 있습니다'); return Promise.resolve(false); }
    /* (2026-10-25f) 촬영 중 정면을 찾았어도 (11-04 fpick) 좌·우를 얼굴 각도로 고르려면 나머지 장 얼굴은 재야 함 — 정면 장은 _fy가 있어 다시 안 잼 */
    /* (11-16 loop) 띠 프레임까지 들어간 세트는 장이 많음 — 얼굴 재기 전에 쓸 각도(0·±45·±90·±135·180) 근처 가까운 3장씩만 남김 */
    set.frames.forEach(function (f) { if (f && typeof f.faceYaw === 'number' && !f._fy) try { Object.defineProperty(f, '_fy', { value: { yaw: f.faceYaw, ecN: 0 }, writable: true, configurable: true, enumerable: false }); } catch (e) {} });
    if (set.loop) try {
      var keepL = [], n0 = set.frames.length;
      [0, Q.sideDeg, -Q.sideDeg, 90, -90, 135, -135, 180].forEach(function (td) {
        set.frames.filter(function (f) { return f && (f.front || Math.abs(wrap(f.deg - td)) <= 25); })
          .sort(function (a, b) { return (b.front ? 1 : 0) - (a.front ? 1 : 0) || Math.abs(wrap(a.deg - td)) - Math.abs(wrap(b.deg - td)); })
          .slice(0, Math.abs(td) >= 90 ? Math.max(3, Q.nearN | 0) : 3).forEach(function (f) { if (keepL.indexOf(f) < 0) keepL.push(f); });   // (11-29) 뒤쪽 5칸은 nearN장(머리말 ②)
      });
      set.frames = set.frames.filter(function (f) { return keepL.indexOf(f) >= 0; });
      console.log(TAG + ' 0°↔360° 세트 — ' + n0 + '장 중 쓸 각도 근처 ' + set.frames.length + '장만 남김(정면·±45° 3장씩 · 뒤쪽 5칸 ' + Math.max(3, Q.nearN | 0) + '장씩)');
    } catch (e) {}
    return scanFaces(set).then(function () { return applySetPicked(set); });
  }
  function applySetPicked(set) {
    Q._time6Done = false;
    var pick = pickFrames(set);
    try { Object.defineProperty(set, '_pick', { value: pick, writable: true, configurable: true, enumerable: false }); } catch (e) { set._pick = pick; }
    var miss = Object.keys(pick).filter(function (k) { return !pick[k]; });
    /* (2026-12-21) 영상 시험 모드 — 사용자: "앱 구조를 이 영상을 테스트해보게 만들어" · 외부 영상(정면·한쪽 옆이 없는 200° 영상 등)으로 만든 세트도 끝까지 돌려 보기.
       빈 칸을 목표 각도(정면 0 · 좌 +sideDeg · 우 −sideDeg · 뒤 180, 진짜 0° 기준)에 가장 가까운 남은 장으로 채움 — 그 칸 각도는 틀린 채로 들어감(결과 해석 주의).
       켜기 주소에 ?test360=1 또는 SHOT360.allowMissing=true · 평소에는 꺼짐(예전대로 다시 찍어 달라고 함) */
    if (miss.length && (Q.allowMissing || /[?&]test360=1\b/.test(location.search))) {
      var tgt = { front: 0, left: Q.sideDeg, right: -Q.sideDeg, back: 180 }, z = typeof pick.zero === 'number' ? pick.zero : 0, filled = [];
      miss.forEach(function (k) {
        if (!(k in tgt)) return;
        var used = ['front', 'left', 'right', 'back'].map(function (a) { return pick[a]; }), best = null, bd = 1e9;
        set.frames.forEach(function (f) { if (!f || used.indexOf(f) >= 0) return; var d = Math.abs(wrap(f.deg - wrap(z + tgt[k]))); if (d < bd) { bd = d; best = f; } });
        if (best) { pick[k] = best; filled.push(k + '←' + Math.round(wrap(best.deg - z)) + '°(목표에서 ' + Math.round(bd) + '° 벗어남)'); }
      });
      console.warn(TAG + ' [영상 시험 모드] 빈 칸 채움 — ' + filled.join(' · ') + ' · 이 칸들의 각도는 틀린 채로 들어갑니다');
      try { toast('시험 모드: ' + filled.length + '칸을 가까운 프레임으로 채움'); } catch (e) {}
      miss = Object.keys(pick).filter(function (k) { return !pick[k]; });
    }
    /* (2027-01-02 object) 얼굴이 한 장도 없으면 물건을 찍은 것 — "다시 찍어 주세요" 대신 PC로 보내게(얼굴 인식이 준비됐고 PC용 녹화가 있을 때만) */
    if (miss.length && pcOn() && (Q.pcSet || pcBusy) && faceReady() && !set.frames.some(function (f) { return f && (f.front || (f._fy && typeof f._fy.yaw === 'number')); })) {
      console.log(TAG + ' 얼굴 없음 — 물건 촬영으로 보고 앱 분석은 건너뜀'); toast('다 찍었어요 — [PC로 보내기]를 누르세요'); return Promise.resolve(false);
    }
    if (miss.length) { toast('360 세트에 ' + miss.join('·') + ' 각도 사진이 없습니다 — 다시 찍어 주세요'); return Promise.resolve(false); }
    /* (2026-11-10g) 뒤쪽 5장 = ±45°(얼굴로 잰 좌·우) 사이를 <b>시간</b>으로 6등분 — 사용자: "180도도 앞에서 센서가 틀려버리면 같이 틀리는 거야.
     *   ±45도에서 나머지 구간의 프레임을 시간을 넣어서 6등분하면 점 5개가 나오잖아 … 그렇게 나머지 5개를 찾으라고" · "시간과 프레임간격 동시에 반영해서"
     *   ① 끝점 = 얼굴로 고른 좌·우 장(각도 = 그 장의 얼굴 yaw) ② 두 장 사이(정면을 안 지나는 쪽) 촬영 시각을 6등분한 5 시각에 가장 가까운 장(겹치지 않게)
     *   ③ 각 장 각도 = 왼쪽 끝에서 센서가 돈 양(속도 반영) − 끝점에서 드러난 센서 표류를 시각 비례로 나눈 몫 — 센서의 절대값(0° 기준)은 안 씀
     *   ④ 가운데(3번째) 장 = 후면 슬롯 · 나머지 4장 = 추가 사진(keep8 대신) · 진단 set.time6 · 끄기 SHOT360.time6=false */
    if (Q.time6 !== false && !set.loop) try {                            // (11-16 loop) 0°↔360°로 이미 고친 세트는 시간 나누기 안 함 → keep8(±90°·±135°)
      var T6 = (function () {
        var L = pick.left, R = pick.right, F = pick.front;
        if (!L || !R || !(L.time > 0) || !(R.time > 0) || L === R) return { why: '좌·우 시각 없음' };
        var aL = (L._fy && typeof L._fy.yaw === 'number') ? L._fy.yaw : Q.sideDeg, aR = (R._fy && typeof R._fy.yaw === 'number') ? R._fy.yaw : -Q.sideDeg;
        var t0 = Math.min(L.time, R.time), t1 = Math.max(L.time, R.time), a0 = L.time <= R.time ? aL : aR, a1 = L.time <= R.time ? aR : aL;
        if (F && F.time > t0 && F.time < t1) return { why: '좌·우 사이에 정면이 있음(촬영 시작이 뒤쪽) — 시간으로 못 나눔' };
        var arc = set.frames.filter(function (f) { return f && f.time > t0 && f.time < t1 && f !== F; }).sort(function (p, q) { return p.time - q.time; });
        if (arc.length < 5) return { why: '좌·우 사이 사진 ' + arc.length + '장(5장 필요)' };
        /* 끝점 각도: a0 → a1을 뒤로 돌아가는 쪽으로(크기 360 − |a0−a1| 근처) */
        var span = 360 - Math.abs(a0 - a1), dirS = a0 > a1 ? 1 : -1;                 // a0(+45)에서 +쪽으로 돌아 a1(−45+360)
        var startS = (function (f0) { var p = L.time <= R.time ? L : R; return p.degRaw != null ? p.degRaw : p.deg; })(), endF = L.time <= R.time ? R : L;
        function unw(d) { var x = (d - startS) * dirS; while (x < 0) x += 360; while (x >= 360) x -= 360; return x; }
        var sEnd = unw(endF.degRaw != null ? endF.degRaw : endF.deg);
        var used = [], out = [];
        for (var k = 1; k <= 5; k++) {
          var tk = t0 + (t1 - t0) * k / 6, best = null, bd = 1e18;
          arc.forEach(function (f) { if (used.indexOf(f) >= 0) return; var d = Math.abs(f.time - tk); if (d < bd) { bd = d; best = f; } });
          if (!best) return { why: k + '번째 시각에 맞는 장 없음' };
          used.push(best);
          /* (11-10g2) 사용자: "시간만 쓰면 안 돼. 속도가 다 다른데 … 속도 측정은 안 돼?" — 속도는 센서(자이로)가 재는 것 = 센서가 돈 양.
           *   센서가 틀리는 건 대개 <b>시간에 따라 쌓이는 표류</b>(자이로 드리프트) → 센서가 돈 양을 그대로 쓰고, 끝점(얼굴로 잰 좌·우)에서 드러난 어긋남만
           *   시각 비례로 나눠 뺌. 빨리 돈 구간은 센서가 그만큼 크게 돈 것으로 이미 들어감(시간 등분이 아님). */
          var pt = (best.time - t0) / (t1 - t0), sNow = unw(best.degRaw != null ? best.degRaw : best.deg);
          var drift = sEnd - span;                                                   // 끝점에서 센서가 더/덜 돈 양(도)
          var psi = a0 + dirS * (sNow - drift * pt);                                 // 센서 진행 − 시각만큼 쌓인 표류
          if (best.degRaw == null) best.degRaw = best.deg;
          best.deg = wrap(pick.zero + psi);
          out.push({ f: best, k: k, t: +(best.time - t0) / 1000, psiT: Math.round(wrap(a0 + dirS * span * pt)), psiS: Math.round(wrap(a0 + dirS * sNow)), psi: Math.round(wrap(psi)), sensor: Math.round(wrap(best.degRaw - pick.zero)), drift: Math.round(drift * pt) });
        }
        return { list: out, a0: a0, a1: a1, spanS: Math.round(sEnd), dt: (t1 - t0) / 1000 };
      })();
      set.time6 = T6.list ? { a0: T6.a0, a1: T6.a1, spanSensor: T6.spanS, sec: +T6.dt.toFixed(1), drift: Math.round(T6.spanS - (360 - Math.abs(T6.a0 - T6.a1))), pts: T6.list.map(function (o) { return { k: o.k, t: +o.t.toFixed(1), byTime: o.psiT, bySensor: o.psiS, drift: o.drift, used: o.psi, sensorRaw: o.sensor }; }) } : { why: T6.why };
      if (T6.list) {
        pick.back = T6.list[2].f;
        var keep6 = [pick.front, pick.left, pick.right].concat(T6.list.map(function (o) { return o.f; })), n06 = set.frames.length;
        set.frames = set.frames.filter(function (f) { return keep6.indexOf(f) >= 0; });
        Q._time6Done = true;
        console.log(TAG + ' 뒤쪽 5장(좌·우 사이 시간 6등분 · ' + T6.dt.toFixed(1) + '초 · 끝점 얼굴 ' + Math.round(T6.a0) + '°/' + Math.round(T6.a1) + '°) — ' + T6.list.map(function (o) { return o.k + ': 센서 진행 ' + o.psiS + '° − 표류 ' + o.drift + '° → ' + o.psi + '°(시간 등분이었다면 ' + o.psiT + '° · 센서 0° 기준 그대로였다면 ' + o.sensor + '°)'; }).join(' | ') + ' · 3번째를 후면 슬롯 · ' + n06 + '장 중 8장 남김 (끄기 SHOT360.time6=false)');
      } else console.log(TAG + ' 뒤쪽 5장 시간 나누기 안 함 — ' + T6.why + ' · 예전처럼 센서로 고름');
    } catch (e) { console.warn(TAG + ' 뒤쪽 5장 시간 나누기 실패 — 예전처럼', e); }
    if (!Q._time6Done && Q.keep8 !== false) try {                                       // (2026-11-01) 8장으로 — 기준 4장 + 진짜 0° 기준 ±90° · ±135°
      var base4 = [pick.front, pick.left, pick.right, pick.back], keep = base4.slice(), n0 = set.frames.length, kept = [];
      (Q.keepDeg || []).forEach(function (kd) {
        var rest = set.frames.filter(function (f) { return keep.indexOf(f) < 0; }), f = pickNear(rest, wrap(pick.zero + kd), Q.keepTol, kd + '°');
        if (f) { keep.push(f); kept.push(kd + '°→' + Math.round(wrap(f.deg - pick.zero)) + '°'); } else kept.push(kd + '°→없음');
      });
      if (keep.length < n0) {
        set.frames = set.frames.filter(function (f) { return keep.indexOf(f) >= 0; });
        set.keep8 = { from: n0, kept: kept };
      }
      console.log(TAG + ' 8장 세트 — ' + n0 + '장 중 기준 4장 + 추가 ' + (keep.length - 4) + '장(' + kept.join(' · ') + ') 남김 (끄기 SHOT360.keep8=false)');
    } catch (e) { console.warn(TAG + ' 8장 고르기 실패 — 세트 그대로', e); }
    var cap = (typeof capShotDataURL === 'function') ? capShotDataURL : function (u) { return Promise.resolve(u); };
    var angles = ['front', 'left', 'right', 'back'];
    return Promise.all(angles.map(function (a) { return cap(pick[a].url); })).then(function (urls) {
      angles.forEach(function (a, i) {
        state.shots[a] = urls[i];
        try { if (typeof rememberShotHi === 'function') rememberShotHi(a, pick[a].url, urls[i]); } catch (e) {}   // (2026-10-25) 원본(SUBJECT_ZOOM 재료)
        ['hairCanvases', 'hairMasks', 'baseCanvases', 'baseFillCanvases'].forEach(function (k) { if (state[k]) state[k][a] = null; });
        ['landmarks', 'captureLmStatus', 'capturePose', 'poseEars'].forEach(function (k) { if (state[k]) state[k][a] = null; });
        if (state.strandPaths) state.strandPaths[a] = null;
      });
      state.shots360 = set;
      try { state.hair3D = null; state.hair3Dneutral = null; } catch (e) {}
      try { _silhouetteAnchorCache = {}; } catch (e) {}
      try { if (typeof resetResultScreenCache === 'function') resetResultScreenCache(); } catch (e) {}
      try { if (typeof resetSkinGraft === 'function') resetSkinGraft(); } catch (e) {}
      try { stylePrepDone = false; } catch (e) {}
      try { state.currentCaptureIndex = 3; } catch (e) {}
      try { updateAngleUI(); } catch (e) {}
      angles.forEach(function (a) { try { checkCaptureLandmarks(a); } catch (e) {} });
      console.log(TAG + ' 세트 적용 — 정면은 ' + (pick.by === 'capture' ? '촬영 중 찾음(얼굴 yaw ' + pick.front._fy.yaw.toFixed(0) + '°)' : pick.by === 'face' ? '얼굴로 고름(얼굴 yaw ' + pick.front._fy.yaw.toFixed(0) + '° · 진짜 0° = 센서 ' + Math.round(pick.zero) + '°)' : '얼굴을 못 찾아 센서 0°') + ' · ' + set.frames.length + '장 중 정면 ' + Math.round(pick.front.deg) + '° · 좌 ' + Math.round(pick.left.deg) + '° · 우 ' + Math.round(pick.right.deg) +
        '° · 후면 ' + Math.round(pick.back.deg) + '° 를 4장 슬롯에 넣음 · 나머지 ' + (set.frames.length - 4) + '장은 정보용(state.shots360)');
      toast('360° 사진 ' + set.frames.length + '장 — 4장을 슬롯에 넣었어요');
      return true;
    });
  }
  /* (2026-12-22 pc360) PC용 내보내기 — 파일 이름 pc360-날짜.json */
  function setPcBtn() { try { var b = document.getElementById('pc360Btn'); if (b) b.textContent = pcBusy ? 'PC용 ' + pcBusy : b.dataset.label; } catch (e) {} }
  function pcBase(st) { return 'pc360-' + new Date(st.at || Date.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19); }
  function dl(blob, name) {
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(a.href); } catch (e) {} }, 10000);
  }
  function pcExt(st) { return /mp4/.test(st.mime || '') ? '.mp4' : '.webm'; }
  Q.exportPcVideo = function (st) {
    st = st || Q.pcSet; if (!st || !st.video) { toast(pcBusy ? 'PC용 ' + pcBusy + ' — 잠시만요' : 'PC용 영상이 없습니다'); return; }
    dl(st.video, pcBase(st) + pcExt(st)); toast('PC용 영상 ' + (st.videoMB || '') + 'MB 받는 중');
  };
  Q.exportPcInfo = function (st) {
    st = st || Q.pcSet; if (!st || !st.samples) { toast(pcBusy ? 'PC용 ' + pcBusy + ' — 잠시만요' : 'PC용 정보가 없습니다'); return; }
    var o = Object.assign({}, st); delete o.video; o.videoFile = pcBase(st) + pcExt(st);
    dl(new Blob([JSON.stringify(o, null, 1)], { type: 'application/json' }), pcBase(st) + '.json'); toast('PC용 정보 받는 중');
  };
  Q.exportPc = function (st) { Q.exportPcVideo(st); setTimeout(function () { Q.exportPcInfo(st); }, 1500); };
  /* (2027-01-02 bundle) 영상 + 정보를 파일 하나(.stylepeek = 압축 안 한 zip)로 — 하나를 빠뜨리거나 메신저가 영상을 다시 압축하는 일이 없게.
     PC는 read_pc.py가 바로 읽음. 안에는 info.json · video.mp4(또는 .webm). 스토어 앱이면 폰의 공유 창으로, 브라우저면 내려받기로 */
  var crcT = null;
  function crcOf(blob) {            // 4MB씩 읽어 메모리를 적게 씀
    if (!crcT) { crcT = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; } }
    var crc = 0xFFFFFFFF, at = 0, step = 4194304;
    return (function next() {
      if (at >= blob.size) return Promise.resolve((crc ^ 0xFFFFFFFF) >>> 0);
      return new Response(blob.slice(at, at + step)).arrayBuffer().then(function (ab) { var u = new Uint8Array(ab), i; for (i = 0; i < u.length; i++) crc = crcT[(crc ^ u[i]) & 255] ^ (crc >>> 8); at += step; return next(); });
    })();
  }
  function zipStore(files) {        // [{ name, blob }] → Blob (압축 없음)
    return Promise.all(files.map(function (f) { return crcOf(f.blob); })).then(function (crc) {
      var parts = [], cen = [], off = 0, cs = 0;
      files.forEach(function (f, i) {
        var nm = new TextEncoder().encode(f.name), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)), sz = f.blob.size;
        h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(12, 0x21, true); h.setUint32(14, crc[i], true); h.setUint32(18, sz, true); h.setUint32(22, sz, true); h.setUint16(26, nm.length, true);
        c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(14, 0x21, true); c.setUint32(16, crc[i], true); c.setUint32(20, sz, true); c.setUint32(24, sz, true); c.setUint16(28, nm.length, true); c.setUint32(42, off, true);
        parts.push(h.buffer, nm, f.blob); cen.push(c.buffer, nm); off += 30 + nm.length + sz; cs += 46 + nm.length;
      });
      var e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, cs, true); e.setUint32(16, off, true);
      return new Blob(parts.concat(cen, [e.buffer]), { type: 'application/octet-stream' });
    });
  }
  function nativeShare(blob, name) {   // 스토어 앱(Capacitor): 임시 파일로 나눠 쓴 뒤 공유 창 · 못 하면 null
    var C = W.Capacitor, P = C && C.Plugins, FS = P && P.Filesystem, SH = P && P.Share;
    if (!C || !C.isNativePlatform || !C.isNativePlatform() || !FS || !SH) return null;
    var at = 0, step = 3145728, dir = 'CACHE';
    function b64(b) { return new Promise(function (ok, no) { var r = new FileReader(); r.onload = function () { ok(String(r.result).split(',')[1] || ''); }; r.onerror = function () { no(r.error); }; r.readAsDataURL(b); }); }
    return (function next() {
      if (at >= blob.size) return Promise.resolve();
      return b64(blob.slice(at, at + step)).then(function (d) { var first = at === 0; at += step; return first ? FS.writeFile({ path: name, data: d, directory: dir }) : FS.appendFile({ path: name, data: d, directory: dir }); }).then(next);
    })().then(function () { return FS.getUri({ path: name, directory: dir }); })
      .then(function (u) { return SH.share({ title: name, files: [u.uri] }).catch(function (e) { if (!/cancel/i.test(String(e && e.message || e))) throw e; }); });
  }
  var sendBusy = false;
  Q.sendPc = function (st) {
    st = st || Q.pcSet; if (sendBusy) return Promise.resolve(null);
    if (!st || !st.video || !st.samples) { toast(pcBusy ? 'PC용 ' + pcBusy + ' — 잠시만요' : 'PC로 보낼 촬영이 없습니다'); return Promise.resolve(null); }
    sendBusy = true; toast('파일을 만드는 중…');
    var ext = pcExt(st), o = Object.assign({}, st), name = pcBase(st) + '.stylepeek'; delete o.video; o.videoFile = 'video' + ext;
    return zipStore([{ name: 'info.json', blob: new Blob([JSON.stringify(o)], { type: 'application/json' }) }, { name: 'video' + ext, blob: st.video }]).then(function (z) {
      var n = nativeShare(z, name);
      if (!n) { dl(z, name); toast('파일을 받았어요 — PC로 옮겨 주세요'); return name; }
      return n.then(function () { return name; }, function (e) { console.warn(TAG + ' [PC용] 공유 실패 → 내려받기', e); dl(z, name); return name; });
    }).catch(function (e) { console.warn(TAG + ' [PC용] 파일 만들기 실패', e); toast('파일을 만들지 못했어요 — 폰 저장 공간을 확인해 주세요'); return null; })
      .then(function (r) { sendBusy = false; return r; });
  };
  Q.exportSet = function (set) {
    set = set || (typeof state !== 'undefined' && state.shots360);
    if (!set) { toast('내보낼 360 세트가 없습니다'); return; }
    try {
      var blob = new Blob([JSON.stringify(set)], { type: 'application/json' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'shot360-' + new Date(set.at || Date.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19) + '.json';
      document.body.appendChild(a); a.click();
      setTimeout(function () { try { document.body.removeChild(a); URL.revokeObjectURL(a.href); } catch (e) {} }, 2000);
    } catch (e) { console.warn(TAG + ' 내보내기 실패', e); toast('내보내기 실패'); }
  };
  Q.importFile = function (file) {
    if (!file) return;
    var fr = new FileReader();
    fr.onload = function () {
      try {
        var set = JSON.parse(fr.result);
        if (!set || !set.frames) throw new Error('형식이 다름');
        Q.applySet(set).then(function (ok) { if (ok) Q.saveSet(set).catch(function () {}); refreshRow(); });
      } catch (e) { toast('360 세트 파일을 읽지 못했습니다'); console.warn(TAG + ' 가져오기 실패', e); }
    };
    fr.readAsText(file);
  };

  /* ── 촬영 화면(전체 화면 덮개) ────────────────────────────────────────── */
  var guideEl = null, guideKind = '';
  var ov = null, vid = null, stream = null, ring = null, info = null, btnStart = null, btnDone = null, btnManual = null, btnFlip = null, needle = null;
  var pcStrip = [], pcLastH = null, pcBusy = '', finishArmed = 0;
  var shkE = null, shkNow = 0, shkHist = [], shkLogAt = 0, pcShake = [];   // (12-23 shake)   // (2026-12-22 pc360)
  var running = false, raf = null, sensorOk = false, lastEvt = null, h0 = null, cur = 0, lastDeg = null, lastT = 0, speed = 0;
  /* (12-23 post) lite = 이번 촬영은 녹화+각도만 · angLog [시각, 회전량, 자이로, 속도, 흔들림 배수] · seen = 지나간 칸 · rep = 영상 다시 돌리는 중(그 프레임의 시각 wall) */
  var lite = false, angLog = [], seen = {}, rep = null, liteBlob = null, liteTrack = null, liteBusy = false;
  function stamp() { return rep ? rep.wall : Date.now(); }     // 그 프레임이 찍힌 시각
  function tnow() { return rep ? rep.wall : now(); }           // 간격 재기용(다시 돌릴 땐 영상 시간)
  function postOn() { try { if (/[?&]post=0\b/.test(location.search)) return false; } catch (e) {} return Q.post !== false && typeof HTMLVideoElement !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype; }
  var bst = null, burstLog = [], burstPend = [];   // (2026-11-08) 연속 프레임 평균 진행 중인 칸
  var hdJobs = [], hdTimer = null, hdLog = [];       // (2026-11-16 hd) 머리 조각 쌓기 — 밀린 일 · 끊어 돌리는 타이머 · 진단
  var T = [], got = {}, tries = {}, small = null, grab = null, signVote = 0, signN = 0, userFlip = false, lastFaceAt = 0, frontBest = null, lastSeekAt = 0, seekCv = null, seekN = 0;
  /* (2026-11-16 loop) 회전량 — hAcc: 접지 않은 방위 누적 · gAcc: 자이로 세로축 적분(부호·배율 모름) · log: 맞춤용 표본 · strip: 띠 프레임 · fronts: 바퀴별 정면 */
  var hAcc = 0, hPrev = null, gAcc = 0, gT = null, gN = 0, rLog = [], strip = [], stripLastH = null, fronts = {}, sides = {}, lastSideAt = 0;
  var spin = 0, closeArmed = 0;   // (2026-12-29 over)
  function sideSeek() {             // (11-16 loop2) ±45° 근처를 지나는 동안 얼굴 yaw가 ±sideDeg에 가장 가까운 장
    if (!Q.loop || typeof detectPoseOnCanvas !== 'function') return;
    var a = Math.abs(cur); if (a < Q.sideSeekLo || a > Q.sideSeekHi) return;
    var t = tnow(); if (t - lastSideAt < Q.frontSeekMs) return; lastSideAt = t;
    var c = grabFrame(); if (!c) return;
    var hr = null, hc = null; try { if (Q.hd !== false) { hr = hdRect(); if (hr) hc = grabHd(hr); } } catch (e) { hc = null; }   // (2026-11-16 hd) 얼굴 재는 동안 영상이 넘어가므로 지금 받아 둠
    try {
      var k = Math.min(1, Q.frontSeekPx / Math.max(c.width, c.height));
      if (!seekCv) seekCv = document.createElement('canvas');
      seekCv.width = Math.max(8, Math.round(c.width * k)); seekCv.height = Math.max(8, Math.round(c.height * k));
      seekCv.getContext('2d').drawImage(c, 0, 0, seekCv.width, seekCv.height);
      var p = detectPoseOnCanvas(seekCv); if (!p || !isFinite(p.yawDeg) || Math.abs(p.yawDeg) < 20) return;
      var key = Math.round(hAcc / 360) + (cur > 0 ? '+' : '-'), score = Math.abs(Math.abs(p.yawDeg) - Q.sideDeg) + 0.5 * Math.abs(p.pitchDeg || 0), sb = sides[key];
      if (sb && score >= sb.score - 1) return;
      sides[key] = { key: key, raw: cur, yaw: p.yawDeg, pitch: p.pitchDeg || 0, score: score, url: c.toDataURL('image/jpeg', Q.jpeg), sharp: Math.round(sharpness()), time: stamp(), w: c.width, h: c.height, zoom: Q.cam.zoom, hA: hAcc, gA: gAcc };
      if (faceBurstStart('±45°' + key, sides[key], c, hc, hr)) hc = null;              // (11-29) 얼굴로 고른 장도 겹쳐서 잡음 제거(머리말 ①)
      else if (hc) sides[key].hd = hdEncode(hc, hr, sides[key], 1, 1);
    } catch (e) {}
    finally { if (hc) { hc.width = 0; hc.height = 0; } }
  }
  /* (2026-12-29 over) 시작한 뒤 돈 양(한 방향으로 가장 많이 간 값) · 링이 닫히려면 남은 각도 */
  function overOn() { return typeof Q.overDeg === 'number' && isFinite(Q.overDeg); }
  function overLeft() { return overOn() && sensorOk ? Math.max(0, 360 + Q.overDeg - spin) : 0; }
  function overHold(slot) { return overOn() && Math.abs(hAcc) > 360 && slot !== 0 && !!got[slot]; }   // 겹쳐 도는 구간에서 이미 찍힌 칸
  /* 출발 정면(F0)과 돌아온 정면(F1)이 같은 자리인가. sensor = 두 장 사이 센서 회전량 · 진짜 = 360 + 얼굴 yaw 차 */
  function closeCheck(F0, F1, sensor) {
    var o = { ok: false, spin: Math.round(spin), tol: Q.closeTol };
    if (!F0 || !F1) { o.why = !F0 ? 'no-start' : 'no-return'; return o; }
    var dir = sensor >= 0 ? 1 : -1, real = 360 + (F1.yaw - F0.yaw) * dir;
    o.yaw0 = +F0.yaw.toFixed(1); o.yaw1 = +F1.yaw.toFixed(1); o.sensorDeg = Math.round(Math.abs(sensor)); o.trueDeg = Math.round(real);
    o.diff = +(Math.abs(sensor) - real).toFixed(1); o.ok = Math.abs(o.diff) <= Q.closeTol; if (!o.ok) o.why = 'diff';
    return o;
  }
  function closeText(o) {
    if (o.ok) return '0° = 360° 일치 확인 — 차이 ' + Math.abs(Math.round(o.diff)) + '°';
    if (o.why === 'diff') return '0°와 360°가 ' + Math.abs(Math.round(o.diff)) + '° 어긋났어요 — 다시 찍는 것이 좋아요';
    return (o.why === 'no-start' ? '출발 정면' : '돌아온 정면') + '에서 얼굴을 못 찾아 0° = 360° 확인을 못 했어요';
  }
  function onMot(e) {
    try {
      var rr = e && e.rotationRate, ag = e && e.accelerationIncludingGravity; if (!rr || rr.alpha == null) return;
      var t = e.timeStamp || now(), dt = gT == null ? 0 : (t - gT) / 1000; gT = t;
      if (!(dt > 0 && dt < 0.25)) return;                                  // 첫 표본·멈췄다 온 표본은 건너뜀
      var ux = 0, uy = 1, uz = 0;                                          // 세로축(기기 좌표) — 폰을 세운 상태 기본값
      if (ag && ag.x != null) { var L = Math.hypot(ag.x, ag.y, ag.z); if (L > 3) { ux = ag.x / L; uy = ag.y / L; uz = ag.z / L; } }
      gAcc += ((rr.alpha || 0) * ux + (rr.beta || 0) * uy + (rr.gamma || 0) * uz) * dt;   // (2026-12-29 gyro축) 브라우저 실제 값: alpha=x축 · beta=y축 · gamma=z축 회전
      gN++;
      if (Q.shake) {   // (12-23 shake) 손 떨림 = 회전속도 - 부드러운 흐름(0.4초)
        var wv = [rr.alpha || 0, rr.beta || 0, rr.gamma || 0];
        if (!shkE) shkE = wv.slice();
        var ka = Math.min(1, dt / 0.4); for (var qi = 0; qi < 3; qi++) shkE[qi] += (wv[qi] - shkE[qi]) * ka;
        var dv = Math.hypot(wv[0] - shkE[0], wv[1] - shkE[1], wv[2] - shkE[2]);
        shkNow += (dv - shkNow) * Math.min(1, dt / 0.08);
        if (shkHist.length < 1200) shkHist.push(shkNow); else shkHist[(gN * 7) % 1200] = shkNow;
        if (pcRec && t - shkLogAt >= 50) { shkLogAt = t; pcShake.push([Date.now(), +shkNow.toFixed(4)]); }   // 절대 시각 — 끝낼 때 녹화 시작 기준으로 바꿈
      }
    } catch (x) {}
  }
  function shakeMed() { if (shkHist.length < 30) return 0; var b = shkHist.slice().sort(function (x, y) { return x - y; }); return b[b.length >> 1]; }
  var shkMedCache = 0, shkMedAt = 0;
  function shakeRatio() { if (!Q.shake || shkHist.length < 30) return 0; var t = now(); if (t - shkMedAt > 500) { shkMedAt = t; shkMedCache = shakeMed(); } return shkMedCache > 0 ? shkNow / shkMedCache : 0; }
  /* 지금까지의 방위 누적(h)·자이로(g) 표본으로 g → 도 배율(부호 포함). 안 맞으면 0(= 방위 누적 사용) */
  function gyroGain() {
    if (!Q.gyro || gN < 30 || rLog.length < 20) return 0;
    var sgh = 0, sgg = 0, i, a, b, dh, dg;
    for (i = 1; i < rLog.length; i++) { a = rLog[i - 1]; b = rLog[i]; dh = b.h - a.h; dg = b.g - a.g; sgh += dg * dh; sgg += dg * dg; }
    if (!(sgg > 0)) return 0;
    var k = sgh / sgg, hT = rLog[rLog.length - 1].h - rLog[0].h, gT2 = (rLog[rLog.length - 1].g - rLog[0].g) * k;
    if (Math.abs(hT) < 60 || !(Math.abs(gT2 / hT) > 0.8 && Math.abs(gT2 / hT) < 1.25)) return 0;   // 전체 회전량이 방위와 20% 넘게 다르면 안 믿음
    return k;
  }

  function el(tag, css, text) { var e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; }
  function btn(label, primary, fn) {
    var b = el('button', 'flex:1;min-height:44px;padding:10px 8px;border-radius:12px;font:600 14px system-ui,sans-serif;touch-action:manipulation;border:1px solid ' +
      (primary ? '#C98A4B;background:#C98A4B;color:#1b1510;' : 'rgba(255,255,255,.35);background:rgba(20,16,12,.7);color:#f3eadf;'), label);
    b.type = 'button'; b.addEventListener('click', fn); return b;
  }
  function onOri(e) { lastEvt = e; if (e && e.alpha != null) sensorOk = true; }

  var G360_PATH = {
    front: 'M50 7 C68 7 82 22 82 44 C82 62 77 76 67 86 C61 92 56 94 50 94 C44 94 39 92 33 86 C23 76 18 62 18 44 C18 22 32 7 50 7 Z',
    frontExtra: 'M18.5 40 C12 38 11 56 19.5 60 M81.5 40 C88 38 89 56 80.5 60 M36 86 C37 98 37 108 35 116 C30 124 14 128 2 136 M64 86 C63 98 63 108 65 116 C70 124 86 128 98 136',
    side: 'M46 7 C66 7 78 20 79 36 L80 44 C81 49 86 54 88 58 C88 60 84 62 81 63 L82 68 L79 71 L81 75 L79 78 C79 86 77 91 70 93 C63 95 57 92 54 88 C46 82 36 78 30 74 C20 68 12 58 12 42 C12 22 26 7 46 7 Z',
    sideExtra: 'M44 42 C50 42 50 58 44 58 C40 58 39 42 44 42 M32 75 C35 92 33 106 28 116 C22 124 12 128 4 132 M57 91 C59 104 62 112 70 120 C78 126 88 130 98 134'
  };
  /* 머리·목 윤곽 — cur(도) 기준: |cur| 45° 안 = 정면, 135° 밖 = 뒤(정면과 같은 윤곽), 그 사이 = 옆모습.
     옆모습 코 방향: 360 세트 실측(-91° 칸 = 코가 화면 오른쪽) → cur < 0 이면 오른쪽, [좌우 바꾸기]면 반대 */
  function guideDraw() {
    if (!guideEl) return;
    var a = Math.abs(cur), side = a > 45 && a < 135, right = (cur < 0) !== userFlip, kind = side ? (right ? 'R' : 'L') : (a >= 135 ? 'B' : 'F');
    if (kind === guideKind) return; guideKind = kind;
    var d = side ? G360_PATH.side : G360_PATH.front, dx = side ? G360_PATH.sideExtra : G360_PATH.frontExtra, mir = side && !right ? ' transform="translate(100 0) scale(-1 1)"' : '';
    var st = 'fill="none" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"';
    guideEl.querySelector('.g360-main').innerHTML = '<g' + mir + '><path d="' + d + '" ' + st + ' stroke="rgba(0,0,0,.35)" stroke-width="5"/><path d="' + d + '" ' + st + ' stroke="rgba(255,214,170,.95)" stroke-width="3"/>' +
      '<path d="' + dx + '" ' + st + ' stroke="rgba(255,214,170,.8)" stroke-width="2.5"/></g>';
    guideEl.querySelector('.g360-outer').innerHTML = '<g' + mir + '><path d="' + d + '" ' + st + ' stroke="rgba(255,214,170,.45)" stroke-width="2" stroke-dasharray="6 5"/></g>';
  }
  function drawRing() {
    try { guideDraw(); } catch (e) {}
    if (!ring) return;
    var G = lite && !rep ? seen : got;      // (12-23 post) 촬영 중엔 지나간 칸을 초록으로
    var s = '', R = 44, i, t, a0, a1, c, p0, p1, left = overLeft(), ov1 = overOn() && sensorOk ? 1 : 0;
    function pt(deg, r) { var k = (deg - 90) * Math.PI / 180; return [50 + r * Math.cos(k), 50 + r * Math.sin(k)]; }
    // 화면에서는 위 = 정면(0°), 시계 방향 = raw 각도 +
    for (i = 0; i < T.length; i++) {
      t = T[i]; if (Math.abs(t % Q.stepDeg) > 0.01 && Math.abs(t) !== 180) continue;
      a0 = t - Q.stepDeg / 2 + 2; a1 = t + Q.stepDeg / 2 - 2; p0 = pt(a0, R); p1 = pt(a1, R);
      c = G[t] ? (t === 0 && left > 0 ? '#C98A4B' : '#6fdc7a') : '#5a5148';   // (12-29 over) 0° 칸은 한 바퀴 + overDeg를 돌아야 초록
      s += '<path d="M' + p0[0].toFixed(2) + ' ' + p0[1].toFixed(2) + ' A' + R + ' ' + R + ' 0 0 1 ' + p1[0].toFixed(2) + ' ' + p1[1].toFixed(2) + '" fill="none" stroke="' + c + '" stroke-width="5" stroke-linecap="round"/>';
    }
    (Q.extra || []).concat((Q.extra || []).map(function (x) { return -x; })).forEach(function (x) {
      x = wrap(x); if (T.indexOf(x) < 0) return; var p = pt(x, R - 8);
      s += '<circle cx="' + p[0].toFixed(2) + '" cy="' + p[1].toFixed(2) + '" r="2.4" fill="' + (G[x] ? '#6fdc7a' : '#5a5148') + '"/>';
    });
    var n = pt(cur, R - 16), n2 = pt(cur, R + 4);
    s += '<line x1="' + n[0].toFixed(2) + '" y1="' + n[1].toFixed(2) + '" x2="' + n2[0].toFixed(2) + '" y2="' + n2[1].toFixed(2) + '" stroke="#C98A4B" stroke-width="2.5" stroke-linecap="round"/>';
    s += '<text x="50" y="47" text-anchor="middle" font-size="9" fill="#f3eadf" font-family="system-ui,sans-serif">' + (Object.keys(G).length + (ov1 && !left ? 1 : 0)) + '/' + (T.length + ov1) + '</text>';
    s += '<text x="50" y="58" text-anchor="middle" font-size="7" fill="#cfc5b8" font-family="system-ui,sans-serif">' + (ov1 ? Math.round(Math.min(spin, 360 + Q.overDeg)) + '/' + (360 + Q.overDeg) : Math.round(cur)) + '°</text>';
    ring.innerHTML = s;
  }
  /* (12-23 sharpW) 선명도 — 사용자 촬영 기록: 화면 갱신 1.9회/초 · "선명도 재기" 한 번 중앙 236ms(4K 영상 → 작은 캔버스 → getImageData가
     그래픽 처리를 다 기다리며 화면을 멈춤) · 기준 각도 근처에선 화면마다 + 연속 프레임마다 불림 → 이것만으로 초당 4번을 못 넘김.
     이제 화면 쪽은 영상을 작은 그림(createImageBitmap · 비동기)으로 작업 스레드에 넘기기만 하고, 픽셀 읽기·계산은 작업 스레드가 함.
     sharpness()는 가장 최근 값을 즉시 돌려줌(한두 프레임 늦은 값) · 작업 스레드를 못 쓰면 0.3초에 한 번만 직접 재고 그사이엔 마지막 값 */
  var shW = null, shBusy = false, shLast = 0, shAt = 0, shSyncAt = 0, shMode = '';
  function sharpSync() {            // 작은 흑백 사본의 라플라시안 분산(예전 방식 — 화면을 멈춤)
    try {
      if (!small) { small = document.createElement('canvas'); small.width = 160; small.height = 120; }
      var c = small.getContext('2d', { willReadFrequently: true });
      c.drawImage(vid, 0, 0, 160, 120);
      var d = c.getImageData(0, 0, 160, 120).data, w = 160, h = 120, sum = 0, sum2 = 0, n = 0, x, y, v;
      function g(xx, yy) { var k = (yy * w + xx) * 4; return d[k] * 0.3 + d[k + 1] * 0.59 + d[k + 2] * 0.11; }
      for (y = 20; y < h - 20; y += 2) for (x = 30; x < w - 30; x += 2) {
        v = 4 * g(x, y) - g(x - 1, y) - g(x + 1, y) - g(x, y - 1) - g(x, y + 1);
        sum += v; sum2 += v * v; n++;
      }
      return n ? sum2 / n - (sum / n) * (sum / n) : 0;
    } catch (e) { return 0; }
  }
  function shWorker() {
    if (shW !== null) return shW;
    shW = false;
    try {
      if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') return shW;
      var src = 'var c=null,x=null;onmessage=function(e){var b=e.data,r=0;try{if(!c){c=new OffscreenCanvas(160,120);x=c.getContext("2d",{willReadFrequently:true});}x.drawImage(b,0,0,160,120);b.close();'
        + 'var d=x.getImageData(0,0,160,120).data,w=160,h=120,s=0,s2=0,n=0,X,Y,v;function g(a,q){var k=(q*w+a)*4;return d[k]*.3+d[k+1]*.59+d[k+2]*.11;}'
        + 'for(Y=20;Y<h-20;Y+=2)for(X=30;X<w-30;X+=2){v=4*g(X,Y)-g(X-1,Y)-g(X+1,Y)-g(X,Y-1)-g(X,Y+1);s+=v;s2+=v*v;n++;}r=n?s2/n-(s/n)*(s/n):0;}catch(err){r=-1;}postMessage(r);};';
      shW = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
      shW.onmessage = function (e) { shBusy = false; if (e.data >= 0) { shLast = e.data; shAt = now(); } else { shW = false; } };
      shW.onerror = function () { shBusy = false; shW = false; };
    } catch (e) { shW = false; }
    return shW;
  }
  function sharpKick() {
    var w = shWorker();
    if (!w) return false;
    if (shBusy || !vid || !vid.videoWidth) return true;
    shBusy = true;
    try {
      createImageBitmap(vid, { resizeWidth: 160, resizeHeight: 120, resizeQuality: 'low' }).then(function (bmp) {
        try { w.postMessage(bmp, [bmp]); } catch (e) { shBusy = false; try { bmp.close(); } catch (e2) {} }
      }, function () { shBusy = false; });
    } catch (e) { shBusy = false; }
    return true;
  }
  function sharpness() {
    if (rep) { shMode = '녹화 영상에서'; if (rep.sh == null) rep.sh = sharpSync(); return rep.sh; }   // (12-23 post) 멈춘 그 프레임을 바로 잼(한 프레임에 한 번)
    if (Q.sharpAsync !== false && sharpKick()) { shMode = '작업 스레드'; return shLast; }
    shMode = '직접(0.3초 간격)';
    var t = now(); if (!shSyncAt || t - shSyncAt >= 300) { shSyncAt = t; shLast = sharpSync(); shAt = t; }
    return shLast;
  }
  function grabFrame() {
    var vw = vid.videoWidth, vh = vid.videoHeight; if (!vw || !vh) return null;
    var k = Math.min(1, Q.maxSide / Math.max(vw, vh));
    if (!grab) grab = document.createElement('canvas');
    grab.width = Math.round(vw * k); grab.height = Math.round(vh * k);
    grab.getContext('2d').drawImage(vid, 0, 0, grab.width, grab.height);      // 후면 카메라 — 좌우를 뒤집지 않음
    return grab;
  }
  /* (12-22 pc360c) PC용 녹화 — 촬영 중 프레임을 뜨지 않음 */
  var pcRec = null, pcChunks = [], pcRecT0 = 0, pcMime = '';
  function pcRecDiscard() { if (!pcRec) return; try { pcRec.ondataavailable = null; pcRec.onstop = null; if (pcRec.state !== 'inactive') pcRec.stop(); } catch (e) {} pcRec = null; pcChunks = []; }
  function pcRecStart() {
    pcRecDiscard();
    if (!pcOn() && !postOn()) return false;
    if (!stream || typeof MediaRecorder === 'undefined') { console.warn(TAG + ' [PC용] 이 브라우저는 영상 녹화(MediaRecorder)가 안 됨'); if (pcOn()) toast('이 브라우저는 PC용 녹화가 안 됩니다'); return false; }
    var types = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=h264', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    pcMime = ''; for (var i = 0; i < types.length; i++) { try { if (MediaRecorder.isTypeSupported(types[i])) { pcMime = types[i]; break; } } catch (e) {} }
    try {
      pcChunks = [];
      var ro = { videoBitsPerSecond: Q.pcBitrate }; if (pcMime) ro.mimeType = pcMime;
      pcRec = new MediaRecorder(stream, ro);
      pcRec.ondataavailable = function (e) { if (e.data && e.data.size) { pcChunks.push(e.data); if (PF) { PF.recBytes += e.data.size; PF.recChunks++; } } };
      /* (12-23 t0) 영상 0초 = start()를 부른 순간(그때 들어온 첫 프레임). onstart는 인코더가 준비된 뒤에 와서 늦음 — 사용자 폰 기록 4.0초 늦음(같은 자리 두 프레임의 각도 차 오차: onstart 기준 중앙 38° · start() 기준 4°).
         그래서 onstart로 기준을 바꾸지 않음. 늦은 정도는 콘솔에만 */
      pcRec.onstart = function () { console.log(TAG + ' [PC용] 녹화 준비 ' + (Date.now() - pcRecT0) + 'ms (영상 0초는 start()를 부른 순간)'); };
      pcRecT0 = Date.now(); pcRec.start(1000);
      console.log(TAG + ' [PC용] 녹화 시작 ' + (pcRec.mimeType || pcMime || '기본') + ' · ' + (vid ? vid.videoWidth + '×' + vid.videoHeight : '-') + ' · ' + (Q.pcBitrate / 1e6) + 'Mbps');
      return true;
    } catch (e) { console.warn(TAG + ' [PC용] 녹화 시작 실패', e); pcRec = null; return false; }
  }
  function pcRecStop(cb) {
    if (!pcRec) return cb(null);
    var r = pcRec, chunks = pcChunks; pcRec = null; pcChunks = [];
    var done = false, fin = function () { if (done) return; done = true; cb(chunks.length ? new Blob(chunks, { type: r.mimeType || pcMime || 'video/webm' }) : null); };
    r.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    r.onstop = fin; setTimeout(fin, 8000);
    try { if (r.state !== 'inactive') r.stop(); else fin(); } catch (e) { fin(); }
  }
  function oriNow() {
    var e = lastEvt; if (!e || e.alpha == null) return null;
    var sa = 0; try { sa = (screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (typeof W.orientation === 'number' ? W.orientation : 0); } catch (x) {}
    return { a: +e.alpha.toFixed(2), b: +e.beta.toFixed(2), g: +e.gamma.toFixed(2), abs: e.absolute === true, scr: sa };
  }
  function takeFor(t, sh) {
    var c = grabFrame(); if (!c) return false;
    var url; try { url = c.toDataURL('image/jpeg', Q.jpeg); } catch (e) { return false; }
    got[t] = { raw: t, at: cur, url: url, sharp: sh, time: stamp(), w: c.width, h: c.height, zoom: Q.cam.zoom, hA: hAcc, gA: gAcc };   // (11-10) 프레임 크기·배율 — 기준 4장을 같은 카메라 상태에서 고르려고
    tries[t] = (tries[t] || 0) + 1;
    var hr = null, hc = null; try { if (Q.hd !== false) { hr = hdRect(); if (hr) hc = grabHd(hr); } } catch (e) { hc = null; }   // (2026-11-16 hd) 같은 순간의 머리 조각(영상 해상도)
    if (Q.burst && Q.burstN > 1 && !bst) bst = { t: t, entry: got[t], frames: [copyCanvas(c)], sharp: [sh], hdF: hc ? [hc] : null, hdRect: hr };   // (2026-11-08) 이어서 몇 프레임 더 받음(tick)
    else if (hc) { try { got[t].hd = hdEncode(hc, hr, got[t], 1, 1); } catch (e) {} hc.width = 0; hc.height = 0; }
    return true;
  }
  function copyCanvas(c) { var d = document.createElement('canvas'); d.width = c.width; d.height = c.height; d.getContext('2d').drawImage(c, 0, 0); return d; }
  /* (2026-11-29) 칸(got) 밖의 장(얼굴로 고른 정면·±45° · 뒤쪽 띠)도 연속 프레임 겹치기 — 결과는 그 장(entry)에 바로 씀(own) */
  function ownBurstStart(label, entry, c, hc, hr) {
    if (!Q.burst || !(Q.burstN > 1) || bst || !c) return false;
    bst = { t: label, entry: entry, own: true, frames: [copyCanvas(c)], sharp: [entry.sharp || 0], hdF: hc ? [hc] : null, hdRect: hr };
    return true;
  }
  function faceBurstStart(label, entry, c, hc, hr) { return Q.faceBurst !== false && ownBurstStart(label, entry, c, hc, hr); }
  function burstStep() {            // tick마다 한 프레임 — 다 모이면 뒤에서 평균
    if (!bst) return;
    if (bst.frames.length < Q.burstN) { var c = grabFrame(); if (c) { bst.frames.push(copyCanvas(c)); bst.sharp.push(sharpness()); if (bst.hdF) { var hc = null; try { hc = grabHd(bst.hdRect); } catch (e) {} bst.hdF.push(hc); } } return; }
    var b = bst; bst = null; if (rep) { postHold(b); return; } burstPend.push(b); setTimeout(function () { var i = burstPend.indexOf(b); if (i >= 0) { burstPend.splice(i, 1); burstMerge(b); hdStart(b); } }, 0);
  }
  function burstFlush() {
    if (bst) { var b = bst; bst = null; if (b.frames.length >= 2) { burstMerge(b); hdStart(b); } else { b.frames.forEach(function (c) { c.width = 0; }); hdSingle(b, '끝내기'); } }
    while (burstPend.length) { var b2 = burstPend.shift(); burstMerge(b2); hdStart(b2); }
    hdDrain();                      // (2026-11-16 hd) 머리 조각 쌓기 남은 것 마무리
    if (burstLog.length) { try { console.log(TAG + ' 연속 프레임 평균 — ' + burstLog.join(' · ') + ' (끄기 SHOT360.burst=false)'); } catch (e) {} burstLog = []; }
  }
  function smallGray(c, k) {
    var w = Math.max(16, Math.round(c.width * k)), h = Math.max(16, Math.round(c.height * k)), cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    var x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(c, 0, 0, w, h); var d = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h), i;
    for (i = 0; i < w * h; i++) g[i] = d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
    cv.width = 0; return { g: g, w: w, h: h };
  }
  /* ── (2026-11-24 noise) 잡음 지도 — 연속 프레임을 맞춘 뒤 같은 픽셀의 밝기가 프레임마다 얼마나 흔들리는가
   *  사용자: "덜 흔들린 사진을 고르는데, 거기서 값도 측정해둘 수 있나?" — 결읽기 없이 픽셀 비교만으로 잼.
   *  프레임 간 흔들림 = 센서 잡음 + 덜 맞은 움직임(걸으며 찍어 머리 앞뒤가 다르게 움직임 · 머리카락 흔들림).
   *  둘을 가르는 법: 덜 맞은 움직임은 밝기 기울기가 큰 자리에서만 커짐(어긋난 px × 기울기).
   *   ① 밝기 구간(noiseBins개)마다 <b>기울기가 낮은 30%</b> 픽셀의 흔들림 중앙값 = 그 밝기의 순수 잡음 σ(L) (잡음은 밝기에 따라 다름 — 어두운 데가 큼)
   *   ② 칸(noiseCell px)마다: 잡음 = σ(칸 평균 밝기) · 움직임 = √max(0, 칸 흔들림² − 잡음²)
   *  저장: entry.noise = { G, gw, gh, W, H, n, curve, sig(한 장 σ 중앙), sigMean(평균 사진 σ = sig/√n), noise[], motion[], motionPct }
   *   · 쓰는 쪽: 결읽기에서 방향 오차 ≈ 잡음 ÷ 기울기 크기. <b>평균 사진을 쓰므로 sigMean 쪽 배율(÷√n)</b>을 곱해 쓸 것(noise[]는 한 장 기준).
   *   · motion이 큰 칸 = 평균이 흐려졌을 수 있는 자리(평균 대신 첫 장을 쓰는 것은 다음 단계).
   *  ⚠ 첫 장 말고는 소수점 이동(이중선형)이라 흔들림이 약간 작게 잡힘(최대 ~25%) — 잡음을 낮게 볼 수는 있어도 높게 보지는 않음.
   *  끄기 SHOT360.noise=false · 진단 state.shots360.frames[i].noise · SHOT360._noiseFor(url) */
  function burstNoise(sY, sY2, cnt, n, W, H) {
    if (n < 3) return null;                                    // 두 장으로는 흔들림을 믿을 수 없음
    var NB = Q.noiseBins || 8, G = Q.noiseCell || 16, N = W * H, i, x, y;
    var M = new Float32Array(N), V = new Float32Array(N);
    for (i = 0; i < N; i++) { if (cnt[i] === n) { var m = sY[i] / n; M[i] = m; V[i] = Math.max(0, (sY2[i] - sY[i] * m) / (n - 1)); } else M[i] = -1; }
    var bins = []; for (i = 0; i < NB; i++) bins.push([]);
    for (y = 1; y < H - 1; y += 2) for (x = 1; x < W - 1; x += 2) {
      i = y * W + x; if (M[i] < 0 || M[i - 1] < 0 || M[i + 1] < 0 || M[i - W] < 0 || M[i + W] < 0) continue;
      var gx = M[i + 1] - M[i - 1], gy = M[i + W] - M[i - W];
      bins[Math.min(NB - 1, (M[i] * NB / 256) | 0)].push([gx * gx + gy * gy, V[i]]);
    }
    var curve = new Array(NB), have = [];
    for (i = 0; i < NB; i++) {
      var B = bins[i]; if (B.length < 200) { curve[i] = null; continue; }
      B.sort(function (p, q) { return p[0] - q[0]; });
      var low = B.slice(0, Math.max(50, Math.round(B.length * 0.3))).map(function (p) { return p[1]; }).sort(function (p, q) { return p - q; });
      curve[i] = Math.sqrt(low[low.length >> 1]); have.push(i);
    }
    bins = null;
    if (!have.length) return null;
    for (i = 0; i < NB; i++) if (curve[i] == null) {          // 빈 밝기 구간은 가까운 구간 값
      var bj = have[0]; have.forEach(function (j) { if (Math.abs(j - i) < Math.abs(bj - i)) bj = j; }); curve[i] = curve[bj];
    }
    var gw = Math.ceil(W / G), gh = Math.ceil(H / G), NZ = new Array(gw * gh), MO = new Array(gw * gh), sigs = [], mov = 0, val = 0;
    for (var cy = 0; cy < gh; cy++) for (var cx = 0; cx < gw; cx++) {
      var sm = 0, sv = 0, k = 0;
      for (y = cy * G; y < Math.min(H, cy * G + G); y += 2) for (x = cx * G; x < Math.min(W, cx * G + G); x += 2) { i = y * W + x; if (M[i] >= 0) { sm += M[i]; sv += V[i]; k++; } }
      var c = cy * gw + cx;
      if (k < 8) { NZ[c] = null; MO[c] = null; continue; }
      var lb = (sm / k) * NB / 256, b0 = Math.max(0, Math.min(NB - 1, Math.floor(lb - 0.5))), b1 = Math.min(NB - 1, b0 + 1), t = Math.max(0, Math.min(1, lb - 0.5 - b0));
      var s = curve[b0] * (1 - t) + curve[b1] * t, mo = Math.sqrt(Math.max(0, sv / k - s * s));
      NZ[c] = +s.toFixed(2); MO[c] = +mo.toFixed(1); sigs.push(s); val++;
      if (mo > Math.max(3 * s, 4)) mov++;                      // 잡음보다 확실히 큰 흔들림 = 움직임
    }
    sigs.sort(function (p, q) { return p - q; });
    var sig = sigs.length ? sigs[sigs.length >> 1] : 0;
    return { v: 1, G: G, gw: gw, gh: gh, W: W, H: H, n: n, curve: curve.map(function (v) { return +v.toFixed(2); }),
      sig: +sig.toFixed(2), sigMean: +(sig / Math.sqrt(n)).toFixed(2), noise: NZ, motion: MO, motionPct: val ? Math.round(100 * mov / val) : 0 };
  }
  /* (2026-12-24 blur) 겹친 사진이 번졌으면 버리고 첫 장 그대로 — 사용자: "번진사진 버리기를 하면 되는거잖아"
     가운데(머리 자리)를 절반 크기로 보고 윤곽 세기를 겹치기 전후로 견줌(절반 크기라 잡음이 준 것은 덜 셈). 전의 burstKeep배보다 약해졌으면 번진 것.
     첫 장(entry.url)은 겹치기 전에 이미 저장돼 있어 버려도 다시 만들 것이 없음. 끄기 SHOT360.burstKeep=0 */
  function edgeOf(d, W0, H0) {
    var x0 = Math.round(W0 * 0.15), x1 = Math.round(W0 * 0.35), n = 0, s = 0, x, y;   // 절반 크기 좌표: 가로 30~70% · 세로 15~60%
    var y0 = Math.round(H0 * 0.075), y1 = Math.round(H0 * 0.3);
    function g(a, c) { var o = (c * 2 * W0 + a * 2) * 4, q = o + W0 * 4; return (d[o + 1] + d[o + 5] + d[q + 1] + d[q + 5]) / 4; }
    for (y = y0; y < y1; y++) for (x = x0; x < x1; x++) { var v = 4 * g(x, y) - g(x - 1, y) - g(x + 1, y) - g(x, y - 1) - g(x, y + 1); s += v * v; n++; }
    return n ? s / n : 0;
  }
  function burstMerge(b) {
    try {
      var t0 = Date.now(), F = b.frames, n = F.length, W0 = F[0].width, H0 = F[0].height, k = Math.min(1, Q.burstSmall / Math.max(W0, H0));
      var S = F.map(function (c) { return smallGray(c, k); }), R0 = S[0], m = Q.burstShift | 0;
      var x0 = Math.round(R0.w * 0.2), x1 = Math.round(R0.w * 0.8), y0 = Math.round(R0.h * 0.15), y1 = Math.round(R0.h * 0.85);   // 가운데(머리 쪽)만 — 배경 정지 물체에 끌리지 않게
      function sad(Si, dx, dy) { var s2 = 0, nn = 0, x, y; for (y = y0; y < y1; y += 2) { var yy = y + dy; if (yy < 0 || yy >= Si.h) continue; for (x = x0; x < x1; x += 2) { var xx = x + dx; if (xx < 0 || xx >= Si.w) continue; s2 += Math.abs(R0.g[y * R0.w + x] - Si.g[yy * Si.w + xx]); nn++; } } return nn ? s2 / nn : 1e9; }
      var sh = [{ dx: 0, dy: 0, e: 0 }], i;
      for (i = 1; i < n; i++) {
        var bx = 0, by = 0, be = 1e9, dx, dy;
        for (dy = -m; dy <= m; dy++) for (dx = -m; dx <= m; dx++) { var e = sad(S[i], dx, dy); if (e < be) { be = e; bx = dx; by = dy; } }
        var ex0 = sad(S[i], bx - 1, by), ex1 = sad(S[i], bx + 1, by), ey0 = sad(S[i], bx, by - 1), ey1 = sad(S[i], bx, by + 1), fx = 0, fy = 0, dd;
        dd = ex0 - 2 * be + ex1; if (dd > 1e-9) fx = Math.max(-0.5, Math.min(0.5, 0.5 * (ex0 - ex1) / dd));
        dd = ey0 - 2 * be + ey1; if (dd > 1e-9) fy = Math.max(-0.5, Math.min(0.5, 0.5 * (ey0 - ey1) / dd));
        sh.push({ dx: (bx + fx) / k, dy: (by + fy) / k, e: be, edge: Math.abs(bx) >= m || Math.abs(by) >= m });
      }
      var eMin = 1e9; for (i = 1; i < n; i++) if (sh[i].e < eMin) eMin = sh[i].e;
      var use = [0]; for (i = 1; i < n; i++) if (!sh[i].edge && sh[i].e <= eMin * Q.burstRej && b.sharp[i] >= b.sharp[0] * Q.burstSharp) use.push(i);
      if (use.length < 2) { burstLog.push(b.t + '° 1장(맞는 프레임 없음)'); return; }
      var ctx0 = F[0].getContext('2d', { willReadFrequently: true }), out = ctx0.getImageData(0, 0, W0, H0), O = out.data, acc = new Float32Array(W0 * H0 * 3), cnt = new Uint8Array(W0 * H0), eg0 = Q.burstKeep > 0 ? edgeOf(O, W0, H0) : 0;
      var doNz = Q.noise !== false, sY = doNz ? new Float32Array(W0 * H0) : null, sY2 = doNz ? new Float32Array(W0 * H0) : null;   // (2026-11-24 noise) 밝기 합·제곱합 — 프레임 간 흔들림
      use.forEach(function (fi) {
        var D = F[fi].getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W0, H0).data, sx = sh[fi].dx, sy = sh[fi].dy, ix = Math.floor(sx), iy = Math.floor(sy), ax = sx - ix, ay = sy - iy, x, y;
        for (y = 0; y < H0; y++) { var yy = y + iy; if (yy < 0 || yy + 1 >= H0) continue; for (x = 0; x < W0; x++) { var xx = x + ix; if (xx < 0 || xx + 1 >= W0) continue;
          var p00 = (yy * W0 + xx) * 4, p10 = p00 + 4, p01 = p00 + W0 * 4, p11 = p01 + 4, o = y * W0 + x, w00 = (1 - ax) * (1 - ay), w10 = ax * (1 - ay), w01 = (1 - ax) * ay, w11 = ax * ay;
          var vr = D[p00] * w00 + D[p10] * w10 + D[p01] * w01 + D[p11] * w11, vg = D[p00 + 1] * w00 + D[p10 + 1] * w10 + D[p01 + 1] * w01 + D[p11 + 1] * w11, vb = D[p00 + 2] * w00 + D[p10 + 2] * w10 + D[p01 + 2] * w01 + D[p11 + 2] * w11;
          acc[o * 3] += vr; acc[o * 3 + 1] += vg; acc[o * 3 + 2] += vb; cnt[o]++;
          if (sY) { var lv = vr * 0.299 + vg * 0.587 + vb * 0.114; sY[o] += lv; sY2[o] += lv * lv; } } }
      });
      var nz = null; if (sY) { try { nz = burstNoise(sY, sY2, cnt, use.length, W0, H0); } catch (e) { nz = null; } sY = sY2 = null; }
      for (i = 0; i < W0 * H0; i++) if (cnt[i]) { O[i * 4] = acc[i * 3] / cnt[i]; O[i * 4 + 1] = acc[i * 3 + 1] / cnt[i]; O[i * 4 + 2] = acc[i * 3 + 2] / cnt[i]; }
      if (eg0 > 0) { var egR = edgeOf(O, W0, H0) / eg0; if (egR < Q.burstKeep) { burstLog.push(b.t + '° 번져서 버림(윤곽 ' + Math.round(egR * 100) + '%) → 한 장 그대로'); return; } }
      ctx0.putImageData(out, 0, 0);
      var url = F[0].toDataURL('image/jpeg', Q.jpeg);
      if (b.own || got[b.t] === b.entry) { b.entry.url = url; b.entry.burst = use.length; if (nz) b.entry.noise = nz; }
      burstLog.push(b.t + '° ' + use.length + '/' + n + '장(이동 ' + use.map(function (fi) { return Math.round(Math.hypot(sh[fi].dx, sh[fi].dy)); }).join('·') + 'px · ' + (Date.now() - t0) + 'ms' +
        (nz ? ' · 잡음 한 장 σ ' + nz.sig + ' → 평균 ' + nz.sigMean + ' · 움직임 칸 ' + nz.motionPct + '%' : '') + ')');
    } catch (e) { burstLog.push(b.t + '° 실패 ' + (e && e.message)); }
    finally { b.frames.forEach(function (c) { c.width = 0; c.height = 0; }); }
  }
  /* ── (2026-11-16 hd) 머리 조각 맞추기·쌓기 — 화면(DOM) 없이 도는 계산만 ───────────────────────────
   *  hdAlign : 기준 프레임 R ↔ 다음 프레임 S 를 구역(hdBlock px)마다 따로 맞춤. R(x,y) ↔ S(x+dx, y+dy)
   *            ① 줄인 사본(긴 변 ≈200px)으로 전체 이동 ② 절반 크기에서 구역마다 ±r1 ③ 원래 크기에서 ±2 + 소수점(포물선)
   *            무늬가 없는 구역은 전체 이동 그대로 · 맞춘 뒤 차이가 큰 구역(중앙값의 rej배 초과)·찾는 범위 끝에 걸린 구역은 그 프레임에서 뺌
   *  hdSplat : 프레임 픽셀을 맞춘 자리로 옮겨 sx·sy배 촘촘한 격자에 나눠 더함(밝기만 · 네 칸에 거리 비례)
   *  hdCompose : 쌓은 밝기 ÷ 더한 무게 → 기준 프레임을 키운 그림의 밝기를 그 값으로 바꿈(색은 키운 그림 그대로) */
  function hdLuma(d, N) { var y = new Uint8Array(N), i, j; for (i = 0, j = 0; i < N; i++, j += 4) y[i] = (d[j] * 77 + d[j + 1] * 150 + d[j + 2] * 29) >> 8; return y; }
  function hdDown(Y, w, h, q) {
    var W2 = Math.floor(w / q), H2 = Math.floor(h / q), o = new Float32Array(W2 * H2), x, y, i, j, s, p, inv = 1 / (q * q);
    for (y = 0; y < H2; y++) for (x = 0; x < W2; x++) { s = 0; for (j = 0; j < q; j++) { p = (y * q + j) * w + x * q; for (i = 0; i < q; i++) s += Y[p + i]; } o[y * W2 + x] = s * inv; }
    return { g: o, w: W2, h: H2 };
  }
  function hdSad(A, B, w, h, x0, y0, x1, y1, dx, dy, st) {
    var s = 0, n = 0, x, y, yy, xx, ra, rb, d;
    for (y = y0; y < y1; y += st) { yy = y + dy; if (yy < 0 || yy >= h) continue; ra = y * w; rb = yy * w;
      for (x = x0; x < x1; x += st) { xx = x + dx; if (xx < 0 || xx >= w) continue; d = A[ra + x] - B[rb + xx]; s += d < 0 ? -d : d; n++; } }
    return n >= 16 ? s / n : 1e9;
  }
  function hdSub(em, e0, ep) { var dd = em - 2 * e0 + ep, f; if (!(dd > 1e-9) || em > 1e8 || ep > 1e8) return 0; f = 0.5 * (em - ep) / dd; return f < -0.5 ? -0.5 : f > 0.5 ? 0.5 : f; }
  function hdMed(a) { if (!a.length) return 0; a.sort(function (p, q) { return p - q; }); return a[a.length >> 1]; }
  function hdAlign(R, S, w, h, P, C) {
    var q = Math.max(1, Math.round(Math.max(w, h) / 200));
    if (!C.s) { C.s = hdDown(R, w, h, q); C.h2 = hdDown(R, w, h, 2); }
    var Rs = C.s, Ss = hdDown(S, w, h, q), m = Math.max(2, P.shift | 0), x0 = Math.round(Rs.w * 0.15), x1 = Math.round(Rs.w * 0.85), y0 = Math.round(Rs.h * 0.1), y1 = Math.round(Rs.h * 0.9);
    var bx = 0, by = 0, be = 1e9, dx, dy, e, x, y, i, j, k;
    for (dy = -m; dy <= m; dy++) for (dx = -m; dx <= m; dx++) { e = hdSad(Rs.g, Ss.g, Rs.w, Rs.h, x0, y0, x1, y1, dx, dy, 2); if (e < be) { be = e; bx = dx; by = dy; } }
    if (Math.abs(bx) >= m || Math.abs(by) >= m || be > 1e8) return null;                 // 찾는 범위 끝 = 너무 많이 움직임
    var gdx = (bx + hdSub(hdSad(Rs.g, Ss.g, Rs.w, Rs.h, x0, y0, x1, y1, bx - 1, by, 2), be, hdSad(Rs.g, Ss.g, Rs.w, Rs.h, x0, y0, x1, y1, bx + 1, by, 2))) * q;
    var gdy = (by + hdSub(hdSad(Rs.g, Ss.g, Rs.w, Rs.h, x0, y0, x1, y1, bx, by - 1, 2), be, hdSad(Rs.g, Ss.g, Rs.w, Rs.h, x0, y0, x1, y1, bx, by + 1, 2))) * q;
    var R2 = C.h2, S2 = hdDown(S, w, h, 2), B = Math.max(16, P.block | 0) & ~1, B2 = B >> 1, gx = Math.max(1, Math.floor(w / B)), gy = Math.max(1, Math.floor(h / B)), nb = gx * gy;
    var DX = new Float32Array(nb), DY = new Float32Array(nb), OK = new Uint8Array(nb), E = new Float32Array(nb), TX = new Uint8Array(nb), es = [];
    var g2x = Math.round(gdx / 2), g2y = Math.round(gdy / 2), r1 = Math.max(1, P.r1 | 0), e25 = new Float32Array(25), nTex = 0, nOk = 0;
    for (j = 0; j < gy; j++) for (i = 0; i < gx; i++) {
      k = j * gx + i; DX[k] = gdx; DY[k] = gdy;
      var a0 = i * B2, b0 = j * B2, a1 = a0 + B2, b1 = b0 + B2, s = 0, s2 = 0, nn = 0, v;
      for (y = b0; y < b1; y += 2) for (x = a0; x < a1; x += 2) { v = R2.g[y * R2.w + x]; s += v; s2 += v * v; nn++; }
      if (Math.sqrt(Math.max(0, s2 / nn - (s / nn) * (s / nn))) < P.flat) { OK[k] = 1; continue; }   // 무늬 없음 — 전체 이동 그대로(평균만)
      TX[k] = 1; nTex++;
      var b1x = 0, b1y = 0, b1e = 1e9;
      for (dy = -r1; dy <= r1; dy++) for (dx = -r1; dx <= r1; dx++) { e = hdSad(R2.g, S2.g, R2.w, R2.h, a0, b0, a1, b1, g2x + dx, g2y + dy, 2); if (e < b1e) { b1e = e; b1x = dx; b1y = dy; } }
      if (b1e > 1e8) continue;
      var cx = 2 * (g2x + b1x), cy = 2 * (g2y + b1y), X0 = i * B, Y0 = j * B, ux = 0, uy = 0, ue = 1e9;
      for (dy = -2; dy <= 2; dy++) for (dx = -2; dx <= 2; dx++) { e = hdSad(R, S, w, h, X0, Y0, X0 + B, Y0 + B, cx + dx, cy + dy, 2); e25[(dy + 2) * 5 + dx + 2] = e; if (e < ue) { ue = e; ux = dx; uy = dy; } }
      if (ue > 1e8 || Math.abs(ux) === 2 || Math.abs(uy) === 2) continue;                 // 범위 끝 — 못 믿음
      var c = (uy + 2) * 5 + ux + 2;
      DX[k] = cx + ux + hdSub(e25[c - 1], ue, e25[c + 1]); DY[k] = cy + uy + hdSub(e25[c - 5], ue, e25[c + 5]);
      E[k] = ue; OK[k] = 1; es.push(ue);
    }
    var thr = Math.max(P.rej * hdMed(es.slice()), 2);
    for (k = 0; k < nb; k++) if (TX[k] && OK[k]) { if (E[k] > thr) OK[k] = 0; else nOk++; }
    if (nTex >= 8 && nOk < 0.3 * nTex) return null;                                       // 맞는 구역이 너무 적음 — 이 프레임은 안 씀
    /* 이웃(3×3) 중앙값 — 혼자 튄 구역은 이웃 값으로 · 무늬 없는/뺀 구역은 이웃 값을 받아 둠(사이 값 낼 때 쓰임) */
    var DX2 = new Float32Array(DX), DY2 = new Float32Array(DY), ax = [], ay = [], ii, jj, kk;
    for (j = 0; j < gy; j++) for (i = 0; i < gx; i++) {
      k = j * gx + i; ax.length = 0; ay.length = 0;
      for (jj = Math.max(0, j - 1); jj <= Math.min(gy - 1, j + 1); jj++) for (ii = Math.max(0, i - 1); ii <= Math.min(gx - 1, i + 1); ii++) { kk = jj * gx + ii; if (TX[kk] && OK[kk]) { ax.push(DX[kk]); ay.push(DY[kk]); } }
      if (!ax.length) continue;
      var mx = hdMed(ax), my = hdMed(ay);
      if (!(TX[k] && OK[k]) || Math.abs(DX[k] - mx) > 1.5 || Math.abs(DY[k] - my) > 1.5) { DX2[k] = mx; DY2[k] = my; }
    }
    return { gx: gx, gy: gy, B: B, DX: DX2, DY: DY2, OK: OK, gdx: gdx, gdy: gdy, tex: nTex, ok: nOk };
  }
  function hdSplat(Yf, w, h, F, acc, wt, OW, OH, sx, sy, v0, v1) {
    var u, v, dx = 0, dy = 0, hx, hy, ix, iy, ax, ay, o, yv, w00, w10, w01, w11, B, gx, gy, DX, DY, OK;
    if (F) {
      B = F.B; gx = F.gx; gy = F.gy; DX = F.DX; DY = F.DY; OK = F.OK;
      if (!F.ci) { F.ci = new Int32Array(w); F.ct = new Float32Array(w); F.cn = new Int32Array(w); for (u = 0; u < w; u++) { var fx = (u - B / 2) / B; if (fx < 0) fx = 0; if (fx > gx - 1) fx = gx - 1; F.ci[u] = Math.min(gx - 1, Math.floor(fx)); F.ct[u] = fx - F.ci[u]; F.cn[u] = Math.min(gx - 1, Math.floor(u / B)); } }
    }
    for (v = v0; v < v1; v++) {
      var j0 = 0, j1 = 0, ty = 0, jn = 0;
      if (F) { var fy = (v - B / 2) / B; if (fy < 0) fy = 0; if (fy > gy - 1) fy = gy - 1; j0 = Math.min(gy - 1, Math.floor(fy)); ty = fy - j0; j1 = Math.min(gy - 1, j0 + 1); jn = Math.min(gy - 1, Math.floor(v / B)); }
      for (u = 0; u < w; u++) {
        if (F) {
          if (!OK[jn * gx + F.cn[u]]) continue;
          var i0 = F.ci[u], i1 = i0 + 1 < gx ? i0 + 1 : i0, tx = F.ct[u], p00 = j0 * gx + i0, p10 = j0 * gx + i1, p01 = j1 * gx + i0, p11 = j1 * gx + i1;
          dx = (DX[p00] * (1 - tx) + DX[p10] * tx) * (1 - ty) + (DX[p01] * (1 - tx) + DX[p11] * tx) * ty;
          dy = (DY[p00] * (1 - tx) + DY[p10] * tx) * (1 - ty) + (DY[p01] * (1 - tx) + DY[p11] * tx) * ty;
        }
        hx = (u - dx + 0.5) * sx - 0.5; hy = (v - dy + 0.5) * sy - 0.5; ix = Math.floor(hx); iy = Math.floor(hy);
        if (ix < 0 || iy < 0 || ix + 1 >= OW || iy + 1 >= OH) continue;
        ax = hx - ix; ay = hy - iy; yv = Yf[v * w + u]; o = iy * OW + ix;
        w00 = (1 - ax) * (1 - ay); w10 = ax * (1 - ay); w01 = (1 - ax) * ay; w11 = ax * ay;
        acc[o] += yv * w00; wt[o] += w00; acc[o + 1] += yv * w10; wt[o + 1] += w10; acc[o + OW] += yv * w01; wt[o + OW] += w01; acc[o + OW + 1] += yv * w11; wt[o + OW + 1] += w11;
      }
    }
  }
  function hdCompose(D, acc, wt, n, lam) {
    var i, j, yu, d, r, g, b;
    for (i = 0, j = 0; i < n; i++, j += 4) {
      yu = (D[j] * 77 + D[j + 1] * 150 + D[j + 2] * 29) / 256; d = (acc[i] + lam * yu) / (wt[i] + lam) - yu;
      r = D[j] + d; g = D[j + 1] + d; b = D[j + 2] + d;
      D[j] = r < 0 ? 0 : r > 255 ? 255 : r; D[j + 1] = g < 0 ? 0 : g > 255 ? 255 : g; D[j + 2] = b < 0 ? 0 : b > 255 ? 255 : b;
    }
  }

  /* ── (2026-11-16 hd) 머리 조각 — 화면 쪽(영상에서 자르기 · 저장 · 끊어 돌리기) ───────────────────── */
  /* (2026-11-16 hd2) 저사양 폰(03b isLowMemDevice — 진단 "저사양판정")은 한도를 낮춤: 조각 hdLowMaxPx · 쌓은 결과 hdLowSrMaxPx · 밀린 일 1개.
     실기기에서 아직 못 돌려 봐서 미리 걸어 둠(쌓는 동안 조각 4장 + 격자 2벌이 메모리에 같이 있음). 직접 정하려면 SHOT360.hdLowMem=false 후 hdMaxPx 등 */
  function hdLim() {
    var low = false; try { low = Q.hdLowMem !== false && typeof isLowMemDevice === 'function' && isLowMemDevice(); } catch (e) {}
    return low ? { low: true, maxPx: Math.min(Q.hdMaxPx, Q.hdLowMaxPx || 1000000), srMaxPx: Math.min(Q.hdSrMaxPx, Q.hdLowSrMaxPx || 2000000), queue: 1 } : { low: false, maxPx: Q.hdMaxPx, srMaxPx: Q.hdSrMaxPx, queue: Q.hdQueue };
  }
  function hdRect() {               // 안내 윤곽 둘레 상자 → 영상 픽셀 좌표(영상은 화면을 꽉 채우게 잘려 보임 = object-fit:cover)
    var vw = vid.videoWidth, vh = vid.videoHeight, SW = rep && pickBox ? pickBox.w : vid.clientWidth, SH = rep && pickBox ? pickBox.h : vid.clientHeight; if (!vw || !vh) return null;   // (12-24 pick) 안내창의 작은 영상이 아니라 촬영 때 화면 크기로
    var x0 = 0, y0 = 0, x1 = vw, y1 = vh;
    if (SW > 8 && SH > 8) {
      var sc = Math.max(SW / vw, SH / vh), gw = 0.62 * SW, gTop = 0.38 * SH - 0.3125 * 1.6 * gw;      // 윤곽 상자: 폭 62% · 세로 1.6배 · 머리 가운데가 화면 38% 높이(Q.open과 같은 값)
      x0 = (SW * (0.5 - Q.hdSide) - SW / 2) / sc + vw / 2; x1 = (SW * (0.5 + Q.hdSide) - SW / 2) / sc + vw / 2;
      y0 = (gTop - Q.hdUp * gw - SH / 2) / sc + vh / 2; y1 = (gTop + Q.hdDown * gw - SH / 2) / sc + vh / 2;
    }
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0)); x1 = Math.min(vw, Math.ceil(x1)); y1 = Math.min(vh, Math.ceil(y1));
    var w = x1 - x0, h = y1 - y0; if (w < 64 || h < 64) return null;
    return { x: x0, y: y0, w: w, h: h, vw: vw, vh: vh, kd: Math.min(1, Math.sqrt(hdLim().maxPx / (w * h))) };
  }
  function grabHd(r) {
    var c = document.createElement('canvas'); c.width = Math.max(8, Math.round(r.w * r.kd)); c.height = Math.max(8, Math.round(r.h * r.kd));
    c.getContext('2d', { willReadFrequently: true }).drawImage(vid, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
    return c;
  }
  function hdEncode(cv, r, entry, n, sr) {
    return { url: cv.toDataURL('image/jpeg', Q.hdJpeg), x: r.x, y: r.y, w: r.w, h: r.h, vw: r.vw, vh: r.vh, fw: entry && entry.w, fh: entry && entry.h, k: +(cv.width / r.w).toFixed(5), pw: cv.width, ph: cv.height, n: n || 1, sr: +(sr || 1).toFixed(3) };
  }
  function hdFree(b) { try { (b.hdF || []).forEach(function (c) { if (c) { c.width = 0; c.height = 0; } }); } catch (e) {} b.hdF = null; }
  function hdSingle(b, why) {       // 쌓지 않고 첫 장 그대로 — 첫 장 = 칸 사진(분석 마스크)과 같은 순간이라 자리가 맞음
    try { if (b.hdF && b.hdF[0] && b.entry) { b.entry.hd = hdEncode(b.hdF[0], b.hdRect, b.entry, 1, 1); hdLog.push(b.t + '° 한 장' + (why ? '(' + why + ')' : '')); } } catch (e) {}
    hdFree(b);
  }
  function hdStart(b) {
    try {
      if (!b.hdF || !b.hdF[0]) { hdFree(b); return; }
      var cw = b.hdF[0].width, ch = b.hdF[0].height, LM = hdLim(), sr = Math.min(Q.hdSr || 1, Math.sqrt(LM.srMaxPx / (cw * ch)));
      if (!(sr >= Q.hdSrMin)) { hdSingle(b, '조각이 이미 큼 ×' + sr.toFixed(2)); return; }
      var F = [b.hdF[0]], i; for (i = 1; i < b.hdF.length; i++) { var c = b.hdF[i]; if (c && c.width === cw && c.height === ch && b.sharp[i] >= b.sharp[0] * Q.burstSharp) F.push(c); else if (c) { c.width = 0; c.height = 0; } }
      b.hdF = F;
      if (F.length < 2) { hdSingle(b, '맞는 프레임 없음'); return; }
      if (hdJobs.length >= LM.queue) { hdSingle(b, '밀림'); return; }
      hdJobs.push(hdJob(b, F, sr)); hdKick();
    } catch (e) { hdSingle(b, '오류'); }
  }
  function hdKick() {
    if (hdTimer || !hdJobs.length) return;
    hdTimer = setTimeout(function () { hdTimer = null; var t0 = now(); while (hdJobs.length && now() - t0 < Q.hdSliceMs) { if (hdJobs[0]()) hdJobs.shift(); } pfAdd('머리 조각 쌓기(뒤)', now() - t0); hdKick(); }, 0);
  }
  function hdDrain() {
    if (hdTimer) { clearTimeout(hdTimer); hdTimer = null; }
    while (hdJobs.length) { if (hdJobs[0]()) hdJobs.shift(); }
    if (hdLog.length) { try { console.log(TAG + ' 머리 조각 — ' + hdLog.join(' · ') + ' (끄기 SHOT360.hd=false · 쌓기만 끄기 SHOT360.hdSr=1)'); } catch (e) {} hdLog = []; }
  }
  /* 한 칸의 쌓기 — 부를 때마다 한 토막씩 하고, 다 끝나면 true */
  function hdJob(b, F, sr) {
    var t0 = Date.now(), n = F.length, cw = F[0].width, ch = F[0].height, N = cw * ch, OW = Math.round(cw * sr), OH = Math.round(ch * sr), sx = OW / cw, sy = OH / ch;
    var Y = [], fld = [null], C = {}, stage = 0, fi = 0, row = 0, acc = null, wt = null, used = 1, okB = 0, texB = 0, rows = Math.max(16, Math.round(120000 / cw));
    var P = { shift: Q.burstShift, block: Q.hdBlock, r1: Q.hdR1, flat: Q.hdFlat, rej: Q.hdRej };
    return function () {
      try {
        if (stage === 0) {                                                  // 프레임마다 밝기만 꺼냄(첫 장 캔버스만 남김 — 색·실패 때 한 장)
          Y[fi] = hdLuma(F[fi].getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cw, ch).data, N);
          if (fi > 0) { F[fi].width = 0; F[fi].height = 0; }
          if (++fi >= n) { stage = 1; fi = 1; }
          return false;
        }
        if (stage === 1) {                                                  // 프레임마다 구역 맞추기
          var f = hdAlign(Y[0], Y[fi], cw, ch, P, C); fld[fi] = f; if (f) { used++; okB += f.ok; texB += f.tex; } else Y[fi] = null;
          if (++fi >= n) { if (used < 2) throw new Error('맞는 프레임 없음'); C = null; acc = new Float32Array(OW * OH); wt = new Float32Array(OW * OH); stage = 2; fi = 0; row = 0; }
          return false;
        }
        if (stage === 2) {                                                  // 줄 묶음씩 촘촘한 격자에 더함
          if (fi > 0 && !fld[fi]) { fi++; row = 0; }
          else { var r1 = Math.min(ch, row + rows); hdSplat(Y[fi], cw, ch, fi ? fld[fi] : null, acc, wt, OW, OH, sx, sy, row, r1); row = r1; if (row >= ch) { Y[fi] = null; fld[fi] = fi ? null : fld[fi]; fi++; row = 0; } }
          if (fi >= n) stage = 3;
          return false;
        }
        var out = document.createElement('canvas'); out.width = OW; out.height = OH;
        var ox = out.getContext('2d', { willReadFrequently: true }); ox.imageSmoothingEnabled = true; try { ox.imageSmoothingQuality = 'high'; } catch (e) {}
        ox.drawImage(F[0], 0, 0, OW, OH);
        var id = ox.getImageData(0, 0, OW, OH); hdCompose(id.data, acc, wt, OW * OH, Q.hdLam); ox.putImageData(id, 0, 0);
        b.entry.hd = hdEncode(out, b.hdRect, b.entry, used, sr); b.entry.hd.blocks = texB ? +(okB / texB).toFixed(2) : null;
        out.width = 0; out.height = 0;
        hdLog.push(b.t + '° ' + used + '/' + n + '장 ×' + sr.toFixed(2) + ' → ' + OW + '×' + OH + '(맞은 구역 ' + (texB ? Math.round(100 * okB / texB) + '%' : '-') + ' · ' + (Date.now() - t0) + 'ms)');
        acc = wt = null; F[0].width = 0; F[0].height = 0; b.hdF = null;
        return true;
      } catch (e) {
        try { if (F[0] && F[0].width) { b.hdF = [F[0]]; hdSingle(b, '쌓기 실패: ' + (e && e.message || e)); } } catch (e2) {}
        acc = wt = null; Y = []; return true;
      }
    };
  }
  /* 세트에서 그 사진(칸 사진 url)의 머리 조각 — 03b(머리 키우기 · 결 원본 해상도)가 부름. 없으면 null */
  Q._hdFor = function (url) {
    try {
      if (Q.hd === false || !url) return null;
      var set = typeof state !== 'undefined' && state.shots360, fr = set && set.frames, i;
      if (fr) for (i = 0; i < fr.length; i++) if (fr[i] && fr[i].hd && fr[i].hd.url && fr[i].url === url) return fr[i].hd;
    } catch (e) {}
    return null;
  };
  /* (2026-11-24 noise) 세트에서 그 사진(칸 사진 url)의 잡음 지도 — 결읽기(04)·가닥 다듬기(17b)가 부를 자리. 없으면 null */
  Q._noiseFor = function (url) {
    try {
      var set = typeof state !== 'undefined' && state.shots360, fr = set && set.frames, i;
      if (fr && url) for (i = 0; i < fr.length; i++) if (fr[i] && fr[i].noise && fr[i].url === url) return fr[i].noise;
    } catch (e) {}
    return null;
  };
  function faceVote() {             // 얼굴이 보이는 구간에서 "센서 + 방향 = 손님의 왼쪽인가"를 맞춰 봄
    if (Q.sign || typeof detectPoseOnCanvas !== 'function') return;
    var a = Math.abs(cur); if (a < 10 || a > 55) return;
    var t = tnow(); if (t - lastFaceAt < 450) return; lastFaceAt = t;
    var c = grabFrame(); if (!c) return;
    var p = null; try { p = detectPoseOnCanvas(c); } catch (e) {}
    if (!p || !isFinite(p.yawDeg) || Math.abs(p.yawDeg) < 8) return;
    signVote += (p.yawDeg > 0 ? 1 : -1) * (cur > 0 ? 1 : -1) * Math.min(Math.abs(p.yawDeg), a);
    signN++;
  }
  function frontSeek() {            // (2026-10-25f) 0° 근처를 지나는 동안 정면 후보를 잼
    if (!Q.frontSeek || typeof detectPoseOnCanvas !== 'function') return;
    if (Math.abs(cur) > Q.frontSeekDeg) return;
    var t = tnow(); if (t - lastSeekAt < Q.frontSeekMs) return; lastSeekAt = t;
    var c = grabFrame(); if (!c) return;
    var hr = null, hc = null; try { if (Q.hd !== false) { hr = hdRect(); if (hr) hc = grabHd(hr); } } catch (e) { hc = null; }   // (2026-11-16 hd) 얼굴 재는 동안 영상이 넘어가므로 지금 받아 둠
    try {
      var k = Math.min(1, Q.frontSeekPx / Math.max(c.width, c.height));
      if (!seekCv) seekCv = document.createElement('canvas');
      seekCv.width = Math.max(8, Math.round(c.width * k)); seekCv.height = Math.max(8, Math.round(c.height * k));
      seekCv.getContext('2d').drawImage(c, 0, 0, seekCv.width, seekCv.height);
      var p = detectPoseOnCanvas(seekCv); seekN++;
      if (!p || !isFinite(p.yawDeg)) return;
      var score = Math.abs(p.yawDeg) + 0.5 * Math.abs(p.pitchDeg || 0);
      var lap = Math.round(hAcc / 360), fb = fronts[lap];                  // (11-16 loop) 바퀴마다 따로(0 = 출발 · ±1 = 한 바퀴 돌아옴)
      if (fb && score >= fb.score - 1) return;                          // 1° 넘게 나아질 때만 바꿈
      var url = c.toDataURL('image/jpeg', Q.jpeg);
      fronts[lap] = { lap: lap, raw: cur, yaw: p.yawDeg, pitch: p.pitchDeg || 0, score: score, url: url, sharp: Math.round(sharpness()), time: stamp(), w: c.width, h: c.height, zoom: Q.cam.zoom, hA: hAcc, gA: gAcc };
      if (faceBurstStart('정면' + lap, fronts[lap], c, hc, hr)) hc = null;               // (11-29) 머리말 ①
      else if (hc) fronts[lap].hd = hdEncode(hc, hr, fronts[lap], 1, 1);
      if (!frontBest || score < frontBest.score) frontBest = fronts[lap];
    } catch (e) {}
    finally { if (hc) { hc.width = 0; hc.height = 0; } }
  }
  function appSign() {
    var s = Q.sign ? (Q.sign > 0 ? 1 : -1) : (signN >= 2 && Math.abs(signVote) > 15 ? (signVote > 0 ? 1 : -1) : -1);
    return userFlip ? -s : s;
  }
  function setInfo(t) { if (info) info.textContent = t; }

  function tick() {
    raf = null; if (!running) return;
    var _pt = now(); if (PF) { if (PF.lastTick) PF.gaps.push(_pt - PF.lastTick); PF.lastTick = _pt; if (_pt - PF.lastLog > 5000) { PF.lastLog = _pt; pfReport(false); } }
    try { tickBody(); } finally { pfAdd('화면 갱신 1회 전체', now() - _pt); }
    raf = requestAnimationFrame(tick);
  }
  /* 지금 프레임(vid) · 지금 각도(cur·hAcc·gAcc)로 띠·칸·얼굴 장 고르기 — 촬영 중(예전 방식)과 영상 다시 돌리기(12-23 post)가 같이 씀 */
  function pickAt(shkR) {
    if (rep && !bst) { faceVote(); frontSeek(); sideSeek(); }      // (12-23 post) 다시 돌릴 땐 얼굴 장이 먼저 — 겹치기가 비어 있을 때만 재서 정면·±45°도 꼭 겹침
    if (Q.loop && Q.stripDeg > 0 && !bst && (stripLastH == null || Math.abs(hAcc - stripLastH) >= Q.stripDeg)) {   // 띠 프레임 — 돈 양마다
      var cS = grabFrame();
      if (cS) try {
        var so = { raw: cur, url: cS.toDataURL('image/jpeg', Q.jpeg), sharp: sharpness(), time: stamp(), w: cS.width, h: cS.height, zoom: Q.cam.zoom, hA: hAcc, gA: gAcc, strip: true };
        strip.push(so); stripLastH = hAcc;
        if (Q.stripBurst !== false && Math.abs(cur) >= Q.stripBurstFrom && (!rep || postRear())) {             // (11-29) 뒤쪽 띠: 겹치기 + 머리 조각(머리말 ③)
          var sr0 = null, sc0 = null; try { if (Q.hd !== false) { sr0 = hdRect(); if (sr0) sc0 = grabHd(sr0); } } catch (e2) { sc0 = null; }
          if (!ownBurstStart('띠' + Math.round(cur), so, cS, sc0, sr0) && sc0) { try { so.hd = hdEncode(sc0, sr0, so, 1, 1); } catch (e3) {} sc0.width = 0; sc0.height = 0; }
        }
      } catch (e) {}
    }
    // 가장 가까운 목표
    var best = null, bd = 1e9, i;
    for (i = 0; i < T.length; i++) { var d = Math.abs(wrap(cur - T[i])); if (d < bd) { bd = d; best = T[i]; } }
    var shaky = shkR > Q.shakeRel;   // (12-23 shake)
    if (!bst && best != null && (!rep || rep.slot) && bd <= Q.tolDeg && !overHold(best) && (tries[best] || 0) < Q.maxTries && !(shaky && (got[best] || bd < Q.tolDeg * 0.6))) {
      var sh = sharpness();
      var gb = got[best], later = gb && Q.laterRel > 0 && (stamp() - gb.time) > Q.laterMs && sh >= gb.sharp * Q.laterRel;
      if (!gb || sh > gb.sharp * 1.1 || later) takeFor(best, sh);
    }
    if (!rep) { faceVote(); frontSeek(); sideSeek(); }
  }
  function tickBody() {
    if (!Q.cam.ok) { drawRing(); return; }      // 카메라가 아직 안 들어옴 — 안내는 카메라 쪽이 씀
    if (!lite) burstStep();                                                       // (2026-11-08) 연속 프레임 받기
    var t = now();
    if (sensorOk && lastEvt) {
      var h = headingOf(lastEvt);
      if (h != null) {
        if (h0 == null) h0 = h;
        cur = wrap(h - h0);
        if (hPrev != null) hAcc += wrap(h - hPrev); hPrev = h;            // (11-16 loop) 접지 않은 방위 누적
        spin = Math.max(spin, Math.abs(hAcc));                             // (12-29 over)
        if (!rLog.length || t - rLog[rLog.length - 1].t > 50) rLog.push({ t: t, h: hAcc, g: gAcc });
        if (pcRec && (pcLastH == null || Math.abs(hAcc - pcLastH) >= (Q.pcStripDeg || 5))) {   // (12-22 pc360c) PC용 — 돈 양마다 "녹화 시점 + 폰 방향"만(프레임은 PC가 영상에서 뽑음)
          pcStrip.push({ tw: Date.now() - pcRecT0, raw: cur, hA: +hAcc.toFixed(2), gA: +gAcc.toFixed(3), ori: oriNow(), time: Date.now(), speed: Math.round(speed), shake: +shkNow.toFixed(4) });
          pcLastH = hAcc;
        }
        /* (12-22 speed) 사용자: "사람들이 찍기에 너무 느려. 자꾸 빠르다고 천천히 돌래" — 예전엔 화면 한 번(≈16ms)마다 방위 차이로 속도를 재서
           센서 1° 흔들림도 60°/s로 튐(실측 기록 200~468°/s · 실제 한 바퀴 21초 ≈17°/s) → 0.6초 구간의 방위 누적 변화로 잼 */
        if (rLog.length) { var rw = null; for (var ri = rLog.length - 1; ri >= 0; ri--) { if (t - rLog[ri].t >= 600) { rw = rLog[ri]; break; } } if (rw) speed = Math.abs(hAcc - rw.h) / ((t - rw.t) / 1000); }
        lastDeg = cur; lastT = t;
        var shkR = shakeRatio();                                          // (12-23 shake)
        if (lite) {                                                       // (12-23 post) 숫자만 적음
          angLog.push([Date.now(), hAcc, gAcc, speed, shkR]);
          for (var si = 0; si < T.length; si++) if (Math.abs(wrap(cur - T[si])) <= Q.tolDeg) seen[T[si]] = 1;
        } else pickAt(shkR);
        setInfo(speed > Q.slowDegPerSec ? '너무 빨라요 — 천천히 도세요' : (Object.keys(lite ? seen : got).length >= T.length && !overLeft() ? '다 찍었어요 — [끝내기]를 누르세요' : overLeft() > 0 && spin >= 360 - Q.stepDeg ? '출발점을 지나 조금 더 도세요 — 남은 각도 ' + Math.ceil(overLeft()) + '°' : '머리를 타원 안에 두고 천천히 한 바퀴 도세요'));
      } else setInfo('폰을 세워서 손님 머리를 향해 주세요');
    } else setInfo('각도 센서가 없습니다 — [수동 찍기]로 한 장씩 찍으세요(정면부터 한 방향으로)');
    drawRing();
  }
  /* ── (12-22 perf) 촬영 중 처리 시간 기록 — 사용자: "콘솔에 기록 넣어서 한번 확인도 해보자"
     4K 녹화 시험(초당 5.2장 · 최대 1.6초 공백)에서 무엇이 화면을 잡아먹는지 가리려고. 처리마다 걸린 ms · 화면 갱신 간격 · 카메라가 실제로 준 장 수 · 녹화 크기.
     촬영 중 5초마다 한 줄 · [끝내기] 때 전체 요약(콘솔 [360 성능]) · 결과 SHOT360.perf · 끄기 SHOT360.perfLog=false */
  var PF = null;
  function pfReset() {
    PF = { t0: now(), parts: {}, gaps: [], lastTick: 0, vfc: 0, vfcOn: false, recBytes: 0, recChunks: 0, lastLog: now() };
    try { if (vid && vid.requestVideoFrameCallback) { PF.vfcOn = true; var cnt = function () { if (!PF || !running || !vid) return; PF.vfc++; vid.requestVideoFrameCallback(cnt); }; vid.requestVideoFrameCallback(cnt); } } catch (e) {}
  }
  function pfAdd(name, ms) { if (!PF) return; var o = PF.parts[name] || (PF.parts[name] = { n: 0, sum: 0, max: 0, a: [] }); o.n++; o.sum += ms; if (ms > o.max) o.max = ms; if (o.a.length < 4000) o.a.push(ms); }
  function pfWrap(name, fn) { return function () { if (!PF || Q.perfLog === false) return fn.apply(this, arguments); var t = now(); try { return fn.apply(this, arguments); } finally { pfAdd(name, now() - t); } }; }
  function pct(a, q) { if (!a.length) return 0; var b = a.slice().sort(function (x, y) { return x - y; }); return b[Math.min(b.length - 1, Math.floor(b.length * q))]; }
  function pfReport(final) {
    if (!PF || Q.perfLog === false) return;
    var sec = (now() - PF.t0) / 1000, g = PF.gaps, rows = [];
    Object.keys(PF.parts).sort(function (a, b) { return PF.parts[b].sum - PF.parts[a].sum; }).forEach(function (k) {
      var o = PF.parts[k]; rows.push(k + ' ' + o.n + '회 · 합 ' + Math.round(o.sum) + 'ms(' + Math.round(o.sum / (sec * 10)) + '%) · 중앙 ' + pct(o.a, .5).toFixed(1) + ' · 90% ' + pct(o.a, .9).toFixed(1) + ' · 최대 ' + Math.round(o.max));
    });
    var long = g.filter(function (x) { return x > 100; }).length;
    var line = TAG + ' [360 성능] ' + sec.toFixed(1) + '초 · 화면 갱신 ' + (g.length / sec).toFixed(1) + '회/초(간격 중앙 ' + pct(g, .5).toFixed(0) + 'ms · 90% ' + pct(g, .9).toFixed(0) + ' · 최대 ' + Math.round(Math.max.apply(null, g.concat([0]))) + ' · 100ms 넘게 멈춤 ' + long + '번)' +
      ' · 카메라가 준 장 ' + (PF.vfcOn ? (PF.vfc / sec).toFixed(1) + '장/초' : '잴 수 없음') + ' · 영상 ' + (vid ? vid.videoWidth + '×' + vid.videoHeight : '-') +
      (pcRec || PF.recChunks ? ' · 녹화 ' + (PF.recBytes / 1048576).toFixed(1) + 'MB(' + (PF.recBytes * 8 / 1e6 / sec).toFixed(1) + 'Mbps)' : '') +
      ' · 기기 코어 ' + (navigator.hardwareConcurrency || '-') + ' · 메모리 ' + (navigator.deviceMemory || '-') + 'GB · 선명도 ' + (shMode || '-') + ' · 셔터 ' + shutText() + ' · 손 떨림 평소 ' + shakeMed().toFixed(2) + '(기록 ' + shkHist.length + ')';
    console.log(line + (final ? '\n  ' + rows.join('\n  ') : (rows.length ? ' · 가장 무거운 것: ' + rows[0] : '')));
    if (final) Q.perf = { summary: line, parts: rows, gaps: { p50: pct(g, .5), p90: pct(g, .9), long: long }, camFps: PF.vfcOn ? PF.vfc / sec : null };
    if (final) { var top = rows[1] || rows[0] || ''; setTimeout(function () { toast('셔터 ' + shutText() + ' · 촬영 성능: 카메라 ' + (PF && PF.vfcOn ? (PF.vfc / sec).toFixed(0) + '장/초' : '?') + ' · 화면 ' + (g.length / sec).toFixed(0) + '회/초 · 가장 무거움 ' + top.split(' · ')[0] + ' (진단 패널에 전체)'); }, 600); }
  }
  burstStep = pfWrap('연속프레임 받기', burstStep); burstMerge = pfWrap('연속프레임 평균', burstMerge); takeFor = pfWrap('칸 사진 뜨기(30°)', takeFor);
  grabFrame = pfWrap('프레임 뜨기(1280)', grabFrame); sharpness = pfWrap('선명도 재기', sharpness); faceVote = pfWrap('좌우 판정(얼굴)', faceVote);
  frontSeek = pfWrap('정면 찾기(얼굴)', frontSeek); sideSeek = pfWrap('±45° 찾기(얼굴)', sideSeek); drawRing = pfWrap('링·윤곽 그리기', drawRing);
  function start() {
    var go = function () {
      spin = 0; closeArmed = 0;                                              // (12-29 over)
      hAcc = 0; hPrev = null; gAcc = 0; gT = null; gN = 0; rLog = []; strip = []; stripLastH = null; shkE = null; shkNow = 0; shkHist = []; shkLogAt = 0; pcShake = []; pcStrip = []; pcLastH = null; fronts = {}; sides = {}; lastSideAt = 0;
      T = targets(); got = {}; tries = {}; bst = null; burstPend = []; burstLog = []; if (hdTimer) { clearTimeout(hdTimer); hdTimer = null; } hdJobs = []; hdLog = []; h0 = null; cur = 0; lastDeg = null; speed = 0; signVote = 0; signN = 0; userFlip = false; frontBest = null; lastSeekAt = 0; seekN = 0;
      running = true; angLog = []; seen = {}; liteBlob = null; liteTrack = null; liteBusy = false; finishArmed = 0; lastFaceAt = 0;
      lite = pcRecStart() && postOn();                                       // (12-23 post) · (12-22 pc360c) PC 모드면 녹화
      pfReset();                                                             // (12-22 perf)
      btnStart.textContent = '끝내기';                                    // (2026-10-25) 사용자: "start누르면 그 자리가 finish로 바뀌면서 다시 누르면 정지 · restart는 Done자리에"
      if (btnDone) { btnDone.textContent = '다시 시작'; btnDone.style.display = ''; }
      W.addEventListener('deviceorientation', onOri, true);
      if (Q.gyro) W.addEventListener('devicemotion', onMot, true);
      setTimeout(function () { if (btnManual) btnManual.style.display = sensorOk ? 'none' : ''; }, 1500);
      if (!raf) raf = requestAnimationFrame(tick);
    };
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        DeviceOrientationEvent.requestPermission().then(function () {   // 아이폰은 허락을 물어봄(자이로도 따로)
          if (Q.gyro && typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function') DeviceMotionEvent.requestPermission().then(go, go); else go();
        }, go);
      } else go();
    } catch (e) { go(); }
  }
  function manualShot() {           // 센서 없음: 정면(0°)부터 +방향으로 다음 빈 칸에
    if (!running) start();
    lite = false;                   // (12-23 post) 센서 없이 한 장씩 = 예전처럼 바로 뜸
    var order = T.slice().sort(function (a, b) { return ((a + 360) % 360) - ((b + 360) % 360); }), i;
    for (i = 0; i < order.length; i++) if (!got[order[i]]) { cur = order[i]; takeFor(order[i], sharpness()); break; }
    drawRing();
  }
  /* ── (12-23 post) 녹화를 다시 돌리며 프레임 고르기 ─────────────────────────────────── */
  function postRear() {             // 이 띠를 겹칠 필요가 있나 — 뒤쪽 5각도 근처이고, 칸(got)이 이미 겹치는 자리가 아닐 때만
    var i, near = false, slot = false;
    [180, 90, -90, 135, -135].forEach(function (d) { if (Math.abs(wrap(cur - d)) <= Q.postRearDeg) near = true; });
    for (i = 0; i < T.length; i++) if (Math.abs(wrap(cur - T[i])) <= Q.tolDeg) slot = true;
    return near && !slot;
  }
  function postFree(b) { (b.frames || []).forEach(function (c) { c.width = 0; c.height = 0; }); hdFree(b); }
  function postHold(b) {            // 같은 칸의 새 후보가 오면 앞의 것은 버림(겹치기는 마지막 후보만)
    b.hA = hAcc;
    rep.held = rep.held.filter(function (o) { if (o.t !== b.t) return true; postFree(o); return false; });
    rep.held.push(b);
  }
  function postDue(all) {           // 지나간 칸이거나 묶음이 2개를 넘으면 겹칠 차례
    for (var i = 0; i < rep.held.length; i++) if (all || rep.held.length > 2 || Math.abs(hAcc - rep.held[i].hA) > 2 * Q.tolDeg) return rep.held.splice(i, 1)[0];
    return null;
  }
  function postLive(b) { return got[b.t] === b.entry || strip.indexOf(b.entry) >= 0 || [fronts, sides].some(function (o) { return Object.keys(o).some(function (k) { return o[k] === b.entry; }); }); }
  function postStack(b) {           // 머리 조각을 여러 장 쌓을 장인가 — 얼굴로 고른 정면·±45°, 그리고 뒤쪽 5각도 칸. 정면·±45° 칸은 얼굴 장이 없을 때만
    if (b.own) return strip.indexOf(b.entry) < 0;
    var a = Math.abs(b.t), lap = Math.round(b.hA / 360);
    if (a <= Q.postHdDeg) return !fronts[lap];
    if (Math.abs(a - 45) <= Q.postHdDeg) return !sides[lap + (b.t > 0 ? '+' : '-')];
    return [90, 135, 180].some(function (d) { return Math.abs(a - d) <= Q.postHdDeg; });
  }
  function rest(ms) { return new Promise(function (ok) { setTimeout(ok, ms || 0); }); }
  async function postMerge(my, b) { // 영상을 멈춘 채 겹치기 + 머리 조각(40ms씩 끊어 화면이 안 멈추게)
    if (!postLive(b)) { postFree(b); return; }
    burstMerge(b); await rest(); if (rep !== my) { hdFree(b); return; }
    if (postStack(b)) hdStart(b); else hdSingle(b, '최종 후보 아님');
    if (hdTimer) { clearTimeout(hdTimer); hdTimer = null; }
    while (hdJobs.length && rep === my) {
      var t0 = now(); while (hdJobs.length && now() - t0 < 40) { if (hdJobs[0]()) hdJobs.shift(); }
      pfAdd('머리 조각 쌓기(뒤)', now() - t0); await rest();
    }
  }
  function postAngle(wall) {        // 그 시각의 회전량 — 각도 기록 사이를 시간으로 보간
    var L = angLog, i = rep.li;
    while (i < L.length - 2 && L[i + 1][0] <= wall) i++;
    rep.li = i;
    var a = L[i], b = L[Math.min(i + 1, L.length - 1)], k = b[0] > a[0] ? Math.max(0, Math.min(1, (wall - a[0]) / (b[0] - a[0]))) : 0;
    hAcc = a[1] + (b[1] - a[1]) * k; gAcc = a[2] + (b[2] - a[2]) * k; speed = a[3]; cur = wrap(hAcc);
    return a[4];
  }
  function postNeed() {             // 이 프레임에서 할 일이 있나 — 없으면 영상을 안 멈추고 지나감
    var a = Math.abs(cur), w = rep.wall, i; rep.slot = false;
    if (w - rep.slotAt >= Q.postSlotMs) for (i = 0; i < T.length; i++) if (Math.abs(wrap(cur - T[i])) <= Q.tolDeg && (tries[T[i]] || 0) < Q.maxTries) { rep.slot = true; rep.slotAt = w; break; }
    if (bst || rep.slot || (Q.loop && Q.stripDeg > 0 && (stripLastH == null || Math.abs(hAcc - stripLastH) >= Q.stripDeg))) return true;
    if (bst || typeof detectPoseOnCanvas !== 'function') return !!bst;
    return (Q.frontSeek && a <= Q.frontSeekDeg && w - lastSeekAt >= Q.frontSeekMs) || (Q.loop && a >= Q.sideSeekLo && a <= Q.sideSeekHi && w - lastSideAt >= Q.frontSeekMs) || (!Q.sign && a >= 10 && a <= 55 && w - lastFaceAt >= 450);
  }
  /* ── (2026-12-24 pick) 사진 고르기 안내창 — 사용자: "촬영후 사진 고르는과정을 닫은 후에 진행하게 해줘. 별도안내창 띄워서. 안그럼 닫아버려서 취소되니"
     [끝내기]를 누르면 촬영 화면(닫기·다시 시작 버튼 포함)을 바로 치우고, 닫기 버튼이 없는 안내창에서 고르기를 함. 다 고르면 저절로 닫힘(close).
     ov를 안내창으로 바꿔 끼우므로 앱 앞 카메라 막기(_overlayOpen)·안내(toast)·마무리(finishSet → close)는 예전 그대로.
     pickBox = 촬영 때 영상이 보이던 크기 — 머리 조각 자리(hdRect)를 이 크기로 계산해야 예전과 같음 */
  var pickBox = null, pickHold = null, pickBar = null, pickLock = null;
  function pickOpen() {
    pickBox = { w: vid.clientWidth, h: vid.clientHeight };
    var old = ov;
    ov = el('div', 'position:fixed;inset:0;z-index:9998;background:rgba(10,8,6,.72);display:flex;align-items:center;justify-content:center;padding:20px;touch-action:none;');
    ov.id = 'pick360'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-labelledby', 'pick360Title');
    var card = el('div', 'width:100%;max-width:340px;box-sizing:border-box;padding:22px 20px;border-radius:18px;background:#1d1712;border:1px solid rgba(201,138,75,.55);color:#f3eadf;text-align:center;word-break:keep-all;font:14px/1.55 system-ui,sans-serif;');
    var title = el('div', 'font-weight:700;font-size:18px;margin-bottom:4px;', '촬영이 끝났어요'); title.id = 'pick360Title';
    pickHold = el('div', 'position:relative;width:108px;height:' + Math.round(108 * Math.min(1.8, Math.max(1, pickBox.h / Math.max(1, pickBox.w)))) + 'px;margin:14px auto;border-radius:12px;overflow:hidden;background:#000;');
    info = el('div', 'font-weight:600;font-variant-numeric:tabular-nums;', '녹화를 마무리하는 중…');
    var track = el('div', 'height:8px;margin:10px 0 14px;border-radius:4px;background:rgba(255,255,255,.14);overflow:hidden;');
    pickBar = el('div', 'height:100%;width:0;background:#C98A4B;transition:width .2s linear;'); track.appendChild(pickBar);
    [title, el('div', 'color:#cfc5b8;', '이제 움직이셔도 돼요'), pickHold, info, track,
      el('div', 'color:#cfc5b8;font-size:13px;', '1분쯤 걸릴 수 있어요. 다 고르면 저절로 닫히니 앱을 끄지 말고 기다려 주세요.')].forEach(function (x) { card.appendChild(x); });
    ov.appendChild(card); document.body.appendChild(ov);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    ring = null; guideEl = null; guideKind = '';
    try { if (navigator.wakeLock) { var mine = ov; navigator.wakeLock.request('screen').then(function (l) { if (ov === mine) pickLock = l; else l.release(); }, function () {}); } } catch (e) {}   // 고르는 동안 화면이 저절로 꺼지지 않게
  }
  function pickProgress(p) { setInfo('사진 고르는 중 ' + p + '%'); if (pickBar) pickBar.style.width = p + '%'; }
  function pickEnd() { pickBox = null; pickHold = null; pickBar = null; if (pickLock) { try { pickLock.release(); } catch (e) {} pickLock = null; } }
  function postVideo(blob) {        // 안내창의 작은 영상 자리에 녹화를 끼움(보이는 영상이라야 프레임이 끊기지 않고 옴 · 자르기 계산은 pickBox)
    var v = el('video', 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;'); v.muted = true; v.defaultMuted = true; v.playsInline = true; v.preload = 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', '');
    vid.onloadedmetadata = vid.onplaying = null; try { vid.srcObject = null; } catch (e) {}
    if (vid.parentNode) vid.parentNode.removeChild(vid); vid = v; if (pickHold) pickHold.appendChild(v);
    v.src = rep.url = URL.createObjectURL(blob);
    return v;
  }
  async function postRun(blob) {
    var L = angLog, t0 = pcRecT0, my = rep = { wall: L[0][0], li: 0, sh: null, held: [], slot: false, slotAt: 0, n: 0, url: '' };
    var v = postVideo(blob), T0 = now(), end = L[L.length - 1][0], stopAt = 0, err = null;
    PF = { t0: T0, parts: {}, gaps: [], lastTick: 0, vfc: 0, vfcOn: false, recBytes: 0, recChunks: 0, lastLog: T0 };
    var play = function () { try { var p = v.play(); if (p && p.catch) p.catch(function (e) { if (e && e.name !== 'AbortError') err = e; }); } catch (e) { err = e; } };
    var next = function () {        // 다음 프레임까지 — true=프레임 · false=끝. 8초 넘게 안 오면 실패(화면이 꺼져 있던 시간은 안 셈)
      return new Promise(function (ok, no) {
        var last = now(), id = null, iv = null, fin = function (f, x) { clearInterval(iv); v.onended = null; try { if (id != null) v.cancelVideoFrameCallback(id); } catch (e) {} f(x); };
        iv = setInterval(function () {
          if (rep !== my) return fin(ok, false);
          if (document.hidden) { last = now(); return; }
          if (v.error || err) return fin(no, v.error || err);
          if (now() - last > 8000) return fin(no, new Error('영상이 멈춤'));
          if (v.paused && !v.ended) play();
        }, 500);
        v.onended = function () { fin(ok, false); };
        id = v.requestVideoFrameCallback(function (ts, m) { id = null; my.wall = t0 + m.mediaTime * 1000; my.sh = null; fin(ok, true); });
        if (v.ended) fin(ok, false); else if (v.paused) play();
      });
    };
    try { v.playbackRate = Q.postRate || 1; v.defaultPlaybackRate = Q.postRate || 1; } catch (e) {}
    try {
      while (rep === my && await next()) {
        if (rep !== my) return false;
        my.n++;
        if (my.wall < L[0][0] - 50) continue;                                       // 각도 기록이 시작되기 전
        if (my.wall > end + 200) break;
        var shkR = postAngle(my.wall);
        if (postNeed()) {
          v.pause();
          burstStep(); pickAt(shkR);
          for (var b; rep === my && (b = postDue(false));) await postMerge(my, b);
          if (rep !== my) return false;
          var pr = bst ? 1 : (Q.postRate || 1); if (v.playbackRate !== pr) try { v.playbackRate = pr; } catch (e) {}   // 겹칠 프레임은 바로 이어진 것으로
        }
        if (now() - stopAt > 200) { stopAt = now(); pickProgress(Math.max(0, Math.min(99, Math.round(100 * (my.wall - L[0][0]) / Math.max(1, end - L[0][0]))))); }
      }
      if (rep !== my) return false;
      if (bst) { var bl = bst; bst = null; if (bl.frames.length >= 2) postHold(bl); else { bl.frames.forEach(function (c) { c.width = 0; }); hdSingle(bl, '끝'); } }
      for (var b3; rep === my && (b3 = postDue(true));) await postMerge(my, b3);
      if (rep !== my) return false;
      if (!my.n) throw new Error('영상에서 프레임이 안 나옴');
      return true;
    } finally {
      try { v.pause(); } catch (e) {}
      my.held.forEach(postFree); my.held = [];
      var sec = (now() - T0) / 1000, rows = Object.keys(PF ? PF.parts : {}).sort(function (a, b) { return PF.parts[b].sum - PF.parts[a].sum; }).map(function (k) { var o = PF.parts[k]; return k + ' ' + o.n + '회 · 합 ' + Math.round(o.sum) + 'ms · 최대 ' + Math.round(o.max); });
      if (Q.perf) { Q.perf.post = { sec: +sec.toFixed(1), frames: my.n, parts: rows }; Q.perf.parts.push('— 촬영 뒤 정리 ' + sec.toFixed(1) + '초 · 영상 ' + my.n + '장 확인'); Q.perf.parts = Q.perf.parts.concat(rows); }
      console.log(TAG + ' [360 정리] ' + sec.toFixed(1) + '초 · 영상 ' + my.n + '장 확인 · 칸 ' + Object.keys(got).length + '/' + T.length + ' · 띠 ' + strip.length + '\n  ' + rows.join('\n  '));
    }
  }
  function liteFinish() {
    if (liteBusy) return;
    var n = Object.keys(seen).length, few = n < 4;
    if (few && (!finishArmed || now() - finishArmed > 4000)) {
      finishArmed = now();
      toast('지나간 칸 ' + n + '개 — 앱 분석에는 정면·양옆·뒤 4칸 이상 필요해요. 계속 돌거나, 그대로 끝내려면 [끝내기]를 한 번 더');
      return;
    }
    liteBusy = true; running = false; if (raf) { cancelAnimationFrame(raf); raf = null; }
    W.removeEventListener('deviceorientation', onOri, true); W.removeEventListener('devicemotion', onMot, true);
    pickOpen();                                                                    // (12-24 pick) 촬영 화면을 닫고 안내창으로
    try { var tr = stream && stream.getVideoTracks()[0]; if (tr && tr.getSettings) liteTrack = Object.assign({}, tr.getSettings()); } catch (e) {}
    var myOv = ov;
    pcRecStop(function (blob) {
      if (!ov || ov !== myOv) return;
      liteBlob = blob; if (PF && blob) { PF.recBytes = blob.size; PF.recChunks = PF.recChunks || 1; }
      pfReport(true);
      camSeq++; if (camWatch) { clearTimeout(camWatch); camWatch = null; } stopCam();   // 카메라를 꺼서 정리가 빨리 끝나게
      if (few) { finishArmed = now(); finishSet(); return; }
      var done = function () { finishArmed = now(); finishSet(); };                 // 칸이 모자라도 다시 묻지 않고 끝냄(카메라는 이미 꺼짐)
      if (!blob || !angLog.length) { console.warn(TAG + ' [360 정리] 녹화가 비어 있음'); Q.post = false; done(); return; }
      postRun(blob).then(function (ok) { if (ok && ov === myOv) done(); }, function (e) {
        if (ov !== myOv) return;
        Q.post = false; console.warn(TAG + ' [360 정리] 녹화를 다시 돌리지 못함 — 다음 촬영은 예전 방식(촬영 중 처리)으로', e);
        done(); setTimeout(function () { toast('녹화에서 사진을 다 못 골랐어요 — 결과가 이상하면 한 번 더 찍어 주세요'); }, 700);
      });
    });
  }
  function finish() {
    /* (2026-12-29 over) 링이 덜 찼으면 한 번 알림 — 4초 안에 다시 누르면 그대로 끝냄. 칸이 4개 미만이면 아래 예전 안내가 맡음 */
    var left = overLeft();
    if (left > 0 && Object.keys(lite ? seen : got).length >= 4 && (!closeArmed || now() - closeArmed > 4000)) {
      closeArmed = now();
      toast(Math.ceil(left) + '° 남았어요 — 출발점을 지나 더 돌아야 0° = 360°를 확인해요. 그대로 끝내려면 [끝내기]를 한 번 더');
      return;
    }
    if (lite) liteFinish(); else finishSet();
  }
  function finishSet() {
    burstFlush();                   // (2026-11-08) 뒤에서 평균 중인 칸 마무리
    var keys = Object.keys(got);
    if (keys.length < 4) {
      /* (12-22 toast) 예전: 안내만 띄우고(그나마 가려져 안 보임) 끝내지 않음 → 처음 누르면 빠진 칸을 보여 주고, 4초 안에 다시 누르면 그대로 끝냄 */
      if (!finishArmed || now() - finishArmed > 4000) {
        finishArmed = now();
        var miss = T.filter(function (d) { return !got[d]; }).length;
        toast('찍힌 칸 ' + keys.length + '개 — 앱 분석에는 정면·양옆·뒤 4칸 이상 필요해요(빈 칸 ' + miss + '). 계속 돌거나, 그대로 끝내려면 [끝내기]를 한 번 더');
        return;
      }
      finishArmed = 0;
      if (!lite) pfReport(true);    // (12-22 perf)
      if (pcOn() && (pcRec || liteBlob)) pcFinish(appSign(), null, null, null);
      var hadPc = pcOn();
      close();
      setTimeout(function () { toast(hadPc ? '끝냄 — 칸이 모자라 앱 분석은 건너뜀 · PC용 녹화는 저장 중' : '끝냄 — 칸이 모자라 저장하지 않았어요'); }, 50);
      return;
    }
    finishArmed = 0;
    if (!lite) pfReport(true);      // (12-22 perf) 촬영 중 처리 시간 요약
    var s = appSign(), frames = keys.map(function (k) { var f = got[k], o = { deg: wrap(s * f.raw), url: f.url, sharp: Math.round(f.sharp), time: f.time, w: f.w, h: f.h, zoom: f.zoom, _hA: f.hA, _gA: f.gA }; if (f.noise) o.noise = f.noise; if (f.burst) o.burst = f.burst; return o; });   // (2026-11-24 noise) 잡음 지도도 세트에
    var fz = null, loop = null, closeR = null;
    var pcLin = null;   // (2026-12-22 pc360) 회전량 → 진짜 각도 식(한 바퀴 맞춤이 됐을 때)
    /* (2026-11-16 loop) 출발 정면 + 한 바퀴 돌아온 정면 → 회전량 비례로 각도 고침 */
    try {
      var F0 = fronts[0], F1 = fronts[1] || fronts[-1];
      if (overOn() && sensorOk) {                                            // (2026-12-29 over) 0° = 360° 확인
        var kC = gyroGain(), rC = function (o) { return kC ? o.gA * kC : o.hA; };
        closeR = closeCheck(F0, F1, F0 && F1 ? s * (rC(F1) - rC(F0)) : 0);
        console.log(TAG + ' ' + closeText(closeR) + ' · ' + JSON.stringify(closeR));
      }
      if (Q.loop && F0 && F1) {
        var kG = gyroGain(), R = function (o) { return kG ? o.gA * kG : o.hA; };
        strip.forEach(function (f) { var o2 = { deg: wrap(s * f.raw), url: f.url, sharp: Math.round(f.sharp), time: f.time, w: f.w, h: f.h, zoom: f.zoom, _hA: f.hA, _gA: f.gA, strip: true }; if (f.noise) o2.noise = f.noise; if (f.burst) o2.burst = f.burst; frames.push(o2); });
        var P1 = s * (R(F1) - R(F0)), dir = P1 >= 0 ? 1 : -1, A0 = F0.yaw, A1 = F1.yaw + 360 * dir, scale = (A1 - A0) / P1;
        if (Math.abs(P1) > 200 && scale >= Q.loopScaleMin && scale <= Q.loopScaleMax) {
          pcLin = { kG: kG || 0, s: s, R0: R(F0), A0: A0, scale: scale };
          /* (11-16 loop2) 기준점 = 출발 정면 · 얼굴로 잰 ±45° 장들 · 돌아온 정면. x = 센서 진행(s·(R−R0)) · y = 얼굴 각도(풀어 쓴 값) */
          var lin = function (x) { return A0 + scale * x; }, X = function (o) { return s * (R(o) - R(F0)); };
          var anc = [{ x: 0, y: A0, n: '출발 정면' }], chk = [], sideFrames = [];
          Object.keys(sides).forEach(function (kk) {
            var o = sides[kk], x = X(o), pred = lin(x), y = o.yaw + 360 * Math.round((pred - o.yaw) / 360), err = y - pred;
            if (x * dir <= 0 || x * dir >= Math.abs(P1)) return;                         // 두 정면 사이만
            var ok = Math.abs(err) <= Q.anchorTol;
            chk.push(kk + ' 얼굴 ' + Math.round(o.yaw) + '° vs 센서 ' + Math.round(wrap(pred)) + '° (차 ' + Math.round(err) + '°' + (ok ? '' : ' ⚠ 안 씀') + ')');
            if (ok) { anc.push({ x: x, y: y, n: kk }); sideFrames.push(o); }
          });
          anc.push({ x: P1, y: A1, n: '돌아온 정면' });
          anc.sort(function (a, b) { return (a.x - b.x) * dir; });
          for (var ai = 1; ai < anc.length; ai++) if ((anc[ai].y - anc[ai - 1].y) * dir <= 0) { anc.splice(ai, 1); ai--; }   // 거꾸로 가는 기준점 뺌
          var mapX = function (x) {                                                     // 구간마다 선형(돈 양 비례) · 바깥은 끝 구간 연장
            var i = 1; while (i < anc.length - 1 && (x - anc[i].x) * dir > 0) i++;
            var a = anc[i - 1], b = anc[i], d = b.x - a.x; return d ? a.y + (b.y - a.y) * (x - a.x) / d : a.y;
          };
          sideFrames.forEach(function (o) { var o3 = { deg: 0, url: o.url, sharp: o.sharp, time: o.time, w: o.w, h: o.h, zoom: o.zoom, _hA: o.hA, _gA: o.gA, faceYaw: +o.yaw.toFixed(1), sideAnchor: o.key }; if (o.noise) o3.noise = o.noise; if (o.burst) o3.burst = o.burst; frames.push(o3); });
          frames.forEach(function (f) { f.deg = wrap(mapX(X({ hA: f._hA, gA: f._gA }))); });
          var FB = F0.score <= F1.score ? F0 : F1, fdeg = wrap(mapX(X(FB)));            // = 그 정면의 얼굴 yaw
          frames = frames.filter(function (f) { return Math.abs(wrap(f.deg - fdeg)) >= Q.stepDeg / 2; });
          frames.push({ deg: fdeg, url: FB.url, sharp: FB.sharp, time: FB.time, w: FB.w, h: FB.h, zoom: FB.zoom, front: true, faceYaw: +FB.yaw.toFixed(1), facePitch: +FB.pitch.toFixed(1), noise: FB.noise || undefined, burst: FB.burst || undefined });
          /* 속도 진단: 띠 구간별 °/s */
          var sp = []; strip.forEach(function (f, i) { if (i) { var dt = (f.time - strip[i - 1].time) / 1000; if (dt > 0) sp.push(Math.abs(R(f) - R(strip[i - 1])) / dt); } });
          sp.sort(function (a, b) { return a - b; });
          loop = { src: kG ? 'gyro' : 'heading', sensorDeg: Math.round(Math.abs(P1)), trueDeg: Math.round(Math.abs(A1 - A0)), drift: Math.round(Math.abs(P1) - Math.abs(A1 - A0)), scale: +scale.toFixed(3),
            yaw0: +F0.yaw.toFixed(1), yaw1: +F1.yaw.toFixed(1), sec: +((F1.time - F0.time) / 1000).toFixed(1), strip: strip.length,
            speed: sp.length ? { p10: Math.round(sp[Math.floor(sp.length * 0.1)]), mid: Math.round(sp[sp.length >> 1]), p90: Math.round(sp[Math.floor(sp.length * 0.9)]) } : null,
            anchors: anc.map(function (a) { return a.n + '@' + Math.round(a.y); }), sideCheck: chk,
            headingVsGyro: kG ? +((rLog[rLog.length - 1].g - rLog[0].g) * kG / (rLog[rLog.length - 1].h - rLog[0].h)).toFixed(3) : null };
          fz = { zero: 0, yaw: FB.yaw, seen: seekN, loop: true };
        } else {
          console.warn(TAG + ' 0°↔360° 맞추기 안 함 — 센서 ' + Math.round(P1) + '° vs 진짜 ' + Math.round(A1 - A0) + '°(배율 ' + scale.toFixed(2) + ' 허용 ' + Q.loopScaleMin + '~' + Q.loopScaleMax + ') · 예전 방식');
          frames = frames.filter(function (f) { return !f.strip; });
        }
      }
    } catch (e) { console.warn(TAG + ' 0°↔360° 맞추기 실패 — 예전 방식', e); loop = null; frames = frames.filter(function (f) { return !f.strip; }); }
    frames.forEach(function (f) { delete f._hA; delete f._gA; });
    if (!loop && frontBest) {                                                  // (2026-10-25f) 촬영 중 찾은 정면으로 0°를 다시 잡음
      var zero = wrap(s * frontBest.raw - frontBest.yaw);
      frames.forEach(function (f) { f.deg = wrap(f.deg - zero); });
      var fd = wrap(s * frontBest.raw - zero);                       // = 얼굴 yaw
      frames = frames.filter(function (f) { return Math.abs(wrap(f.deg - fd)) >= Q.stepDeg / 2; });   // 정면 칸에 있던 장은 뺌(정면 장으로 바꿈)
      frames.push({ deg: fd, url: frontBest.url, sharp: frontBest.sharp, time: frontBest.time, w: frontBest.w, h: frontBest.h, zoom: frontBest.zoom, front: true, faceYaw: +frontBest.yaw.toFixed(1), facePitch: +frontBest.pitch.toFixed(1), noise: frontBest.noise || undefined, burst: frontBest.burst || undefined });
      fz = { zero: zero, yaw: frontBest.yaw, seen: seekN };
    }
    frames.sort(function (a, b) { return a.deg - b.deg; });
    var hdN = 0, hdSr = 0;
    try {                                                                      // (2026-11-16 hd) 머리 조각을 프레임에 붙임(같은 칸 사진 url)
      var hm = []; [got, sides, fronts, strip].forEach(function (o) { Object.keys(o).forEach(function (k2) { var e2 = o[k2]; if (e2 && e2.hd && e2.url) hm.push(e2); }); });
      frames.forEach(function (f) { for (var hi = 0; hi < hm.length; hi++) if (hm[hi].url === f.url) { f.hd = hm[hi].hd; hdN++; if (f.hd.n > 1) hdSr++; break; } });
      if (Q.hd !== false) console.log(TAG + ' 머리 조각 ' + hdN + '/' + frames.length + '장(여러 장 쌓음 ' + hdSr + ') · 영상 ' + (vid ? vid.videoWidth + '×' + vid.videoHeight : '-') + (hm[0] ? ' · 조각 ' + hm[0].hd.pw + '×' + hm[0].hd.ph + '(영상의 ×' + hm[0].hd.k + ')' : '') + ' · 카메라 배율 ' + (Q.cam.zoom || '-') + (hdLim().low ? ' · 저사양 한도' : ''));
    } catch (e) {}
    try {                                                                      // (2026-11-24 noise) 잡음 지도 진단
      var nzF = frames.filter(function (f) { return f.noise; }), nzS = nzF.map(function (f) { return f.noise.sig; }).sort(function (a, b) { return a - b; });
      var noNz = frames.filter(function (f) { return !f.noise && (f.front || f.sideAnchor); }).map(function (f) { return f.front ? '정면' : '±45°(' + f.sideAnchor + ')'; });
      if (Q.noise !== false) console.log(TAG + ' 잡음 지도 ' + nzF.length + '/' + frames.length + '장' + (nzS.length ? ' · 한 장 σ 중앙 ' + nzS[nzS.length >> 1] + '(범위 ' + nzS[0] + '~' + nzS[nzS.length - 1] + ')' : '') +
        (noNz.length ? ' · ⚠ 얼굴로 고른 ' + noNz.join('·') + ' 장은 겹치기가 안 끝나 평균·잡음 지도 없음(SHOT360.faceBurst)' : '') + ' (끄기 SHOT360.noise=false)');
    } catch (e) {}
    var set = { version: 1, at: Date.now(), cam: { vw: vid ? vid.videoWidth : 0, vh: vid ? vid.videoHeight : 0, zoom: Q.cam.zoom || null, widest: Q.widest === true, hd: hdN, hdStacked: hdSr }, stepDeg: Q.stepDeg, sign: s, signAuto: !Q.sign && !userFlip && signN >= 2, sensor: sensorOk, frames: frames, frontSeek: fz, loop: loop, close: closeR };
    pcFinish(s, pcLin, fz, loop);
    if (loop) console.log(TAG + ' 0°↔360° 맞춤(' + (loop.src === 'gyro' ? '자이로 회전량' : '방위 누적') + ') — 출발 정면 yaw ' + loop.yaw0 + '° · 돌아온 정면 yaw ' + loop.yaw1 + '° · 센서 ' + loop.sensorDeg + '° / 진짜 ' + loop.trueDeg + '° → 표류 ' + loop.drift + '°를 돈 양 비례로 나눔(×' + loop.scale + ') · ' + loop.sec + '초' +
      (loop.speed ? ' · 속도 °/s p10 ' + loop.speed.p10 + ' / 중앙 ' + loop.speed.mid + ' / p90 ' + loop.speed.p90 : '') + ' · 기준점 ' + loop.anchors.join(' → ') + (loop.sideCheck.length ? ' · ±45° 센서 체크: ' + loop.sideCheck.join(' | ') : ' · ±45° 얼굴 못 잼(두 정면만)') + ' · 띠 ' + loop.strip + '장' + (loop.headingVsGyro ? ' · 자이로/방위 ' + loop.headingVsGyro : '') + ' (끄기 SHOT360.loop=false)');
    else if (Q.loop && !(fronts[1] || fronts[-1])) console.log(TAG + ' 0°↔360° 맞추기 안 함 — 한 바퀴 돌아온 정면을 못 찾음(정면까지 돌아와서 [끝내기]) · 예전 방식');
    console.log(TAG + ' 정면 ' + (fz ? '촬영 중 찾음(얼굴 ' + fz.yaw.toFixed(0) + '° · 0°를 센서 ' + fz.zero.toFixed(0) + '°로 다시 잡음 · 잰 장 ' + fz.seen + ')' : '못 찾음(얼굴이 안 잡힘 — 세트를 넣을 때 다시 찾음)'));
    console.log(TAG + ' 완료 — ' + frames.length + '장 · 좌우 부호 ' + s + (set.signAuto ? '(얼굴 각도로 자동 · 표 ' + signN + '회 · 합 ' + Math.round(signVote) + ')' : userFlip ? '(직접 바꿈)' : '(기본값 — 얼굴 각도를 못 읽음)') +
      ' · 각도 ' + frames.map(function (f) { return Math.round(f.deg); }).join(','));
    close();
    Q.applySet(set).then(function (ok) { if (ok) { Q.saveSet(set).then(refreshRow, refreshRow); try { if (W.PREP_EARLY) W.PREP_EARLY.start('360 촬영'); } catch (e) {} if (closeR) toast(closeText(closeR)); } });   // (2026-10-28) 바로 분석 시작
  }
  /* (12-22 pc360c) PC용 세트 = 폰 방향 기록 + 녹화 영상 — [끝내기] 때(close 전에 녹화를 멈춤) */
  function pcFinish(s, pcLin, fz, loop) {
    if (!pcOn()) return;
    try {
      var t0 = pcRecT0;
      var pf = pcStrip.map(function (o, i) {
        var deg = pcLin ? wrap(pcLin.A0 + pcLin.scale * pcLin.s * ((pcLin.kG ? o.gA * pcLin.kG : o.hA) - pcLin.R0)) : wrap(s * o.raw - (fz ? fz.zero : 0));
        var o2 = Object.assign({ i: i, deg: +deg.toFixed(2) }, o);
        o2.tw = o.time - t0;   // (12-23 t0) 영상 0초 = start()를 부른 순간 — pcRecStart 참고(onstart 기준은 폰에서 4초 어긋났음)
        return o2;
      });
      var faces = [], addF = function (kind, o) { if (o && typeof o.yaw === 'number') faces.push({ kind: kind, tw: o.time - t0, yaw: +o.yaw.toFixed(1), pitch: +(o.pitch || 0).toFixed(1) }); };
      Object.keys(fronts).forEach(function (k3) { addF('front', fronts[k3]); });
      Object.keys(sides).forEach(function (k3) { addF('side' + k3, sides[k3]); });
      addF('frontBest', frontBest);
      var track = null; try { var tr0 = stream && stream.getVideoTracks()[0], ts0 = liteTrack || (tr0 && tr0.getSettings ? tr0.getSettings() : null); if (ts0) { track = Object.assign({}, ts0); delete track.deviceId; delete track.groupId; } } catch (e) {}
      var ua = ''; try { ua = navigator.userAgent; } catch (e) {}
      var pcSet = { kind: 'pc360v', version: 2, at: Date.now(), ua: ua, cam: { vw: vid ? vid.videoWidth : 0, vh: vid ? vid.videoHeight : 0, zoom: Q.cam.zoom || null, track: track, shutter: Q.cam.shutter || null, lens: Q.cam.lens || null },
        sign: s, degFrom: pcLin ? 'loop' : (fz ? 'front' : 'sensor'), loop: loop, lin: pcLin, stepDeg: Q.pcStripDeg, faces: faces, samples: pf, video: null, mime: '',
        perf: Q.perf || null, shake: pcShake.map(function (a) { return [a[0] - t0, a[1]]; }), shakeMed: +shakeMed().toFixed(4) };   // (12-23 shake) 20회/초 [녹화 ms, 흔들림]   // (12-23 perf) 사용자: "얼굴이 안들어가니까 진행이 안돼. 그래서 진단패널을 못찾앗어" — 성능 기록을 PC용 정보 파일에도
      Q.pcSet = null; pcBusy = '영상 정리 중'; refreshRow();
      var recEnd = lite ? function (cb) { var b0 = liteBlob; liteBlob = null; cb(b0); } : pcRecStop;   // (12-23 post) 녹화는 이미 멈춤
      recEnd(function (blob) {
        pcBusy = '';
        if (!blob) { console.warn(TAG + ' [PC용] 녹화 영상이 없음'); toast('PC용 녹화 영상이 없습니다'); refreshRow(); return; }
        pcSet.video = blob; pcSet.mime = blob.type; pcSet.videoMB = +(blob.size / 1048576).toFixed(1);
        Q.pcSet = pcSet;
        console.log(TAG + ' [PC용] 영상 ' + pcSet.videoMB + 'MB(' + blob.type + ') · 기록 ' + pf.length + '개(' + Q.pcStripDeg + '°마다 · 폰 방향 ' + pf.filter(function (f) { return f.ori; }).length + ') · 각도 기준 ' + pcSet.degFrom + ' — [PC용 영상]·[PC용 정보]');
        toast('다 찍었어요 — [PC로 보내기]를 누르세요');
        refreshRow();
        Q.savePc(pcSet).then(function () { refreshRow(); }, function (e) { console.warn(TAG + ' [PC용] 기기에 저장 못 함(용량) — 이 화면에서 바로 받으세요(새로고침하면 사라짐)', e); toast('PC용은 지금 바로 받으세요(저장 공간 부족)'); });
      });
    } catch (e) { console.warn(TAG + ' [PC용] 세트 만들기 실패', e); pcRecDiscard(); }
  }
  /* ── (12-25 shutter) 짧은 셔터 — 설명은 설정 쪽 ──────────────────────────────── */
  try { var shQ = /[?&]shutter=(\d+)\b/.exec(location.search); if (shQ) Q.shutter = +shQ[1]; } catch (e) {}
  var shut = null, shutCv = null;
  function shutLuma() {             // 화면 가운데(머리 자리)의 평균 밝기 0~255
    if (!vid || !(vid.videoWidth > 0) || vid.readyState < 2) return null;
    try {
      if (!shutCv) { shutCv = document.createElement('canvas'); shutCv.width = shutCv.height = 24; }
      var x = shutCv.getContext('2d'), w = vid.videoWidth, h = vid.videoHeight, d, i, a = 0;
      x.drawImage(vid, w * .2, h * .12, w * .6, h * .56, 0, 0, 24, 24); d = x.getImageData(0, 0, 24, 24).data;
      for (i = 0; i < d.length; i += 4) a += .299 * d[i] + .587 * d[i + 1] + .114 * d[i + 2];
      return a / 576;
    } catch (e) { return null; }
  }
  function shutSplit(P, cp) {       // 필요한 빛(노출×ISO)을 셔터와 ISO로 나눔. 노출 단위 = 100µs
    var et = cp.exposureTime, is = cp.iso, lo = Math.max(1, is.min || 1), hi = Math.max(lo, Math.min(is.max, Q.shutterIso)), e = 1e4 / Q.shutter, slow = Math.max(e, 1e4 / Q.shutterSlow), i = P / e;
    if (i < lo) { i = lo; e = P / lo; } else if (i > hi) { i = hi; e = Math.min(P / hi, slow); }
    e = Math.min(et.max, Math.max(et.min || 1, e));
    if (is.step > 0) i = lo + Math.round((i - lo) / is.step) * is.step;
    return { e: Math.round(e * 10) / 10, i: Math.min(hi, Math.round(i)), max: hi * Math.min(slow, et.max), min: lo * (et.min || 1) };
  }
  function shutNote() { Q.cam.shutter = shut ? { state: shut.state, want: Q.shutter, exposure: shut.e || null, iso: shut.i || null, asked: shut.ask || null, checked: !!shut.checked, redo: shut.redo || 0, ref: shut.ref || null, auto: shut.auto, caps: shut.caps, log: shut.log } : null; }
  function shutAuto(my, why) {      // 자동 노출로 되돌림
    my.state = 'auto:' + why; my.e = my.i = null; if (my.timer) { clearTimeout(my.timer); my.timer = null; }
    if (my === shut) shutNote();
    console.log(TAG + ' [셔터] 자동 노출 — ' + why);
    if (my.touched) try { my.tr.applyConstraints({ advanced: [{ exposureMode: 'continuous' }] }).then(null, function () {}); } catch (e) {}
  }
  function shutNear(a, b) { return Math.abs(a - b) <= b * Q.shutterTol; }
  function shutSec(e) { return '1/' + Math.round(1e4 / e) + '초'; }
  function shutRead(my) { try { return my.tr.getSettings() || {}; } catch (e) { return {}; } }
  function shutSet(my, P, next, tries) {
    var o = shutSplit(P, my.cp), is = my.cp.iso, vw = vid ? vid.videoWidth : 0, n = 0;
    tries = tries || 0; my.P = Math.min(o.max, Math.max(o.min, P)); my.touched = true;
    /* gain = 실제 셔터 ÷ 요청 셔터(이 기기에서 잰 값) — 셔터가 다르게 잡히는 만큼 ISO로 되갚아 밝기를 지킴 */
    if (my.gain !== 1) { o.i = Math.max(is.min || 1, Math.min(is.max, Q.shutterIso, o.i / my.gain)); o.i = is.step > 0 ? (is.min || 0) + Math.round((o.i - (is.min || 0)) / is.step) * is.step : Math.round(o.i); }
    my.tr.applyConstraints({ advanced: [{ exposureMode: 'manual', exposureTime: o.e, iso: o.i }] }).then(function () { if (my === shut) check(); },
      function (e) { if (my === shut) shutAuto(my, '거절됨 ' + ((e && e.name) || '')); });
    function check() {              // 실제 값은 몇 프레임 늦게 바뀌므로 0.25초 간격으로 다섯 번까지 읽어 봄
      my.timer = null;
      if (my !== shut) return;
      if (vw && vid && vid.videoWidth && vid.videoWidth !== vw) { shutAuto(my, '영상 크기가 바뀜'); return; }
      var st = shutRead(my), e = st.exposureTime, i = st.iso, man = !st.exposureMode || st.exposureMode === 'manual', want = o.e * my.gain;
      if (!(man && e > 0 && shutNear(e, want) && (!(i > 0) || shutNear(i, o.i))) && ++n < 5) { my.timer = setTimeout(check, 250); return; }
      if (!man) { shutAuto(my, '기기가 수동 노출을 안 받음'); return; }
      if (!(e > 0)) { done(o.e, o.i, false); return; }                       // 값을 안 알려 줌 — 요청 값으로 두되 '확인 안 됨'으로 남김
      if (e > Math.max(o.e, 1e4 / Q.shutterSlow) * (1 + Q.shutterTol)) {     // 너무 느림 = 번짐이 안 줄어듦
        my.redo++; console.warn(TAG + ' [셔터] 요청 ' + shutSec(o.e) + ' → 실제 ' + shutSec(e));
        if (tries < 2) shutSet(my, P, next, tries + 1); else shutAuto(my, '셔터가 안 바뀜, 실제 ' + shutSec(e));
        return;
      }
      if (!shutNear(e, want)) {                                             // 쓸 만하지만 다른 값 — 그 셔터에 맞춰 ISO 다시
        my.gain = e / o.e;
        console.log(TAG + ' [셔터] 요청 ' + shutSec(o.e) + ' → 실제 ' + shutSec(e) + ' — ISO를 맞춤');
        if (tries < 2) { my.redo++; shutSet(my, P, next, tries + 1); return; }
      }
      done(e, i > 0 ? i : o.i, true);
    }
    function done(e, i, ok) {
      my.state = 'manual'; my.e = e; my.i = i; my.ask = { exposure: o.e, iso: o.i }; my.checked = ok; my.max = o.max; my.min = o.min;
      my.log.push([Date.now(), e, i, o.e, o.i]); if (my.log.length > 60) my.log.shift(); shutNote();
      next();
    }
  }
  function shutOpen(s) {
    shut = null; Q.cam.shutter = null; Q.cam.lens = null;
    var tr = s.getVideoTracks()[0], cp = null, my;
    if (!tr) return;
    try { cp = tr.getCapabilities ? tr.getCapabilities() : null; } catch (e) {}
    var lens = Q.cam.lens = { label: tr.label || '', zoom: cp && cp.zoom ? [cp.zoom.min, cp.zoom.max] : null, all: [] };   // 초광각으로 열리는지 확인용
    try { navigator.mediaDevices.enumerateDevices().then(function (l) { lens.all = l.filter(function (d) { return d.kind === 'videoinput'; }).map(function (d) { return d.label; }); }, function () {}); } catch (e) {}
    if (!(Q.shutter > 0)) return;
    my = shut = { tr: tr, cp: cp, state: 'meter', log: [], n: 0, timer: null, touched: false, gain: 1, redo: 0, lost: 0 };
    if (!cp || !cp.exposureTime || !cp.iso || !(cp.exposureTime.max > 0) || !(cp.iso.max > 0) || (cp.exposureMode || []).indexOf('manual') < 0) { shutAuto(my, '이 기기·브라우저는 셔터 조절 없음'); return; }
    my.caps = { exposure: [cp.exposureTime.min, cp.exposureTime.max], iso: [cp.iso.min, cp.iso.max] };
    var again = function (ms) { my.timer = setTimeout(step, ms); };
    function step() {
      my.timer = null;
      if (my !== shut) return;
      var y = shutLuma(), st, P;
      if (y == null) { again(300); return; }
      if (my.state === 'meter') {   // 자동 노출이 자리 잡은 밝기를 기준으로 삼음
        try { st = tr.getSettings(); } catch (e) { st = {}; }
        if (!(st.exposureTime > 0) || !(st.iso > 0)) { if (++my.n > 5) shutAuto(my, '노출 값을 못 읽음'); else again(300); return; }
        my.auto = { exposure: st.exposureTime, iso: st.iso, luma: Math.round(y) }; my.ref = Math.min(140, Math.max(85, Math.round(y)));
        shutSet(my, st.exposureTime * st.iso, function () { again(500); });
        return;
      }
      /* (12-29 shutchk) 잡아 둔 셔터가 도중에 풀렸는지 — 풀렸으면 다시 잡고, 세 번 넘게 풀리면 자동으로 */
      st = shutRead(my);
      if ((st.exposureMode && st.exposureMode !== 'manual') || (my.checked && st.exposureTime > 0 && !shutNear(st.exposureTime, my.e))) {
        if (++my.lost > 3) { shutAuto(my, '셔터가 자꾸 풀림'); return; }
        console.warn(TAG + ' [셔터] 도중에 풀림 — 다시 잡음');
        shutSet(my, my.P, function () { again(running ? 2000 : 600); });
        return;
      }
      /* 도는 동안 밝기가 바뀌면(창문·그늘) ISO로 따라감. 촬영 중에는 2초에 한 번·조금씩만(4K 화면을 읽는 데 드는 시간 때문) */
      var k = Math.pow(my.ref / Math.max(4, y), 2.2), lim = running ? 1.5 : 2.5, wait = running ? 2000 : 600;
      if (y < my.ref * .7 && my.P >= my.max * .98) { if (++my.dark >= 2) { shutAuto(my, '너무 어두움'); return; } again(wait); return; }
      my.dark = 0;
      if (y > my.ref * .85 && y < my.ref * 1.15) { again(wait); return; }
      P = my.P * Math.min(lim, Math.max(1 / lim, k));
      if ((P > my.P && my.P >= my.max * .98) || (P < my.P && my.P <= my.min * 1.02)) { again(wait); return; }   // 이미 한계 — 같은 설정을 다시 안 보냄
      shutSet(my, P, function () { again(wait); });
    }
    my.dark = 0; again(900);
  }
  function shutStop() { if (shut && shut.timer) clearTimeout(shut.timer); shut = null; }   // Q.cam.shutter(기록)는 남김
  function shutText() { var o = Q.cam && Q.cam.shutter; return !o ? '자동' : o.state === 'manual' ? (o.checked ? '실제 ' : '요청 ') + shutSec(o.exposure) + ' · ISO ' + Math.round(o.iso) + (o.checked ? '' : '(실제 값 확인 안 됨)') : '자동(' + o.state.replace('auto:', '') + ')'; }
  function stopCam() { shutStop(); try { if (stream) stream.getTracks().forEach(function (t) { t.onended = null; t.stop(); }); } catch (e) {} stream = null; }

  /* ── 카메라 열기 (2026-10-04 고침: "360 촬영을 켜면 카메라가 안 들어옴") ─────────────────
   * 예전에는 앱 카메라를 끄자마자 딱 한 번 getUserMedia를 부르고, 실패하거나 영상이 안 나와도 그대로였습니다.
   *   · 앞 카메라를 끈 직후에는 기기가 아직 카메라를 놓지 않아 실패하는 일이 흔합니다(NotReadableError) → 잠깐 기다렸다 열고, 실패하면 다시 시도.
   *   · 해상도·후면 조건을 못 맞추는 기기 → 조건을 낮춰 가며 다시(1080p 후면 → 후면 → 아무 카메라).
   *   · 스트림은 받았는데 영상이 안 도는 경우(자동 재생 막힘) → play()를 직접 부르고, 그래도 안 되면 "화면을 눌러 주세요".
   *   · 앱의 앞 카메라가 뒤늦게 켜져 후면을 밀어내는 경우(켜지는 도중에 360을 누름) → 덮개가 떠 있는 동안 앱 카메라를 막음.
   *   · 그래도 안 되면 이유(권한/카메라 없음/다른 앱이 사용 중/https 아님)를 화면에 쓰고 [카메라 다시 열기] 버튼을 보여 줍니다.
   * ───────────────────────────────────────────────────────────────────────────────────── */
  var READY_MSG = '손님 정면에 서서 [시작]을 누르세요. 폰은 세워서 머리를 향하게.';
  var CAM_TRIES = [
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
    { video: { facingMode: { ideal: 'environment' } }, audio: false },
    { video: true, audio: false }
  ];
  /* (2026-11-16 hd) 더 큰 영상부터 요청 — 기기가 못 주면 가장 가까운 크기를 줌 · 그래도 안 열리면 아래 순서(예전 그대로)로 내려감. 끄기 SHOT360.hiVideo=false */
  /* (12-23 cam) 시험 스위치 — 사용자 기록: 4K 영상에서 프레임 한 번 꺼낼 때마다 ≈50ms 멈춤(선명도를 작업 스레드로 옮기자 그 비용이 프레임 뜨기로 옮겨감) · 화면 갱신 1.7회/초
     주소 ?cam=1080 → 1920×1080 · ?cam=1440 → 2560×1440 로 열어 4K가 원인인지 가림(성능 기록의 '영상' 크기로 확인) */
  try { var camQ = /[?&]cam=(1080|1440)\b/.exec(location.search); if (camQ) { if (camQ[1] === '1080') Q.hiVideo = false; else { Q.videoW = 2560; Q.videoH = 1440; } } } catch (e) {}
  if (Q.hiVideo !== false && Q.videoW > 1920) CAM_TRIES.unshift({ video: { facingMode: { ideal: 'environment' }, width: { ideal: Q.videoW }, height: { ideal: Q.videoH } }, audio: false });
  var camSeq = 0, camWatch = null, camGuard = null, btnCam = null, tapEl = null;
  Q.cam = { opens: 0, retries: 0, lastErr: null, ok: false };
  function showRetry(on) { if (btnCam) btnCam.style.display = on ? '' : 'none'; }
  function camFail(text, e) {
    Q.cam.ok = false; Q.cam.lastErr = e ? (e.name || '') + ': ' + (e.message || e) : text;
    setInfo(text); showRetry(true);
    console.warn(TAG + ' 카메라 실패 — ' + Q.cam.lastErr);
  }
  function releaseAppCam() {        // 앱(촬영 화면)의 앞 카메라를 끔 — 폰은 두 카메라를 동시에 못 여는 경우가 많음
    try {
      if (typeof cameraStream !== 'undefined' && cameraStream) {
        cameraStream.getTracks().forEach(function (t) { try { t.stop(); } catch (e) {} });
        cameraStream = null; try { video.srcObject = null; } catch (e) {}
        return true;
      }
    } catch (e) {}
    return false;
  }
  function playVid() {
    if (!vid) return;
    var p = null; try { p = vid.play(); } catch (e) {}
    if (p && typeof p.catch === 'function') p.catch(function (e) {
      if (!ov || !vid || !vid.paused || (e && e.name === 'AbortError')) return;
      // 자동 재생이 막힘 — 한 번 눌러서 켬
      if (!tapEl) {
        tapEl = el('button', 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:14px 18px;border-radius:14px;border:1px solid #C98A4B;background:rgba(20,16,12,.85);color:#f3eadf;font:600 15px system-ui,sans-serif;', '화면을 눌러 카메라 켜기');
        tapEl.type = 'button';
        tapEl.addEventListener('click', function () { try { vid.play(); } catch (x) {} if (tapEl && tapEl.parentNode) tapEl.parentNode.removeChild(tapEl); tapEl = null; });
        if (vid.parentNode) vid.parentNode.appendChild(tapEl);
      }
    });
  }
  function camReady() {
    if (!vid || !(vid.videoWidth > 0)) return false;
    if (!Q.cam.ok) { Q.cam.ok = true; Q.cam.lastErr = null; showRetry(false); if (!running) setInfo(READY_MSG); }
    return true;
  }
  /* (2026-12-28 lens) 일반 렌즈로 열기 — 사용자: "광각아닌 일반렌즈 설정도 넣어야"
     예전엔 "후면 아무거나"(facingMode)로만 열어서 폰이 초광각을 주면 그대로 찍힘. 12-25 의자 영상: 배율 1배인데 영상으로 계산한 긴 변 화각 ≈103°(일반 렌즈는 보통 65~75°).
     이름으로 고름 — 안드로이드 'camera2 0, facing back' = 번호가 가장 작은 후면이 기본 렌즈 · 아이폰 'Back Camera/후면 카메라'(울트라 와이드·듀얼·트리플·망원은 뒤로).
     브라우저는 화각을 안 알려 주므로 이름이 틀리는 기기도 있음 → [렌즈 바꾸기]로 직접 고르면 그 렌즈를 이 폰에 기억(자동 고르기보다 먼저).
     열린 렌즈는 PC용 정보 파일의 cam.lens(label · pick · back)로 확인. 끄기 SHOT360.mainLens=false · 기억 지우기 SHOT360.lensReset() */
  var LENS_KEY = 'gyeol-360-lens', lensSaved = null, lensTried = false, lensList = [], lensNow = null, lensHow = '', btnLens = null;
  try { lensSaved = JSON.parse(localStorage.getItem(LENS_KEY) || 'null'); } catch (e) {}
  function lensStore(v) { lensSaved = v; try { if (v) localStorage.setItem(LENS_KEY, JSON.stringify(v)); else localStorage.removeItem(LENS_KEY); } catch (e) {} }
  function lensRank(label) {        // 작을수록 일반 렌즈
    var l = String(label || '').toLowerCase(), m = /camera2?\s*(\d+)/.exec(l), n = m ? Math.min(99, +m[1]) : 0;
    if (/depth|macro|infrared|truedepth|접사|심도/.test(l)) return 600 + n;
    if (/ultra|울트라|초광각/.test(l)) return 500 + n;
    if (/tele|망원/.test(l)) return 400 + n;
    if (/dual|triple|듀얼|트리플|wide|와이드|광각/.test(l)) return 200 + n;
    return n;
  }
  function lensBacks(list) {
    return list.filter(function (d) { return d.kind === 'videoinput' && d.deviceId && /back|rear|environment|후면/i.test(d.label || ''); })
      .map(function (d) { return { id: d.deviceId, label: d.label, rank: lensRank(d.label) }; }).sort(function (a, b) { return a.rank - b.rank; });
  }
  function lensAsk(attempt) {       // 이번에 열 조건 — 두 번까지는 고른 렌즈, 그래도 안 되면 예전 순서
    var c = CAM_TRIES[Math.min(attempt, CAM_TRIES.length - 1)];
    if (Q.mainLens === false || !lensSaved || !lensSaved.id || attempt > 1 || !c.video || c.video === true) return c;
    var v = Object.assign({}, c.video); delete v.facingMode; v.deviceId = { exact: lensSaved.id };
    return { video: v, audio: false, _lens: true };
  }
  /* 열린 스트림이 일반 렌즈인지 확인 → 더 맞는 렌즈가 있으면 true(다시 열기). 이름 목록은 권한을 받은 뒤에야 보임 */
  function lensCheck(s) {
    var tr = s.getVideoTracks()[0], st = {}, md = navigator.mediaDevices;
    try { st = tr.getSettings(); } catch (e) {}
    lensNow = st.deviceId || null; lensHow = lensSaved && lensSaved.id === lensNow ? (lensSaved.manual ? '직접 고름' : '자동') : '기기 기본';
    if (Q.mainLens === false || !md.enumerateDevices) return Promise.resolve(false);
    var look = md.enumerateDevices().then(function (l) {
      lensList = lensBacks(l);
      if (!lensNow || lensList.length < 2) return false;
      if (lensSaved && lensSaved.manual && lensSaved.id === lensNow) return false;
      var best = lensList[0];
      if (best.id === lensNow) { if (!lensSaved || lensSaved.id !== best.id) lensStore({ id: best.id, label: best.label }); lensHow = '자동'; return false; }
      if (lensTried) return false;                         // 한 번 바꿔 봤는데 안 되면 받은 렌즈 그대로(되풀이 막기)
      lensTried = true; lensStore({ id: best.id, label: best.label });
      console.log(TAG + ' 렌즈 바꿔 열기 — ' + (tr.label || '?') + ' → ' + best.label + ' (끄기 SHOT360.mainLens=false)');
      return true;
    }, function () { return false; });
    return Promise.race([look, new Promise(function (r) { setTimeout(function () { r(false); }, 1500); })]);
  }
  function lensNext() {
    if (running || liteBusy) { toast('촬영 중에는 렌즈를 바꿀 수 없습니다'); return; }
    if (lensList.length < 2) return;
    var i = lensList.findIndex(function (d) { return d.id === lensNow; }), n = lensList[(i + 1) % lensList.length];
    lensStore({ id: n.id, label: n.label, manual: true }); lensTried = true;
    Q.cam.ok = false; stopCam(); openCam(0);
    toast('렌즈를 바꿨습니다. 화면이 너무 넓게 보이면 한 번 더 누르세요');
  }
  function lensUi() {
    if (Q.cam.lens) { Q.cam.lens.pick = lensHow; Q.cam.lens.back = lensList.map(function (d) { return d.label; }); }
    if (btnLens) btnLens.style.display = lensList.length > 1 ? '' : 'none';
  }
  Q.lensReset = function () { lensStore(null); lensTried = false; return '기억한 렌즈를 지웠습니다 — 360 촬영을 다시 열면 자동으로 고릅니다'; };
  Q._lens = { rank: lensRank, backs: lensBacks };

  function openCam(attempt) {
    if (!ov) return;
    attempt = attempt || 0;
    var my = ++camSeq, md = navigator.mediaDevices;
    if (camWatch) { clearTimeout(camWatch); camWatch = null; }
    showRetry(false);
    if (!md || !md.getUserMedia) {
      var insecure = false; try { insecure = W.isSecureContext === false; } catch (e) {}
      camFail(insecure ? '카메라는 https 주소에서만 열 수 있습니다 — 주소가 https://로 시작하는지 확인해 주세요' : '이 브라우저에서는 카메라를 열 수 없습니다');
      return;
    }
    Q.cam.opens++; if (attempt) Q.cam.retries++;
    setInfo('카메라를 여는 중…');
    var ask = lensAsk(attempt), askLens = !!ask._lens;
    md.getUserMedia({ video: ask.video, audio: false }).then(function (s) {
      var drop = function () { s.getTracks().forEach(function (t) { t.stop(); }); };
      if (!ov || my !== camSeq) { drop(); return; }
      lensCheck(s).then(function (sw) {                                     // (12-28 lens)
        if (!ov || my !== camSeq) { drop(); return; }
        if (sw) { drop(); setTimeout(function () { if (ov && my === camSeq) openCam(0); }, 250); return; }   // 카메라가 놓일 틈을 주고 일반 렌즈로
        useCam(s);
      });
    }, function (e) {
      if (!ov || my !== camSeq) return;
      var n = (e && e.name) || '';
      if (askLens && (n === 'OverconstrainedError' || n === 'ConstraintNotSatisfiedError' || n === 'NotFoundError' || n === 'DevicesNotFoundError')) { lensStore(null); openCam(attempt); return; }   // 기억한 렌즈가 없어짐(브라우저가 번호를 바꿈) → 처음부터
      camError(e, n);
    });
    function useCam(s) {
      stopCam();
      stream = s;
      /* (2026-10-25f) 가장 넓게 — 기기가 1배보다 작은 배율(광각)을 주면 그 최솟값으로. 머리가 잘리는 것보다 작게 찍히는 쪽이 살리기 쉬움(작으면 03b 머리 키우기)
         끄기 SHOT360.widest=false */
      /* (2026-11-16 wide) 기본 끔 — 사용자와 정함: 초광각으로 잡히면 머리가 작게 찍히고(10-26 세트: 720px 사진에 머리 폭 약 135px = 1cm에 7~8px) 가까운 쪽이 크게 찍히는 왜곡이 커서
         사진끼리 윤곽이 안 맞음(앱 카메라는 원근을 안 따짐). 머리 조각(hd)이 생겨 넓게 찍을 이유도 줄었음. 이제 기기 기본 배율(보통 1배 = 기본 렌즈) 그대로. 예전대로 SHOT360.widest=true */
      try { if (Q.widest === true) s.getVideoTracks().forEach(function (tr) { var cp = tr.getCapabilities ? tr.getCapabilities() : null, st = tr.getSettings ? tr.getSettings() : {};
        if (cp && cp.zoom && typeof cp.zoom.min === 'number' && cp.zoom.min < (st.zoom || 1) - 1e-3) { tr.applyConstraints({ advanced: [{ zoom: cp.zoom.min }] }).then(function () { Q.cam.zoom = cp.zoom.min; console.log(TAG + ' 카메라 배율 ' + cp.zoom.min + '배(가장 넓게)'); }, function () {}); }
        else Q.cam.zoom = st.zoom || 1; });
        else s.getVideoTracks().forEach(function (tr) { var st2 = tr.getSettings ? tr.getSettings() : {}; Q.cam.zoom = st2.zoom || 1; }); } catch (e) {}
      try { s.getVideoTracks().forEach(function (t) { t.onended = function () { if (ov && stream === s) camFail('카메라가 끊겼습니다 — [카메라 다시 열기]를 눌러 주세요'); }; }); } catch (e) {}
      try { shutOpen(s); } catch (e) { shut = null; }                        // (12-25 shutter)
      try { lensUi(); console.log(TAG + ' 렌즈 — ' + ((s.getVideoTracks()[0] || {}).label || '이름 없음') + ' · ' + lensHow + ' · 후면 ' + lensList.length + '개'); } catch (e) {}
      try { vid.srcObject = s; } catch (e) { try { vid.src = URL.createObjectURL(s); } catch (x) {} }
      vid.onloadedmetadata = function () { playVid(); camReady(); };
      vid.onplaying = camReady;
      playVid();
      // 스트림은 받았는데 영상이 안 나오는 경우 — 다시 열어 봄
      var waited = 0;
      (function watch() {
        camWatch = null;
        if (!ov || my !== camSeq) return;
        if (camReady()) return;
        waited += 500;
        if (waited < 3000) { camWatch = setTimeout(watch, 500); return; }
        if (attempt < 3) { stopCam(); openCam(attempt + 1); }
        else camFail('카메라 영상이 나오지 않습니다 — 다른 앱이 카메라를 쓰고 있지 않은지 확인하고 [카메라 다시 열기]를 눌러 주세요');
      })();
    }
    function camError(e, n) {
      if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') {
        camFail('카메라 권한이 꺼져 있습니다 — 브라우저 주소창의 카메라 권한을 허용한 뒤 [카메라 다시 열기]를 눌러 주세요', e);
      } else if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError' || n === 'ConstraintNotSatisfiedError') {
        if (attempt < CAM_TRIES.length - 1) openCam(attempt + 1);
        else camFail('쓸 수 있는 카메라를 찾지 못했습니다', e);
      } else if (attempt < 4) {
        // NotReadableError·AbortError 등 — 앞 카메라가 아직 안 놓였거나 다른 곳에서 쓰는 중. 조금 기다렸다 다시.
        releaseAppCam();
        setTimeout(function () { if (ov && my === camSeq) openCam(attempt + 1); }, 350 + 350 * attempt);
      } else camFail('카메라를 열 수 없습니다 — 다른 앱이나 탭이 카메라를 쓰고 있지 않은지 확인하고 [카메라 다시 열기]를 눌러 주세요', e);
    }
  }
  // 덮개가 떠 있는 동안에는 앱의 앞 카메라가 켜지지 않게(켜지는 도중에 360을 누른 경우 포함)
  Q._overlayOpen = function () { return !!ov; };   // initCamera(05) 맨 앞에서 확인
  function close() {
    running = false; if (raf) { cancelAnimationFrame(raf); raf = null; }
    if (rep) { try { URL.revokeObjectURL(rep.url); } catch (e) {} rep = null; } lite = false; liteBlob = null; liteBusy = false; angLog = [];   // (12-23 post)
    if (hdTimer) { clearTimeout(hdTimer); hdTimer = null; } hdJobs = [];
    pcRecDiscard();                                                          // (12-22 pc360c) 끝내기는 pcFinish에서 먼저 멈춤 — 여기 남은 건 취소
    W.removeEventListener('deviceorientation', onOri, true);
    W.removeEventListener('devicemotion', onMot, true);
    camSeq++; if (camWatch) { clearTimeout(camWatch); camWatch = null; }
    if (camGuard) { clearInterval(camGuard); camGuard = null; }
    stopCam(); pickEnd();
    if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
    ov = null; vid = null; guideEl = null; guideKind = ''; btnCam = null; btnLens = null; lensTried = false; tapEl = null; Q.cam.ok = false;
    // 후면 카메라가 놓일 틈을 주고 앱의 앞 카메라를 다시 켬(바로 켜면 실패하는 기기가 있음) — 실패하면 한 번 더
    var back = function (again) {
      try {
        if (ov || typeof initCamera !== 'function' || typeof currentScreen === 'undefined' || currentScreen !== 'capture') return;
        if (typeof cameraStream !== 'undefined' && cameraStream) return;
        Promise.resolve(initCamera()).then(function () {
          try { updateAngleUI(); } catch (e) {}
          try { if (again && !ov && !cameraStream) setTimeout(function () { back(false); }, 900); } catch (e) {}
        });
      } catch (e) {}
    };
    setTimeout(function () { back(true); }, 300);
  }
  Q.open = function () {
    if (ov) return;
    // 앱의 전면 카메라를 끄고 후면 카메라를 엶(폰은 두 카메라를 동시에 못 여는 경우가 많음)
    var hadAppCam = releaseAppCam();
    ov = el('div', 'position:fixed;inset:0;z-index:9998;background:#000;display:flex;flex-direction:column;');
    var stage = el('div', 'position:relative;flex:1;overflow:hidden;');
    vid = el('video', 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover;');
    vid.autoplay = true; vid.muted = true; vid.defaultMuted = true; vid.playsInline = true;
    vid.setAttribute('autoplay', ''); vid.setAttribute('muted', ''); vid.setAttribute('playsinline', ''); vid.setAttribute('webkit-playsinline', '');   // 아이폰은 속성으로 있어야 화면 안에서 재생
    /* (2026-10-25f) 머리 타원 → (2026-10-27) 머리·목 윤곽 — 사용자: "중앙에 타원으로 그려놓은 부분을 사람 머리와 목의 형태로 그려서 맞추기 용이하게"
       타원은 머리 크기만 알려 주고 높이(턱·목이 어디 오는지)와 방향은 못 알려 줘서, 돌면서 머리가 위아래로 떠돌았음(배율·세로 자가 사진마다 달라짐).
       머리(폭 40% · 예전 타원과 같은 크기·자리) + 귀 + 목 + 어깨 시작선. 도는 각도(cur)에 따라 정면·뒤(대칭) ↔ 옆모습(코가 도는 쪽)으로 바뀜.
       바깥 점선 = 여유선(이 밖으로 나가면 잘림). 모양은 guideDraw(cur)가 drawRing마다 고침 · 옆모습 방향이 반대면 [좌우 바꾸기]가 같이 뒤집음 */
    var guide = el('div', 'position:absolute;left:50%;top:38%;width:62%;aspect-ratio:100/160;transform:translate(-50%,-31.25%);pointer-events:none;');
    guide.innerHTML = '<svg viewBox="0 0 100 160" width="100%" height="100%" style="overflow:visible"><g class="g360-outer" transform="translate(50 50) scale(1.3) translate(-50 -50)"></g><g class="g360-main"></g></svg>';
    guideEl = guide.firstChild; guideKind = '';
    var oval = guide, ovalOuter = el('div', 'display:none');
    var ringWrap = el('div', 'position:absolute;right:10px;top:10px;width:104px;height:104px;background:rgba(0,0,0,.45);border-radius:50%;pointer-events:none;');
    ringWrap.innerHTML = '<svg viewBox="0 0 100 100" width="104" height="104"></svg>'; ring = ringWrap.firstChild;
    info = el('div', 'position:absolute;left:10px;right:124px;top:10px;padding:8px 10px;border-radius:10px;background:rgba(0,0,0,.55);color:#f3eadf;font:600 13px/1.4 system-ui,sans-serif;',
      '카메라를 여는 중…');
    var tip = el('div', 'position:absolute;left:10px;right:10px;bottom:10px;padding:6px 10px;border-radius:10px;background:rgba(0,0,0,.45);color:#cfc5b8;font:12px/1.4 system-ui,sans-serif;',
      '한 바퀴에 20초쯤 걸리게 천천히');
    if (overOn()) tip.appendChild(el('div', 'margin-top:2px;', '여기는 한 바퀴가 390도예요. 혹시라도 덜 찍으면 안 되니까요'));   // (2027-01-02) 사용자: 한 바퀴를 완전히 닫아야 해서
    /* (2027-01-02 objline) 물건용 밑선 — 사용자: "아랫단에 줄을 하나 그어서, 물체를 찍을 때 이 라인에 맞춰서" · 위아래 흔들림을 줄임. 끄기 SHOT360.objLine=false */
    var objLine = el('div', 'position:absolute;left:8%;right:8%;top:74%;height:0;border-top:3px solid rgba(255,214,170,.95);filter:drop-shadow(0 0 2px rgba(0,0,0,.7));pointer-events:none;');
    if (Q.objLine === false) objLine.style.display = 'none'; else tip.appendChild(el('div', 'margin-top:2px;color:#ffd6aa;', '물건은 밑면을 선에 맞추고, 화면의 절반 이상 차게 찍는 게 좋아요'));
    stage.appendChild(vid); stage.appendChild(ovalOuter); stage.appendChild(oval); stage.appendChild(objLine); stage.appendChild(ringWrap); stage.appendChild(info); stage.appendChild(tip);
    var bar = el('div', 'display:flex;gap:8px;padding:10px;background:#15110d;flex-wrap:wrap;');
    btnStart = btn('시작', true, function () { if (running) finish(); else start(); });   // (2026-10-25) 시작 ↔ 끝내기
    btnManual = btn('수동 찍기', false, manualShot); btnManual.style.display = 'none';
    btnFlip = btn('좌우 바꾸기', false, function () { userFlip = !userFlip; toast(userFlip ? '좌우를 바꿨어요' : '좌우를 원래대로 했어요'); });
    btnDone = btn('다시 시작', false, start); btnDone.style.display = 'none';   // (2026-10-25) 완료 자리 = 다시 시작(시작 뒤에만 보임)
    btnCam = btn('카메라 다시 열기', true, function () { stopCam(); releaseAppCam(); openCam(0); }); btnCam.style.display = 'none';
    btnLens = btn('렌즈 바꾸기', false, lensNext); btnLens.style.display = 'none';   // (12-28 lens) 후면 렌즈가 둘 이상일 때만 보임
    bar.appendChild(btn('닫기', false, close)); bar.appendChild(btnCam); bar.appendChild(btnStart); bar.appendChild(btnManual); bar.appendChild(btnFlip); bar.appendChild(btnLens); bar.appendChild(btnDone);
    ov.appendChild(stage); ov.appendChild(bar);
    document.body.appendChild(ov);
    T = targets(); got = {}; cur = 0; spin = 0; drawRing();
    Q.cam.ok = false;
    camGuard = setInterval(function () { if (ov && releaseAppCam() && !Q.cam.ok) openCam(0); }, 400);   // 뒤늦게 켜진 앱 카메라를 끔
    setTimeout(function () { openCam(0); }, hadAppCam ? 250 : 0);                                          // 앞 카메라가 놓일 틈
  };

  /* ── 촬영 화면의 버튼 줄 ──────────────────────────────────────────────── */
  var rowEl = null, fileIn = null;
  function small_btn(label, fn) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'btn btn-ghost'; b.textContent = label;
    b.style.cssText = 'flex:1;font-size:12px;padding:9px 6px;white-space:nowrap;';
    b.addEventListener('click', fn); return b;
  }
  function refreshRow() {
    var host = document.querySelector('#screen-capture .capture-actions');
    if (!host || !host.parentNode) return;
    if (!rowEl) {
      rowEl = document.createElement('div');
      rowEl.id = 'shot360Row';
      rowEl.style.cssText = 'display:flex;gap:6px;padding:0 14px 10px;flex-shrink:0;flex-wrap:wrap;';
      host.parentNode.insertBefore(rowEl, host.nextSibling);
      fileIn = document.createElement('input'); fileIn.type = 'file'; fileIn.accept = '.json,application/json'; fileIn.style.display = 'none';
      fileIn.addEventListener('change', function (e) { Q.importFile(e.target.files && e.target.files[0]); e.target.value = ''; });
      host.parentNode.appendChild(fileIn);
    }
    rowEl.textContent = '';
    var b0 = small_btn('🔄 360° 촬영', Q.open); b0.className = 'btn btn-primary'; rowEl.appendChild(b0);
    Q.loadSet().then(function (set) {
      if (!rowEl) return;
      if (set && set.frames) rowEl.appendChild(small_btn('저장된 360 세트 불러오기 (' + set.frames.length + ')', function () { Q.applySet(set); }));
      if ((typeof state !== 'undefined' && state.shots360) || (set && set.frames)) rowEl.appendChild(small_btn('내보내기', function () { Q.exportSet((typeof state !== 'undefined' && state.shots360) || set); }));
      rowEl.appendChild(small_btn('가져오기', function () { fileIn.click(); }));
      if (pcOn()) {
        var addPc = function (pc) {
          if (!rowEl || (!pc && !pcBusy)) return;
          ['pc360Btn'].forEach(function (id) { var o = document.getElementById(id); if (o) o.remove(); });
          var lab = 'PC로 보내기' + (pc && pc.videoMB ? ' (' + pc.videoMB + 'MB)' : '');
          var b = small_btn(lab, function () { Q.sendPc(Q.pcSet || pc); }); b.id = 'pc360Btn'; b.dataset.label = lab; rowEl.appendChild(b);   // (2027-01-02 bundle) 영상·정보 두 버튼 → 하나
          setPcBtn();
        };
        if (Q.pcSet || pcBusy) addPc(Q.pcSet); else Q.loadPc().then(function (pc) { if (pc && pc.samples) addPc(pc); });
      }
      if (Q.perf) {   // (12-23 perf) 진단 패널까지 못 가는 촬영(얼굴 없음 등)에서도 바로 보이게
        var pb = small_btn('성능 기록', function () {
          var txt = Q.perf.summary + '\n' + Q.perf.parts.join('\n');
          try { if (navigator.clipboard) navigator.clipboard.writeText(txt).then(function () { toast('성능 기록을 복사했어요'); }, function () {}); } catch (e) {}
          try { alert(txt); } catch (e) {}
        });
        rowEl.appendChild(pb);
      }
    });
  }
  Q.refreshRow = refreshRow;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refreshRow); else refreshRow();

  console.log(TAG + ' 설치 — 촬영 화면의 [360° 촬영] 버튼. 간격 ' + Q.stepDeg + '° · 세트는 state.shots360 · 내보내기 SHOT360.exportSet()');
  return Q;
})();
initCamera();

function updateAngleUI(){
  ANGLES.forEach((a,i)=>{
    const card=document.getElementById('card-'+a);
    const seg=document.getElementById('seg'+i);
    const thumb=document.getElementById('thumb-'+a);
    const chk=document.getElementById('chk-'+a);
    const isCurrent = i===state.currentCaptureIndex;
    const hasShot = !!state.shots[a];
    card.className='angle-item'+(isCurrent?' current':'');
    // ── 촬영 직후 랜드마크 감지 상태 배지 (2026-07-14 추가) ──
    // 사용자 요청: "처음 촬영할 때 랜드마크가 감지되는지 안내해줄 수 있나?"
    // 배경: 우측 사진이 랜드마크 감지에 실패한 채로 끝까지 진행되면 그 뷰가
    // 필요한 실측(헤어 섹션·목·안면 깊이 등)이 전부 폴백으로 대체되는데,
    // 지금까지는 조정 화면의 진단정보에서야 알 수 있었음 → 촬영 화면에서
    // 바로 ✓/…/⚠로 보여줘서 그 자리에서 재촬영하도록 유도.
    // (수정) 후면도 사용자 지시로 동일하게 검사·표시: "폴백 쓰면 3D이미지
    // 찌그러져" — 후면 ⚠는 "진행 불가"가 아니라 "폴백으로 동작 중" 표시.
    // (2026-11-10) 후면은 얼굴 랜드마크가 원리적으로 안 잡힌다 — 'fail'은 정상이므로
    // ⚠ 대신 ✓(사용자 지시: "뒷모습은 항상 못 찾으니 Back만 안 뜨게"). 'wrongslot'
    // (후면 슬롯에 얼굴)은 진짜 잘못 찍은 것이라 그대로 ⚠.
    const lmStatusRaw = (state.captureLmStatus || {})[a];
    const lmStatus = (a === 'back' && lmStatusRaw === 'fail') ? 'ok' : lmStatusRaw;
    if(!hasShot){ chk.textContent=''; }
    // (2026-11-10b) 후면은 ✓도 안 띄움 — 사용자: "Back의 경우도 아래쪽에 초록색 체크 뜨는데 그거 지워줘".
    // 랜드마크 검사 자체가 후면엔 의미 없음. 진짜 잘못 찍은 'wrongslot'(후면 슬롯에 얼굴)만 ⚠.
    else if(a === 'back' && lmStatusRaw !== 'wrongslot'){ chk.textContent=''; }
    else if(!lmStatus || lmStatus === 'na'){ chk.textContent='✓'; chk.style.color='var(--ok)'; }
    else if(lmStatus === 'checking'){ chk.textContent='…'; chk.style.color='var(--text-muted)'; }
    else if(lmStatus === 'fail'){ chk.textContent='⚠'; chk.style.color='var(--warn)'; }
    // 'wrongslot' = 감지는 됐는데 그 슬롯에 맞지 않는 사진(예: 후면 슬롯에 얼굴)
    else if(lmStatus === 'wrongslot'){ chk.textContent='⚠'; chk.style.color='var(--warn)'; }
    else { chk.textContent='✓'; chk.style.color='var(--ok)'; }
    thumb.innerHTML = hasShot?`<img src="${state.shots[a]}">`:'';
    // dial
    const okColor='#8FA888', activeColor='#C98A4B', lineColor='#3A332B', warnColor='#C2685A';
    seg.style.stroke = hasShot
      ? (lmStatus === 'fail' ? warnColor : okColor)
      : (isCurrent?activeColor:lineColor);
  });
  const doneCount=ANGLES.filter(a=>state.shots[a]).length;
  document.getElementById('dialCenter').textContent=doneCount+'/4';
  const curAngle=ANGLES[state.currentCaptureIndex];
  document.getElementById('captureHint').textContent=HINTS[curAngle];
  document.getElementById('capHintSmall').textContent=ANGLE_LABELS[curAngle]+ ' 촬영';
  document.getElementById('toStyleBtn').disabled=doneCount<1;
  // show/hide preview
  const shot=state.shots[curAngle];
  const sp=document.getElementById('shotPreview');
  if(shot){sp.src=shot;sp.style.display='block';video.style.display='none';}
  else{sp.style.display='none';if(cameraStream)video.style.display='block';}
  // 슬롯이 바뀌면 목표 각도도 바뀌므로 실시간 가이드를 재동기화
  if(typeof syncLiveGuide === 'function') syncLiveGuide();
}
updateAngleUI();

function jumpToAngle(i){ state.currentCaptureIndex=i; updateAngleUI(); }

function captureCurrentAngle(){
  const angle=ANGLES[state.currentCaptureIndex];
  if(state.shots[angle]){ retakeCurrent(); return; }
  // 실시간 가이드가 "아직 범위 밖"이라고 보고 있어도 촬영은 막지 않는다 —
  // 사용자 지시: "안내만, 셔터는 직접". 대신 그 사실을 토스트로 알려서
  // 그 자리에서 재촬영할지 판단할 수 있게 함.
  if(typeof _liveReadyState !== 'undefined' && !_liveReadyState && liveGuideShouldRun()){
    const t = LIVE_YAW_TARGET[angle];
    // 목표 범위는 내부적으로 부호가 있지만(미러 기준), 사용자에겐 절대값으로 보여줌
    const tTxt = t ? (angle==='front' ? `±${t.max}°`
      : `${Math.min(Math.abs(t.min),Math.abs(t.max))}~${Math.max(Math.abs(t.min),Math.abs(t.max))}°`) : '';
    // 각도는 맞는데 랜드마크만 안 잡힌 경우와, 각도 자체가 벗어난 경우를 구분해서 안내
    const stillMissing = (angle!=='back') && !_liveStillLastOk
                         && (performance.now() - _liveStillOkAt >= LIVE_STILL_GRACE);
    showToast(angle==='back'
      ? '⚠ 귀 2개가 다 보이는 상태는 아니에요 — 그대로 저장했어요'
      : stillMissing
        ? '⚠ 얼굴 랜드마크가 안 잡히는 상태예요 — 그대로 저장했지만 3D가 부정확할 수 있어요'
        : `⚠ 목표 각도(${tTxt}) 밖이에요 — 그대로 저장했어요`);
  }
  if(video.style.display!=='none' && video.videoWidth){
    const c=document.createElement('canvas');
    c.width=video.videoWidth; c.height=video.videoHeight;
    const ctx=c.getContext('2d');
    ctx.translate(c.width,0); ctx.scale(-1,1); // mirror
    ctx.drawImage(video,0,0);
    // ── 셔터 지연 보정 ──────────────────────────────────────────────
    // 1) 지금 이 프레임(=저장될 사진)에서 곧바로 감지·포즈 측정을 시도한다.
    //    성공하면 그게 최선 — 포즈도 "저장 사진 실측"이라 폴백이 아니다.
    // 2) 실패하면(초록불을 본 뒤 고개가 움직였거나 반응시간만큼 늦게 눌렀거나),
    //    직전에 감지 확인까지 끝난 검증 프레임으로 대체 저장한다. 사용자가
    //    "초록불을 보고 눌렀다"는 의도와 실제 저장본을 일치시키는 쪽이 맞다.
    let pose = detectPoseOnCanvas(c), poseSrc = 'shutter', usedVerified = false;
    if(!pose && angle !== 'back' && _liveVerifiedCanvas && _liveVerifiedAngle === angle
       && (performance.now() - _liveVerifiedAt) <= VERIFIED_SHOT_MAX_AGE){
      ctx.setTransform(1,0,0,1,0,0);          // 미러는 검증 캔버스에 이미 적용됨
      ctx.drawImage(_liveVerifiedCanvas,0,0); // 프레임 자체를 교체
      pose = _liveVerifiedPose; poseSrc = 'verified'; usedVerified = true;
    }
    /* (2026-07-26 4차) 품질 0.85 → 0.94.
       초록불은 "캔버스"에서 감지해서 켜지는데, 나중에 랜드마크를 다시 재는 건
       JPEG로 압축했다 디코딩한 이미지다. 경계선 각도에서는 이 압축 손실만으로
       감지가 갈린다(사용자: "초록색일 때 찍어도 랜드마크 감지 안 된 경우 많았어").
       또 실패 시 무손실에 가깝게 다시 인코딩해 재시도할 수 있도록 캔버스를 보관한다. */
    /* (2026-08-23 6차) 여기가 사진이 앱으로 들어오는 <b>첫 입구</b>다.
       카메라는 ideal 1920×2560을 요구하므로 잡히는 대로 들어오는데, 그 크기가
       그대로 hairC·baseC가 되어 보관 89~133MB를 만들었다. 저장 <b>전에</b> 건다 —
       뒤에서 걸면 이미 원본 크기 캔버스가 한 바퀴 돈 뒤다.
       ※ detectPoseOnCanvas는 <b>줄이기 전</b> 캔버스로 이미 끝났다. 포즈 측정은
         해상도가 높을수록 좋고 결과는 각도 몇 개뿐이라 그 순서가 맞다. */
    const shotC = capShotCanvas(c);
    state.shots[angle]=shotC.toDataURL('image/jpeg',0.94);
    if(shotC !== c){                                  // 원본 크기 캔버스는 반납 — (2026-10-25) 그 전에 원본 해상도를 파일로 남김(머리가 작게 찍혔으면 분석 때 머리 둘레로 잘라 키우는 재료 · 03b SUBJECT_ZOOM)
      const keep = c, loUrl = state.shots[angle];
      try{ keep.toBlob(b=>{ try{ if(b && typeof rememberShotHi === 'function') rememberShotHi(angle, URL.createObjectURL(b), loUrl); }catch(e){} keep.width = 0; keep.height = 0; }, 'image/jpeg', 0.92); }
      catch(e){ keep.width = 0; keep.height = 0; }
    }
    _lastShotCanvas = { angle, canvas:shotC };
    // ── 촬영 시점 포즈 저장 ──
    // 저장 사진에서 나중에 랜드마크가 안 잡혀도 이 각도는 버리지 않는다
    // (getViewYawDeg의 'live' 등급). 우선순위: 저장본 실측 > 검증 프레임 실측 >
    // 라이브 프레임 실측. 셋 다 없으면 null(슬롯 기본 각도로 폴백).
    if(!state.capturePose) state.capturePose = {};
    state.capturePose[angle] = pose
      ? { yawDeg:pose.yawDeg, pitchDeg:pose.pitchDeg, rollDeg:pose.rollDeg, src:poseSrc }
      : ((_liveLastPose && _liveLastPose.angle === angle &&
          (performance.now() - _liveLastPose.ts) <= CAPTURE_POSE_MAX_AGE)
          ? { yawDeg:_liveLastPose.yawDeg, pitchDeg:_liveLastPose.pitchDeg,
              rollDeg:_liveLastPose.rollDeg, src:'live' }
          : null);   // 오래됐거나 다른 슬롯 값이면 안 씀(엉뚱한 각도 오염 방지)
    if(usedVerified){
      const lagMs = Math.round(performance.now() - _liveVerifiedAt);
      console.log(`[${angle}] 셔터 시점 프레임 감지 실패 → ${lagMs}ms 전 검증 프레임으로 저장`);
      showToast(`셔터가 ${(lagMs/1000).toFixed(1)}초 늦어 인식이 끊겼어요 — 초록불이던 순간의 프레임으로 저장했어요`);
    }
    // auto advance
    if(state.currentCaptureIndex<3) state.currentCaptureIndex++;
    updateAngleUI();
    checkCaptureLandmarks(angle); // 촬영 직후 랜드마크 감지 안내 (비동기, 흐름 안 막음)
  } else { showToast('카메라가 준비되지 않았어요.'); }
}

function retakeCurrent(){
  const angle=ANGLES[state.currentCaptureIndex];
  state.shots[angle]=null; state.hairCanvases[angle]=null; state.hairMasks[angle]=null; state.baseCanvases[angle]=null; state.baseFillCanvases[angle]=null;
  if(state.strandPaths) state.strandPaths[angle]=null; // 캡처된 가닥 경로도 함께 무효화
  // 이 뷰에서 뜬 이마 표본이 보관 중이면 버린다(다른 뷰가 재사용 중일 수 있음).
  // 사진이 바뀌면 표본도 다시 떠야 한다.
  if(_skinGraft && _skinGraft.src === angle) resetSkinGraft();
  delete _graftLogged[angle];
  delete _plateLogged[angle];
  _silhouetteAnchorCache = {}; // 실루엣 앵커는 정면 비율도 참조하므로 어느 각도든 재촬영 시 전체 리셋
  _resultScene = null; _personScaleRef = null; // 결과 화면의 두상 자·장면 재료도 사진이 바뀌면 무효
  // 랜드마크/감지상태도 함께 초기화 — 촬영 직후 감지가 생기면서, 지우지 않으면
  // "이전 사진의 랜드마크"가 남아 있다가 새 사진 감지 실패 시 그대로(엉뚱한
  // 좌표로) 재사용될 수 있음 (detectFaceLandmarks는 실패 시 기존 값을 안 지움).
  if(state.landmarks) state.landmarks[angle]=null;
  if(state.captureLmStatus) state.captureLmStatus[angle]=null;
  if(state.capturePose) state.capturePose[angle]=null; // 라이브 포즈 폴백도 사진과 함께 무효화
  if(state.poseEars) state.poseEars[angle]=null;       // 포즈 귀 앵커도 무효화
  if(_lastShotCanvas && _lastShotCanvas.angle===angle) _lastShotCanvas=null; // 보관 캔버스도 무효화
  stylePrepDone=false;   // 사진이 바뀌었다 — 이 각도의 세그멘테이션을 다시 돌려야 한다
  updateAngleUI();
}

function handleFileUpload(e){
  const file=e.target.files[0]; if(!file) return;
  const reader=new FileReader();
  reader.onload=async ev=>{
    const angle=ANGLES[state.currentCaptureIndex]; // 인덱스 증가 전에 확정
    /* (2026-08-23 6차) 업로드는 크기 제한이 아예 없었다 — 요즘 폰 사진이면
       4000×3000도 들어온다. 촬영과 <b>같은 상한</b>을 건다. */
    state.shots[angle]=await capShotDataURL(ev.target.result);
    try{ if(typeof rememberShotHi === 'function') rememberShotHi(angle, ev.target.result, state.shots[angle]); }catch(e){}   // (2026-10-25) 원본 해상도(SUBJECT_ZOOM 재료)
    // 업로드 사진은 라이브 측정과 무관 — 이전 촬영의 라이브 포즈가 남아있으면 지운다
    if(state.capturePose) state.capturePose[angle]=null;
    if(state.currentCaptureIndex<3) state.currentCaptureIndex++;
    updateAngleUI();
    checkCaptureLandmarks(angle); // 업로드 직후에도 동일하게 랜드마크 감지 안내
  };
  reader.readAsDataURL(file);
  e.target.value='';
}

// ── 촬영/업로드 직후 랜드마크 감지 안내 (2026-07-14 추가) ──
// 사용자 요청: "처음 촬영할 때 랜드마크가 감지되는지 안내해줄 수 있나?"
// 촬영 직후 그 사진 한 장에 대해서만 detectFaceLandmarks를 바로 실행해서
// 결과를 토스트 + 앵글 카드 배지(✓/…/⚠)로 안내한다. 어차피 조정 단계
// 진입 시 파이프라인이 모든 각도의 랜드마크를 다시 감지하므로(성공 시
// state.landmarks에 같은 결과가 다시 저장됨) 여기서 미리 감지해도 중복
// 부작용은 없음 — 목적은 오직 "그 자리에서 재촬영 유도".
// (수정 2026-07-14 계속) 처음엔 후면(back)을 "얼굴이 안 보이는 게 정상"
// 이라 검사에서 뺐는데, 실기기 확인 후 사용자 지시로 후면도 동일하게
// 검사하도록 변경: "후면도 그냥 랜드마크 감지 넣어줘. 폴백 쓰면 3D이미지
// 찌그러져" — 맞는 지적. 랜드마크가 없는 뷰는 getEstimatedLandmarks()의
// 고정 추정치로 폴백되는데, 그 뷰의 makeFaceProjector 좌표 변환·포즈
// 회전이 전부 그 추정치 기준이 되어 실측 뷰들과 어긋남(3D 왜곡의 원인 중
// 하나). 후면도 뒤통수를 살짝 돌려 귀·턱 라인이 걸리면 감지되는 경우가
// 있으므로, 검사해서 알려주고 사용자가 각도를 조절할 수 있게 함.
async function checkCaptureLandmarks(angle){
  if(!state.captureLmStatus) state.captureLmStatus = {};
  const shotAtStart = state.shots[angle];
  if(!shotAtStart) return;
  // 이전 사진의 랜드마크가 남아있으면 먼저 비움 — 새 사진 감지가 실패해도
  // 옛 좌표가 절대 재사용되지 않도록(위 retakeCurrent 주석과 같은 이유).
  if(state.landmarks) state.landmarks[angle]=null;
  state.captureLmStatus[angle]='checking';
  updateAngleUI();
  // FaceLandmarker가 아직 로딩 중이면 최대 5초까지 기다림(앱 시작 직후
  // 바로 촬영하는 경우) — 그래도 준비가 안 되면 검사 불가로 보고 기존과
  // 동일하게 ✓ 표시(경고 없음), 조정 단계의 기존 감지 흐름에 맡김.
  let waited = 0;
  while(!faceLandmarkerReady && waited < 5000){
    await new Promise(r=>setTimeout(r,250)); waited += 250;
  }
  if(state.shots[angle] !== shotAtStart) return; // 그새 재촬영/삭제됨 — 이 검사 결과는 무효
  if(!faceLandmarkerReady){
    state.captureLmStatus[angle]=null; updateAngleUI(); return;
  }
  let info = await detectFaceLandmarks(angle);
  if(state.shots[angle] !== shotAtStart) return; // 감지 도중 재촬영된 경우도 무효
  /* ── 압축 손실 자가 복구 (2026-07-26 4차) ──────────────────────────
     초록불(캔버스 감지 성공)로 찍었는데 저장 JPEG에서 감지가 실패하면, 원인은
     대개 압축 손실이다. 셔터 시점 캔버스를 아직 들고 있으면 거의 무손실로 다시
     인코딩해 한 번만 재시도한다. 성공하면 그 이미지로 교체 — 이후 파이프라인
     전체가 감지되는 사진을 쓰게 된다. */
  if(!info && _lastShotCanvas && _lastShotCanvas.angle === angle && _lastShotCanvas.canvas){
    try{
      const hq = _lastShotCanvas.canvas.toDataURL('image/jpeg', 0.99);
      if(hq && hq !== state.shots[angle]){
        state.shots[angle] = hq;
        const retry = await detectFaceLandmarks(angle);
        if(state.shots[angle] !== hq) return;      // 그새 재촬영됨
        if(retry){
          info = retry;
          console.log(`[${angle}] 저장 JPEG 감지 실패 → 고품질 재인코딩(0.99)으로 성공 — 압축 손실이 원인이었음`);
        } else {
          state.shots[angle] = shotAtStart;        // 소득 없으면 원래 이미지로 되돌림
        }
      }
    }catch(e){ console.warn('고품질 재인코딩 실패:', e); }
  }
  // [진단] 셔터 시점 캔버스 감지 vs 저장 이미지 감지 — 초록불과 실제 결과의 간극 추적
  {
    const cap = state.capturePose && state.capturePose[angle];
    const canvasOk = cap ? (cap.src === 'shutter' ? '성공' : cap.src === 'verified' ? '검증프레임으로 대체' : '라이브값만') : '실패';
    console.log(`[${angle}] 셔터 캔버스 감지=${canvasOk} / 저장 이미지 감지=${info ? '성공' : '실패'}`
      + (info && typeof info.poseYawDeg === 'number' ? ` (yaw ${info.poseYawDeg.toFixed(0)}°)` : ''));
  }
  if(info){
    const yawDeg = (typeof info.poseYawDeg === 'number') ? info.poseYawDeg : null;
    const yawTxt = (yawDeg !== null) ? ` (yaw ${yawDeg.toFixed(0)}°)` : '';
    // ── 슬롯-사진 불일치 검사 (2026-07-26 추가) ──
    // 실기기 로그에서 back 뷰가 우측과 같은 -28°로 잡힌 적이 있다. 후면 슬롯에
    // 정면·측면 얼굴이 찍힌 것으로, 4장 중 2장이 사실상 같은 각도가 되어
    // 후면 정보가 통째로 비고 두상 복원이 무너진다(실제로 3D가 뭉개짐).
    // 각도가 명백히 슬롯과 어긋나면 ✓ 대신 ⚠로 알려준다.
    let mismatch = null;
    if(angle === 'back' && yawDeg !== null && Math.abs(yawDeg) < 70){
      mismatch = `후면 슬롯인데 얼굴이 ${Math.abs(yawDeg).toFixed(0)}°로 잡혔어요 — 뒷머리 사진이 맞나요?`;
    } else if((angle === 'left' || angle === 'right') && yawDeg !== null){
      const tt = LIVE_YAW_TARGET[angle];
      if((yawDeg >= 0) !== (tt.max > 0) && Math.abs(yawDeg) > 10)
        mismatch = `${ANGLE_LABELS[angle]} 슬롯인데 반대쪽 옆얼굴이에요(yaw ${yawDeg.toFixed(0)}°)`;
      else if(Math.abs(yawDeg) < 20)
        mismatch = `${ANGLE_LABELS[angle]} 슬롯인데 거의 정면이에요(yaw ${yawDeg.toFixed(0)}°) — 옆머리 정보가 부족해요`;
    }
    /* ── 정수리 잘림은 <b>저장본</b>에서 본다 (2026-08-18) ─────────────────────
       frameCutCheck는 여태 라이브 가이드에서만 돌았다. 업로드 사진은 그 경로를
       안 지나므로 잘린 사진이 그대로 들어갔고, 잘리면 정수리·후두부 상단의
       실측 근거가 통째로 없어진다(그 구간이 "숱 없음"으로 나온다).
       미리보기(#shotPreview)는 담기로 바뀌었지만 그건 <b>보여주는</b> 문제고,
       이건 <b>실제 저장본</b>을 재는 것이라 둘 다 필요하다. */
    const framed = (info.rawLandmarks && info.rawLandmarks.length >= 468)
                 ? frameCutCheck(info.rawLandmarks) : { cut:false };
    if(framed.cut){
      console.log(`[${angle}] 프레임 잘림: 머리 ${framed.where} — 저장본 기준(미리보기 아님).`
        + ' 정수리가 잘리면 그 구간은 실측 근거가 없어 "숱 없음"으로 나옵니다.');
    }
    if(framed.cut){
      state.captureLmStatus[angle]='wrongslot';
      showToast(framed.where==='위'
        ? `⚠ ${ANGLE_LABELS[angle]} 머리 위가 사진 밖이에요 — 정수리·뒷머리 윗부분이 "숱 없음"으로 나옵니다. 머리 위 여백이 남게 다시 찍어주세요`
        : `⚠ ${ANGLE_LABELS[angle]} 머리 ${framed.where}이 사진 밖이에요 — 두상 폭 실측이 어긋납니다`);
    } else if(mismatch){
      state.captureLmStatus[angle]='wrongslot';
      showToast('⚠ ' + mismatch + ' 다시 촬영을 권해요');
    } else {
      state.captureLmStatus[angle]='ok';
      if(angle !== 'back') showToast(`${ANGLE_LABELS[angle]} 얼굴 랜드마크 감지 ✓${yawTxt}`);   // (2026-11-10b) 후면은 표시 안 함
    }
  } else {
    state.captureLmStatus[angle]='fail';
    // (2026-07-26) 감지가 실패해도 셔터 직전 라이브 실측 각도가 남아 있으면
    // 그 값이 그대로 쓰인다는 걸 알려준다 — "실패=각도 버림"이 아님.
    // 후면은 얼굴이 원리적으로 안 잡힌다 — PoseLandmarker로 귀 앵커를 대신 확보해서
    // 네 장이 같은 기준점(귀)을 공유하게 한다. 성공하면 신뢰도도 0.25 → 0.5로 올라간다.
    if(angle === 'back'){
      const ears = await detectBackEarsByPose(angle);
      if(state.shots[angle] !== shotAtStart) return;
      if(!state.poseEars) state.poseEars = {};
      state.poseEars[angle] = ears;
      _silhouetteAnchorCache = {};   // 앵커 재계산 필요
      console.log(ears ? `[${angle}] 포즈 귀 앵커 확보 — 간격 ${(ears.span*100).toFixed(1)}% (얼굴 대신 이 기준점 사용)`
                       : `[${angle}] 포즈 귀 앵커도 실패 — 실루엣 최대폭 추정으로 폴백`);
    }
    const cap = getCapturePose(angle);
    if(cap && angle !== 'back'){
      // 각도는 살렸지만 랜드마크(귀·눈·턱 좌표)가 없으면 그 뷰의 2D→3D 매핑이
      // 추정치로 떨어져 3D가 망가진다 — 각도 보존과 별개로 재촬영을 권한다.
      showToast(`⚠ ${ANGLE_LABELS[angle]} 랜드마크 감지 실패 — 각도(yaw ${cap.yawDeg.toFixed(0)}°)는 살렸지만 3D 정확도가 떨어져요. 조금 덜 돌린 각도로 다시 찍는 걸 권해요`);
    } else
    // 후면은 원래 얼굴이 안 잡히는 경우가 많아 안내 문구를 다르게 —
    // "실패했으니 무조건 다시"가 아니라 "가능하면 귀·턱 라인이 걸리게".
    // (2026-11-10b) 후면은 원래 얼굴이 안 잡힘 — 경고 토스트 안 띄움(사용자 지시)
    if(angle !== 'back') showToast(`⚠ ${ANGLE_LABELS[angle]} 랜드마크 감지 실패 — 눈·코 라인이 살짝 보이는 각도로 다시 촬영하면 3D 정확도가 올라가요`);
  }
  // (2026-11-09) 옆 사진 얼굴이 없으면 그 사진에서 포즈로 각도를 잼(01 SIDE_POSE_YAW — 거울 대신)
  try{ if(typeof SIDE_POSE_YAW !== 'undefined' && state.shots[angle] === shotAtStart) await SIDE_POSE_YAW.afterFace(angle); }catch(e){}
  updateAngleUI();
}

/* ════════════════════════════════════════
   실시간 촬영 각도 가이드 (2026-07-26 추가)
   ────────────────────────────────────────
   사용자 요청: "처음 사진 4장 찍을 때, 찍기 전에 실시간 감지로 각도를 확인해서
   40~55 범위 안에 들어올 때 초록색 라인과 함께 '지금 찍으세요' 안내를 줘서
   찍게 만들어줘." + "좌/우 측면만 40~55를 쓰고, 후면은 귀 2개가 다 보이면"
   + "각도 감지 엔진을 따로 추가하는 게 아니라, 사진 찍고 나면 검증하는 그
   MediaPipe를 처음 시작할 때 로드해서 쓰면 될 것 같은데".

   ── 설계 ──
   · 엔진을 새로 만들지 않는다. 앱 시작 시 initFaceLandmarker()가 이미 로드해둔
     그 faceLandmarker 인스턴스를 그대로 재사용하고, 입력만 <img> 대신 <video>
     엘리먼트를 넘긴다. MediaPipe의 detect()는 ImageSource(HTMLVideoElement 포함)를
     받으므로 runningMode:'IMAGE' 그대로 라이브 프레임 판정이 가능하다.
     → 추가 모델 다운로드 0개. 촬영 후 검증과 완전히 같은 포즈 계산(PnP)을 쓰므로
       "가이드는 초록이었는데 찍고 나니 실패" 같은 불일치가 원리적으로 없다.
   · 단, 후면(back)은 얼굴이 안 보여 FaceLandmarker로 귀를 잡을 수 없다. 사용자가
     요청한 "귀 2개" 판정을 위해 PoseLandmarker를 쓰는데, 같은 @mediapipe/tasks-vision
     모듈(이미 import됨)에서 만들되 사용자가 실제로 후면 슬롯에 도착했을 때만
     지연 로드한다 — 앞 3장 찍는 동안은 추가 네트워크 비용이 전혀 없다.

   ── 미러(거울) 부호 주의 ──
   captureCurrentAngle()은 캔버스에 scale(-1,1)로 좌우를 뒤집어 저장한다(셀피 미러).
   따라서 "저장된 사진의 yaw" = -(라이브 영상의 yaw). 판정은 저장 사진 기준으로
   통일하고 라이브 값에 LIVE_MIRROR_SIGN을 곱해서 맞춘다.

   ── (2026-07-26 수정) 좌/우 목표 각도가 뒤바뀌어 있던 버그 ──
   증상: "좌측면을 맞춰주세요" 안내에 맞춰 왼쪽 옆머리를 보여주면 가이드가
        "반대 방향이에요"라고 함 = 안내가 좌우 반대.
   원인: 이 파일의 yaw 부호 규약은 "양수 = 사진 속에서 얼굴이 오른쪽을 봄"이다
        (detectFaceLandmarks의 yaw = (nose.x - earCX)/…, sectionBandsFor의
        faceDir 주석 "+1=오른쪽"). 저장 사진은 미러라, 왼쪽 옆머리를 보여주려고
        고개를 오른쪽으로 돌리면 저장 사진의 yaw는 "양수"가 된다.
        실기기 로그가 이걸 그대로 증명함 — 헤더 기록의 실측값
        "정면0.2 / 좌31 / 우-25", "이 뷰들의 실측 yaw도 21°/-31°"
        → 좌측 뷰 = 양수, 우측 뷰 = 음수.
        그런데 LIVE_YAW_TARGET은 left를 음수(-55~-40), right를 양수로 잡고
        있어서 정확히 반대로 요구하고 있었다. (ASSUMED_YAW_DEG의 left:-90/
        right:90도 같은 착오라 아래에서 함께 바로잡음.)
   수정: left = +40~+55, right = -55~-40 으로 교환. 부호 규약 자체(그리고
        LIVE_MIRROR_SIGN = -1)는 실측과 맞으므로 건드리지 않는다.
        ⚠ 여기서 LIVE_MIRROR_SIGN을 뒤집어 "고치면" 정면 안내(왼쪽/오른쪽
        돌려주세요)까지 같이 뒤집혀 버린다 — 정면 안내는 원래 맞았음.
════════════════════════════════════════ */

/* ── (2026-07-26 2차 수정) 각도만으로 잡던 합격 조건에 "랜드마크 감지"를 추가 ──
   사용자 실기기 보고: "46도인데도 랜드마크가 안 잡혔어. 랜드마크 감지 안 되니까
   3D 이미지가 망가져."
   원인: 합격 판정이 오직 yaw 범위(40~55°)였다. 그런데 MediaPipe가 얼굴을 잡을 수
   있느냐는 각도 하나로 정해지지 않는다 — 조명·안경·얼굴 크기·고개 pitch에 따라
   같은 46°에서도 잡히거나 안 잡힌다. 즉 "40~55°"는 감지 가능성의 대리 지표였을
   뿐이고, 대리 지표만 보고 초록불을 켜니 감지 실패 사진이 통과됐다.
   수정 2가지:
   1) 각도 범위는 하한 위주로 완화(35~65°) — 정확한 상한을 각도로 정하는 건
      애초에 불가능하고, 아래 2)가 실질 상한 역할을 한다.
   2) 진짜 조건을 직접 검사한다: "지금 이 프레임을 그대로 저장했을 때 그 사진에서
      랜드마크가 잡히는가". 라이브 판정을 <video>로만 하지 않고, 촬영과 완전히
      동일한 경로(미러 캔버스)로 한 장 떠서 거기서도 감지되는지 확인한 뒤에만
      초록불을 켠다(liveStillLandmarkOk). 원리적으로 "가이드는 초록이었는데
      찍고 나니 감지 실패"가 나올 수 없게 됨.                                    */
// 저장 사진 기준 목표 각도(도). 측면 하한 35°(그 이상은 랜드마크 감지 여부로 판정).
// turn = 그 각도를 만들려면 사용자가 고개를 실제로 어느 쪽으로 돌려야 하는지.
//        (미러 저장이라 "보여줄 옆머리 쪽"과 "돌리는 방향"이 서로 반대다:
//         왼쪽 옆머리를 카메라에 보이려면 고개는 오른쪽으로 돌려야 함)
const LIVE_YAW_TARGET = {
  front: { min:-12, max: 12, label:'정면', turn:null },
  // (2026-07-26 3차) 하한 35 → 40. 실기기 경험("각도를 많이 돌리고 나서 잘 나왔다")과
  // 깊이 복원의 조건수 계산이 같은 숫자를 가리킨다 — d²=(E²−W²cos²θ)/sin²θ 는 40°
  // 아래에서 오차 증폭이 2배를 넘어 z를 못 믿게 된다(15°:±0.18, 25°:±0.07, 40°:±0.035).
  // (2026-09-19 배포본 반영) 40~65° → 35~60°. 초록불까지 너무 많이 돌려야 해서
  // 범위를 5° 앞당겼다. (위 3차 메모의 조건수 이유로 35 아래로는 내리지 말 것)
  left:  { min: 35, max: 60, label:'좌측', turn:'오른쪽' }, // 왼쪽 옆머리 = 고개는 오른쪽으로
  right: { min:-60, max:-35, label:'우측', turn:'왼쪽'  }, // 오른쪽 옆머리 = 고개는 왼쪽으로
};
const LIVE_MIRROR_SIGN = -1;      // 라이브 yaw → 저장 사진 yaw 변환 계수(미러 촬영이라 -1)
const LIVE_DETECT_INTERVAL = 120; // ms. 프레임마다 돌리면 과함 — 약 8fps면 안내용으로 충분
// (2026-07-26 3차) 유예를 줄였다 — 유예가 길수록 "초록불이 켜진 상태"가 과거의
// 상태라는 뜻이고, 그 차이가 곧 사용자가 체감한 셔터 지연이다. 아래 검증 프레임
// 보관(_liveVerifiedCanvas)이 있어 유예를 짧게 잡아도 초록이 심하게 깜빡이지 않는다.
const LIVE_LOST_GRACE = 450;      // ms. 한두 프레임 놓쳐도 바로 빨간불로 안 떨어지게
const LIVE_STILL_INTERVAL = 250;  // ms. "저장본 감지" 확인 주기(매 틱마다 두 번 돌리면 과함)
const LIVE_STILL_GRACE = 600;     // ms. 저장본 감지도 한두 번 놓친 걸로 초록이 깜빡이지 않게
// 고개 숙임/듦 경고 임계(도). 이 이상이면 칩에 표시하고, 감지 실패 시 원인으로 안내.
// 판정 자체엔 안 넣는다 — 숙여도 랜드마크만 잡히면 촬영은 유효하다.
const LIVE_PITCH_WARN = 18;

/* ── 후면 음성 안내 + 자동 촬영 (2026-07-26, 임시 기능) ────────────────────
   사용자 상황: 뒤를 돌아본 채로 찍으므로 화면을 볼 수 없다 — 초록불도 초록 띠도
   후면에선 무용지물이다. 그래서 후면 슬롯에서만 (1) 안내를 소리로 읽어주고
   (2) 조건이 유지되면 카운트다운 후 자동으로 찍는다.
   ※ 임시: BACK_AUTO_SHOOT=false로 두면 기존처럼 직접 셔터를 누르는 동작으로 복귀. */
const BACK_AUTO_SHOOT   = true;
/* 후면 음성 안내 (2026-08-11 사용자 지시로 꺼짐) — "후면 촬영할 때 음성안내
   나오는데 그거 삭제해줘". 자동 촬영은 그대로 두고 <b>소리만</b> 끈다.
   speak()를 한 곳에서 막으므로 카운트다운·안내가 전부 조용해진다.
   되살리려면 BACK_VOICE = true. */
const BACK_VOICE        = false;
const BACK_HOLD_MS      = 700;   // 조건이 이만큼 유지되면 카운트다운 시작
const BACK_COUNT_STEP   = 800;   // 카운트다운 간격(삼·이·일)
const SPEAK_MIN_GAP     = 2200;  // 같은 안내를 반복해서 읽지 않게(ms)
var _speakLast = { text:'', at:0 };
var _backCountStart = null, _backSpoken = -1;

// 음성 안내 — 같은 문장은 SPEAK_MIN_GAP 안에 다시 읽지 않는다.
function speak(text, force){
  if(!BACK_VOICE) return;                 // 사용자 지시로 음성 안내 끔(위 BACK_VOICE)
  try{
    if(!('speechSynthesis' in window) || !text) return;
    const now = performance.now();
    if(!force && text === _speakLast.text && now - _speakLast.at < SPEAK_MIN_GAP) return;
    _speakLast = { text, at:now };
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ko-KR'; u.rate = 1.05;
    window.speechSynthesis.speak(u);
  }catch(e){}
}
function stopSpeak(){ try{ window.speechSynthesis && window.speechSynthesis.cancel(); }catch(e){} }

/* ── 정수리 잘림 감지 ────────────────────────────────────────────────
   앉아서 가까이 찍으면 머리 위가 프레임 밖으로 나간다. 그러면 후면 복원의
   기준점(정수리)이 통째로 사라지고, 두상 세로 반경도 무너진다.
   얼굴 랜드마크에는 정수리가 없으므로 얼굴 높이로 추정한다 —
   이마(랜드마크 최상단)에서 얼굴 높이의 CROWN_ABOVE_FACE 만큼 위. */
/* (2026-09-19 배포본 반영) 0.55 → 0.30, 여유 0.012 → 0.004.
   0.55는 정수리를 너무 높게 잡아서 머리가 화면에 다 들어와도 "정수리 잘림"으로
   막히는 일이 잦았다. 추정을 낮추고 가장자리 여유도 줄였다. */
const CROWN_ABOVE_FACE = 0.3;    // 얼굴 높이 대비 이마→정수리 비율(보수적으로 낮춤)
const EDGE_MARGIN      = 0.004;  // 프레임 가장자리 여유(정규 좌표)
/* (2026-09-19) 정면/좌/우에서 "위" 잘림은 이제 촬영을 막지 않고 칩에 경고만 띄운다.
   liveAngleCheck가 매 프레임 갱신하고, 같은 함수 아래쪽 칩 문구에서 읽는다. */
var _crownWarn = false;
// 랜드마크 배열 → {cut:true/false, where:'위'|'왼쪽'|'오른쪽'}
function frameCutCheck(pts, crownFactor){
  let minY=1, maxY=0, minX=1, maxX=0;
  for(const p of pts){
    if(p.y<minY) minY=p.y; if(p.y>maxY) maxY=p.y;
    if(p.x<minX) minX=p.x; if(p.x>maxX) maxX=p.x;
  }
  const h = Math.max(1e-6, maxY-minY);
  const crownY = minY - h*(crownFactor==null?CROWN_ABOVE_FACE:crownFactor);
  if(crownY < EDGE_MARGIN) return { cut:true, where:'위' };
  if(minX < EDGE_MARGIN)   return { cut:true, where:'왼쪽' };
  if(maxX > 1-EDGE_MARGIN) return { cut:true, where:'오른쪽' };
  return { cut:false };
}
/* ── 후면 판정 기준 (2026-07-26 재작성) ────────────────────────────────
   예전엔 "양쪽 귀가 다 보이는가"(visibility ≥ 0.5)로 판정했는데, 뒤돌아 서면
   두 귀가 모두 머리에 가려져 visibility가 둘 다 낮게 나온다. 그러면
   `visL < visR ? '왼쪽' : '오른쪽'` 이 늘 같은 쪽만 골라서, 사용자가 아무리
   돌려도 "오른쪽 귀가 가려졌어요"만 반복됐다(실기기 보고 — 결국 수동 촬영).
   게다가 후면 복원(computeSilhouetteAnchors)이 실제로 쓰는 건 귀가 아니라
   "정수리 + 어깨 직전 최대폭"이다. 즉 귀 가시성은 필요한 조건이 아니었다.
   → 뒤에서도 안정적으로 잡히는 신호로 교체:
       ① 얼굴(코·눈)이 안 보일 것        = 정말 뒤를 보고 있다
       ② 어깨가 둘 다 잡히고 수평일 것   = 상체가 화면에 있고 기울지 않았다
       ③ 머리가 어깨 중앙 위에 있을 것   = 고개를 돌려 뒤돌아보고 있지 않다
       ④ 정수리가 안 잘릴 것             = 복원 기준점이 살아 있다
   좌/우 방향 안내는 쓰지 않는다 — 뒤돌아선 사람에게 "왼쪽"은 중의적이라
   음성으로 들으면 오히려 헷갈린다. */
const BACK_FACE_MAX_VIS = 0.90;   // 코·눈이 이보다 잘 보이면 카메라를 보고 있는 것
const BACK_SHOULDER_MIN_VIS = 0.5;// 어깨 최소 신뢰도
const BACK_SHOULDER_MIN_W = 0.10; // 어깨 너비(정규 x) 하한 — 옆으로 서면 좁아진다
const BACK_CENTER_TOL = 0.16;     // 머리 중심이 어깨 중심에서 벗어난 허용치(어깨폭 대비)
const BACK_TILT_TOL = 0.22;       // 어깨 기울기 허용치(어깨폭 대비 y차)
const BACK_EAR_MIN_SPAN = 0.045;  // 정규화 x 기준 두 귀 최소 간격(완전 옆모습이면 붙어버림)

// ⚠ 아래 상태 변수들은 반드시 var — let/const가 아님.
// updateAngleUI()가 정의 직후 로드 시점에 한 번 호출되는데(파일 위쪽), 그 안에서
// syncLiveGuide() → stopLiveGuide()가 이 변수들을 건드린다. 이 블록은 그보다
// 아래에 있으므로 let이면 TDZ("Cannot access '_liveRAF' before initialization")로
// 앱 초기화가 통째로 죽는다(실제로 겪음). var는 호이스팅되어 undefined로 안전.
var _liveRAF = null;
var _liveLastDetect = 0;
var _liveReadyState = false;
var _liveLastGood = 0;      // 마지막으로 "범위 안"이었던 시각
var _liveLastMsg = '';
var __lmDetectBusy = false; // faceLandmarker 재진입 방지(촬영 직후 검증과 공유하는 인스턴스라)
// 마지막으로 성공한 라이브 포즈 측정(저장 사진 기준으로 미러 보정 완료).
// {yawDeg, pitchDeg, rollDeg, ts, angle}. captureCurrentAngle()이 셔터 순간에
// 이걸 state.capturePose[angle]로 복사해, 저장 사진 감지 실패 시 폴백으로 쓴다.
var _liveLastPose = null;
// ── "저장본에서도 감지되는가" 확인용 ──
var _liveStillCanvas = null;  // 촬영과 같은 미러 캔버스(재사용)
var _liveStillOkAt   = 0;     // 마지막으로 저장본 감지에 성공한 시각
var _liveStillCheckAt= 0;     // 마지막으로 확인을 시도한 시각(주기 제한용)
var _liveStillLastOk = false;
/* ── (2026-07-26 3차) 셔터 지연 보정: "검증된 프레임"을 따로 보관 ──────────
   사용자 보고: "파란불(초록) 들어왔을 때 찍었는데 결과가 이상해. 셔터 지연이
   좀 되나봐?" — 맞다. 초록불은 (a) 최대 LIVE_STILL_INTERVAL(확인 주기) +
   (b) 유예시간 + (c) 사람 반응시간(0.2~0.5s)만큼 과거의 상태다. 그 사이 고개가
   움직이면 "검증되지 않은 프레임"이 저장된다.
   → 확인에 성공한 그 프레임 자체를 캔버스로 복사해두고(픽셀 복사는 저렴),
     셔터를 눌렀을 때 현재 프레임이 감지에 실패하면 이 검증된 프레임을 대신
     저장한다. 사용자가 초록불을 보고 누른 의도와 실제 저장본이 일치하게 됨.
   덤: 이 캔버스는 곧 저장될 이미지 그 자체라, 여기서 뽑은 포즈는 미러 보정이
     필요 없는 "저장 사진 기준" 실측 포즈다(라이브 값보다 정확). */
var _liveVerifiedCanvas = null; // 감지 성공이 확인된 프레임(미러 완료)
var _liveVerifiedAt     = 0;
var _liveVerifiedAngle  = null;
var _liveVerifiedPose   = null; // {yawDeg,pitchDeg,rollDeg} — 저장 사진 기준
const VERIFIED_SHOT_MAX_AGE = 2000; // ms. 이보다 오래된 검증 프레임은 안 씀
// (4차 상향 1200→2000) 초록 유지 유예(600)+빨간불 유예(450)+사람 반응(~300)이
// 겹치면 셔터가 1.2초를 넘길 수 있고, 그러면 폴백이 없어 감지 안 되는 프레임이
// 그대로 저장됐다. 초록인 동안은 자세를 유지하므로 2초 전 검증 프레임도 거의 같다.
var _lastShotCanvas = null; // {angle, canvas} — 저장 JPEG 감지 실패 시 재인코딩용

// 캔버스(=저장될 이미지)에서 직접 포즈를 뽑는다. 미러가 이미 적용된 캔버스이므로
// LIVE_MIRROR_SIGN 보정이 필요 없다. 감지 실패면 null.
function detectPoseOnCanvas(cv){
  if(!faceLandmarkerReady || !faceLandmarker) return null;
  const poseOf = (src)=>{
    let r = null;
    try{ r = faceLandmarker.detect(src); }catch(e){ return null; }
    if(!r || !r.faceLandmarks || !r.faceLandmarks.length) return null;
    if(!r.facialTransformationMatrixes || !r.facialTransformationMatrixes.length) return null;
    try{
      const p = decomposePoseMatrix(r.facialTransformationMatrixes[0].data);
      return { yawDeg:p.yawRad*180/Math.PI, pitchDeg:p.pitchRad*180/Math.PI, rollDeg:p.rollRad*180/Math.PI };
    }catch(e){ return null; }
  };
  const direct = poseOf(cv);
  if(direct) return direct;
  /* ── 중앙크롭 확대 재시도 (2026-07-26 3차) ──────────────────────────
     detectFaceLandmarks(저장 사진)에는 원본→2배확대→중앙크롭확대 3단 사다리가
     있는데 라이브 가이드에는 없어서, 가이드가 촬영보다 더 엄격했다. 실기기 로그에
     "[right] 원본 실패 → '중앙크롭확대' 재시도로 성공"이 그대로 찍혔다 — 저장은
     되는데 초록불은 안 켜지던 상태(사용자: "파란불이 잘 안 켜져").
     비용을 감안해 라이브에선 가장 잘 듣는 한 단계(중앙크롭 확대)만 쓴다.
     포즈(회전)만 쓰므로 크롭으로 인한 주점 이동은 무시 가능. */
  try{
    const W = cv.width, H = cv.height;
    if(W > 40 && H > 40){
      const sx = W*0.15, sy = H*0.08, sw = W*0.70, sh = H*0.84;
      const sc = Math.max(1, Math.min(2, 1800/sw, 1800/sh));
      if(!_liveCropCanvas) _liveCropCanvas = document.createElement('canvas');
      const cc = _liveCropCanvas;
      const cw2 = Math.round(sw*sc), ch2 = Math.round(sh*sc);
      if(cc.width !== cw2 || cc.height !== ch2){ cc.width = cw2; cc.height = ch2; }
      const cx = cc.getContext('2d');
      cx.setTransform(1,0,0,1,0,0);
      cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = 'high';
      cx.drawImage(cv, sx, sy, sw, sh, 0, 0, cw2, ch2);
      return poseOf(cc);
    }
  }catch(e){}
  return null;
}
var _liveCropCanvas = null;   // 라이브 재시도용 크롭 캔버스(재사용)

// 지금 이 비디오 프레임을 촬영과 완전히 동일하게(미러 캔버스) 떠서, 그 이미지에서
// faceLandmarker가 얼굴을 잡는지 확인한다. 촬영 경로(captureCurrentAngle)와 같은
// 캔버스·같은 미러 변환을 쓰므로 "가이드는 통과했는데 저장 사진은 감지 실패"가
// 생기지 않는다. detect()는 HTMLCanvasElement도 그대로 받으므로 dataURL 왕복 없이
// 동기로 끝난다(비용: 프레임당 detect 1회 추가, LIVE_STILL_INTERVAL로 제한).
function liveStillLandmarkOk(now, angle){
  if(now - _liveStillCheckAt < LIVE_STILL_INTERVAL) return _liveStillLastOk;
  _liveStillCheckAt = now;
  if(!faceLandmarkerReady || !faceLandmarker || !video.videoWidth) return _liveStillLastOk;
  if(!_liveStillCanvas) _liveStillCanvas = document.createElement('canvas');
  const c = _liveStillCanvas;
  if(c.width !== video.videoWidth || c.height !== video.videoHeight){
    c.width = video.videoWidth; c.height = video.videoHeight;
  }
  const cx = c.getContext('2d');
  cx.setTransform(1,0,0,1,0,0);
  cx.translate(c.width,0); cx.scale(-1,1);   // 촬영과 동일한 미러
  cx.drawImage(video,0,0);
  const pose = detectPoseOnCanvas(c);
  const ok = !!pose;
  _liveStillLastOk = ok;
  if(ok){
    _liveStillOkAt = now;
    // 이 프레임을 통째로 보관 — 셔터가 늦게 눌려도 이 프레임으로 저장할 수 있게.
    if(!_liveVerifiedCanvas) _liveVerifiedCanvas = document.createElement('canvas');
    const v = _liveVerifiedCanvas;
    if(v.width !== c.width || v.height !== c.height){ v.width = c.width; v.height = c.height; }
    const vx = v.getContext('2d');
    vx.setTransform(1,0,0,1,0,0);
    vx.drawImage(c,0,0);          // 픽셀 복사(미러는 이미 적용됨)
    _liveVerifiedAt = now; _liveVerifiedAngle = angle; _liveVerifiedPose = pose;
  }
  return ok;
}

// ── 후면용 PoseLandmarker: 후면 슬롯에 도착했을 때만 지연 로드 ──
var posePoseLandmarker = null;
var poseLandmarkerState = 'idle'; // idle | loading | ready | fail
async function ensurePoseLandmarker(){
  if(poseLandmarkerState === 'ready' || poseLandmarkerState === 'loading' || poseLandmarkerState === 'fail') return;
  poseLandmarkerState = 'loading';
  try{
    const vision = await loadVisionModule();
    const PL = vision.PoseLandmarker, FR = vision.FilesetResolver;
    if(!PL || !FR) throw new Error('PoseLandmarker API 없음');
    const fs = await FR.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.9/wasm');
    posePoseLandmarker = await PL.createFromOptions(fs, {
      baseOptions:{
        modelAssetPath:'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
        delegate:'GPU'
      },
      runningMode:'IMAGE', numPoses:1,
      minPoseDetectionConfidence:0.4, minPosePresenceConfidence:0.4, minTrackingConfidence:0.4,
    });
    poseLandmarkerState = 'ready';
    console.log('Pose Landmarker(후면 귀 판정) 준비 완료');
  }catch(e){
    poseLandmarkerState = 'fail';
    window.__poseDiag = (e && e.message) ? e.message : String(e);
    console.warn('Pose Landmarker 로드 실패 — 후면은 가이드 없이 진행:', e);
  }
}

// 현재 촬영 슬롯에서 실시간 가이드를 돌려야 하는 상황인지
function liveGuideShouldRun(){
  if(typeof currentScreen !== 'undefined' && currentScreen !== 'capture') return false;
  if(!cameraStream) return false;
  const angle = ANGLES[state.currentCaptureIndex];
  if(state.shots[angle]) return false;              // 이미 찍은 슬롯(미리보기 중)이면 불필요
  if(video.style.display === 'none') return false;
  return true;
}

function setLiveUI(ready, chipText, chipOk, hintText){
  const wrap = document.querySelector('.capture-video-wrap');
  const chip = document.getElementById('liveAngleChip');
  const btn  = document.getElementById('shutterBtn');
  const hint = document.getElementById('captureHint');
  if(wrap) wrap.classList.toggle('live-ready', !!ready);
  if(btn)  btn.classList.toggle('live-ready', !!ready);
  if(chip){
    if(chipText === null){ chip.classList.add('hide'); }
    else { chip.classList.remove('hide'); chip.textContent = chipText; chip.classList.toggle('ok', !!chipOk); }
  }
  if(hint && hintText != null && hintText !== _liveLastMsg){ hint.textContent = hintText; _liveLastMsg = hintText; }
  _liveReadyState = !!ready;
}

// 판정 1회. 반환: {ready, chip, hint}
function liveEvaluateFrame(angle){
  // ── 후면: 얼굴 대신 양쪽 귀가 다 보이는지(PoseLandmarker) ──
  if(angle === 'back'){
    if(poseLandmarkerState === 'loading') return { ready:false, chip:'후면 감지 준비 중…', hint:'후면(뒷머리)을 맞춰주세요' };
    if(poseLandmarkerState !== 'ready')  return { ready:false, chip:null, hint:'후면(뒷머리)을 맞춰주세요' };
    let res = null;
    try{ res = posePoseLandmarker.detect(video); }catch(e){ return { ready:false, chip:null, hint:'후면(뒷머리)을 맞춰주세요' }; }
    const pts = res && res.landmarks && res.landmarks[0];
    if(!pts || pts.length < 13) return { ready:false, chip:'사람이 안 잡혀요', hint:'뒷머리와 어깨가 화면에 들어오게 서주세요' };
    const vis = p => (p && typeof p.visibility === 'number') ? p.visibility : 0;

    // ① 얼굴이 보이면 아직 뒤를 안 본 것
    const faceVis = Math.max(vis(pts[0]), vis(pts[2]), vis(pts[5]));
    if(faceVis > BACK_FACE_MAX_VIS)
      return { ready:false, chip:'얼굴이 보여요', hint:'고개를 앞으로 돌려 뒷머리만 보이게 해주세요' };

    // ② 어깨
    const lS = pts[11], rS = pts[12];
    if(Math.min(vis(lS), vis(rS)) < BACK_SHOULDER_MIN_VIS)
      return { ready:false, chip:'어깨가 안 잡혀요', hint:'상체가 화면에 들어오게 서주세요' };
    const shoW = Math.abs(lS.x - rS.x);
    if(shoW < BACK_SHOULDER_MIN_W)
      return { ready:false, chip:'몸이 옆으로 돌아갔어요', hint:'어깨가 화면과 나란해지게 서주세요' };
    const tilt = Math.abs(lS.y - rS.y) / shoW;
    if(tilt > BACK_TILT_TOL)
      return { ready:false, chip:`어깨 기울기 ${(tilt*100).toFixed(0)}%`, hint:'어깨를 수평으로 맞춰주세요' };

    // ③ 머리가 어깨 중앙 위에 있는가(고개를 돌려 뒤돌아보면 크게 벗어난다)
    const earMid = (pts[7].x + pts[8].x) / 2, shoMid = (lS.x + rS.x) / 2;
    const off = Math.abs(earMid - shoMid) / shoW;
    if(off > BACK_CENTER_TOL)
      return { ready:false, chip:`머리 치우침 ${(off*100).toFixed(0)}%`, hint:'고개를 어깨와 나란히 정면으로 돌려주세요' };
    const span = Math.abs(pts[8].x - pts[7].x);
    if(span < BACK_EAR_MIN_SPAN)
      return { ready:false, chip:'너무 옆으로 돌아갔어요', hint:'뒷머리가 정면으로 오게 서주세요' };

    /* ④ 정수리 잘림 — 후면 복원의 기준점이라 여기서 잘리면 아무 소용이 없다.
       ※ visibility로 필터하면 안 된다: 뒤에서는 머리 랜드마크의 visibility가
         전부 낮아서, 정작 재야 할 머리 점들이 걸러지고 어깨만 남아 검사가
         무력화된다(테스트로 확인). 위치는 가려져도 추정되므로 귀 y를 직접 쓴다.
       귀선 위 머리 높이 ≈ 귀 간격의 0.9배(또는 어깨폭의 0.25배)로 근사. */
    {
      const earTopY = Math.min(pts[7].y, pts[8].y);
      // (2026-09-19 배포본 반영) 0.9/0.25 → 0.6/0.18 — 후면도 정수리 추정이 과해서
      // 멀쩡한 사진을 막던 것을 완화(위 CROWN_ABOVE_FACE 조정과 같은 이유).
      const headAbove = Math.max(span * 0.6, shoW * 0.18);
      if(earTopY - headAbove < EDGE_MARGIN)
        return { ready:false, chip:'정수리가 잘려요', hint:'머리 위가 화면 밖이에요 — 조금 물러나 주세요' };
    }
    return { ready:true, chip:`후면 정렬 ✓ (치우침 ${(off*100).toFixed(0)}% · 기울기 ${(tilt*100).toFixed(0)}%)`,
             hint: BACK_AUTO_SHOOT ? '그대로 계세요 — 자동으로 찍습니다' : '셔터 버튼을 눌러주세요' };
  }

  // ── 정면/좌/우: 기존 faceLandmarker를 그대로 재사용 ──
  if(!faceLandmarkerReady || !faceLandmarker) return { ready:false, chip:'각도 감지 준비 중…', hint:HINTS[angle] };
  let res = null;
  try{ res = faceLandmarker.detect(video); }catch(e){ return { ready:false, chip:null, hint:HINTS[angle] }; }
  if(!res || !res.faceLandmarks || !res.faceLandmarks.length){
    return { ready:false, chip:'얼굴이 안 잡혀요', hint:'눈·코 라인이 살짝 보이는 각도로 맞춰주세요' };
  }
  // 머리(정수리·좌우)가 프레임 밖으로 나갔는지 — 나가면 두상 실측 기준점이 사라진다
  {
    const cut = frameCutCheck(res.faceLandmarks[0]);
    // (2026-09-19 배포본 반영) 위 잘림은 경고만(_crownWarn) — 촬영은 계속 가능.
    // 좌/우 잘림만 예전처럼 막는다.
    _crownWarn = !!(cut.cut && cut.where === '위');
    if(cut.cut && cut.where !== '위') return { ready:false, chip:`머리 ${cut.where} 잘림`,
      hint: `머리 ${cut.where}이 잘려요 — 가운데로 맞춰주세요` };
  }
  let liveYaw = null, livePitch = 0, liveRoll = 0;
  if(res.facialTransformationMatrixes && res.facialTransformationMatrixes.length){
    try{
      const p = decomposePoseMatrix(res.facialTransformationMatrixes[0].data);
      liveYaw   = p.yawRad   * 180/Math.PI;
      livePitch = p.pitchRad * 180/Math.PI;
      liveRoll  = p.rollRad  * 180/Math.PI;
    }
    catch(e){ liveYaw = null; }
  }
  if(liveYaw === null || Number.isNaN(liveYaw)){
    return { ready:false, chip:'각도 계산 실패', hint:HINTS[angle] };
  }
  // 라이브 → 저장 사진 기준으로 변환(미러 보정)
  const yaw = liveYaw * LIVE_MIRROR_SIGN;
  // 이 프레임의 실측 포즈를 기억해둔다 — 셔터 순간에 state.capturePose로 넘어가고,
  // 저장 사진의 랜드마크 감지가 실패하면 ASSUMED_YAW_DEG(±90°) 대신 이 값이 쓰인다.
  // 미러 보정 규칙: x반전이므로 yaw·roll은 부호 반전(LIVE_MIRROR_SIGN), pitch는 그대로.
  _liveLastPose = { angle, yawDeg: yaw, pitchDeg: livePitch,
                    rollDeg: liveRoll * LIVE_MIRROR_SIGN, ts: performance.now() };
  const t = LIVE_YAW_TARGET[angle];
  const inRange = yaw >= t.min && yaw <= t.max;
  // 화면 표시는 사용자의 머릿속 기준에 맞춰 절대값으로 — 내부 판정만 부호 있는
  // 저장기준 yaw를 쓴다. 정면은 어느 쪽으로 틀어졌는지가 정보라 부호 유지.
  const tLo = Math.min(Math.abs(t.min), Math.abs(t.max));
  const tHi = Math.max(Math.abs(t.min), Math.abs(t.max));
  // 고개 숙임(pitch)도 같이 보여준다 — 사용자: "고개를 숙여서 그런가".
  // 판정에는 안 넣는다(숙여도 랜드마크가 잡히면 촬영은 유효). 다만 크게 숙이면
  // 감지가 잘 안 되므로 아래 안내에서 그 사실을 짚어준다.
  // (2026-09-19 배포본 반영) 정수리 잘림 경고를 칩 끝에 붙인다.
  // ※ 배포본과 동작을 똑같이 맞췄다: 고개 각도 경고가 떠 있을 때는 정수리 경고가
  //   붙지 않는다(배포본 식의 연산자 우선순위 때문). 둘 다 보이게 하려면 괄호를 바꿀 것.
  const pitchTxt = (Math.abs(livePitch) >= LIVE_PITCH_WARN)
    ? ` · 고개 ${livePitch>0?'듦':'숙임'} ${Math.abs(livePitch).toFixed(0)}°`
    : (_crownWarn ? ' · ⚠ 정수리 잘림' : '');
  const chip = (angle === 'front')
    ? `정면 ${yaw>=0?'+':''}${yaw.toFixed(0)}° / 목표 ±${t.max}°${pitchTxt}`
    : `${t.label} ${Math.abs(yaw).toFixed(0)}° / 목표 ${tLo}~${tHi}°${pitchTxt}`;
  if(inRange){
    // ── 각도만으로는 부족 ── 실제로 저장될 이미지에서 랜드마크가 잡히는지 확인.
    // 46°처럼 범위 안이어도 감지가 안 되는 각도/조명이 실기기에서 나왔고, 감지가
    // 안 되면 그 뷰의 좌표 변환이 통째로 추정치로 떨어져 3D가 망가진다.
    const now = performance.now();
    const stillOk = liveStillLandmarkOk(now, angle) || (now - _liveStillOkAt < LIVE_STILL_GRACE);
    if(stillOk) return { ready:true, chip:chip + ' · 랜드마크 ✓', hint:'셔터 버튼을 눌러주세요' };
    return { ready:false, chip:chip + ' · 랜드마크 ✗',
             hint: (Math.abs(livePitch) >= LIVE_PITCH_WARN)
               ? `고개를 ${livePitch>0?'너무 들었어요':'너무 숙였어요'} — 턱을 수평으로 두고 다시 맞춰주세요`
               : '각도는 맞는데 얼굴 인식이 안 돼요 — 조금 덜 돌리거나, 얼굴 쪽을 밝게 해주세요' };
  }

  // 어느 쪽으로 얼마나 돌려야 하는지 안내
  let hint;
  if(angle === 'front'){
    // (검증됨, 건드리지 말 것) yaw는 미러 저장 기준이라 양수 = 라이브에선 얼굴이
    // 왼쪽을 봄 = 사용자가 고개를 자기 오른쪽으로 돌린 상태 → 되돌리려면 왼쪽.
    hint = (yaw > t.max) ? '조금 왼쪽으로 돌려주세요' : '조금 오른쪽으로 돌려주세요';
  } else {
    const mag = Math.abs(yaw), lo = Math.min(Math.abs(t.min), Math.abs(t.max)), hi = Math.max(Math.abs(t.min), Math.abs(t.max));
    const sameSide = (yaw >= 0) === (t.max > 0);
    // "좌측으로 돌려주세요"는 중의적이라(보여줄 옆머리? 돌릴 방향?) 실제 동작으로 안내.
    if(!sameSide)      hint = `반대 방향이에요 — 고개를 ${t.turn}으로 돌려 ${t.label} 옆머리를 보여주세요`;
    else if(mag < lo)  hint = (uiLang === 'en')
      ? `Turn ${(lo-mag).toFixed(0)}° further to the ${tUI(t.turn)}`
      : `${t.turn}으로 ${(lo-mag).toFixed(0)}° 더 돌려주세요`;
    else               hint = `${(mag-hi).toFixed(0)}° 덜 돌려주세요(너무 옆모습)`;
  }
  return { ready:false, chip, hint };
}

function liveGuideTick(){
  _liveRAF = requestAnimationFrame(liveGuideTick);
  if(!liveGuideShouldRun()){ stopLiveGuide(); return; }
  const now = performance.now();
  if(now - _liveLastDetect < LIVE_DETECT_INTERVAL) return;
  _liveLastDetect = now;
  if(__lmDetectBusy) return;                                   // 촬영 직후 검증과 인스턴스 공유 — 겹치지 않게
  if(!(video.readyState >= 2 && video.videoWidth)) return;     // 첫 프레임 전

  const angle = ANGLES[state.currentCaptureIndex];
  let r;
  __lmDetectBusy = true;
  try{ r = liveEvaluateFrame(angle); }
  finally{ __lmDetectBusy = false; }

  if(r.ready){ _liveLastGood = now; }
  // 한두 프레임 놓쳐서 초록이 깜빡이는 걸 막는 유예
  const ready = r.ready || (now - _liveLastGood < LIVE_LOST_GRACE && _liveReadyState);
  setLiveUI(ready, r.chip, r.ready, ready && !r.ready ? null : r.hint);

  /* ── 후면 전용: 음성 안내 + 자동 촬영 ────────────────────────────────
     뒤돌아본 상태에선 화면을 못 보므로 안내를 귀로 준다. 조건이 BACK_HOLD_MS
     동안 유지되면 "삼·이·일" 카운트다운 후 자동으로 찍는다. 도중에 조건이
     깨지면 즉시 취소하고 다시 안내한다(잘못된 프레임이 저장되지 않게). */
  if(angle === 'back' && BACK_AUTO_SHOOT){
    if(r.ready){
      if(_backCountStart === null){ _backCountStart = now; _backSpoken = -1; }
      const held = now - _backCountStart;
      if(held >= BACK_HOLD_MS){
        const step = Math.floor((held - BACK_HOLD_MS) / BACK_COUNT_STEP); // 0,1,2 → 삼,이,일
        if(step <= 2 && step > _backSpoken){
          _backSpoken = step;
          speak(['셋','둘','하나'][step], true);
        }
        if(step >= 3){
          _backCountStart = null; _backSpoken = -1;
          speak('찍었습니다', true);
          captureCurrentAngle();          // 자동 촬영 — 이후 슬롯이 차서 가이드가 멈춘다
          return;
        }
      }
    } else {
      if(_backCountStart !== null){ _backCountStart = null; _backSpoken = -1; stopSpeak(); }
      if(r.hint) speak(r.hint);           // 같은 안내는 SPEAK_MIN_GAP 안에 반복 안 함
    }
  }
}

function startLiveGuide(){
  if(_liveRAF !== null) return;
  _liveLastGood = 0; _liveLastDetect = 0;
  _liveRAF = requestAnimationFrame(liveGuideTick);
}
function stopLiveGuide(){
  if(_liveRAF !== null){ cancelAnimationFrame(_liveRAF); _liveRAF = null; }
  setLiveUI(false, null, false, null);
  _liveLastGood = 0;
  // 저장본 감지 상태도 초기화 — 슬롯/화면이 바뀌면 이전 각도의 성공이 남아
  // 다음 슬롯에서 근거 없이 초록불이 켜질 수 있음
  _liveStillOkAt = 0; _liveStillCheckAt = 0; _liveStillLastOk = false;
  _liveVerifiedAt = 0; _liveVerifiedAngle = null; _liveVerifiedPose = null;
  _backCountStart = null; _backSpoken = -1; stopSpeak(); // 후면 자동촬영 카운트다운도 취소
  _liveLastMsg = ''; // 다음에 같은 문구가 다시 필요할 때 중복제거에 걸려 안 뜨는 것 방지
}

// 화면/슬롯이 바뀔 때마다 호출 — 돌려야 하면 켜고, 아니면 끈다.
function syncLiveGuide(){
  if(!liveGuideShouldRun()){ stopLiveGuide(); return; }
  // 후면 슬롯에 처음 도착한 순간에만 Pose 모델을 받는다(앞 3장은 추가 다운로드 0).
  if(ANGLES[state.currentCaptureIndex] === 'back') ensurePoseLandmarker();
  startLiveGuide();
}

