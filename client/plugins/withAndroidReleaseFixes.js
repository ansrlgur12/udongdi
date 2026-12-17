// 안드로이드 릴리스 빌드(EAS preview·production)에서만 생기는 문제를 막는 설정.
//
// Expo SDK 58부터 안드로이드 릴리스 빌드는 R8(코드 줄이기·이름 바꾸기)이 기본으로 켜진다
// (android/gradle.properties의 android.enableMinifyInReleaseBuilds=true).
// 그런데 3D에 쓰는 expo-gl은 C++ 쪽에서 자바 메서드를 이름으로 찾아 부르면서(GLContext.flush)
// 그 이름을 지켜 달라는 규칙(proguard)을 갖고 있지 않다. R8이 이름을 바꾸면 3D 화면을 만드는 순간 앱이 죽는다.
// 아이폰에는 이 단계가 없어서 아이폰만 잘 열린다.
//
// 1. R8을 끈다 (다른 라이브러리에 같은 문제가 숨어 있어도 걸리지 않게).
// 2. 나중에 R8을 다시 켜더라도 expo-gl은 살아남게 지키는 규칙을 넣어 둔다.
const fs = require('node:fs')
const path = require('node:path')
const { withDangerousMod, withGradleProperties } = require('expo/config-plugins')

const MINIFY_KEY = 'android.enableMinifyInReleaseBuilds'
const KEEP_MARK = '# udongdi: expo-gl'
const KEEP_RULES = `
${KEEP_MARK} (C++에서 이름으로 부르는 클래스·메서드를 지킨다)
-keep class expo.modules.gl.** { *; }
`

module.exports = function withAndroidReleaseFixes(config) {
  config = withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter((item) => !(item.type === 'property' && item.key === MINIFY_KEY))
    cfg.modResults.push({ type: 'property', key: MINIFY_KEY, value: 'false' })
    return cfg
  })

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro')
      const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
      if (!current.includes(KEEP_MARK)) fs.writeFileSync(file, current + KEEP_RULES)
      return cfg
    },
  ])

  return config
}
