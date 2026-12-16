# stylepeek-dat — Meta Ray-Ban Display 글래스로 시착 그림 보내기

Capacitor 7 로컬 플러그인. JS 이름은 `StylepeekDat`이고, 앱 쪽 사용은 `js/66-glasses-dat.js`가 맡습니다.

- 그림(각도별 JPEG 4장)은 **폰에서 글래스로 Bluetooth LE 세션을 통해 직접** 보냅니다. 서버에 올리지 않습니다.
  - iOS는 `Image(image: UIImage)`, Android는 `image(bitmap = …)`를 씁니다. 이 경우 SDK가 그림을 줄여서 세션에 실어 보냅니다.
- 영상은 보내지 않습니다. DAT 영상(`VideoPlayer`)은 글래스가 **https 주소에서 직접 받아 재생**하는 방식이라, 결과를 서버에 올려야 하기 때문입니다.
- 글래스를 탭하면 다음 각도(정면 → 45° → 옆 → 뒤)로 넘어갑니다.
- SDK 버전: Meta Wearables DAT **1.1.1** (iOS·Android 공식 샘플과 같은 버전).

> ⚠ 이 코드는 Meta 공식 샘플(DisplayAccess, BirdSpotter)의 API 사용법을 보고 작성했습니다. 작성 환경에 Xcode와 Android SDK가 없어서 **컴파일은 확인하지 못했습니다.** 처음 빌드할 때 나는 오류는 대부분 API 이름이나 타입이 조금 다른 경우일 것입니다.

## 설치

```bash
npm install            # package.json 의 "stylepeek-dat": "file:plugins/stylepeek-dat"
npm run sync           # iOS
npm run sync:android   # Android
```

## iOS

**요구 사항:** iOS 17.2 이상, Xcode 26.4 이상, Swift 6.3 이상. DAT iOS SDK는 Swift Package로만 배포됩니다.

- **SPM으로 만든 Capacitor iOS 프로젝트**: `npx cap sync`만 하면 `Package.swift`가 DAT 패키지(`https://github.com/meta/meta-wearables-dat-ios`, 1.1.1)를 같이 가져옵니다.
- **CocoaPods 프로젝트**: 이 플러그인은 CocoaPods용 파일(podspec)이 없어서 자동으로 붙지 않습니다. 둘 중 하나로 처리하세요.
  1. Xcode에서 App 타깃에 DAT 패키지를 추가합니다. 제품은 `MWDATCore`, `MWDATDisplay`, `MWDATMockDevice`입니다. 그다음 `ios/Sources/StylepeekDatPlugin/StylepeekDatPlugin.swift`를 App 타깃에 넣고, `CAPBridgeViewController` 하위 클래스에서 `bridge?.registerPluginInstance(StylepeekDatPlugin())`로 등록합니다.
  2. 또는 iOS 프로젝트를 SPM 방식으로 다시 만듭니다(`npx cap add ios --packagemanager SPM`).
- 배포 대상(Deployment Target)을 **17.2 이상**으로 올려야 합니다.

### Info.plist에 추가

```xml
<!-- Meta AI 앱이 등록 후 우리 앱으로 돌아올 주소 -->
<key>CFBundleURLTypes</key>
<array>
  <dict>
    <key>CFBundleTypeRole</key><string>Editor</string>
    <key>CFBundleURLName</key><string>$(PRODUCT_BUNDLE_IDENTIFIER)</string>
    <key>CFBundleURLSchemes</key><array><string>stylepeek</string></array>
  </dict>
</array>
<key>MWDAT</key>
<dict>
  <key>AppLinkURLScheme</key><string>stylepeek://</string>
  <key>MetaAppID</key><string>$(META_APP_ID)</string>   <!-- 개발자 모드: 0 또는 비워 둠 -->
  <key>ClientToken</key><string>$(CLIENT_TOKEN)</string>
  <key>TeamID</key><string>$(DEVELOPMENT_TEAM)</string>
</dict>
<key>UIBackgroundModes</key>
<array>
  <string>processing</string>
  <string>bluetooth-central</string>
  <string>bluetooth-peripheral</string>
</array>
<key>NSBluetoothAlwaysUsageDescription</key>
<string>Meta 글래스에 시착 결과를 보여 주려면 블루투스가 필요해요</string>
```

- URL scheme `stylepeek`이 이미 다른 용도로 쓰이고 있다면 다른 이름으로 바꾸세요. `AppLinkURLScheme`도 같은 이름으로 맞춰야 합니다.
- Meta AI 앱이 돌려보내는 주소는 플러그인이 `capacitorOpenURL` 알림으로 받아서 `Wearables.shared.handleUrl`에 넘깁니다. `metaWearablesAction`이 붙은 주소만 넘깁니다.
- 카메라 스트리밍은 쓰지 않으므로 Wi-Fi 관련 항목(`NSLocalNetworkUsageDescription`, Hotspot Configuration)은 넣지 않아도 됩니다.

