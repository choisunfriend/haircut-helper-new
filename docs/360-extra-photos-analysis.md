# 360 촬영 추가 사진 — 4장 처리 흐름 적용 분석

작성 2026-12-08 · 기준 커밋 `d51cbdf` · 코드 수정 없음(분석만)

## 0. 한 줄 요약

추가 사진(v45·vm90·v135 …)은 **같은 `extractHairMaskCore`로 머리 영역·결은 읽지만**, 그 뒤 4장이 거치는
**카메라 단계(축·롤 → 얼굴 2D 앵커 → VIEW_FIX → VIEW_SEAM → 헤어 2차 맞춤)와 pitch 상대값 규칙은 하나도 안 거칩니다.**
추가 사진 카메라는 아직 `VIEWS360.calFor`의 옛 방식(센서 yaw · pitch/roll 0 · 머리 실루엣 가운데 · 자 비율)으로 만들어집니다.
게다가 분석이 끝나면 `dropKey`가 랜드마크·원본을 지워서 **나중 단계가 쓸 재료도 남지 않습니다.**

---

## 1. 지금 4장 흐름 (기준)

| 단계 | 하는 일 | 위치 |
|---|---|---|
| A. 고르기 | 얼굴 각도로 정면·±45°·후면 고름, 연속 프레임 평균(burst)·HD 조각·잡음 지도 | 05 `SHOT360.applySet` · `pick` |
| B1. 바깥 단계 | 보관본 복원(MASK_CACHE) → 사람 윤곽 모델 대기·채우기(BODY_SEG_WAIT) → 360 뷰 단계 | 45 · 03b `BODY_SEG_WAIT._extract` · 13b `VIEWS360._extract` |
| B2. 추출 | 머리 키우기(SUBJECT_ZOOM) → 얼굴 랜드마크(`_lmWant`) → 세그 STEP 1~11 → 결 읽기(GRAIN_HIRES·잡음) → 색·컬·밀도 | 03b `extractHairMaskCore` |
| B3. 섹션 | `refineSectionBoundaries(angle)` | 01 · 05 파이프라인 |
| C. 포즈 | yaw: AXIS_YAW(축 회전) → … → VIEW_SEAM/YAW_FUSE · roll: AXIS_YAW 대칭쌍 · **pitch: 정면 기준 상대값(PITCH_REF, 12-07)** | 57 · 55 · 01 `getViewPitchDeg` |
| D. 카메라 | 자 = 세로자(눈→턱) 하나로(가로·세로 같은 자) · 가운데 = 귀 앵커 → **얼굴 2D(눈꼬리·입꼬리)** · VIEW_FIX · VIEW_SEAM · **HAIR_CAM_FIT 2차(머리 무늬, 회전만 ±3°/시험 모드)** | 13c `buildHairStrandsFromPaths` 1780~1875 · 59 |
| E. 쓰는 곳 | 13c 사진 가닥 들어올리기 · 점유 프로브 · 얼굴 메쉬 삼각측량(59 `triZ/triT`) · 2D 화면 | 13c · 13b · 12a |

---

## 2. 추가 사진 흐름 (현재)

```
SHOT360.applySet ─ keep8(±90·±135) 또는 time6(뒤쪽 시간 등분) 으로 4장 + 추가 4장
   └ VIEWS360._afterApplySet : setFp 기록, 좌·우·후면 capturePose = 센서각
runStyleAnalysisPipeline (4장) ─ 'back' 추출이 끝나면
   └ VIEWS360._extract → X.prepare()
        for 추가 사진:
          capShotDataURL → state.shots[vXX]
          X.extractOne = extractHairMaskCore(vXX)     ← 바깥 단계 없이 바로
          얼굴: 키우기에서 잰 값 or faceOne (정면에서 120° 넘으면 안 잼)
          measure / profileOf(옆얼굴 윤곽)
          무거운 것 버림 + dropKey(vXX)                ← shots·landmarks·capturePose·shotsHi 삭제
        fillRatios()  (배율: 얼굴 자 → 몸 자 → 보간)
3D 직전 VIEWS360._build (못 했으면 한 번 더)
makeHairOccupancyProbe → VIEWS360._probeArgs
   └ calFor(v): 카메라 만들기 + 걸러내기 → p2p 사진끼리 맞추기 → 프로브에 추가
```

---

## 3. 단계별 차이 (갭 목록)

