/**
 * 지도 타일: 위도·경도 1/100도 격자 (서울 기준 약 0.9km × 1.1km).
 * 타일 안 좌표는 남서쪽 모서리 기준 1e-6도(약 0.1m) 단위 정수로 저장한다.
 */
export const TILES_PER_DEG = 100
export const TILE_COORD_SCALE = 1e6
/** 지도 타일 한 칸의 땅 높이 격자 한 변의 점 수 (가장자리 포함, 약 30m 간격) */
export const TERRAIN_GRID = 33

/**
 * 도로 그래프는 고른 위치 주변 ROAD_GRAPH_RADIUS_M 만큼 타일을 읽어 만든다.
 * 주변 ROAD_GRAPH_MARGIN_M 안에 아직 안 읽은 타일이 있으면 그 자리에서 다시 넓힌다.
 */
export const ROAD_GRAPH_RADIUS_M = 3000
export const ROAD_GRAPH_MARGIN_M = 1500

/**
 * 앱이 화면 중심 주변으로 불러 두는 지도(도로·건물·물) 반경. 멀리 축소하면 MAX까지 넓힌다.
 * 불러온 반경보다 MAP_UNLOAD_MARGIN_M 더 멀어진 타일은 메모리에서 내린다.
 */
export const MAP_LOAD_RADIUS_M = 1500
export const MAP_LOAD_RADIUS_MAX_M = 2200
export const MAP_UNLOAD_MARGIN_M = 600
/** 건물까지 그리는 반경. 그 밖은 도로·물만 그려 멀리 축소해도 가볍게 */
export const MAP_DETAIL_RADIUS_M = 1300
/**
 * 카메라가 이보다 멀면(축소하면) 건물을 새로 만들지 않는다. 축소한 채 지도를 끌 때
 * 지나가는 타일마다 건물을 짓느라 화면이 멈칫하지 않게 (이미 지은 건물은 그대로 둔다)
 */
export const MAP_DETAIL_MAX_CAMERA_DISTANCE_M = 1400
/**
 * 멀리 축소하면 MAP_LOAD_RADIUS_MAX_M 바깥은 땅 높이·물만 담은 가벼운 타일로 이 반경까지 채운다
 * (산·강은 멀리까지 보이고, 도로·건물은 가까운 곳만)
 */
export const MAP_FAR_RADIUS_MAX_M = 6000

/** 우동디 맵 반경: 맵 중심(본진 자리)에서 이만큼 안이 한 판의 동네다. 몬스터는 이 원 밖에서 들어온다 */
export const DEFENSE_RADIUS_M = 2000

export * from './economy'
