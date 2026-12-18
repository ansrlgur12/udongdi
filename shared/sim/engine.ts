import type { StoreKind } from '../types'
import { BARRICADE_HALF_WIDTH_M } from '../defense'
import { SIM } from './config'
import { buildField, fieldCost, stepOnField, type Cut, type Cuts, type Field, type Goal } from './field'
import { randomInt } from './rng'
import { distToRing, distToSeg, edgeDir, inWall, nearestPos, posXY, type Pos, type World } from './world'

/**
 * 우동디 판 계산 (화면 없이 돈다). 폰·Node 시뮬레이터·서버 기록 확인이 같은 코드를 쓴다.
 *
 * 지키는 것 (같은 입력이면 어느 기기에서든 같은 결과):
 *  - 고정 틱 (SIM.tickHz). step 한 번 = 한 틱
 *  - 난수는 state.rng 하나 (rng.ts). Math.random 금지
 *  - 사칙연산과 Math.sqrt만. Math.hypot·sin·cos·atan2·pow 금지 (기기마다 끝자리가 다를 수 있다)
 *  - 플레이어가 하는 일은 모두 Command로만 들어온다. 화면은 state를 직접 바꾸지 않는다
 *  - 배열은 늘 같은 순서로 돈다 (Set·Map 순회로 판을 바꾸지 않는다)
 */

export type Mode = 'wave' | 'infinity'
export type Phase = 'prep' | 'wave' | 'rest' | 'won' | 'lost'

export interface PlayerState {
  /** 캐릭터가 서 있는 곳 (길 밖도 된다) */
  x: number
  y: number
  /** 캐릭터에서 가장 가까운 길 위 점 (몬스터가 노리는 곳, 길 지도 계산용) */
  pos: Pos
  hp: number
  money: number
  alive: boolean
  /** 본진 가게 번호 (아직 없으면 -1) */
  base: number
  /** 가는 곳 (없으면 null) */
  goal: Pos | null
  /** 조이스틱 방향 (-100~100 정수, 놓으면 null). 있으면 goal보다 먼저. 길에 묶이지 않고 그 방향으로 걷는다 */
  steer: { x: number; y: number } | null
  /** 점령하는 가게 (없으면 -1)와 가게 가까이 머문 시간 */
  capturing: number
  captureTime: number
}

export interface StoreState {
  /** 주인 (없으면 -1 = 회색) */
  owner: number
  hp: number
}

/** 일반 건물: 0 그대로, 1 타워, 2 병영 */
export interface BuildingState {
  kind: 0 | 1 | 2
  owner: number
  hp: number
  cooldown: number
  /** 병영: 뽑을 병력 수와 지금 뽑는 데 남은 시간 */
  queue: number
  produce: number
  /** 병영: 병력이 모이는 곳 */
  rally: Pos | null
}

export interface BarricadeState {
  owner: number
  alive: boolean
  /** 놓은 점 */
  at: Pos
  x: number
  y: number
  hp: number
  maxHp: number
  /** 이 바리게이트가 끊은 길 자리 */
  cuts: Array<{ e: number; o: number }>
  /** 길을 가로지르는 선 [x1, y1, x2, y2] (캐릭터가 넘지 못한다) */
  ends: [number, number, number, number]
}

export interface MonsterState {
  pos: Pos
  hp: number
  cooldown: number
  /** 0 보통, 아니면 보스 웨이브 번호 (10, 20) */
  boss: number
  /** 걸을 때 길 폭에서 서는 자리 (-1 왼쪽 끝 ~ 1 오른쪽 끝) */
  lane: number
  /** 길에서 가는 방향 (1: a→b, -1: b→a) */
  dir: number
  /** 바리게이트·건물에 들러붙은 자리 번호 (줄마다 길 폭만큼). -1이면 걷는 중 */
  slot: number
}

export interface TroopState {
  owner: number
  pos: Pos
  hp: number
  cooldown: number
  /** 모이는 곳 (병영의 rally) */
  home: number
}

export interface GameState {
  tick: number
  rng: number
  mode: Mode
  phase: Phase
  /** 지금 웨이브 (준비 시간에는 0) */
  wave: number
  /** 이번 단계(준비·정비)에 남은 시간 (초) */
  timer: number
  /** 이번 웨이브에서 아직 안 나온 몬스터 */
  toSpawn: number
  spawnAcc: number
  /** 몬스터가 나오는 외곽 노드 (웨이브가 지날수록 늘어난다) */
  zones: number[]
  zoneTurn: number
  /** 보스가 아직 안 나왔으면 그 웨이브 번호 */
  bossPending: number
  players: PlayerState[]
  stores: StoreState[]
  buildings: BuildingState[]
  barricades: BarricadeState[]
  monsters: MonsterState[]
  troops: TroopState[]
  /** 잡은 몬스터 (기록용) */
  kills: number
  /** 웨이브 물량 배수 (혼자 1, 둘이면 2) */
  crowd: number
  /** 웨이브 모드에서 이 웨이브까지 막으면 승리 (4단계 첫 플레이판은 10) */
  lastWave: number
  /** 보스를 내보내나 (4단계 첫 플레이판은 안 낸다) */
  bosses: boolean
}

