// 가장 먼저 불러온다: 앱이 죽으면 원인을 저장해 두었다가 다음에 켤 때 보여 준다.
// (불러오는 순간 설치된다. 그래서 다른 모듈을 불러오다 죽어도 잡힌다)
import './src/lib/crashReport'

import { registerRootComponent } from 'expo'

import BootGate from './src/BootGate'

// 지난번에 비정상으로 꺼졌으면 그 내용을 먼저 보여 주고, 아니면 게임(App)을 연다.
// App은 BootGate가 불러온다.
// registerRootComponent calls AppRegistry.registerComponent('main', () => BootGate);
// It also ensures that whether you load the app in Expo Go or in a native build,
// the environment is set up appropriately
registerRootComponent(BootGate)