| # | 단계 | 4장 | 추가 사진 | 영향 |
|---|---|---|---|---|
| G1 | 바깥 단계 | MASK_CACHE · BODY_SEG_WAIT 통과 | `X.extractOne`이 Core를 직접 부름 → 둘 다 건너뜀 | 사람 윤곽 모델이 늦게 오면 추가 사진 `personMask`가 비어도 **다시 채우지 않음**(BODY_SEG_WAIT는 BASE 4장만 봄). 옆얼굴 윤곽(profileOf)·skinSeen에 구멍. MASK_CACHE 미보관은 의도된 것(45 머리말) |
| G2 | 섹션 경계 | `refineSectionBoundaries` | 안 함 | 추가 사진은 2D 섹션을 안 쓰므로 **적용 불필요**로 판단 |
| G3 | 얼굴 랜드마크 보존 | `state.landmarks[angle]` 유지(rawLandmarks 468점) | `dropKey`가 지움 → `faceYaw/pitch/ecN`만 `X.views`에 남음 | AXIS_YAW·FACE_ANCHOR·59 얼굴 점·삼각측량을 **나중에 돌릴 재료가 없음** |
| G4 | 원본(raw) 보존 | `shotsHi`·`_zoomXform` 유지 → 59 `rawOf` 사용 가능 | `dropKey`가 지움 | 59 머리 무늬 대응(원본 36px 조각)이 **불가** |
| G5 | yaw | AXIS_YAW 축 회전 맞춤(뚜렷할 때) → 이음새 | 센서각 or 얼굴 PnP(센서와 25° 안 · \|센서\|≤50°일 때) + 두피 되쏘기 yawSearch ±30° | 45° 근처 추가 사진(v45류)에서 PnP 오차(디버그 1700: PnP 42 vs 축 47°)가 그대로 들어감 |
| G6 | roll | AXIS_YAW 대칭쌍 수평 | **0 고정** | 혼자 돌리며 찍은 세트는 폰 기울기가 그대로 남음 |
| G7 | pitch | 정면 기준 상대값(PITCH_REF, 12-07/12-07b) | **0 고정**(`x360Pose` 시작 pitch 0). 얼굴 pitch는 걸러내기(`pitchTol`)에만 씀 | 규칙은 "못 잰 사진 = 0"과 같아 모순은 없음. 다만 얼굴 잡힌 추가 사진은 4장 규칙대로면 `raw − 정면` 을 써야 함 |
| G8 | 가로 가운데 cx | 귀 앵커 → 얼굴 2D(눈꼬리) — 08-09에 **머리 실루엣 기준을 버림** | `m.capCx` = 정수리 아래 머리 윤곽 가운데(= 버린 방식) | 긴 머리·흐른 머리에서 가운데 밀림(08-09 배너의 원인과 같음) |
| G9 | 자(배율) | 세로자(눈→턱) 하나, 가로=세로 | 정면 sy × ratio(얼굴 자 → 몸 자 → 머리 폭 자 → 보간) | 방식은 다르지만 "같은 자"는 지킴. 얼굴 잡힌 사진은 4장과 같은 눈→턱 자 |
| G10 | crownY | 13c 규칙 + VIEW_FIX/SEAM 보정 | `m.crown`(마스크 맨 위) | 보정 단계 없음 |
| G11 | VIEW_FIX · VIEW_SEAM | 적용 | 없음 | — |
| G12 | 헤어 2차(59) | front→left/right 적용 | `chain360` 코드는 있으나 **실제로는 안 돎**: 13c `views`가 `['front','left','right','back']`만 돌아서 `has360`이 늘 false | 12-06f에 넣은 360 쌍 맞춤이 죽은 코드 상태 |
| G13 | 17b extraFit(`VIEWS360.fit`) | — | 다시 기르기가 꺼져(11-29~) `fit`이 늘 비어 있음 | 12-08 xfit축 정리도 지금은 영향 없음(코드 주석과 일치) |
| G14 | 쓰는 곳 | 들어올리기·프로브·얼굴 메쉬 | 프로브·p2p·옆얼굴 윤곽(12a)·17b cams만. 13c 들어올리기 안 씀 | 카메라를 고치면 프로브(두께·점유)에 바로 반영. 들어올리기에 넣는 건 별도 결정 |
| G15 | 세그 확신도 지도 | 저장(q8) | 메모리 때문에 저장 안 함 | 의도됨 |

---

## 4. 적용 방안 (제안 순서)

**1단계: 재료 남기기 (G3·G4)**
- `dropKey`에서 `landmarks`(rawLandmarks 포함)는 남기고, `shotsHi`/`_zoomXform`은 59를 돌릴 때까지 유지하거나 `X.views[k].raw`로 옮김.
- 메모리: 랜드마크 468점 × 4장은 작음. 원본은 사진당 수 MB라 **추가 사진 카메라 맞춤이 끝나면 버리는** 방식으로.
- `faceOne`을 "120° 넘으면 안 잼" 그대로 둠.