export type Command =
  | { tick: number; player: number; kind: 'move'; e: number; o: number }
  | { tick: number; player: number; kind: 'steer'; x: number; y: number }
  | { tick: number; player: number; kind: 'capture'; store: number }
  | { tick: number; player: number; kind: 'barricade'; e: number; o: number }
  | { tick: number; player: number; kind: 'demolish'; barricade: number }
  | { tick: number; player: number; kind: 'tower'; building: number }
  | { tick: number; player: number; kind: 'barracks'; building: number }
  | { tick: number; player: number; kind: 'troop'; building: number }
  | { tick: number; player: number; kind: 'rally'; building: number; e: number; o: number }

export const DT = 1 / SIM.tickHz

/** 판 하나: 상태 + 다시 만들 수 있는 계산 거리(길 지도). 길 지도는 상태에서 언제든 다시 만들 수 있어 저장하지 않는다 */
export interface Game {
  world: World
  state: GameState
  cache: Cache
}

interface Cache {
  cuts: Cuts
  /** 몬스터 길 지도: 1 노출된 캐릭터, 2 노출된 건물, 3 본진 (바리게이트를 비싼 길로) */
  players: Field | null
  structures: Field | null
  base: Field | null
  /** 캐릭터·병력이 가는 곳별 지도 (바리게이트 무시) */
  walk: Map<string, Field>
  /** 캐릭터가 마지막으로 있던 길 (바뀌면 1번 지도를 다시) */
  playerEdges: string
  dirty: boolean
}

export function createGame(world: World, opts: { seed: number; mode?: Mode; players?: number; lastWave?: number; bosses?: boolean }): Game {
  const n = opts.players ?? 1
  const start: Pos = startPos(world)
  const startXY = { x: 0, y: 0 }
  posXY(world, start.e, start.o, startXY)
  const state: GameState = {
    tick: 0,
    rng: opts.seed | 0,
    mode: opts.mode ?? 'wave',
    phase: 'prep',
    wave: 0,
    timer: SIM.prepSeconds,
    toSpawn: 0,
    spawnAcc: 0,
    zones: [],
    zoneTurn: 0,
    bossPending: 0,
    players: Array.from({ length: n }, () => ({
      x: startXY.x,
      y: startXY.y,
      pos: { ...start },
      hp: SIM.player.hp,
      money: SIM.startMoney,
      alive: true,
      base: -1,
      goal: null,
      steer: null,
      capturing: -1,
      captureTime: 0,
    })),
    stores: world.stores.map(() => ({ owner: -1, hp: 0 })),
    buildings: world.buildings.map(() => ({ kind: 0, owner: -1, hp: 0, cooldown: 0, queue: 0, produce: 0, rally: null })),
    barricades: [],
    monsters: [],
    troops: [],
    kills: 0,
    crowd: n,
    lastWave: opts.lastWave ?? SIM.waveModeWaves,
    bosses: opts.bosses ?? true,
  }
  return { world, state, cache: emptyCache(world) }
}

/** 저장해 둔 상태로 판을 다시 연다 (자동 저장 불러오기) */
export function loadGame(world: World, state: GameState): Game {
  return { world, state, cache: emptyCache(world) }
}

function emptyCache(world: World): Cache {
  return { cuts: new Array(world.edgeLen.length), players: null, structures: null, base: null, walk: new Map(), playerEdges: '', dirty: true }
}

/** 캐릭터가 생겨나는 곳: 맵 중심 노드 */
function startPos(world: World): Pos {
  const e = world.adj[world.center][0]
  return { e, o: world.edgeA[e] === world.center ? 0 : world.edgeLen[e] }
}

// ── 명령 ──────────────────────────────────────────────────────

const validPos = (world: World, e: number, o: number) => Number.isInteger(e) && e >= 0 && e < world.edgeLen.length && o >= 0 && o <= world.edgeLen[e]

