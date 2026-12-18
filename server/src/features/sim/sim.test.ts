import { describe, expect, it } from 'vitest'
import type { DefenseMap, NodeId, Vec2 } from '@udongdi/shared/types'
import { applyCommand, buildWorld, createGame, fieldCost, hashState, makeStrategy, nearestPos, posXY, replay, simulate, step, type Game } from '@udongdi/shared/sim'
import { buildDefenseGraph } from '../defense/defense-graph'

/** 시험 동네: 100m 간격 격자 길, 반경 1km. 가게 몇 곳과 길가 건물 */
function gridTown(): DefenseMap {
  const pos = new Map<NodeId, Vec2>()
  const segs: Array<[NodeId, NodeId, string]> = []
  const id = (i: number, j: number) => i * 100 + j + 1
  for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) pos.set(id(i, j), { x: (i - 12) * 100, y: (j - 12) * 100 })
  for (let i = 0; i <= 24; i++)
    for (let j = 0; j <= 24; j++) {
      if (i < 24) segs.push([id(i, j), id(i + 1, j), 'residential'])
      if (j < 24) segs.push([id(i, j), id(i, j + 1), 'residential'])
    }
  const g = buildDefenseGraph(pos, segs, 1000)
  const store = (kind: 'small' | 'mid' | 'big', x: number, y: number) => ({ source: 'sbiz' as const, kind, name: kind, x, y, category: '', building: null })
  const buildings: number[] = []
  // 길 사이 블록마다 네 귀퉁이에 건물
  for (let x = -950; x <= 950; x += 100) for (let y = -950; y <= 950; y += 100) for (const [dx, dy] of [[-30, -30], [30, 30]]) buildings.push(x + dx, y + dy, 12)
  return {
    origin: { lat: 37.5, lng: 127 },
    radiusM: 1000,
    ...g,
    stores: [store('small', 50, 8), store('mid', 250, -8), store('big', -400, 300)],
    buildings,
    notes: [],
  }
}

const world = buildWorld(gridTown())

/** 첫 웨이브가 오기 전까지 돌린다 */
function runUntil(game: Game, cond: () => boolean, maxTicks = 5000) {
  for (let i = 0; i < maxTicks && !cond(); i++) step(game)
}

