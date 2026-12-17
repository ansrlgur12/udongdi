/**
 * app.json을 그대로 쓰고, 출시 빌드(eas.json의 production 프로필)에서만 AdMob 앱 ID를 실제 값으로 바꾼다.
 * 개발·preview 빌드는 app.json에 있는 구글 테스트 앱 ID를 쓴다 (실제 광고를 직접 보면 계정이 정지될 수 있다).
 * 광고 단위 ID는 src/lib/ads/units.ts에서 같은 환경 변수(EXPO_PUBLIC_ADS_ENV)로 고른다.
 *
 * 우동디용 AdMob 앱을 아직 만들지 않아 실제 ID가 비어 있다 (8단계에서 채운다).
 * 비어 있으면 출시 빌드도 테스트 앱 ID를 그대로 쓴다.
 */
const REAL_APP_IDS = {
  androidAppId: '',
  iosAppId: '',
}

module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_ADS_ENV !== 'production') return config
  if (!REAL_APP_IDS.androidAppId || !REAL_APP_IDS.iosAppId) return config
  return {
    ...config,
    plugins: config.plugins.map((plugin) =>
      Array.isArray(plugin) && plugin[0] === 'react-native-google-mobile-ads'
        ? [plugin[0], { ...plugin[1], ...REAL_APP_IDS }]
        : plugin,
    ),
  }
}