/** 명령 하나를 지금 상태에 적용한다. 할 수 없는 명령(돈 부족 등)은 그냥 무시한다. 적용했으면 true */
export function applyCommand(game: Game, cmd: Command): boolean {
  const { world, state } = game
  const p = state.players[cmd.player]
  if (!p || !p.alive || state.phase === 'won' || state.phase === 'lost') return false
  switch (cmd.kind) {
    case 'move': {
      if (!validPos(world, cmd.e, cmd.o)) return false
      p.goal = { e: cmd.e, o: cmd.o }
      p.steer = null
      p.capturing = -1
      p.captureTime = 0
      return true
    }
    case 'steer': {
      const ok = (v: number) => Number.isInteger(v) && v >= -100 && v <= 100
      if (!ok(cmd.x) || !ok(cmd.y)) return false
      p.steer = cmd.x === 0 && cmd.y === 0 ? null : { x: cmd.x, y: cmd.y }
      if (p.steer) p.goal = null
      return true
    }
    case 'capture': {
      const store = world.stores[cmd.store]
      const st = state.stores[cmd.store]
      if (!store || st.owner === cmd.player) return false
      const cost = p.base < 0 ? 0 : SIM.stores[store.kind].captureCost
      if (p.money < cost) return false
      // 가게 가까이면 그 자리에서, 아니면 가게 앞 길까지 걸어가서 (바리게이트에 막혀 못 가면 안 된다)
      const near = inCaptureRange(world, p, cmd.store)
      if (!near) {
        refresh(game)
        if (fieldCost(world, walkField(game, store.access), game.cache.cuts, p.pos) === Infinity) return false
      }
      p.goal = near ? null : { ...store.access }
      p.capturing = cmd.store
      p.captureTime = 0
      return true
    }
    case 'barricade': {
      if (!validPos(world, cmd.e, cmd.o) || p.money < SIM.barricade.cost) return false
      const b = makeBarricade(world, cmd.player, cmd.e, cmd.o)
      p.money -= SIM.barricade.cost
      state.barricades.push(b)
      game.cache.dirty = true
      return true
    }
    case 'demolish': {
      const b = state.barricades[cmd.barricade]
      if (!b || !b.alive || b.owner !== cmd.player) return false
      b.alive = false
      p.money += Math.floor(SIM.barricade.cost * SIM.barricade.refund)
      game.cache.dirty = true
      return true
    }
    case 'tower':
    case 'barracks': {
      const b = state.buildings[cmd.building]
      const cost = cmd.kind === 'tower' ? SIM.tower.cost : SIM.barracks.cost
      if (!b || b.kind !== 0 || p.money < cost || !inBuildRange(world, p, cmd.building)) return false
      p.money -= cost
      b.kind = cmd.kind === 'tower' ? 1 : 2
      b.owner = cmd.player
      b.hp = cmd.kind === 'tower' ? SIM.tower.hp : SIM.barracks.hp
      b.cooldown = 0
      b.queue = 0
      b.produce = 0
      b.rally = cmd.kind === 'barracks' ? { ...world.buildings[cmd.building].access } : null
      game.cache.dirty = true
      return true
    }
    case 'troop': {
      const b = state.buildings[cmd.building]
      if (!b || b.kind !== 2 || b.owner !== cmd.player || p.money < SIM.troop.cost) return false
      p.money -= SIM.troop.cost
      if (b.queue === 0) b.produce = SIM.troop.buildSeconds
      b.queue++
      return true
    }
    case 'rally': {
      const b = state.buildings[cmd.building]
      if (!b || b.kind !== 2 || b.owner !== cmd.player || !validPos(world, cmd.e, cmd.o)) return false
      b.rally = { e: cmd.e, o: cmd.o }
      return true
    }
  }
}

/** 길 위 점에 놓는 바리게이트 선의 양 끝 [x1, y1, x2, y2] (길에 수직, 큰길은 넓게) */
export function barricadeEnds(world: World, e: number, o: number): [number, number, number, number] {
  const at = { x: 0, y: 0 }
  posXY(world, e, o, at)
  const { dx, dy } = edgeDir(world, e, o)
  const half = world.edgeMajor[e] ? BARRICADE_HALF_WIDTH_M.major : BARRICADE_HALF_WIDTH_M.minor
  return [at.x + dy * half, at.y - dx * half, at.x - dy * half, at.y + dx * half]
}

/** 길 위 점에 길을 가로지르는 바리게이트. 그 선과 만나는 길(나란한 차선 포함)은 모두 끊긴다 */
function makeBarricade(world: World, owner: number, e: number, o: number): BarricadeState {
  const at = { x: 0, y: 0 }
  posXY(world, e, o, at)
  const [x1, y1, x2, y2] = barricadeEnds(world, e, o)
  const cuts: Array<{ e: number; o: number }> = [{ e, o }]
  const minX = Math.min(x1, x2)
  const maxX = Math.max(x1, x2)
  const minY = Math.min(y1, y2)
  const maxY = Math.max(y1, y2)
  for (let i = 0; i < world.edgePts.length; i++) {
    if (i === e) continue
    const pts = world.edgePts[i]
    const cum = world.edgeCum[i]
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const ax = pts[k]
      const ay = pts[k + 1]
      const bx = pts[k + 2]
      const by = pts[k + 3]
      if (Math.max(ax, bx) < minX || Math.min(ax, bx) > maxX || Math.max(ay, by) < minY || Math.min(ay, by) > maxY) continue
      // 선분 교차: a + t(b-a) = p1 + u(p2-p1)
      const rx = bx - ax
      const ry = by - ay
      const sx = x2 - x1
      const sy = y2 - y1
      const den = rx * sy - ry * sx
      if (den === 0) continue
      const t = ((x1 - ax) * sy - (y1 - ay) * sx) / den
      const u = ((x1 - ax) * ry - (y1 - ay) * rx) / den
      if (t < 0 || t > 1 || u < 0 || u > 1) continue
      cuts.push({ e: i, o: cum[k / 2] + (cum[k / 2 + 1] - cum[k / 2]) * t })
      break
    }
  }
  return { owner, alive: true, at: { e, o }, x: at.x, y: at.y, hp: SIM.barricade.hp, maxHp: SIM.barricade.hp, cuts, ends: [x1, y1, x2, y2] }
}

