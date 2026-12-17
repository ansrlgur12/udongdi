import type { DefenseMap } from '@udongdi/shared/types'
import type { FlowField } from '@udongdi/shared/defense'

/**
 * 2단계 성능 검증용 몬스터 무리 (개발용). 외곽 진입로에서 나와 공용 길 지도(flow field)를 따라 본진으로 걷는다.
 * 본진에 닿으면 잠깐 뒤 다른 진입로에서 다시 나와서, 늘 정한 수만큼 맵 위에 있다.
 * 바리게이트에 막히면 그 앞 갈림길에서 기다린다.
 *
 * 3단계 게임 엔진(shared/sim)과는 다르다: 여기는 화면 속도만 재려고 Math.random·실수 시간으로 대충 움직인다.
 */

/** 걷는 속도 (m/s). 몬스터마다 ±25%. 외곽(1km)에서 본진까지 2분쯤 (실제 게임 속도는 3단계 설정에서 정한다) */
const SPEED_MPS = 10
/** 길 가운데에서 옆으로 벌어지는 폭 (m). 한 줄로 겹치지 않게 */
const SPREAD_M = 5
/** 처음 띄울 때 이 시간(초)에 걸쳐 나눠서 나온다 */
const FIRST_WAVE_S = 15
/** 본진에 닿은 몬스터가 다시 나오기까지 (초) */
const RESPAWN_S = 3

export class Swarm {
  readonly capacity: number
  count = 0
  /** 본진에 닿은 수 (누적) */
  arrivals = 0

  /** 화면에 쓸 결과: 월드 좌표가 아니라 로컬 (x 동쪽, y 북쪽), 높이는 따로 */
  readonly x: Float32Array
  readonly y: Float32Array
  /** 땅 높이 (m). 길 점마다 한 번 구해 두고 사이는 잇는다 */
  readonly z: Float32Array
  /** 바라보는 방향 (라디안, 로컬 x축에서 반시계) */
  readonly heading: Float32Array
  /** 1이면 맵 위에 있다 (0이면 나오기 기다리는 중: 그리지 않는다) */
  readonly alive: Uint8Array

  private readonly edge: Int32Array
  /** 1이면 길을 b → a로 걷는다 */
  private readonly rev: Uint8Array
  /** 길 시작 노드에서 걸어온 거리 (m) */
  private readonly s: Float32Array
  private readonly speed: Float32Array
  private readonly side: Float32Array
  private readonly delay: Float32Array
  private readonly blocked: Uint8Array

  /** 길마다 점까지 누적 길이 */
  private readonly cum: Float64Array[]
  /** 길마다 점 높이 (처음 지날 때 구한다) */
  private readonly heights: Array<Float32Array | undefined>
  private spawnable: number[] = []
  private flow: FlowField | null = null
  private cut = new Uint8Array(0)

  constructor(
    private readonly map: DefenseMap,
    private readonly lengths: Float64Array,
    capacity: number,
    private readonly groundAt: (x: number, y: number) => number,
  ) {
    this.capacity = capacity
    this.x = new Float32Array(capacity)
    this.y = new Float32Array(capacity)
    this.z = new Float32Array(capacity)
    this.heading = new Float32Array(capacity)
    this.alive = new Uint8Array(capacity)
    this.edge = new Int32Array(capacity)
    this.rev = new Uint8Array(capacity)
    this.s = new Float32Array(capacity)
    this.speed = new Float32Array(capacity)
    this.side = new Float32Array(capacity)
    this.delay = new Float32Array(capacity)
    this.blocked = new Uint8Array(capacity)
    this.cum = map.edges.map((e) => {
      const c = new Float64Array(e.points.length / 2)
      for (let k = 1; k < c.length; k++) c[k] = c[k - 1] + Math.hypot(e.points[k * 2] - e.points[k * 2 - 2], e.points[k * 2 + 1] - e.points[k * 2 - 1])
      return c
    })
    this.heights = new Array(map.edges.length)
  }

  /** 지형 타일이 새로 들어오면 높이를 다시 구하게 비운다 */
  resetHeights() {
    this.heights.fill(undefined)
  }

  private heightsOf(e: number): Float32Array {
    let h = this.heights[e]
    if (!h) {
      const pts = this.map.edges[e].points
      h = new Float32Array(pts.length / 2)
      for (let k = 0; k < h.length; k++) h[k] = this.groundAt(pts[k * 2], pts[k * 2 + 1])
      this.heights[e] = h
    }
    return h
  }