## Android

**요구 사항:** Android 10(API 29) 이상. SDK는 Maven Central(`com.meta.wearable`)에서 받으므로 따로 저장소를 추가할 필요가 없습니다.

### `android/app/build.gradle`

```groovy
android {
  defaultConfig {
    minSdkVersion 29                                  // DAT 는 Android 10+
    manifestPlaceholders = [mwdat_application_id: "0", mwdat_client_token: "0"]  // 개발자 모드
  }
}
```

### `android/app/src/main/AndroidManifest.xml`

`<application>` 안에 아래를 넣습니다.

```xml
<meta-data android:name="com.meta.wearable.mwdat.APPLICATION_ID" android:value="${mwdat_application_id}" />
<meta-data android:name="com.meta.wearable.mwdat.CLIENT_TOKEN" android:value="${mwdat_client_token}" />
```

MainActivity에는 Meta AI가 앱으로 돌아올 주소를 받을 intent-filter를 추가합니다.

```xml
<intent-filter>
  <action android:name="android.intent.action.VIEW" />
  <category android:name="android.intent.category.DEFAULT" />
  <category android:name="android.intent.category.BROWSABLE" />
  <data android:scheme="stylepeek" />
</intent-filter>
```

- 블루투스 권한(`BLUETOOTH`, `BLUETOOTH_CONNECT`)은 플러그인 매니페스트에서 자동으로 합쳐집니다. 다만 Android 12 이상에서는 `BLUETOOTH_CONNECT`를 **실행 중에 사용자에게 요청**해야 합니다. 앱에 그런 코드가 없다면 처음 연결할 때 실패할 수 있습니다.
- Kotlin 2.2.21, JVM 17, compileSdk 36을 씁니다. DAT 샘플과 같은 값입니다. 앱의 Kotlin 버전이 낮으면 맞춰서 올려야 합니다.

## 글래스 없이 시험하기 (Mock Device Kit)

Meta의 가짜 **Meta Ray-Ban Display**를 앱 안에 만들고, 글래스 화면에 보일 내용을 오른쪽 아래 180×180 미리보기로 띄웁니다.

1. 3D 화면에서 **👓 글래스로 보기** 버튼을 **길게(약 0.8초) 누릅니다.** "시험용 가짜 글래스를 켰어요"라는 안내가 뜨고, 오른쪽 아래에 글래스 화면 미리보기가 생깁니다. 이 설정은 다음 실행에도 유지됩니다.
2. 버튼을 **짧게** 누르면 그림 4장이 미리보기에 뜹니다. 미리보기를 탭하면 다음 각도로 넘어가는지 확인합니다.
3. 끌 때는 버튼을 다시 길게 누릅니다. 콘솔을 쓸 수 있으면 `GLASSES_DAT.mock(true/false)`로도 켜고 끌 수 있습니다.

- 가짜 글래스는 등록과 권한이 이미 된 상태로 시작하므로 Meta AI 앱이 필요 없습니다. AWS Device Farm의 iPhone에서도 이 방법으로 확인할 수 있습니다.
- 실제 글래스에서는 Meta AI 앱에서 **개발자 모드**를 켜야 합니다.
- 출시 빌드에서는 `mwdat-mockdevice`(Android)와 `MWDATMockDevice`(iOS)를 빼도 됩니다. 이 경우 플러그인의 `enableMock`과 `disableMock`도 함께 지워야 합니다.

## JS API

```js
const P = Capacitor.Plugins.StylepeekDat;
await P.getStatus();      // { sdk, registration, session, display, ready, imageCount, index, mock, lastError? }
await P.register();       // Meta AI 앱으로 이동해 등록 → 앱으로 돌아옴
await P.connect();        // 디스플레이 글래스 세션 시작 → Display 준비될 때까지 기다림
await P.show({ images: [b64jpeg, …], index: 0 });  // 필요하면 알아서 connect 먼저
await P.clear(); await P.disconnect(); await P.unregister();
await P.enableMock({ preview: true }); await P.disableMock();
P.addListener('statusChange', s => …);
P.addListener('shown', ({ index, count }) => …);   // 탭으로 각도가 바뀔 때마다
```

## 알려진 한계

- **App Store 배포**: iOS 통합 가이드 기준으로 DAT 앱의 App Store 배포는 아직 지원되지 않습니다. 테스트 배포만 가능합니다.
- **화면 크기**: 글래스 화면은 600×600입니다. 400×600 세로 그림은 높이에 맞춰 그려지고, 양옆은 검은색이라 투명하게 보입니다.
- **전송 지연**: 그림이 클수록 Bluetooth 대역폭 때문에 표시가 늦어질 수 있습니다. 실제 글래스에서 각도를 넘길 때 반응 속도를 확인해야 합니다.