// ── 한 틱 ─────────────────────────────────────────────────────

/** 판을 한 틱 진행한다. 이 틱에 넣을 명령을 먼저 적용한다 */
export function step(game: Game, commands: Command[] = []): void {
  const { state } = game
  if (state.phase === 'won' || state.phase === 'lost') return
  for (const c of commands) applyCommand(game, c)
  refresh(game)
  phaseTick(game)
  income(game)
  movePlayers(game)
  refresh(game)
  moveMonsters(game)
  structuresAct(game)
  troopsAct(game)
  cleanup(game)
  state.tick++
}

/** 바리게이트·건물·캐릭터 위치가 바뀌었으면 길 지도를 다시 만든다 */
function refresh(game: Game) {
  const { world, state, cache } = game
  const edges = state.players.map((p) => (p.alive ? p.pos.e : -1)).join(',')
  if (!cache.dirty && edges === cache.playerEdges && cache.players) return
  if (cache.dirty) {
    cache.walk.clear()
    cache.cuts = new Array(world.edgeLen.length)
    state.barricades.forEach((b, i) => {
      if (!b.alive) return
      for (const c of b.cuts) (cache.cuts[c.e] ??= []).push({ o: c.o, b: i } satisfies Cut)
    })
    const goals: Goal[] = []
    state.stores.forEach((s, i) => {
      if (s.owner >= 0) goals.push({ ...world.stores[i].access, id: i })
    })
    state.buildings.forEach((b, i) => {
      if (b.kind !== 0) goals.push({ ...world.buildings[i].access, id: 100000 + i })
    })
    cache.structures = buildField(world, goals, cache.cuts, 1, 0)
    const bases: Goal[] = []
    state.players.forEach((p) => {
      if (p.base >= 0 && state.stores[p.base].owner >= 0) bases.push({ ...world.stores[p.base].access, id: p.base })
    })
    // 본진이 없으면(점령 전) 맵 중심으로
    if (bases.length === 0) bases.push({ ...startPos(world), id: -1 })
    cache.base = buildField(world, bases, cache.cuts, 2, SIM.barricadePenalty)
  }
  if (cache.dirty || edges !== cache.playerEdges || !cache.players) {
    const goals: Goal[] = []
    state.players.forEach((p, i) => {
      if (p.alive) goals.push({ ...p.pos, id: i })
    })
    cache.players = buildField(world, goals, cache.cuts, 1, 0)
    cache.playerEdges = edges
  }
  cache.dirty = false
}

function walkField(game: Game, to: Pos): Field {
  const key = `${to.e}:${to.o}`
  let f = game.cache.walk.get(key)
  if (!f) {
    if (game.cache.walk.size > 64) game.cache.walk.clear()
    // 캐릭터도 바리게이트를 넘지 못한다
    f = buildField(game.world, [{ ...to, id: 0 }], game.cache.cuts, 1, 0)
    game.cache.walk.set(key, f)
  }
  return f
}

function phaseTick(game: Game) {
  const { state, world } = game
  if (state.phase === 'prep' || state.phase === 'rest') {
    state.timer -= DT
    if (state.timer <= 0) startWave(game)
    return
  }
  // 웨이브: 정한 시간에 걸쳐 몬스터를 내보낸다 (살아 있는 수 상한)
  if (state.toSpawn > 0 || state.bossPending) {
    const total = waveCount(state.wave, state.crowd)
    state.spawnAcc += total / (SIM.wave.spawnSeconds * SIM.tickHz)
    while (state.spawnAcc >= 1 && state.toSpawn > 0 && state.monsters.length < SIM.wave.aliveCap) {
      state.spawnAcc -= 1
      state.toSpawn--
      spawnMonster(game, 0)
    }
    if (state.toSpawn === 0 && state.bossPending && state.monsters.length < SIM.wave.aliveCap) {
      spawnMonster(game, state.bossPending)
      state.bossPending = 0
    }
    if (state.spawnAcc > 1) state.spawnAcc = 1
  } else if (state.monsters.length === 0) {
    // 웨이브를 다 막았다
    if (state.mode === 'wave' && state.wave >= state.lastWave) {
      state.phase = 'won'
      return
    }
    state.phase = 'rest'
    state.timer = SIM.restSeconds
  }
  void world
}

/** 반복 곱셈 (Math.pow는 기기마다 끝자리가 다를 수 있다) */
function grow(base: number, rate: number, times: number): number {
  let v = base
  for (let i = 0; i < times; i++) v *= rate
  return v
}

export const waveCount = (wave: number, crowd: number) => Math.round(grow(SIM.wave.firstCount, SIM.wave.countGrowth, wave - 1) * crowd)
export const monsterHp = (wave: number) => Math.round(grow(SIM.monster.hp, SIM.monster.hpGrowth, wave - 1))

