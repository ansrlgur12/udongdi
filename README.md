# 우동디: 우리동네디펜스

**실제 동네 지도에서 고른 위치를 중심으로 반경 안이 맵이 되고, 그 안의 마트·편의점을 점령해 돈을 벌며 실제 길목에 바리게이트를 쳐서 몬스터를 막는 3D 서바이벌 디펜스 게임.**

- 기획서: [동네 서바이벌 디펜스 기획서](https://claude.ai/artifact/NmrSsdZvGzRos6EouZRhsH)
- 개발 순서: [우동디 개발 순서](https://claude.ai/artifact/QGaUAj56TQrbsN7pZuiK3y)

직좌우(실제 동네 지도 위 3인 가위바위보 게임) 저장소를 복사해 시작했다. 지도를 그리는 부분(타일, 3D 메시, 카메라, 위치 고르기)과 앱 뼈대(Expo, 광고, 게스트 신원, 출석·미션)는 그대로 가져왔고, 가위바위보·방·소켓·근처 플레이어·푸시·옷장·기록실은 뺐다.

---

## 지금 상태: 3단계 (게임 계산 엔진) 진행 중

0단계(새 앱 뼈대)는 끝났다. 1단계 검증 방법과 기록표는 [`docs/VERIFY-MAP.md`](docs/VERIFY-MAP.md), 2단계는 [`docs/PERF-CHECK.md`](docs/PERF-CHECK.md), 3단계는 [`docs/SIM.md`](docs/SIM.md), 4단계 첫 플레이판은 [`docs/PLAY.md`](docs/PLAY.md).

### 0단계 (새 앱 뼈대)

앱을 켜면 **로딩 → 메뉴 → 위치 고르기 → 고른 동네의 3D 지도**까지 뜬다.

- **메뉴**: 게임 시작, 출석 보상, 미션, 설정(소리·진동), 연구소 돈 표시
- **위치 고르기**: 지도 한가운데 고정 핀을 움직여 맞추거나, 장소 검색(카카오), 지금 위치. 길이 없는 곳·섬·대한민국 밖은 고를 수 없다
- **3D 지도**: 고른 곳을 맵 중심으로 깃발을 세우고, 두 손가락으로 확대·이동·회전한다. 다른 곳 고르기, 메뉴로

| 값 | 우동디 |
| --- | --- |
| 앱 이름 | 우동디: 우리동네디펜스 |
| 번들 ID / 패키지 | `site.kihyuk.udongdi` |
| Expo slug | `udongdi` (EAS 프로젝트는 `npx eas-cli@latest init`으로 새로 만든다) |
| 서버 | `https://udongdi.kihyuk.site` (PM2 `udongdi`, 포트 4001) |
| AdMob | 실제 ID 비어 있음 → 출시 빌드도 구글 테스트 광고 (8단계에서 채운다, `deploy/ADS.md`) |
| 앱 아이콘·스플래시 | 우동디 그림 (`docs/IMAGES.md`) |

### 1단계 (지도 검증)

3D 지도 아래 **길 막기 검증 (개발용)** 버튼으로 연다.

- 서버 `GET /map/defense?lat&lng`: 맵 중심 반경 1km(`DEFENSE_RADIUS_M`)의 막기용 도로 그래프와 가게
  - 걷는 길·계단·자전거길·보행자 거리를 뺀다 (`server/src/features/defense/defense-graph.ts`)
  - 원과 만나는 곳이 외곽 진입로, 갈림길 사이는 선 하나로 묶는다
  - 가게: 카카오 편의점(CS2)·대형마트(MT1)·"마트" 검색 + OSM 가게(`npm run osm:shops -w server`가 만든 파일), 가장 가까운 건물 윤곽에 붙인다
- 막기 판정은 `shared/defense` (나중에 게임 계산 엔진도 같이 쓴다). 바리게이트는 길을 가로지르는 짧은 선이라, 큰길의 따로 그려진 두 차선을 하나로 같이 막는다 (큰길 반 길이 18m, 골목 6m)
- 앱: 길을 탭하면 바리게이트, 외곽에서 닿는 길을 빨강으로 칠한다

다음은 2단계(몬스터 500마리 성능 검증)다.

---

### 2단계 (성능 검증)

같은 검증 화면의 **몬스터** 버튼(끄기/100/500/1000)으로 몬스터를 띄운다.

- 공용 길 지도: `shared/defense` `flowField` (본진까지 가장 짧은 길, 끊긴 길은 아주 먼 것으로 쳐서 다 막히면 바리게이트로 몰린다)
- 이동: `client/src/perf/swarm.ts` (성능 확인용. 3단계 게임 엔진은 따로 만든다)
- 그리기: `client/src/map/SwarmLayer.tsx` (가까이 인스턴싱 모델, 700m보다 멀면 빨간 점), FPS·가장 긴 프레임을 패널에 표시

### 3단계 (게임 계산 엔진)

- `shared/sim`: 화면 없이 도는 판 계산 (고정 틱, 시드 난수, 명령 방식, 상태 해시)
- 서버 `GET /map/defense`에 일반 건물(`buildings`, 타워·병영 후보) 추가
- Node 시뮬레이터: `npm run sim -w server -- --lat .. --lng ..` (출시 서버에서)
- 테스트: `server/src/features/sim/sim.test.ts` (점령, 몬스터 목표 순서, 같은 명령 → 같은 해시, 한 판 끝까지)

## 실행

```bash
npm install
npm run dev:server     # 서버 (기본 포트 4001)
npm run dev:client     # Expo
npm run typecheck
npm test
```

- 서버 비밀 값은 `server/.env` (`server/.env.example` 참고): 카카오 REST 키, 문의 이메일, 지도 폴더(`MAP_DATA_DIR`).
- 지도 타일은 직좌우와 같은 형식이다. 직좌우 타일이 이미 있으면 `MAP_DATA_DIR`로 그 `server/data`를 가리키면 되고, 없으면 `npm run osm:download -w server` → `npm run osm:tiles -w server`로 `server/data`에 만든다.
- 휴대폰(Expo Go)은 같은 와이파이의 PC 서버(PC IP:4001)에 붙는다. 출시 서버에 붙이려면 `client/.env`에 `EXPO_PUBLIC_API_URL=https://udongdi.kihyuk.site`.
- 출시 서버 배포: `deploy/DEPLOY.md`

---

## 지도 (직좌우에서 가져온 것)

### 데이터

- **도로·건물·물**: OpenStreetMap (ODbL, 앱 안에 출처를 늘 표시한다)
  - Geofabrik의 대한민국 OSM 추출본(.osm.pbf)을 서버에서 지도 타일로 미리 쪼개 보관한다. 외부 지도 API에 의존하지 않는다.
  - 타일: 위도·경도 0.01도 격자(약 0.9km × 1.1km). 칸마다 도로, 건물(윤곽·높이), 물(호수·강·하천), 바다를 gzip JSON으로 저장한다.
  - 타일 폴더에 대한민국 영역(`region.json`)과 섬 노드 표시(도로 타일의 `off`)도 함께 만든다.
- **땅 높이**: 공개 고도 타일(AWS Terrain Tiles)을 처음 필요할 때 받아 타일마다 격자로 뽑아 둔다.
- **장소 검색**: 카카오 로컬 API. 키가 없으면 OpenStreetMap Nominatim으로 대신 찾는다 (한국 상호는 약하다).
- 막기용 도로 그래프와 가게는 타일을 고치지 않고 서버(`features/defense`)가 타일에서 따로 만든다. 직좌우 타일을 그대로 같이 쓰기 위해서다.

### 3D 표현

- Three.js + React Three Fiber (네이티브, expo-gl). 지도 SDK 없이 타일 데이터로 직접 그린다.
- 도로는 폭이 있는 띠, 건물은 층수만큼 올린 로우폴리 블록, 물은 면(하천은 띠), 바다는 해수면 0m의 물 면.
- 카메라: 한 손가락 끌기 = 이동, 두 손가락 벌리기 = 확대·축소, 비틀기 = 회전, 두 손가락 위아래 = 기울기. ◎ 버튼으로 맵 중심에 돌아온다.
- 지도 응답(타일·지형·영역)은 휴대폰이 저장하고 쓸 때마다 서버에 바뀌었는지 묻는다(ETag).
- 앱은 화면 중심 주변 1.5km(멀리 축소하면 최대 2.2km) 타일만 받아 그리고, 멀어진 타일은 내린다. 건물은 화면 중심 1.3km 안만.

---

## 기술 스택

| 영역 | 기술 |
|---|---|
| 언어 | TypeScript (client / server / shared 공통) |
| 클라이언트 | React Native + Expo 58 (네이티브 앱) |
| 3D 렌더링 | Three.js + React Three Fiber (`@react-three/fiber/native`, expo-gl) |
| 상태 관리 | zustand |
| 서버 | Node.js 24 + Express, 요청 검증 zod |
| DB | SQLite (`node:sqlite`, `server/data/records.db`: 게스트·연구소 돈·출석·미션) |
| 광고 | AdMob 보상형·전면, UMP 동의 → iOS ATT |
| 빌드·배포 | EAS Build / Submit / Update, nginx + PM2 |

**빌드는 아낀다 (EAS 무료 빌드는 한 달 횟수 제한).** JS 코드만 바뀌면 빌드하지 않고 업데이트로 보낸다:

```
cd client
npm run update -- "바꾼 내용"     # preview 빌드가 깔린 폰에 보낸다 (앱을 껐다 켜면 받고, 한 번 더 켜면 적용)
```

다시 빌드해야 하는 때: 네이티브 라이브러리를 새로 넣거나, `app.json`의 플러그인·권한·아이콘을 바꿀 때. 그때는 `app.json`의 `version`을 올리고 빌드한다 (업데이트는 같은 `version` 빌드에만 간다).

판 계산(몬스터·웨이브·인컴·전투)은 몬스터가 수백 마리라 폰에서 한다. 3단계에서 `shared/sim`에 같은 입력이면 어느 기기에서든 같은 결과가 나오는 명령 방식으로 만든다 (나중의 협동 멀티·랭킹 확인을 같은 코드로). 서버는 지도·가게 데이터, 저장, 연구소 돈, 랭킹만 맡는다.

---

## 폴더 구조

```
/
├── client/                 # Expo (React Native)
│   └── src/
│       ├── App.tsx         # 화면 흐름: 로딩 → 메뉴 → 위치 고르기 → 3D 지도
│       ├── map/            # 3D 지도 (타일, 메시, 카메라, 낮밤)
│       ├── ui/             # 메뉴, 위치 고르기 패널·검색, 미션, 설정
│       ├── store/          # zustand (화면 상태, 지도 타일, 프로필, 광고 보상)
│       ├── lib/            # 광고, 게스트 신원, 소리, 위치, 오류 기록
│       └── api/            # REST
├── server/
│   ├── scripts/            # OSM 원본 받기, 타일 만들기, 땅 높이 미리 만들기, OSM 가게 뽑기
│   ├── public/             # 개인정보처리방침, 지원 페이지, app-ads.txt
│   └── src/
│       ├── features/
│       │   ├── auth/       # 게스트 주인 확인 (비밀키), 계정 연결 자리
│       │   ├── map/        # 지도 타일·지형·영역 제공
│       │   ├── road/       # 타일로 도로 그래프 구성, 고른 곳 확인
│       │   ├── defense/    # 1단계: 막기용 도로 그래프, 가게(카카오·OSM)
│       │   ├── place/      # 장소 검색, 좌표 → 이름
│       │   └── profile/    # 연구소 돈, 출석, 미션, 광고 보상
│       ├── common/
│       └── app.ts
├── shared/
│   ├── types/              # 공통 타입
│   ├── config/             # 지도 상수, 출석·미션·광고 보상 값
│   ├── geo/                # 위경도 ↔ 로컬 미터 좌표
│   └── defense/            # 바리게이트·외곽 도달 판정
├── deploy/                 # 배포, 광고, 계정 연결 문서
└── docs/                   # 필요한 그림 목록, 1단계 지도 검증 기록
```

---

## 작업 규칙 (Claude Code 참고)

- 숫자(웨이브 물량, 비용, 체력 등)는 기획서의 [제안] 값을 `shared/config` 한 곳에 둔다.
- 판 계산은 `shared/sim`에 순수 함수로 두고 단위 테스트를 쓴다. 판 계산 안에서는 `Math.random`, `Math.sin`·`Math.cos`처럼 기기마다 결과가 다를 수 있는 함수를 쓰지 않는다.
- 플레이어가 하는 일은 모두 명령(`{틱, 플레이어, 종류, 대상}`)으로만 판에 들어간다. 화면은 판 상태를 직접 바꾸지 않는다.
- 3D 화면 컴포넌트(`client/src/map`)에는 표시만 두고, 판정 로직을 넣지 않는다.
- 지도 화면에는 OpenStreetMap 출처를 항상 표시한다.
- 한 단계가 끝날 때마다 개발 순서 문서의 '끝났다고 보는 기준'을 확인하고 다음 단계로 넘어간다.