**2단계: 포즈를 4장 규칙으로 (G5·G6·G7)**
- 얼굴이 잡힌 추가 사진(대개 ±45° 근처): `AXIS_YAW.solve(key)`로 yaw·roll. 뚜렷하지 않으면 지금처럼 센서/PnP.
- pitch: 얼굴 잡힌 사진만 `raw − 정면 pitch`(PITCH_REF 12-07b 규칙), 나머지 0.
- `calFor`에서 `x360Pose(yawDeg, fit)` 앞에 pitch·roll 시작값을 받게 바꿈(지금 0 고정).

**3단계: 가운데·자 (G8)**
- 얼굴 잡힌 사진: 4장처럼 `faceInnerAnchorPx`(눈꼬리) → 귀 앵커 순.
- 얼굴 없는 사진(뒤·옆): 사람 윤곽(personMask)의 목·어깨 중심 같은 **머리카락이 아닌** 기준 검토. 없으면 지금의 capCx.

**4단계: 헤어 2차 맞춤 이어 붙이기 (G12)**
- 13c `views`는 4장만 쓰므로, 59 `chain360`에 추가 사진 카메라(`calFor` 결과)를 넘기는 입구를 따로 만듦
  (예: `VIEWS360._probeArgs` 안, 프로브에 넣기 직전에 `HAIR_CAM_FIT.refineExtra(views360, …)`).
- 기준 = 각도가 가장 가까운 이미 맞춘 사진(지금 chain360 규칙 그대로), 회전만 · ±maxDeg(12-08b fine 규칙).
- 결과는 p2p 판정 **전에** 넣어야 "사진끼리 맞추기"가 고친 카메라로 판단함.

**5단계: 사람 윤곽 채우기 (G1)**
- BODY_SEG_WAIT `missing()`이 추가 사진도 보게 하거나, `X.prepare` 시작 시 사람 윤곽 모델이 없으면 기다림.

G2·G15는 적용 안 함, G13은 다시 기르기를 켤 때 다시 봄.

---

## 5. 주의할 점

- **분석 시간**: 추가 4장 결 읽기에 이미 사진당 2~6초. 2·4단계 추가 계산(AXIS_YAW는 가벼움, 59는 사진당 ~0.75s)을 `ANALYSIS_TIME`에 찍어 확인.
- **지문(fp) 규칙**: 랜드마크를 남기면 `clearViews`에서 같이 지워야 함(세트가 바뀌면 남은 키가 다음 손님에게 섞임).
- **키 충돌**: 59·17b는 `^v(m)?\d+$`로 추가 사진을 구분 — 새로 남기는 상태도 같은 키 규칙 유지.
- **좌·우 기준과의 순서**: 추가 사진 카메라는 left/right가 2차 맞춤까지 끝난 뒤에 맞춰야 함(chain 기준이 되므로).

---

## 6. 확인이 필요한 것

1. 추가 사진을 **13c 사진 가닥 들어올리기**에도 넣을지, 지금처럼 프로브(형태 계산)만 쓸지.
2. 얼굴 없는 뒤·옆 사진의 가로 기준(G8)을 사람 윤곽으로 바꿀지, capCx를 유지할지.
3. "4장 흐름 정리"에 HAIR_CAM_FIT **시험 모드(test/testVert)** 가 포함된 것인지 — 추가 사진에도 시험 모드로 붙일지, fine(±3°)로 붙일지.

## 참고 코드 위치
- 05-capture-nav.js: 18~60 파이프라인 · 400~770 SHOT360
- 03b-mask-memory.js: 791 `extractHairMask` · 1388 결 읽기 생략 조건 · 1600~1760 BODY_SEG_WAIT
- 13b-lift-fields.js: 1068~1140 VIEWS360 머리말 · 1360~1530 prepare/dropKey · 1552 `_extract` · 1620~1660 `x360Pose` · 1661~1725 `calFor`
- 13c-scalp-sections.js: 1654 `buildHairStrandsFromPaths`(4장만) · 1780~1875 카메라 단계
- 57-axis-yaw.js · 59-hair-cam-fit.js(198~ chain360) · 01-face-landmarker.js 660~ PITCH_REF

---

## 7. 적용 (2026-12-08 · 1차 구현)