  /** 바리게이트가 바뀌면 새 길 지도로. 끊긴 길 위에 있던 몬스터는 돌아선다 */
  setFlow(flow: FlowField, cut: Set<number>) {
    this.flow = flow
    this.cut = new Uint8Array(this.map.edges.length)
    for (const i of cut) this.cut[i] = 1
    this.spawnable = this.map.entries.filter((v) => flow.next[v] >= 0)
    for (let i = 0; i < this.count; i++) {
      this.blocked[i] = 0
      if (this.alive[i] && this.cut[this.edge[i]]) {
        this.rev[i] ^= 1
        this.s[i] = this.lengths[this.edge[i]] - this.s[i]
      }
    }
  }

  /** 띄울 수를 바꾼다. 늘린 만큼은 FIRST_WAVE_S에 걸쳐 나눠 나온다 */
  setCount(n: number) {
    n = Math.min(n, this.capacity)
    for (let i = this.count; i < n; i++) {
      this.alive[i] = 0
      this.delay[i] = Math.random() * FIRST_WAVE_S
      this.speed[i] = SPEED_MPS * (0.75 + Math.random() * 0.5)
      this.side[i] = (Math.random() - 0.5) * SPREAD_M
    }
    this.count = n
  }

  private enterAt(i: number, node: number): boolean {
    const e = this.flow!.next[node]
    if (e < 0) return false
    this.edge[i] = e
    this.rev[i] = this.map.edges[e].a === node ? 0 : 1
    this.s[i] = 0
    return true
  }

  private spawn(i: number) {
    if (this.spawnable.length === 0) return
    const entry = this.spawnable[Math.floor(Math.random() * this.spawnable.length)]
    if (this.enterAt(i, entry)) {
      this.alive[i] = 1
      this.blocked[i] = 0
    }
  }

  step(dt: number) {
    const flow = this.flow
    if (!flow) return
    const { edges } = this.map
    for (let i = 0; i < this.count; i++) {
      if (!this.alive[i]) {
        this.delay[i] -= dt
        if (this.delay[i] <= 0) this.spawn(i)
        if (!this.alive[i]) continue
      }
      let e = this.edge[i]
      if (this.blocked[i]) {
        // 막힌 갈림길에서 기다리다가 길이 열리면 간다
        const node = this.rev[i] ? edges[e].a : edges[e].b
        const ne = flow.next[node]
        if (ne >= 0 && !this.cut[ne]) {
          this.blocked[i] = 0
          this.enterAt(i, node)
          e = this.edge[i]
        }
      } else {
        let s = this.s[i] + this.speed[i] * dt
        while (s >= this.lengths[e]) {
          s -= this.lengths[e]
          const node = this.rev[i] ? edges[e].a : edges[e].b
          if (node === flow.target) {
            this.arrivals++
            this.alive[i] = 0
            this.delay[i] = RESPAWN_S * Math.random()
            break
          }
          const ne = flow.next[node]
          if (ne < 0 || this.cut[ne]) {
            this.blocked[i] = 1
            s = this.lengths[e]
            break
          }
          this.edge[i] = ne
          this.rev[i] = edges[ne].a === node ? 0 : 1
          e = ne
        }
        this.s[i] = Math.min(s, this.lengths[e])
        if (!this.alive[i]) continue
      }
      this.place(i)
    }
  }

  /** 길 위 거리 → 좌표와 방향 (길 옆으로 조금 벌려서) */
  private place(i: number) {
    const e = this.edge[i]
    const pts = this.map.edges[e].points
    const cum = this.cum[e]
    const len = cum[cum.length - 1]
    const d = this.rev[i] ? len - this.s[i] : this.s[i]
    // d가 들어 있는 토막 (이진 탐색)
    let lo = 0
    let hi = cum.length - 1
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (cum[mid] <= d) lo = mid
      else hi = mid
    }
    const seg = cum[hi] - cum[lo]
    const t = seg > 0 ? (d - cum[lo]) / seg : 0
    const ax = pts[lo * 2]
    const ay = pts[lo * 2 + 1]
    let dx = pts[hi * 2] - ax
    let dy = pts[hi * 2 + 1] - ay
    const l = Math.hypot(dx, dy) || 1
    dx /= l
    dy /= l
    // 걷는 방향 기준 오른쪽으로 side만큼
    const sx = dy * this.side[i]
    const sy = -dx * this.side[i]
    this.x[i] = ax + (pts[hi * 2] - ax) * t + sx
    this.y[i] = ay + (pts[hi * 2 + 1] - ay) * t + sy
    const h = this.heightsOf(e)
    this.z[i] = h[lo] + (h[hi] - h[lo]) * t
    this.heading[i] = this.rev[i] ? Math.atan2(-dy, -dx) : Math.atan2(dy, dx)
  }
}