function startWave(game: Game) {
  const { state, world } = game
  state.wave++
  state.phase = 'wave'
  state.toSpawn = waveCount(state.wave, state.crowd)
  state.spawnAcc = 0
  state.bossPending = state.bosses && SIM.bosses[state.wave] ? state.wave : 0
  // 스폰 구역: 웨이브가 지날수록 늘어난다. 새 구역은 외곽 노드에서 난수로
  const want = Math.min(SIM.wave.zonesFirst + (state.wave - 1) * SIM.wave.zonesPerWave, world.entries.length)
  while (state.zones.length < want) {
    const left = world.entries.filter((v) => !state.zones.includes(v))
    state.zones.push(left[randomInt(state, left.length)])
  }
}

function spawnMonster(game: Game, boss: number) {
  const { state, world } = game
  if (state.zones.length === 0) return
  const node = state.zones[state.zoneTurn % state.zones.length]
  state.zoneTurn++
  const e = world.adj[node][0]
  const pos = { e, o: world.edgeA[e] === node ? 0 : world.edgeLen[e] }
  const b = boss ? SIM.bosses[boss] : null
  const lane = (randomInt(state, 201) - 100) / 100
  state.monsters.push({ pos, hp: b ? b.hp : monsterHp(state.wave), cooldown: 0, boss, lane, dir: pos.o === 0 ? 1 : -1, slot: -1 })
}

function income(game: Game) {
  const { state, world } = game
  if (state.phase === 'prep' && state.players.every((p) => p.base < 0)) return
  state.stores.forEach((s, i) => {
    if (s.owner >= 0) state.players[s.owner].money += SIM.stores[world.stores[i].kind].income * DT
  })
}

/** 가게 가운데 점에서 captureRange 안이거나, 가게 앞 길 점에 닿았으면 점령할 수 있다 */
export function inCaptureRange(world: World, p: PlayerState, store: number): boolean {
  const s = world.stores[store]
  const px = p.x
  const py = p.y
  const r = SIM.player.captureRange
  if (dist2(px, py, s.x, s.y) <= r * r) return true
  if (s.building && distToRing(s.building.ring, px, py) <= SIM.player.captureWallRange) return true
  posXY(world, s.access.e, s.access.o, scratch)
  return dist2(px, py, scratch.x, scratch.y) <= ACCESS_REACH_M * ACCESS_REACH_M
}
const ACCESS_REACH_M = 10

/** 타워·병영을 지을 만큼 건물 가까이 있나 (윤곽을 모르면 가운데 점에서 buildRange + 10m) */
export function inBuildRange(world: World, p: PlayerState, building: number): boolean {
  const w = world.buildings[building]
  if (!w) return false
  const r = SIM.player.buildRange
  if (w.ring) return distToRing(w.ring, p.x, p.y) <= r
  return dist2(p.x, p.y, w.x, w.y) <= (r + 10) * (r + 10)
}

/** 캐릭터 기준 길 점을 찾는 거리 (이보다 멀리 길에서 떨어질 수는 없다) */
const ANCHOR_M = 120

/** 조이스틱: 그 방향으로 자유롭게 걷는다 (맵 원 안에서). 기준 길 점은 가장 가까운 (맵 중심과 이어진) 길 */
function freeMove(game: Game, p: PlayerState, dist: number) {
  const { world } = game
  const st = p.steer!
  const l = Math.sqrt(st.x * st.x + st.y * st.y)
  let nx = p.x + (st.x / l) * dist
  let ny = p.y + (st.y / l) * dist
  const r = world.map.radiusM
  const d2 = nx * nx + ny * ny
  if (d2 > r * r) {
    const k = r / Math.sqrt(d2)
    nx *= k
    ny *= k
  }
  // 막히면 벽을 따라 미끄러진다 (x만, y만 움직여 본다)
  if (tryMove(game, p, nx, ny)) return
  if (nx !== p.x && tryMove(game, p, nx, p.y)) return
  if (ny !== p.y) tryMove(game, p, p.x, ny)
}

/** (nx, ny)로 갈 수 있으면 간다: 건물 벽 안, 바리게이트 너머, 길에서 너무 먼 곳은 못 간다 */
function tryMove(game: Game, p: PlayerState, nx: number, ny: number): boolean {
  const { world, state } = game
  if (inWall(world, nx, ny) && !inWall(world, p.x, p.y)) return false
  const rad = SIM.player.radius
  for (const b of state.barricades) {
    if (!b.alive) continue
    const [x1, y1, x2, y2] = b.ends
    if (crosses(p.x, p.y, nx, ny, x1, y1, x2, y2)) return false
    const dNew = distToSeg(nx, ny, x1, y1, x2, y2)
    if (dNew < rad && dNew < distToSeg(p.x, p.y, x1, y1, x2, y2)) return false
  }
  const near = nearestPos(world, nx, ny, ANCHOR_M, (e) => world.mainEdge[e] === 1)
  // 길에서 너무 멀어지는 쪽으로는 가지 않는다
  if (!near) return false
  p.x = nx
  p.y = ny
  p.pos = near.pos
  return true
}

/** 선분 p1-p2와 q1-q2가 서로 가로지르나 */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx)
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx)
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

