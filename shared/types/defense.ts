import type { LatLng } from './geo'

/**
 * 막기용 도로 그래프 (GET /map/defense). 맵 중심 반경 안의 차가 다니는 길만 남기고(걷는 길·계단·자전거길 등 뺌),
 * 갈림길과 막다른 끝만 노드로 두고 그 사이는 선(points)으로 묶었다. 좌표는 맵 중심 기준 미터 (x 동쪽, y 북쪽), 0.1m 단위.
 */
export interface DefenseMap {
  origin: LatLng
  radiusM: number
  /** 노드 좌표 [x0, y0, x1, y1, ...] */
  nodes: number[]
  edges: DefenseEdge[]
  /** 맵 외곽 원과 길이 만나는 노드 번호. 몬스터는 여기서 들어온다 */
  entries: number[]
  stores: DefenseStore[]
  /**
   * 가게가 없는 일반 건물 (타워·병영 후보) [가운데 x, 가운데 y, 높이(m), ...]. 반경 안만.
   * 3D로 그리는 건물 윤곽은 지도 타일에 있다
   */
  buildings: number[]
  /**
   * buildings와 같은 차례의 건물 윤곽 [x0, y0, x1, y1, ...] (0.1m 단위). 캐릭터는 건물을 뚫고 가지 못한다.
   * 예전 서버·시뮬레이터 지도에는 없다
   */
  footprints?: number[][]
  /**
   * 담·울타리·옹벽 (OSM barrier) [높이(m), 선 [x0, y0, x1, y1, ...]]. 반경 안에 걸친 것만, 0.1m 단위.
   * 슈팅 모드에서 넘지 못하는 벽. 서버에서 npm run osm:barriers를 안 했으면 없다
   */
  barriers?: Array<[number, number[]]>
  /** 데이터가 빠진 이유 등 개발용 알림 (예: 카카오 키 없음) */
  notes: string[]
}

export interface DefenseEdge {
  /** 양 끝 노드 번호 */
  a: number
  b: number
  /** OSM highway 태그 (선 중 가장 큰 길 기준) */
  highway: string
  /** a에서 b까지 선 [x, y, ...] (양 끝 포함) */
  points: number[]
}

/** 점령할 가게 크기: 편의점 / 마트(슈퍼) / 대형마트 */
export type StoreKind = 'small' | 'mid' | 'big'
/** 가게 출처: 카카오 로컬 API(실시간, 저장 금지) / OSM / 소상공인시장진흥공단 상가(상권)정보 */
export type StoreSource = 'kakao' | 'osm' | 'sbiz'

export interface DefenseStore {
  source: StoreSource
  kind: StoreKind
  name: string
  /** 가게 위치 (맵 중심 기준 미터) */
  x: number
  y: number
  /** 카카오 분류 이름, OSM shop 태그, 상가정보 업종 소분류 (확인용) */
  category: string
  /** 가게를 붙인 건물. 가까운 건물이 없으면 null */
  building: { height: number; ring: number[] } | null
}
