// 앱을 다시 빌드하지 않고 JS 코드만 폰에 보낸다 (EAS Update).
// 쓰는 법: npm run update -- "바꾼 내용"            → preview 채널 (개발용 빌드)
//         npm run update -- "바꾼 내용" production  → production 채널 (출시 빌드)
// 네이티브 라이브러리를 새로 넣거나 app.json의 플러그인·권한을 바꾸면 업데이트로는 안 되고 다시 빌드해야 한다.
// 그때는 app.json의 version을 올린다 (runtimeVersion이 앱 버전을 따라가서, 옛 빌드에 새 코드가 가지 않게).
import { spawnSync } from 'node:child_process'

const message = process.argv[2] ?? '업데이트'
const channel = process.argv[3] ?? 'preview'
const env = { ...process.env, EXPO_PUBLIC_API_URL: 'https://udongdi.kihyuk.site' }
if (channel === 'production') env.EXPO_PUBLIC_ADS_ENV = 'production'

// shell: true(윈도우에서 npx를 찾으려면 필요)는 인자를 띄어쓰기로 다시 끊으니, 메시지는 따옴표로 감싼다
const quoted = `"${message.replace(/"/g, "'")}"`
// 새 eas-cli는 EAS 환경(development/preview/production)을 물어보므로 채널과 같은 이름으로 미리 정해 둔다
const r = spawnSync('npx', ['eas-cli@latest', 'update', '--channel', channel, '--environment', channel, '--message', quoted], { stdio: 'inherit', env, shell: true })
process.exit(r.status ?? 1)