function movePlayers(game: Game) {
  const { state, world } = game
  state.players.forEach((p, i) => {
    if (!p.alive) return
    if (p.steer) freeMove(game, p, SIM.player.speed * DT)
    else if (p.goal) {
      const f = walkField(game, p.goal)
      // 바리게이트가 생겨 갈 수 없게 되면 그만 간다
      if (fieldCost(world, f, game.cache.cuts, p.pos) === Infinity) {
        p.goal = null
        if (p.capturing >= 0 && !inCaptureRange(world, p, p.capturing)) p.capturing = -1
        return
      }
      const r = stepOnField(world, f, game.cache.cuts, p.pos, SIM.player.speed * DT)
      if (r.goal) p.goal = null
      posXY(world, p.pos.e, p.pos.o, scratch)
      p.x = scratch.x
      p.y = scratch.y
    }
    if (p.capturing < 0) return
    const s = p.capturing
    if (!inCaptureRange(world, p, s)) {
      // 아직 걸어가는 중이면 기다리고, 아니면(조이스틱으로 벗어남) 점령을 멈춘다
      p.captureTime = 0
      if (!p.goal) p.capturing = -1
      return
    }
    p.goal = null
    p.captureTime += DT
    if (p.captureTime + 1e-9 < SIM.player.captureSeconds) return
    const kind: StoreKind = world.stores[s].kind
    const cost = p.base < 0 ? 0 : SIM.stores[kind].captureCost
    if (p.money >= cost && state.stores[s].owner !== i) {
      p.money -= cost
      state.stores[s].owner = i
      state.stores[s].hp = SIM.stores[kind].hp
      if (p.base < 0 || state.stores[p.base].owner !== i) {
        p.base = s
        for (let k = 0; k < SIM.freeTroops; k++) state.troops.push(newTroop(i, world.stores[s].access, -1 - s))
      }
      game.cache.dirty = true
    }
    p.capturing = -1
    p.captureTime = 0
  })
}

function newTroop(owner: number, at: Pos, home: number): TroopState {
  return { owner, pos: { ...at }, hp: SIM.troop.hp, cooldown: 0, home }
}

/** 몬스터·병력 위치 (그리기·사거리 계산용, 틱마다 다시) */
const scratch = { x: 0, y: 0 }

/**
 * 몬스터가 서 있는 실제 자리: 길 점에서 길 폭으로 비켜 선다.
 * 걸을 땐 자기 자리(lane), 들러붙으면 줄마다 길 폭만큼 나란히, 다음 줄은 뒤로
 */
export function monsterPoint(world: World, m: MonsterState, out: { x: number; y: number }) {
  posXY(world, m.pos.e, m.pos.o, out)
  const { dx, dy } = edgeDir(world, m.pos.e, m.pos.o)
  const width = world.edgeMajor[m.pos.e] ? SIM.monster.roadWidth.major : SIM.monster.roadWidth.minor
  let side: number
  let back = 0
  if (m.slot >= 0) {
    const per = perRow(world, m.pos.e)
    const row = Math.floor(m.slot / per)
    const col = m.slot - row * per
    side = (col - (per - 1) / 2) * SIM.monster.spacing
    back = row * SIM.monster.spacing
  } else side = m.lane * (width / 2 - 0.8)
  // 옆: 가는 방향의 오른쪽 (dy, -dx). 뒤: 가는 방향 반대
  out.x += dy * side - dx * m.dir * back
  out.y += -dx * side - dy * m.dir * back
}

/** 한 줄에 나란히 들러붙는 몬스터 수 */
function perRow(world: World, e: number): number {
  const width = world.edgeMajor[e] ? SIM.monster.roadWidth.major : SIM.monster.roadWidth.minor
  return Math.max(2, Math.floor(width / SIM.monster.spacing))
}

function monsterXY(game: Game): Float64Array {
  const { state, world } = game
  const xy = new Float64Array(state.monsters.length * 2)
  state.monsters.forEach((m, i) => {
    monsterPoint(world, m, scratch)
    xy[i * 2] = scratch.x
    xy[i * 2 + 1] = scratch.y
  })
  return xy
}

const dist2 = (ax: number, ay: number, bx: number, by: number) => (ax - bx) * (ax - bx) + (ay - by) * (ay - by)

/**
 * 몬스터: 가는 길에 마주친 병력·캐릭터를 먼저 때리고, 아니면 목표 순서대로 간다
 *  1 바리게이트 밖에 나온 캐릭터 → 2 막히지 않은 건물(본진·가게·타워·병영) → 3 본진 가는 길의 첫 바리게이트
 * 보스는 사거리 안의 가장 가까운 것(건물·바리게이트·병력·캐릭터)을 먼저 쏜다.
 */