| 요청 | 구현 | 위치 | 끄기 |
|---|---|---|---|
| 센서 우선(4장 포함) | 360 세트 사진(좌·우·후면·추가)의 1차 yaw = 센서(정면 얼굴 yaw 기준). 얼굴 축 회전·PnP는 `[센서 우선]` 로그에 비교만. 59 사진 무늬 미세조정은 그 위에 얹힘 | 57 `getViewYawDeg` 맨 앞 · 13b `VIEWS360.sensorYaw` | `VIEWS360.sensorFirst=false` |
| 추가 사진 재료 남기기(G3·G4) | full8이면 `dropKey` 안 함 · 사진·헤어 캔버스·랜드마크·원본 유지, capturePose에 센서각 | 13b `prepare` | `VIEWS360.full8=false` |
| 8장 가닥 올리기 | 중립 3D가 추가 사진도 가닥 경로를 뜨고(17b), 13c가 4장과 같은 규칙으로 카메라를 세워 lift | 17b `buildNeutralHair3DCore` · 13c `liftList` | 〃 |
| 순차 쌍 맞춤 | 59 `chain360`이 이제 실제로 돎: 정면 → 좌·우 → 가까운 순으로 이미 맞춘 이웃과 한 쌍씩 | 59 `refine` | `HAIR_CAM_FIT.chain360=false` |
| 8장 전체맞춤 | ① 고리 닫기: 정면 말고 모든 사진을 다른 쪽 이웃과 한 번 더 맞춤 ② p2p로 8장 전체 확인, 90% 미만 추가 사진은 가닥·헐·형태에서 뺌 | 59 `refine` 끝 | `HAIR_CAM_FIT.global8=false` · `.global8Drop=false` |
| 프로브 중복 방지 | 13c에서 올린 추가 사진은 `_probeArgs`가 calFor로 다시 세우지 않음 | 13b `_probeArgs` | — |

검사: `node test/sensor8.test.js` (8/8) · `node test/run.js` (21/21)

아직 안 한 것: G1(추가 사진 사람 윤곽 다시 채우기) · 얼굴 없는 사진 가로 기준(G8) · 실기기 시간·메모리 측정.

## 8. 2차 구현 (2026-12-08 오후)

| 항목 | 구현 | 위치 | 끄기 |
|---|---|---|---|
| 추가 사진 cx (얼굴 있음) | 얼굴 2D(눈꼬리 · `FA.ok`) → 귀 앵커(귀 깊이 되돌림) · capCx 안 씀 | 13b `extraCx` · 13c(4장과 같은 길) | `VIEWS360.cx8=false` |
| 추가 사진 cx (얼굴 없음) | 사람 윤곽 목 가운데(`personStats.neckCx`) → 없으면 capCx | 13b `extraCx` · 13c `[뷰캘리·앵커] 추가 사진(얼굴 없음)` | 〃 |
| 추가 사진 roll / pitch | 얼굴 있음: 57 대칭쌍 롤 · PITCH_REF 상대 pitch → `x360Pose(yaw, fit, p0, r0)` 시작값 / 얼굴 없음: 0 | 13b `extraPitchRoll` · 57 롤 감싸기 | 〃 · `AXIS_YAW.extras=false` |
| 센서 튐 → 축 회전 | `|센서−정면| ≤ 60°` · 축 회전 `sure` · 차이 > 15° → 축 회전 + `[센서 우선 → 축회전 폴백]` 로그. 센서 없음/NaN → 예전 길(축 회전 → PnP). 추가 사진도(방향 = 센서 부호) | 57 | `AXIS_YAW.sensorJumpDeg=0` |
| 사람 윤곽 대기 | 추가 사진도 채울 대상 · `fillKey`를 추출 직후·측정 전에. 대기는 분석 전체에서 최대 `waitMs`(2초) 한 번, 넘으면 `gaveUp`으로 더 안 기다림 → capCx 폴백 · 3D 직전 `_build`에서 다시 채움 | 03b `BODY_SEG_WAIT.fillKey` · 13b prepare | `BODY_SEG_WAIT.on=false` |
| 분석 보관 | 추가 사진 키 `x|기준4장지문|각도|사진지문` · 세션 안에선 바로 복원 · 기기엔 저장된 4장 세트일 때만 · 세트 바뀌면 `forgetExtras` | 45 | `MASK_CACHE.extras=false` |
| 세트 정리 | `dropKey`가 `_zoomFrom·_zoomXform·neutralStrandPaths`·실루엣 앵커 캐시까지 지움 | 13b | — |
| 비교 리포트 | `EVAL8.run()` → report.md | 61-eval8.js (새 파일) | — |

검사: `node test/sensor8.test.js` 30/30 · `node test/run.js` 21/21. 실기기 IoU는 `eval/report.md` 참고(아직 실측 전).
