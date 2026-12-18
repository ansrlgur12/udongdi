/**
 * 걸어 다니는 칸 지도 (길에 묶이지 않는 이동). 맵 원을 NAV_CELL_M 칸으로 나눈다.
 *  - solid: 건물 안 (아무도 못 간다)
 *  - tight: 건물 벽에서 clearance 안쪽 (몬스터는 못 간다. 폭 5m 안팎보다 좁은 틈으로는 몬스터가 들어오지 못하게)
 *  - 도로 선이 지나는 칸은 늘 열려 있다 (좁은 골목길이라도 길은 길. 길이 끊겨 몬스터가 본진에 못 가는 일이 없게)
 *  - 맵 원 밖은 solid
 * 길 지도(navField)는 정수 비용(곧게 10, 대각선 14)의 다익스트라. 같은 입력이면 어느 기기에서든 같다.
 */

export interface Nav {
  /** 칸 한 변 (m) */
  cell: number
  /** 가로·세로 칸 수 */
  n: number
  /** 칸 (0, 0)의 왼쪽 아래 모서리 좌표 */
  ox: number
  oy: number
  solid: Uint8Array
  /** 몬스터가 못 가는 칸 (solid 또는 tight) */
  monsterMask: Uint8Array
}

export interface WallShape {
  ring: number[]
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export const INF = 0x7fffffff

export function buildNav(radius: number, cell: number, clearance: number, walls: WallShape[], roads: Float64Array[]): Nav {
  const n = Math.ceil((radius * 2) / cell) + 2
  const ox = -(n * cell) / 2
  const oy = ox
  const N = n * n
  const solid = new Uint8Array(N)
  const tight = new Uint8Array(N)
  // 원 밖
  const r2 = radius * radius
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = ox + (i + 0.5) * cell
      const y = oy + (j + 0.5) * cell
      if (x * x + y * y > r2) solid[j * n + i] = 1
    }
  // 건물
  for (const w of walls) {
    const i0 = Math.max(0, Math.floor((w.minX - clearance - ox) / cell))
    const i1 = Math.min(n - 1, Math.floor((w.maxX + clearance - ox) / cell))
    const j0 = Math.max(0, Math.floor((w.minY - clearance - oy) / cell))
    const j1 = Math.min(n - 1, Math.floor((w.maxY + clearance - oy) / cell))
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const c = j * n + i
        if (solid[c]) continue
        const x = ox + (i + 0.5) * cell
        const y = oy + (j + 0.5) * cell
        const d = ringDist(w.ring, x, y)
        if (d === 0) solid[c] = 1
        else if (d < clearance) tight[c] = 1
      }
  }
  // 도로 선: 가운데 칸은 늘 열고, 옆 칸은 몬스터용 좁음만 푼다
  const step = cell / 2
  for (const pts of roads) {
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const ax = pts[k]
      const ay = pts[k + 1]
      const dx = pts[k + 2] - ax
      const dy = pts[k + 3] - ay
      const len = Math.sqrt(dx * dx + dy * dy)
      const steps = Math.max(1, Math.ceil(len / step))
      for (let s = 0; s <= steps; s++) {
        const x = ax + (dx * s) / steps
        const y = ay + (dy * s) / steps
        if (x * x + y * y > r2) continue
        const i = Math.floor((x - ox) / cell)
        const j = Math.floor((y - oy) / cell)
        if (i < 1 || j < 1 || i >= n - 1 || j >= n - 1) continue
        const c = j * n + i
        solid[c] = 0
        tight[c] = 0
        tight[c - 1] = 0
        tight[c + 1] = 0
        tight[c - n] = 0
        tight[c + n] = 0
      }
    }
  }
  const monsterMask = new Uint8Array(N)
  for (let c = 0; c < N; c++) monsterMask[c] = solid[c] | tight[c]
  return { cell, n, ox, oy, solid, monsterMask }
}

/** 점에서 윤곽까지 거리 (안이면 0) */
export function ringDist(ring: number[], x: number, y: number): number {
  let inside = false
  let best = Infinity
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const xi = ring[i]
    const yi = ring[i + 1]
    const xj = ring[j]
    const yj = ring[j + 1]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    const ex = xi - xj
    const ey = yi - yj
    const l2 = ex * ex + ey * ey
    let t = l2 > 0 ? ((x - xj) * ex + (y - yj) * ey) / l2 : 0
    if (t < 0) t = 0
    else if (t > 1) t = 1
    const px = xj + ex * t - x
    const py = yj + ey * t - y
    const d = px * px + py * py
    if (d < best) best = d
  }
  return inside ? 0 : Math.sqrt(best)
}