describe('판 계산 엔진', () => {
  it('동네를 만든다: 가게는 길에 붙고, 건물도 붙는다', () => {
    expect(world.stores).toHaveLength(3)
    expect(world.buildings.length).toBeGreaterThan(500)
    expect(world.entries.length).toBeGreaterThan(30)
  })

  it('본진 점령: 가게 50m 안으로 걸어가서 3초 머물면 내 것, 무료 병력 1명', () => {
    const game = createGame(world, { seed: 1 })
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => game.state.players[0].base >= 0)
    expect(game.state.players[0].base).toBe(0)
    expect(game.state.stores[0].owner).toBe(0)
    expect(game.state.troops).toHaveLength(1)
    // 가게(50, 8)는 시작점에서 50.6m: 조금 걷고 점령 3초
    expect(game.state.tick / 10).toBeGreaterThanOrEqual(3)
    expect(game.state.tick / 10).toBeLessThan(6)
  })

  it('점령은 가게 근처에서만: 멀면 가게 앞까지 걸어가고, 조이스틱으로 벗어나면 멈춘다', () => {
    const game = createGame(world, { seed: 1 })
    const far = world.stores.findIndex((s) => s.kind === 'big')
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: far })
    expect(game.state.players[0].goal).not.toBeNull()
    // 동쪽(가게 반대쪽)으로 조이스틱: 걸어가기를 멈추고, 점령도 멈춘다
    applyCommand(game, { tick: 0, player: 0, kind: 'steer', x: 100, y: 0 })
    for (let i = 0; i < 20; i++) step(game)
    expect(game.state.players[0].capturing).toBe(-1)
    expect(game.state.players[0].base).toBe(-1)
  })

  it('조이스틱: 길을 따라 그 방향으로 가고, 갈림길에서 꺾고, 길과 수직이면 가까운 갈림길로 가서 꺾고, 놓으면 선다', () => {
    const game = createGame(world, { seed: 1 })
    const xy = { x: 0, y: 0 }
    const where = () => (posXY(world, game.state.players[0].pos.e, game.state.players[0].pos.o, xy), { x: xy.x, y: xy.y })
    const steer = (x: number, y: number, ticks: number) => {
      applyCommand(game, { tick: 0, player: 0, kind: 'steer', x, y })
      for (let i = 0; i < ticks; i++) step(game)
      return where()
    }
    // 시작은 맵 중심 사거리 (0, 0). 동쪽으로 2초 (12 m/s)
    let p = steer(100, 0, 20)
    expect(p.x).toBeCloseTo(24, 3)
    expect(p.y).toBeCloseTo(0, 3)
    // 동서 길 가운데에서 북쪽: 북쪽 길이 있는 가까운 사거리(0, 0)로 가서 꺾는다 (24m + 12m = 3초)
    p = steer(0, 100, 30)
    expect(p.x).toBeCloseTo(0, 3)
    expect(p.y).toBeCloseTo(12, 3)
    // 남쪽으로 1초: 사거리로 돌아온다
    p = steer(0, -100, 10)
    expect(p.y).toBeCloseTo(0, 3)
    // 사거리에서 북쪽(조금 동쪽으로 기울여도): 북쪽 길로 꺾는다
    p = steer(30, 100, 20)
    expect(p.x).toBeCloseTo(0, 3)
    expect(p.y).toBeCloseTo(24, 3)
    // 남쪽으로 끝까지: 사거리를 지나 맵 끝(반경 1km)에서 선다
    p = steer(0, -100, 1500)
    expect(p.x).toBeCloseTo(0, 3)
    expect(p.y).toBeCloseTo(-1000, 3)
    applyCommand(game, { tick: 0, player: 0, kind: 'steer', x: 0, y: 0 })
    expect(game.state.players[0].steer).toBeNull()
  })

  it('몬스터 목표 1순위: 바리게이트 밖에 나온 캐릭터', () => {
    const game = createGame(world, { seed: 1 })
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => game.state.players[0].base >= 0)
    step(game)
    const m = { pos: { ...nearestPos(world, 600, 600, 50)!.pos }, hp: 1000, cooldown: 0, boss: 0 }
    game.state.monsters.push(m)
    const cache = game.cache
    // 캐릭터도 가게도 열려 있으면 캐릭터 지도로 닿을 수 있다
    expect(fieldCost(world, cache.players!, cache.cuts, m.pos)).toBeLessThan(Infinity)
  })

  it('몬스터 목표 2순위: 캐릭터가 막힌 안쪽이면 막히지 않은 건물, 3순위: 다 막히면 바리게이트를 친다', () => {
    const game = createGame(world, { seed: 1 })
    const s = game.state
    s.players[0].money = 10_000
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => s.players[0].base >= 0)
    // 본진 둘레(길 4곳)를 막는다: 가게 0은 (50, 8) → 길 (0,0)-(100,0) 위
    const base = world.stores[0].access
    const around = [
      [-50, 0], [150, 0], [0, 50], [0, -50], [100, 50], [100, -50],
    ]
    for (const [x, y] of around) {
      const p = nearestPos(world, x, y, 10)!.pos
      if (p.e === base.e) continue
      applyCommand(game, { tick: s.tick, player: 0, kind: 'barricade', e: p.e, o: p.o })
    }
    // 바깥에 타워 하나
    const out = world.buildings.findIndex((b) => b.x > 500 && b.y > 500)
    applyCommand(game, { tick: s.tick, player: 0, kind: 'tower', building: out })
    step(game)
    const m = { pos: { ...nearestPos(world, -300, -300, 50)!.pos }, hp: 1e9, cooldown: 0, boss: 0 }
    const c = game.cache
    expect(fieldCost(world, c.players!, c.cuts, m.pos)).toBe(Infinity)
    expect(fieldCost(world, c.structures!, c.cuts, m.pos)).toBeLessThan(Infinity)

    // 타워가 없어지면 갈 데가 없어 바리게이트를 친다
    s.buildings[out].kind = 0
    c.dirty = true
    s.monsters.push(m)
    const hp0 = s.barricades.map((b) => b.hp)
    for (let i = 0; i < 2000 && !s.barricades.some((b, k) => b.hp < hp0[k] - 1); i++) step(game)
    expect(s.barricades.some((b, k) => b.hp < hp0[k] - 1)).toBe(true)
    // 본진까지는 못 왔다
    const p = { x: 0, y: 0 }
    posXY(world, m.pos.e, m.pos.o, p)
    expect(Math.sqrt(p.x * p.x + p.y * p.y)).toBeGreaterThan(40)
  })

  it('같은 시드와 명령 기록이면 몇 번을 돌려도 마지막 해시가 같다', () => {
    const a = simulate(world, makeStrategy('wall', 'small'), { seed: 7, maxSeconds: 900 })
    const b = simulate(world, makeStrategy('wall', 'small'), { seed: 7, maxSeconds: 900 })
    expect(a.hash).toBe(b.hash)
    const again = replay(world, a.commands, { seed: 7, ticks: a.ticks })
    expect(hashState(again.state)).toBe(a.hash)
    const other = simulate(world, makeStrategy('wall', 'small'), { seed: 8, maxSeconds: 900 })
    expect(other.hash).not.toBe(a.hash)
  })

  it('시뮬레이터: 한 판을 몇 초 안에 끝까지', () => {
    for (const [name, kind] of [['idle', 'small'], ['wall', 'small'], ['wall', 'big']] as const) {
      const r = simulate(world, makeStrategy(name, kind), { seed: 1 })
      console.log(`${r.strategy}: ${r.outcome} 웨이브 ${r.wave}, ${r.seconds}초, 잡은 몬스터 ${r.kills}, 바리게이트 ${r.barricades}, 타워 ${r.towers}, 병력 ${r.troops}, 계산 ${r.elapsedMs}ms`)
      expect(r.elapsedMs).toBeLessThan(30_000)
      expect(r.outcome).not.toBe('timeout')
    }
  })
})
