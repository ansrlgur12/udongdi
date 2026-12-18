import { describe, expect, it } from 'vitest'
import type { DefenseMap, NodeId, Vec2 } from '@udongdi/shared/types'
import { centerNode, CUT_PENALTY_M, cutEdges, edgeLengths, EdgeState, flowField, placeBarricade, reach, reachBase } from '@udongdi/shared/defense'
import { buildDefenseGraph } from './defense-graph'

/** 시험용 길 만들기: 점을 이어 한 줄 길을 그린다 */
class Roads {
  positions = new Map<NodeId, Vec2>()
  segments: Array<[NodeId, NodeId, string]> = []
  private next = 1
  private byPos = new Map<string, NodeId>()

  node(x: number, y: number): NodeId {
    const key = `${x},${y}`
    let id = this.byPos.get(key)
    if (id === undefined) {
      id = this.next++
      this.byPos.set(key, id)
      this.positions.set(id, { x, y })
    }
    return id
  }

  line(points: Array<[number, number]>, highway = 'residential') {
    for (let i = 1; i < points.length; i++) this.segments.push([this.node(...points[i - 1]), this.node(...points[i]), highway])
    return this
  }

  map(radius = 2000): DefenseMap {
    const g = buildDefenseGraph(this.positions, this.segments, radius)
    return { origin: { lat: 37.5, lng: 127 }, radiusM: radius, ...g, stores: [], buildings: [], notes: [] }
  }
}

/** 100m 간격 점으로 (x1,y1)→(x2,y2) */
function straight(x1: number, y1: number, x2: number, y2: number): Array<[number, number]> {
  const n = Math.round(Math.hypot(x2 - x1, y2 - y1) / 100)
  return Array.from({ length: n + 1 }, (_, i) => [x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n] as [number, number])
}

const cross = () => new Roads().line(straight(-3000, 0, 3000, 0)).line(straight(0, -3000, 0, 3000))

function blockAt(map: DefenseMap, points: Array<[number, number]>) {
  const barricades = points.map(([x, y]) => placeBarricade(map, x, y)!)
  return reach(map, cutEdges(map, barricades), reachBase(map))
}

describe('막기용 도로 그래프', () => {
  it('원으로 자르고, 갈림길 사이를 선 하나로 묶는다', () => {
    const map = cross().map()
    // 가운데 갈림길 + 외곽 4곳
    expect(map.nodes.length / 2).toBe(5)
    expect(map.edges).toHaveLength(4)
    expect(map.entries).toHaveLength(4)
    for (const i of map.entries) expect(Math.hypot(map.nodes[i * 2], map.nodes[i * 2 + 1])).toBeCloseTo(2000, 0)
  })

  it('외곽 진입로를 다 막아야 맵 중심이 안전하다', () => {
    const map = cross().map()
    expect(blockAt(map, [[500, 0]]).centerReached).toBe(true)
    const all = blockAt(map, [
      [500, 0],
      [-500, 0],
      [0, 500],
      [0, -500],
    ])
    expect(all.centerReached).toBe(false)
  })

  it('걷는 길·계단은 빼서 바리게이트를 돌아 들어오지 못한다', () => {
    const roads = cross()
    // 동쪽 바리게이트(500, 0)를 돌아가는 산책로
    roads.line([[700, 0], [700, 50], [300, 50], [300, 0]], 'footway')
    roads.line([[900, 0], [900, -60], [200, -60], [200, 0]], 'steps')
    const map = roads.map()
    const state = blockAt(map, [
      [500, 0],
      [-500, 0],
      [0, 500],
      [0, -500],
    ])
    expect(state.centerReached).toBe(false)
  })

  it('큰길은 따로 그려진 오는·가는 차선을 바리게이트 하나로 같이 막는다', () => {
    const roads = new Roads()
    // 서쪽에서 들어오는 큰길: 12m 떨어진 차선 둘이 맵 중심에서 만난다
    roads.line([...straight(-3000, 6, -100, 6), [0, 0]], 'primary')
    roads.line([...straight(-3000, -6, -100, -6), [0, 0]], 'primary')
    const map = roads.map()
    expect(blockAt(map, [[-1000, 6]]).centerReached).toBe(false)
  })

  it('골목은 바리게이트가 좁아 옆 골목까지 막지 않는다', () => {
    const roads = new Roads()
    roads.line([...straight(-3000, 6, -100, 6), [0, 0]])
    roads.line([...straight(-3000, -6, -100, -6), [0, 0]])
    const map = roads.map()
    expect(blockAt(map, [[-1000, 6]]).centerReached).toBe(true)
  })

  it('외곽과 안 이어진 큰 덩어리는 남기고(몬스터가 못 감), 작은 조각은 버린다', () => {
    const roads = cross()
    roads.line(straight(500, 500, 1000, 500)) // 큰 덩어리 (5구간)
    roads.line([[-500, -500], [-450, -500]]) // 작은 조각
    const map = roads.map()
    const state = reach(map, new Set(), reachBase(map))
    const detached = map.edges.map((_, i) => i).filter((i) => state.edges[i] === EdgeState.Detached)
    expect(detached).toHaveLength(1)
    expect(map.edges[detached[0]].points[1]).toBe(500)
  })

  it('길에서 멀리 누르면 바리게이트를 놓지 않는다', () => {
    const map = cross().map()
    expect(placeBarricade(map, 500, 300)).toBeNull()
    expect(placeBarricade(map, 500, 20)).not.toBeNull()
  })
})