/** 점이 든 칸 (맵 밖이면 가장 가까운 가장자리 칸) */
export function cellOf(nav: Nav, x: number, y: number): number {
  let i = Math.floor((x - nav.ox) / nav.cell)
  let j = Math.floor((y - nav.oy) / nav.cell)
  if (i < 0) i = 0
  else if (i >= nav.n) i = nav.n - 1
  if (j < 0) j = 0
  else if (j >= nav.n) j = nav.n - 1
  return j * nav.n + i
}

export function cellCenter(nav: Nav, c: number, out: { x: number; y: number }) {
  const j = Math.floor(c / nav.n)
  const i = c - j * nav.n
  out.x = nav.ox + (i + 0.5) * nav.cell
  out.y = nav.oy + (j + 0.5) * nav.cell
  return out
}

/** (x, y)에서 가장 가까운 열린 칸 (maxCells 칸 안, 없으면 -1). 가까운 고리부터, 고리 안은 정해진 순서로 */
export function nearestOpen(nav: Nav, mask: Uint8Array, bar: Int32Array | null, x: number, y: number, maxCells: number): number {
  const c0 = cellOf(nav, x, y)
  const open = (c: number) => !mask[c] && (!bar || bar[c] < 0)
  if (open(c0)) return c0
  const j0 = Math.floor(c0 / nav.n)
  const i0 = c0 - j0 * nav.n
  for (let r = 1; r <= maxCells; r++) {
    let best = -1
    let bestD = Infinity
    for (let dj = -r; dj <= r; dj++)
      for (let di = -r; di <= r; di++) {
        if (Math.abs(di) !== r && Math.abs(dj) !== r) continue
        const i = i0 + di
        const j = j0 + dj
        if (i < 0 || j < 0 || i >= nav.n || j >= nav.n) continue
        const c = j * nav.n + i
        if (!open(c)) continue
        const d = di * di + dj * dj
        if (d < bestD) {
          bestD = d
          best = c
        }
      }
    if (best >= 0) return best
  }
  return -1
}

/** 선분 둘레 칸에 id를 적는다 (바리게이트: 칸 지름의 3/4 안쪽 칸) */
export function stampSegment(nav: Nav, bar: Int32Array, id: number, x1: number, y1: number, x2: number, y2: number) {
  const r = nav.cell * 0.75
  const i0 = Math.max(0, Math.floor((Math.min(x1, x2) - r - nav.ox) / nav.cell))
  const i1 = Math.min(nav.n - 1, Math.floor((Math.max(x1, x2) + r - nav.ox) / nav.cell))
  const j0 = Math.max(0, Math.floor((Math.min(y1, y2) - r - nav.oy) / nav.cell))
  const j1 = Math.min(nav.n - 1, Math.floor((Math.max(y1, y2) + r - nav.oy) / nav.cell))
  const dx = x2 - x1
  const dy = y2 - y1
  const l2 = dx * dx + dy * dy
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const x = nav.ox + (i + 0.5) * nav.cell
      const y = nav.oy + (j + 0.5) * nav.cell
      let t = l2 > 0 ? ((x - x1) * dx + (y - y1) * dy) / l2 : 0
      if (t < 0) t = 0
      else if (t > 1) t = 1
      const px = x1 + dx * t - x
      const py = y1 + dy * t - y
      if (px * px + py * py <= r * r) bar[j * nav.n + i] = id
    }
}

export interface NavField {
  cost: Int32Array
  /** 가장 가까운 목표의 id */
  goal: Int32Array
}

/**
 * 목표 칸들까지의 길 지도. mask 칸은 못 지나가고, 바리게이트 칸(bar ≥ 0)은
 * penalty < 0이면 막힘, 아니면 들어갈 때마다 penalty를 더한다. 목표 칸은 막힌 칸이어도 된다 (건물 벽).
 * 대각선은 양옆 두 칸이 다 열려 있을 때만 (모서리를 깎아 지나가지 않게).
 * maxCost를 주면 그보다 먼 칸은 닿지 않는 것으로 둔다 (가까운 곳만 빨리).
 */
