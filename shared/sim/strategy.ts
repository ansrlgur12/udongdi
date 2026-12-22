import type { StoreKind } from '../types'
import { SIM } from './config'
import { barricadeLimit, barricadesUp, createGame, inBuildRange, researchCost, step, storeDoor, towerCost, troopCost, upgradeCost, workerCount, type Command, type Game, type GameOptions, type Mode } from './engine'
import { cellCenter, nearestOpen } from './nav'
import { hashState } from './hash'
import type { World } from './world'

/**
 * Node 시뮬레이터용 정해진 전략 (밸런스 맞추기). 판 계산과 똑같이 명령만 낸다.
 *  - idle: 본진만 먹고 아무것도 안 한다 (무료 병력 1명만)
 *  - wall: 본진 앞에 서서 바리게이트 한도를 연구하고, 둘레를 바리게이트로 닫고, 타워·병영과 병력
 */

export type StrategyName = 'idle' | 'wall'

export interface Strategy {
  name: string
  decide: (game: Game) => Command[]
}

/** 맵 중심에서 가장 가까운 그 크기 가게. 없으면 아무 가게 */
export function pickBase(world: World, kind: StoreKind): number {
  let best = -1
  let bestD = Infinity
  world.stores.forEach((s, i) => {
    const d = s.x * s.x + s.y * s.y + (s.kind === kind ? 0 : 1e12)
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/**
 * wall 전략: 본진 앞 열린 자리(home)에 캐릭터를 세우고, 바리게이트 한도를 RING_SIDES까지 연구한 뒤
 * home 둘레를 정다각형 바리게이트로 닫는다. 타워·병영은 home에서 지을 수 있는 건물에.
 * (전략은 Node 시뮬레이터에서만 돌아 Math.sin·cos를 써도 된다. 명령 기록만 판에 들어간다)
 */
const RING_SIDES = 4

export function makeStrategy(name: StrategyName, kind: StoreKind): Strategy {
  let home: { x: number; y: number } | null = null
  let ring: Array<[number, number, number, number]> | null = null
  let barracks = -1
  return {
    name: `${name}-${kind}`,
    decide(game) {
      const { state, world } = game
      const out: Command[] = []
      const tick = state.tick
      if (tick % SIM.tickHz !== 0) return out
      const p = state.players[0]
      if (!p.alive) return out
      if (p.base < 0) {
        if (p.capturing < 0) {
          const s = pickBase(world, kind)
          if (s >= 0) out.push({ tick, player: 0, kind: 'capture', store: s })
        }
        return out
      }
      home ??= homePoint(world, p.base)
      const at = home
      const atHome = (p.x - at.x) * (p.x - at.x) + (p.y - at.y) * (p.y - at.y) < 1
      if (!atHome && !p.goal) out.push({ tick, player: 0, kind: 'move', x: at.x, y: at.y })
      if (name === 'idle' || !atHome) return out
      let money = p.money
      // 1) 바리게이트 한도 연구
      if (barricadeLimit(p) < RING_SIDES) {
        const cost = researchCost('barricades', p.research.barricades)
        if (money >= cost) {
          out.push({ tick, player: 0, kind: 'research', item: 'barricades' })
          money -= cost
        }
        return out
      }
      // 2) home 둘레 바리게이트 (부서졌으면 다시)
      if (!ring) {
        const r = (SIM.barricade.maxLength / (2 * Math.sin(Math.PI / RING_SIDES))) * 0.97
        const bs = world.stores[p.base]
        const cx = (at.x + bs.x) / 2
        const cy = (at.y + bs.y) / 2
        const pts = Array.from({ length: RING_SIDES }, (_, i) => {
          const a = Math.PI / 4 + (i * 2 * Math.PI) / RING_SIDES
          return [Math.round((cx + Math.cos(a) * r) * 10) / 10, Math.round((cy + Math.sin(a) * r) * 10) / 10]
        })
        ring = pts.map((q, i) => [q[0], q[1], pts[(i + 1) % RING_SIDES][0], pts[(i + 1) % RING_SIDES][1]])
      }
      for (const [x1, y1, x2, y2] of ring) {
        const up = state.barricades.some((b) => b.alive && b.owner === 0 && b.x1 === x1 && b.y1 === y1 && b.x2 === x2 && b.y2 === y2)
        if (up || money < SIM.barricade.cost || barricadesUp(state, 0) >= barricadeLimit(p)) continue
        out.push({ tick, player: 0, kind: 'barricade', x1, y1, x2, y2 })
        money -= SIM.barricade.cost
      }
      // 3) 타워: home에서 지을 수 있는 빈 건물 (웨이브가 갈수록 더)
      const towers = state.buildings.filter((b) => b.kind === 1).length
      if (towers < 2 + Math.floor(state.wave / 3) && money >= towerCost(p)) {
        const b = nearestFree(game, at)
        if (b >= 0) {
          out.push({ tick, player: 0, kind: 'tower', building: b })
          money -= towerCost(p)
        }
      }
      // 4) 작업자 둘 (부서진 바리게이트를 알아서 고친다)
      if (workerCount(state, 0) < 2 && money >= SIM.worker.cost) {
        out.push({ tick, player: 0, kind: 'worker' })
        money -= SIM.worker.cost
      }
      // 5) 병영 하나와 병력 (병력은 home에 모인다)
      if (barracks < 0 || state.buildings[barracks].kind !== 2) {
        if (money >= SIM.barracks.cost) {
          const b = nearestFree(game, at)
          if (b >= 0) {
            out.push({ tick, player: 0, kind: 'barracks', building: b }, { tick, player: 0, kind: 'rally', building: b, x: at.x, y: at.y })
            barracks = b
            money -= SIM.barracks.cost
          }
        }
      } else {
        const troops = state.troops.length + state.buildings[barracks].queue
        // 타워를 먼저 채운다 (지을 건물이 남아 있으면)
        const towersShort = towers < 2 + Math.floor(state.wave / 3) && nearestFree(game, at) >= 0
        if (!towersShort && troops < 6 + state.wave && money >= troopCost(p)) {
          out.push({ tick, player: 0, kind: 'troop', building: barracks })
          money -= troopCost(p)
        }
      }
      // 6) 남는 돈: 티어 해금, 바리게이트 레벨업, 타워 공격력 연구
      if (state.wave >= 4) {
        const tier = researchCost('tier', p.tier - 1)
        if (money >= tier + 100) {
          out.push({ tick, player: 0, kind: 'research', item: 'tier' })
          money -= tier
        }
        state.barricades.forEach((b, i) => {
          const c = upgradeCost(b.level)
          if (b.alive && b.owner === 0 && money >= c + 100) {
            out.push({ tick, player: 0, kind: 'upgrade', barricade: i })
            money -= c
          }
        })
        const td = researchCost('towerDamage', p.research.towerDamage)
        if (money >= td + 150) {
          out.push({ tick, player: 0, kind: 'research', item: 'towerDamage' })
          money -= td
        }
      }
      return out
    },
  }
}

/** 본진 가까이(20m 안) 열린 자리 중 타워·병영으로 쓸 건물이 가장 많이 닿는 곳. 없으면 가게 앞 12m. 바리게이트 네모는 이곳과 본진 가운데에 친다 */
function homePoint(world: World, base: number): { x: number; y: number } {
  const s = world.stores[base]
  let best: { x: number; y: number } | null = null
  let bestScore = 0
  for (let dx = -20; dx <= 20; dx += 2)
    for (let dy = -20; dy <= 20; dy += 2) {
      if (dx * dx + dy * dy > 400) continue
      const x = s.x + dx
      const y = s.y + dy
      const c = nearestOpen(world.nav, world.nav.monsterMask, null, x, y, 0)
      if (c < 0) continue
      let n = 0
      world.buildings.forEach((_, i) => {
        if (inBuildRange(world, { x, y }, i)) n++
      })
      const score = n * 1000 - (dx * dx + dy * dy)
      if (n > 0 && score > bestScore) {
        bestScore = score
        best = { x, y }
      }
    }
  if (best) return best
  return doorPoint(world, base)
}

function doorPoint(world: World, base: number): { x: number; y: number } {
  const s = world.stores[base]
  const door = storeDoor(world, base)
  const dx = door.x - s.x
  const dy = door.y - s.y
  const l = Math.sqrt(dx * dx + dy * dy)
  const k = l > 12 ? 12 / l : 1
  const x = s.x + dx * k
  const y = s.y + dy * k
  const c = nearestOpen(world.nav, world.nav.monsterMask, null, x, y, 15)
  if (c < 0) return door
  const at = cellCenter(world.nav, c, { x: 0, y: 0 })
  return { x: at.x, y: at.y }
}

/** 그 자리에서 지을 수 있는 (그대로인) 건물 중 가장 가까운 것 */
function nearestFree(game: Game, at: { x: number; y: number }): number {
  const { world, state } = game
  let best = -1
  let bestD = Infinity
  world.buildings.forEach((b, i) => {
    if (state.buildings[i].kind !== 0 || !inBuildRange(world, at, i)) return
    const d = (b.x - at.x) * (b.x - at.x) + (b.y - at.y) * (b.y - at.y)
    if (d < bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

export interface SimResult {
  strategy: string
  seed: number
  outcome: 'won' | 'lost' | 'timeout'
  /** 무너진(또는 마지막) 웨이브 */
  wave: number
  /** 판 안 시간 (초) */
  seconds: number
  /** 진행한 틱 수 */
  ticks: number
  kills: number
  money: number
  barricades: number
  towers: number
  troops: number
  hash: string
  /** 낸 명령 (같은 시드로 다시 돌리면 같은 해시가 나와야 한다) */
  commands: Command[]
  /** 계산에 걸린 시간 (ms) */
  elapsedMs: number
}

/** 전략으로 판을 끝까지 돌린다 */
export function simulate(world: World, strategy: Strategy, opts: { seed: number; mode?: Mode; maxSeconds?: number; lab?: GameOptions['lab'] }): SimResult {
  const t0 = Date.now()
  const game = createGame(world, { seed: opts.seed, mode: opts.mode ?? 'wave', lab: opts.lab })
  const commands: Command[] = []
  const maxTicks = (opts.maxSeconds ?? 3 * 60 * 60) * SIM.tickHz
  while (game.state.phase !== 'won' && game.state.phase !== 'lost' && game.state.tick < maxTicks) {
    const cmds = strategy.decide(game)
    commands.push(...cmds)
    step(game, cmds)
  }
  return summarize(game, strategy.name, opts.seed, commands, Date.now() - t0)
}

/** 명령 기록으로 판을 다시 돌린다 (기록 확인용) */
export function replay(world: World, commands: Command[], opts: { seed: number; mode?: Mode; ticks: number }): Game {
  const game = createGame(world, { seed: opts.seed, mode: opts.mode ?? 'wave' })
  let ci = 0
  while (game.state.tick < opts.ticks && game.state.phase !== 'won' && game.state.phase !== 'lost') {
    const now: Command[] = []
    while (ci < commands.length && commands[ci].tick === game.state.tick) now.push(commands[ci++])
    step(game, now)
  }
  return game
}

function summarize(game: Game, strategy: string, seed: number, commands: Command[], elapsedMs: number): SimResult {
  const { state } = game
  return {
    strategy,
    seed,
    outcome: state.phase === 'won' ? 'won' : state.phase === 'lost' ? 'lost' : 'timeout',
    wave: state.wave,
    seconds: Math.round(state.tick / SIM.tickHz),
    ticks: state.tick,
    kills: state.kills,
    money: Math.floor(state.players[0].money),
    barricades: state.barricades.filter((b) => b.alive).length,
    towers: state.buildings.filter((b) => b.kind === 1).length,
    troops: state.troops.length,
    hash: hashState(state),
    commands,
    elapsedMs,
  }
}
