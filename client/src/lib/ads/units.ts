import { Platform } from 'react-native'

/**
 * 광고 단위 ID를 모아 두는 곳 (안드로이드·iOS 각각).
 * 앱 ID(ca-app-pub-…~…)는 app.config.js가 같은 조건으로 바꾼다.
 *
 * 실제 ID는 출시 빌드(eas.json production 프로필, EXPO_PUBLIC_ADS_ENV=production)에서만 쓴다.
 * 개발 중(__DEV__)과 preview 빌드는 구글이 공개한 테스트 광고 ID를 쓴다.
 * 테스트 ID는 눌러도 되고 수익이 나지 않는다. 실제 광고를 직접 보거나 누르면 계정이 정지될 수 있다.
 */
type Placement = 'rewarded' | 'interstitial'

// 비어 있는 곳은 출시 빌드도 테스트 광고를 쓴다 (안드로이드는 아직 AdMob 앱을 만들지 않았다)
const REAL: Record<Placement, { android: string; ios: string }> = {
  // 판 보상 2배 받기, 미션 "광고 1번 보기"
  rewarded: { android: '', ios: 'ca-app-pub-6008995921018192/4719850224' },
  // 한 판이 끝나고 결과 화면을 떠날 때
  interstitial: { android: '', ios: 'ca-app-pub-6008995921018192/1239770219' },
}

/** 출시 빌드인지. EXPO_PUBLIC_ 변수는 빌드할 때 코드에 박힌다 */
const RELEASE_ADS = !__DEV__ && process.env.EXPO_PUBLIC_ADS_ENV === 'production'

/** 구글 테스트 광고 단위 (https://developers.google.com/admob/android/test-ads, /ios/test-ads) */
const TEST: Record<Placement, { android: string; ios: string }> = {
  rewarded: { android: 'ca-app-pub-3940256099942544/5224354917', ios: 'ca-app-pub-3940256099942544/1712485313' },
  interstitial: { android: 'ca-app-pub-3940256099942544/1033173712', ios: 'ca-app-pub-3940256099942544/4411468910' },
}

export function adUnitId(placement: Placement): string {
  const os = Platform.OS === 'ios' ? 'ios' : 'android'
  const real = REAL[placement][os]
  return RELEASE_ADS && real ? real : TEST[placement][os]
}

/** 지금 테스트 광고를 쓰는지 (화면에 "테스트 광고"라고 보여 줄 때) */
export function usingTestAds(): boolean {
  const os = Platform.OS === 'ios' ? 'ios' : 'android'
  return !RELEASE_ADS || !REAL.rewarded[os] || !REAL.interstitial[os]
}