export function navField(nav: Nav, seeds: Array<{ c: number; id: number }>, mask: Uint8Array, bar: Int32Array, penalty: number, maxCost = INF): NavField {
  const { n } = nav
  const N = n * n
  const cost = new Int32Array(N).fill(INF)
  const goal = new Int32Array(N).fill(-1)
  const heap = new Heap()
  for (const s of seeds) {
    if (cost[s.c] === 0) continue
    cost[s.c] = 0
    goal[s.c] = s.id
    heap.push(0, s.c)
  }
  const shut = (c: number) => mask[c] === 1 || bar[c] >= 0
  while (heap.size > 0) {
    const k = heap.topKey()
    const c = heap.pop()
    if (k > cost[c]) continue
    const j = Math.floor(c / n)
    const i = c - j * n
    for (let d = 0; d < 8; d++) {
      const di = DI[d]
      const dj = DJ[d]
      const ni = i + di
      const nj = j + dj
      if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue
      const nc = nj * n + ni
      if (mask[nc]) continue
      let w = d < 4 ? 10 : 14
      if (d >= 4 && (shut(j * n + ni) || shut(nj * n + i))) continue
      if (bar[nc] >= 0) {
        if (penalty < 0) continue
        w += penalty
      }
      const nk = k + w
      if (nk > maxCost) continue
      if (nk < cost[nc]) {
        cost[nc] = nk
        goal[nc] = goal[c]
        heap.push(nk, nc)
      }
    }
  }
  return { cost, goal }
}

/** 이웃 8칸 (앞 4칸은 곧게, 뒤 4칸은 대각선) */
export const DI = [1, -1, 0, 0, 1, -1, 1, -1]
export const DJ = [0, 0, 1, -1, 1, 1, -1, -1]

/** 칸 c에서 비용이 가장 낮은 이웃 칸 (같으면 앞 순서). 자기보다 낮은 게 없으면 -1 */
export function downhill(nav: Nav, f: NavField, mask: Uint8Array, bar: Int32Array, c: number, allowBar: boolean): number {
  const { n } = nav
  const j = Math.floor(c / n)
  const i = c - j * n
  let best = -1
  let bestK = mask[c] || bar[c] >= 0 ? INF : f.cost[c]
  const shut = (x: number) => mask[x] === 1 || bar[x] >= 0
  for (let d = 0; d < 8; d++) {
    const ni = i + DI[d]
    const nj = j + DJ[d]
    if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue
    const nc = nj * n + ni
    if (mask[nc] && f.cost[nc] !== 0) continue
    if (bar[nc] >= 0 && !allowBar) continue
    if (d >= 4 && (shut(j * n + ni) || shut(nj * n + i))) continue
    const k = f.cost[nc]
    if (k < bestK) {
      bestK = k
      best = nc
    }
  }
  return best
}

/** 칸 c의 비용. 막힌 칸에 서 있으면(바리게이트가 발밑에 생기는 등) 이웃 중 가장 낮은 값 */
export function costAt(nav: Nav, f: NavField, mask: Uint8Array, bar: Int32Array, c: number): number {
  if (!mask[c] && bar[c] < 0) return f.cost[c]
  const { n } = nav
  const j = Math.floor(c / n)
  const i = c - j * n
  let best = f.cost[c] === 0 ? 0 : INF
  for (let d = 0; d < 8; d++) {
    const ni = i + DI[d]
    const nj = j + DJ[d]
    if (ni < 0 || nj < 0 || ni >= n || nj >= n) continue
    const nc = nj * n + ni
    if (mask[nc] || bar[nc] >= 0) continue
    if (f.cost[nc] < best) best = f.cost[nc]
  }
  return best
}

/** 다익스트라용 이진 힙 (비용, 칸). 같은 비용이면 칸 번호가 작은 것부터 (정해진 순서) */
class Heap {
  keys = new Int32Array(1024)
  vals = new Int32Array(1024)
  size = 0
  push(k: number, v: number) {
    if (this.size === this.keys.length) {
      const nk = new Int32Array(this.size * 2)
      nk.set(this.keys)
      this.keys = nk
      const nv = new Int32Array(this.size * 2)
      nv.set(this.vals)
      this.vals = nv
    }
    let i = this.size++
    const K = this.keys
    const V = this.vals
    while (i > 0) {
      const p = (i - 1) >> 1
      if (K[p] < k || (K[p] === k && V[p] <= v)) break
      K[i] = K[p]
      V[i] = V[p]
      i = p
    }
    K[i] = k
    V[i] = v
  }
  topKey() {
    return this.keys[0]
  }
  pop(): number {
    const K = this.keys
    const V = this.vals
    const top = V[0]
    const k = K[--this.size]
    const v = V[this.size]
    let i = 0
    for (;;) {
      let c = i * 2 + 1
      if (c >= this.size) break
      if (c + 1 < this.size && (K[c + 1] < K[c] || (K[c + 1] === K[c] && V[c + 1] < V[c]))) c++
      if (K[c] > k || (K[c] === k && V[c] >= v)) break
      K[i] = K[c]
      V[i] = V[c]
      i = c
    }
    K[i] = k
    V[i] = v
    return top
  }
}