describe('몬스터 길 지도 (flow field)', () => {
  /** 노드에서 next를 따라가며 지나는 노드들 */
  const walk = (map: DefenseMap, next: Int32Array, from: number) => {
    const path = [from]
    let v = from
    for (let guard = 0; guard < 100 && next[v] >= 0; guard++) {
      const e = map.edges[next[v]]
      v = e.a === v ? e.b : e.a
      path.push(v)
    }
    return path
  }

  it('외곽 진입로마다 본진(맵 중심)까지 간다', () => {
    const map = cross().map()
    const flow = flowField(map, new Set(), edgeLengths(map))
    expect(flow.target).toBe(centerNode(map))
    for (const entry of map.entries) {
      expect(walk(map, flow.next, entry).at(-1)).toBe(flow.target)
      expect(flow.dist[entry]).toBeCloseTo(2000, 0)
    }
  })

  it('짧은 길로 돌아간다: 막힌 길 대신 열린 길로', () => {
    // 가로 큰길 + 동쪽 진입로에서 북쪽으로 돌아 들어오는 우회로
    const roads = cross().line([[1500, 0], [1500, 300], [300, 300], [0, 300]])
    const map = roads.map()
    const lengths = edgeLengths(map)
    const b = placeBarricade(map, 1000, 0)!
    const flow = flowField(map, cutEdges(map, [b]), lengths)
    const east = map.entries.find((i) => map.nodes[i * 2] > 1000)!
    // 동쪽에서 온 몬스터는 막힌 큰길이 아니라 우회로로 본진에 닿는다
    expect(flow.dist[east]).toBeLessThan(CUT_PENALTY_M)
    expect(walk(map, flow.next, east).at(-1)).toBe(flow.target)
  })

  it('다 막히면 끊긴 길 쪽(바리게이트)으로 몰려간다', () => {
    const map = cross().map()
    const barricades = [[1000, 0], [-1000, 0], [0, 1000], [0, -1000]].map(([x, y]) => placeBarricade(map, x, y)!)
    const flow = flowField(map, cutEdges(map, barricades), edgeLengths(map))
    for (const entry of map.entries) {
      expect(flow.dist[entry]).toBeGreaterThan(CUT_PENALTY_M)
      expect(flow.next[entry]).toBeGreaterThanOrEqual(0)
    }
  })
})