function moveMonsters(game: Game) {
  const { state, world, cache } = game
  // 때릴 수 있는 유닛 위치
  const unitXY: number[] = []
  const unitRef: Array<{ kind: 'player' | 'troop'; i: number }> = []
  state.players.forEach((p, i) => {
    if (!p.alive) return
    unitXY.push(p.x, p.y)
    unitRef.push({ kind: 'player', i })
  })
  state.troops.forEach((t, i) => {
    posXY(world, t.pos.e, t.pos.o, scratch)
    unitXY.push(scratch.x, scratch.y)
    unitRef.push({ kind: 'troop', i })
  })
  const reach2 = SIM.monster.reach * SIM.monster.reach
  /** 바리게이트·건물·캐릭터마다 이번 틱에 들러붙은 몬스터 수 (자리 번호) */
  const crowd = new Map<number, number>()
  const takeSlot = (m: MonsterState, key: number): boolean => {
    const k = crowd.get(key) ?? 0
    crowd.set(key, k + 1)
    m.slot = k
    return Math.floor(k / perRow(world, m.pos.e)) < SIM.monster.attackRows
  }
  for (const m of state.monsters) {
    if (m.hp <= 0) continue
    m.cooldown -= DT
    m.slot = -1
    monsterPoint(world, m, scratch)
    const mx = scratch.x
    const my = scratch.y
    const boss = m.boss ? SIM.bosses[m.boss] : null
    const damage = boss ? boss.damage : SIM.monster.damage
    const cooldown = boss ? boss.cooldown : SIM.monster.cooldown

    if (boss && bossShoot(game, m, mx, my, boss.range, unitXY, unitRef)) continue

    // 근처 병력·캐릭터
    let hit = -1
    let hitD = reach2
    for (let k = 0; k < unitRef.length; k++) {
      const d = dist2(mx, my, unitXY[k * 2], unitXY[k * 2 + 1])
      if (d <= hitD) {
        hitD = d
        hit = k
      }
    }
    if (hit >= 0) {
      if (m.cooldown <= 0) {
        damageUnit(game, unitRef[hit], damage)
        m.cooldown = cooldown
      }
      continue
    }

    // 목표 고르기: 닿을 수 있는 첫 지도
    let field = cache.players!
    if (fieldCost(world, field, cache.cuts, m.pos) === Infinity) {
      field = cache.structures!
      if (fieldCost(world, field, cache.cuts, m.pos) === Infinity) field = cache.base!
    }
    const speed = boss ? boss.speed : SIM.monster.speed
    const fromE = m.pos.e
    const fromO = m.pos.o
    const r = stepOnField(world, field, cache.cuts, m.pos, speed * DT, SIM.monster.reach)
    if (m.pos.e !== fromE) m.dir = m.pos.o < world.edgeLen[m.pos.e] / 2 ? 1 : -1
    else if (m.pos.o !== fromO) m.dir = m.pos.o > fromO ? 1 : -1
    // 들러붙기: 같은 대상에 붙은 몬스터는 길 폭에 나란히, 넘치면 뒷줄 (앞 몇 줄만 때린다)
    let front = true
    if (r.blockedBy >= 0) front = takeSlot(m, r.blockedBy * 4)
    else if (r.goal && field !== cache.players) front = takeSlot(m, r.goal.id * 4 + 1)
    else if (r.goal) front = takeSlot(m, r.goal.id * 4 + 2)
    if (m.cooldown > 0 || !front) continue
    if (r.blockedBy >= 0) {
      damageBarricade(game, r.blockedBy, damage)
      m.cooldown = cooldown
    } else if (r.goal && field !== cache.players) {
      damageStructure(game, r.goal.id, damage)
      m.cooldown = cooldown
    } else if (r.goal && state.players[r.goal.id]?.alive) {
      // 캐릭터 가까운 길에 닿았다: 캐릭터가 길 밖에 있어도 때린다 (길 밖에 숨어 버티지 못하게)
      damageUnit(game, { kind: 'player', i: r.goal.id }, damage)
      m.cooldown = cooldown
    }
  }
}

function bossShoot(game: Game, m: MonsterState, mx: number, my: number, range: number, unitXY: number[], unitRef: Array<{ kind: 'player' | 'troop'; i: number }>): boolean {
  const { state, world } = game
  const r2 = range * range
  let best = r2
  let target: (() => void) | null = null
  const boss = SIM.bosses[m.boss]
  for (let k = 0; k < unitRef.length; k++) {
    const d = dist2(mx, my, unitXY[k * 2], unitXY[k * 2 + 1])
    if (d <= best) {
      best = d
      const ref = unitRef[k]
      target = () => damageUnit(game, ref, boss.damage)
    }
  }
  state.stores.forEach((s, i) => {
    if (s.owner < 0) return
    const d = dist2(mx, my, world.stores[i].x, world.stores[i].y)
    if (d <= best) {
      best = d
      target = () => damageStructure(game, i, boss.damage)
    }
  })
  state.buildings.forEach((b, i) => {
    if (b.kind === 0) return
    const d = dist2(mx, my, world.buildings[i].x, world.buildings[i].y)
    if (d <= best) {
      best = d
      target = () => damageStructure(game, 100000 + i, boss.damage)
    }
  })
  state.barricades.forEach((b, i) => {
    if (!b.alive) return
    const d = dist2(mx, my, b.x, b.y)
    if (d <= best) {
      best = d
      target = () => damageBarricade(game, i, boss.damage)
    }
  })
  if (!target) return false
  if (m.cooldown <= 0) {
    ;(target as () => void)()
    m.cooldown = boss.cooldown
  }
  return true
}

