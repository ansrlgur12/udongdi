# 광고 (AdMob) 붙이기

지금 앱은 구글 테스트 광고로 동작한다. 테스트 광고는 눌러도 되고 수익은 없다.
우동디용 AdMob 앱·광고 단위를 아직 만들지 않아 실제 ID 자리는 비어 있고, 비어 있으면 출시 빌드도 테스트 광고를 쓴다.
직좌우 실제 ID는 쓰지 않는다 (쓰면 우동디 광고 수익이 직좌우 앱으로 잡힌다). 실제 광고로 바꾸는 순서 (8단계):

1. **AdMob 계정**: 직좌우 때 만든 계정(게시자 ID `pub-6008995921018192`)을 그대로 쓴다.
2. **앱 등록**: 안드로이드(site.kihyuk.udongdi)와 iOS(site.kihyuk.udongdi)를 각각 새로 등록한다. 스토어 출시 전이면 "아직 게시 안 됨"으로.
3. **광고 단위 만들기** (앱마다):
   - 보상형 1개: 판 보상 2배, 출석 보상, 미션 광고 보기
   - 전면 1개: 한 판이 끝날 때
4. **ID 넣기 (아직)**:
   - 앱 ID: `client/app.config.js`의 `REAL_APP_IDS` (app.json에는 테스트 앱 ID가 그대로 있다)
   - 광고 단위 ID: `client/src/lib/ads/units.ts`의 `REAL`
   - 실제 ID는 `eas.json`의 production 프로필(`EXPO_PUBLIC_ADS_ENV=production`)로 빌드할 때만 쓴다. 개발 중과 preview 빌드는 테스트 광고다. 실제 광고를 직접 누르면 계정이 정지될 수 있다.
   - 내 폰에서 실제 광고를 확인하려면 AdMob 설정에 그 폰을 테스트 기기로 등록한다.
5. **출시 빌드**: client 폴더에서 `npx eas-cli@latest build -p all --profile production` (안드로이드만 `-p android`, 아이폰만 `-p ios`). 스토어 제출은 `npx eas-cli@latest submit -p android --profile production` 또는 Play Console·App Store Connect에 직접 올린다.
6. **동의 메시지**: AdMob → 개인정보 보호 및 메시지에서 GDPR(유럽) 메시지와 iOS용 IDFA 안내 메시지를 만든다. 앱은 이미 시작할 때 메시지를 띄우고(UMP), iOS에서는 추적 허용(ATT) 팝업을 띄운다.
   - **한국어로만 띄우기**: 각 메시지(IDFA 안내, GDPR)의 언어에 한국어를 추가하고 기본 언어를 한국어로 둔다. 영어는 빼도 된다. 기기 언어가 메시지에 없는 언어면 기본 언어로 나온다.
   - 앱 쪽은 `client/app.json`의 iOS `CFBundleDevelopmentRegion: ko`, `CFBundleLocalizations: [ko]`로 한국어 앱으로 표시해 두었다. 이게 없으면 Expo 기본값(영어 앱)이라 구글 메시지가 영어로 뜬다.
   - 메시지 문구를 바꾼 뒤에는 앱을 지우고 다시 깔아야 새 메시지가 보인다 (이미 본 메시지는 다시 안 뜬다).
7. **app-ads.txt**: 같은 AdMob 계정이라 `server/public/app-ads.txt`의 한 줄은 그대로다. `https://udongdi.kihyuk.site/app-ads.txt`에서 보이는지 확인하고, 스토어 등록정보의 개발자 웹사이트를 `https://udongdi.kihyuk.site`로 둔다.
8. **스토어 출시 후 연결**: AdMob 앱을 스토어 등록정보와 연결하면 검토가 시작된다. 승인 전에는 실제 광고가 적게 나오거나 안 나온다.
9. **개인정보처리방침 (초안)**: `server/public/privacy.html`에 AdMob(광고 식별자, ATT·동의 메시지)을 적었다. 출시 전에 실제 기능에 맞춰 고치고 시행일을 적는다. `https://udongdi.kihyuk.site/privacy`.
10. **(추천) 서버 측 확인(SSV)**: 보상형 광고 단위에 SSV 콜백 URL을 넣고 `server/src/features/profile/ad-verify.ts`의 설명대로 붙인다. 앱은 이미 `userId`(게스트 id)와 `customData`(무엇을 위한 시청인지)를 보낸다.

보상 값(2배, 하루 상한, 전면 광고 빈도, 미션)은 `shared/config/economy.ts`의 `AD_REWARD`, `GAME_END_INTERSTITIAL`, `MISSIONS`. 판 보상(연구소 돈) 양은 7단계에서 정한다.

## 보상형 광고가 안 나올 때

앱은 실패한 까닭에 따라 다른 문구를 보인다 (`client/src/store/adReward.ts`의 `rewardedErrorText`):

| 문구 | 뜻 | 볼 곳 |
| --- | --- | --- |
| 광고를 끝까지 봐야 코인을 받을 수 있어요 | 광고는 떴는데 끝나기 전에 닫음 | 정상 |
| 지금 보여 줄 광고가 없어요 | AdMob이 보낼 광고가 없음 (no-fill) | 아래 AdMob 확인 |
| 인터넷 연결을 확인하고 다시 해 주세요 | 네트워크 오류 | 기기 연결 |
| 광고가 늦게 와요 | 15초 안에 광고가 안 옴 | 네트워크, AdMob 상태 |
| 광고를 준비하지 못했어요 | 동의 메시지·SDK 시작 실패 | 개발 빌드 로그 (`광고 SDK 시작 실패`, `광고 동의 확인 실패`) |
| 광고를 불러오지/띄우지 못했어요 (코드) | 그 밖의 오류 | 괄호 안 코드 |

**preview 빌드는 테스트 광고라 거의 항상 나온다.** 테스트 광고도 안 나오면 코드·네트워크 문제이고,
출시 빌드(스토어·TestFlight)에서만 "보여 줄 광고가 없어요"가 나오면 AdMob 계정·앱 쪽 문제다.

출시 빌드에서 no-fill일 때 AdMob 콘솔에서 확인할 것:

1. **스토어 연결**: 앱 → 해당 앱 → 앱 설정 → 앱 스토어 세부정보에서 스토어 등록정보를 추가했는지. 스토어에 공개된 뒤에만 찾을 수 있다.
2. **앱 승인 상태**: 연결하면 검토가 시작되고, "준비됨"이 되기 전에는 실제 광고가 적거나 안 나온다.
3. **결제·세금 정보, 정책 센터**: 미완료 경고나 정책 문제로 광고 게재가 제한되지 않았는지.
4. **새 광고 단위**: 만든 지 1시간쯤은 광고가 안 올 수 있다.

내 폰에서 실제 광고 ID로 확인할 때는 AdMob 설정 → 테스트 기기에 그 폰의 광고 ID(iOS는 IDFA, 추적 허용 필요)를 먼저 등록한다.
등록하지 않고 실제 광고를 보거나 누르면 무효 트래픽으로 계정이 제한될 수 있다.