function damageUnit(game: Game, ref: { kind: 'player' | 'troop'; i: number }, damage: number) {
  const { state } = game
  if (ref.kind === 'troop') {
    state.troops[ref.i].hp -= damage
    return
  }
  const p = state.players[ref.i]
  p.hp -= damage
  if (p.hp <= 0 && p.alive) {
    p.alive = false
    p.hp = 0
    game.cache.dirty = true
    // 혼자면 끝. 둘이면 남은 사람이 버틴다
    if (state.players.every((q) => !q.alive)) state.phase = 'lost'
  }
}

/** id: 가게 번호, 또는 100000 + 일반 건물 번호 */
function damageStructure(game: Game, id: number, damage: number) {
  const { state } = game
  if (id >= 100000) {
    const b = state.buildings[id - 100000]
    if (b.kind === 0) return
    b.hp -= damage
    if (b.hp <= 0) {
      b.kind = 0
      b.owner = -1
      b.hp = 0
      b.queue = 0
      game.cache.dirty = true
    }
    return
  }
  const s = state.stores[id]
  if (s.owner < 0) return
  s.hp -= damage
  if (s.hp <= 0) {
    const owner = s.owner
    s.owner = -1
    s.hp = 0
    game.cache.dirty = true
    // 본진이 무너지면 판이 끝난다
    if (state.players[owner].base === id) state.phase = 'lost'
  }
}

function damageBarricade(game: Game, i: number, damage: number) {
  const b = game.state.barricades[i]
  if (!b.alive) return
  b.hp -= damage
  if (b.hp <= 0) {
    b.alive = false
    b.hp = 0
    game.cache.dirty = true
  }
}

/** 타워 사격, 병영 생산, 바리게이트 자동 회복 */
function structuresAct(game: Game) {
  const { state, world } = game
  const xy = monsterXY(game)
  state.buildings.forEach((b, i) => {
    if (b.kind === 1) {
      b.cooldown -= DT
      if (b.cooldown > 0) return
      const t = nearestMonster(state, xy, world.buildings[i].x, world.buildings[i].y, SIM.tower.range)
      if (t >= 0) {
        hitMonster(game, t, SIM.tower.damage, b.owner)
        b.cooldown = SIM.tower.cooldown
      }
    } else if (b.kind === 2 && b.queue > 0) {
      b.produce -= DT
      if (b.produce <= 0) {
        b.queue--
        state.troops.push(newTroop(b.owner, world.buildings[i].access, i))
        b.produce = b.queue > 0 ? SIM.troop.buildSeconds : 0
      }
    }
  })
  for (const b of state.barricades) {
    if (b.alive && b.hp < b.maxHp) b.hp = Math.min(b.maxHp, b.hp + b.maxHp * SIM.barricade.regenPerSecond * DT)
  }
}

function nearestMonster(state: GameState, xy: Float64Array, x: number, y: number, range: number): number {
  let best = range * range
  let hit = -1
  for (let k = 0; k < state.monsters.length; k++) {
    if (state.monsters[k].hp <= 0) continue
    const d = dist2(x, y, xy[k * 2], xy[k * 2 + 1])
    if (d <= best) {
      best = d
      hit = k
    }
  }
  return hit
}

function hitMonster(game: Game, k: number, damage: number, owner: number) {
  const { state } = game
  const m = state.monsters[k]
  m.hp -= damage
  if (m.hp <= 0) {
    state.kills++
    if (owner >= 0) state.players[owner].money += SIM.killReward
  }
}

/** 병력: 사거리 안 몬스터를 쏘고, 없으면 모이는 곳으로 */
function troopsAct(game: Game) {
  const { state, world } = game
  const xy = monsterXY(game)
  for (const t of state.troops) {
    if (t.hp <= 0) continue
    t.cooldown -= DT
    posXY(world, t.pos.e, t.pos.o, scratch)
    const k = nearestMonster(state, xy, scratch.x, scratch.y, SIM.troop.range)
    if (k >= 0) {
      if (t.cooldown <= 0) {
        hitMonster(game, k, SIM.troop.damage, t.owner)
        t.cooldown = SIM.troop.cooldown
      }
      continue
    }
    const home = troopHome(game, t)
    if (home) stepOnField(world, walkField(game, home), game.cache.cuts, t.pos, SIM.troop.speed * DT)
  }
}

/** 병력이 모이는 곳: 병영의 rally, 본진 무료 병력은 본진 앞 */
function troopHome(game: Game, t: TroopState): Pos | null {
  const { state, world } = game
  if (t.home >= 0) return state.buildings[t.home].rally ?? world.buildings[t.home].access
  const store = -1 - t.home
  return world.stores[store]?.access ?? null
}

/** 쓰러진 몬스터·병력 치우기 (순서를 지키며) */
function cleanup(game: Game) {
  const { state } = game
  if (state.monsters.some((m) => m.hp <= 0)) state.monsters = state.monsters.filter((m) => m.hp > 0)
  if (state.troops.some((t) => t.hp <= 0)) state.troops = state.troops.filter((t) => t.hp > 0)
}
