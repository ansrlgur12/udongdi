import { describe, expect, it } from 'vitest'
import type { DefenseMap, NodeId, Vec2 } from '@udongdi/shared/types'
import {
  applyCommand,
  barricadeLimit,
  buildWorld,
  cellOf,
  createGame,
  hashState,
  insideRing,
  makeStrategy,
  replay,
  researchCost,
  SIM,
  simulate,
  step,
  bossStats,
  towerDamage,
  troopCost,
  workerCount,
  type Game,
} from '@udongdi/shared/sim'
import { buildNav } from '../../../../shared/sim/nav'
import { buildDefenseGraph } from '../defense/defense-graph'

/** 100m 격자 동네 (반경 500m). 가게 셋, 블록마다 건물 둘 */
function gridTown(): DefenseMap {
  const pos = new Map<NodeId, Vec2>()
  const segs: Array<[NodeId, NodeId, string]> = []
  const id = (i: number, j: number) => i * 100 + j + 1
  for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) pos.set(id(i, j), { x: (i - 6) * 100, y: (j - 6) * 100 })
  for (let i = 0; i <= 12; i++)
    for (let j = 0; j <= 12; j++) {
      if (i < 12) segs.push([id(i, j), id(i + 1, j), 'residential'])
      if (j < 12) segs.push([id(i, j), id(i, j + 1), 'residential'])
    }
  const g = buildDefenseGraph(pos, segs, 500)
  const store = (kind: 'small' | 'mid' | 'big', x: number, y: number) => ({ source: 'sbiz' as const, kind, name: kind, x, y, category: '', building: null })
  const buildings: number[] = []
  for (let x = -450; x <= 450; x += 100) for (let y = -450; y <= 450; y += 100) for (const [dx, dy] of [[-30, -30], [30, 30]]) buildings.push(x + dx, y + dy, 12)
  return {
    origin: { lat: 37.5, lng: 127 },
    radiusM: 500,
    ...g,
    stores: [store('small', 50, 8), store('mid', 250, -8), store('big', -400, 300)],
    buildings,
    notes: [],
  }
}

/** 건물마다 16m 네모 윤곽을 붙인 동네 */
function walledTown(): DefenseMap {
  const m = gridTown()
  const footprints: number[][] = []
  for (let i = 0; i < m.buildings.length; i += 3) {
    const x = m.buildings[i]
    const y = m.buildings[i + 1]
    footprints.push([x - 8, y - 8, x + 8, y - 8, x + 8, y + 8, x - 8, y + 8])
  }
  return { ...m, footprints }
}

const world = buildWorld(gridTown())

function runUntil(game: Game, cond: () => boolean, maxTicks = 5000) {
  for (let i = 0; i < maxTicks && !cond(); i++) step(game)
}

/** (cx, cy) 둘레를 바리게이트 네모(한 변 28m)로 닫는다 */
function boxIn(game: Game, cx: number, cy: number) {
  const s = game.state
  s.players[0].money += 10_000
  // 연구는 본진이 있어야 한다
  if (s.players[0].base < 0) {
    s.players[0].base = 0
    s.stores[0].owner = 0
    s.stores[0].hp = SIM.stores.small.hp
  }
  const up = s.barricades.filter((b) => b.alive).length
  while (barricadeLimit(s.players[0]) < up + 4) expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'research', item: 'barricades' })).toBe(true)
  const h = 14
  const c = [
    [cx - h, cy - h],
    [cx + h, cy - h],
    [cx + h, cy + h],
    [cx - h, cy + h],
  ]
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = c[i]
    const [x2, y2] = c[(i + 1) % 4]
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'barricade', x1, y1, x2, y2 })).toBe(true)
  }
}

describe('판 계산 엔진', () => {
  it('동네를 만든다: 가게·건물·진입로, 칸 지도 (건물은 막히고 길은 열림)', () => {
    expect(world.stores).toHaveLength(3)
    expect(world.buildings.length).toBeGreaterThan(100)
    expect(world.entries.length).toBeGreaterThan(10)
    // 윤곽이 없는 지도는 건물 가운데에 네모를 둔다
    const b = world.buildings.find((w) => w.x === 20 && w.y === 20)!
    expect(b.ring).not.toBeNull()
    expect(world.nav.solid[cellOf(world.nav, 20, 20)]).toBe(1)
    expect(world.nav.solid[cellOf(world.nav, 0, 50)]).toBe(0)
    expect(world.nav.monsterMask[cellOf(world.nav, 0, 50)]).toBe(0)
  })

  it('몬스터는 폭 약 5m보다 좁은 틈으로 못 지나가고, 캐릭터는 지나간다', () => {
    const sq = (x0: number, x1: number) => {
      const ring = [x0, -20, x1, -20, x1, 20, x0, 20]
      return { ring, minX: x0, minY: -20, maxX: x1, maxY: 20 }
    }
    // 3m 틈 (x 0~3)과 8m 틈 (x 23~31)
    const nav = buildNav(100, SIM.nav.cell, SIM.nav.clearance, [sq(-20, 0), sq(3, 23), sq(31, 50)], [])
    expect(nav.solid[cellOf(nav, 1.5, 0)]).toBe(0)
    expect(nav.monsterMask[cellOf(nav, 1.5, 0)]).toBe(1)
    let open = false
    for (let x = 24; x <= 30; x += 0.5) if (!nav.monsterMask[cellOf(nav, x, 0)]) open = true
    expect(open).toBe(true)
  })

  it('본진 점령: 가게 50m 안으로 걸어가서 3초 머물면 내 것, 무료 병력 1명', () => {
    const game = createGame(world, { seed: 1 })
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => game.state.players[0].base >= 0)
    expect(game.state.players[0].base).toBe(0)
    expect(game.state.stores[0].owner).toBe(0)
    expect(game.state.troops).toHaveLength(1)
    expect(game.state.tick / 10).toBeGreaterThanOrEqual(3)
    expect(game.state.tick / 10).toBeLessThan(6)
  })

  it('본진 무료 병력도 모이는 곳을 옮기고(-1), 지우면 본진 앞으로 돌아간다', () => {
    const game = createGame(world, { seed: 1 })
    const s = game.state
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'rally', building: -1, x: 0, y: 0 })).toBe(false)
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => s.players[0].base >= 0)
    const t = s.troops[0]
    const start = { x: t.x, y: t.y }
    // 열린 땅 한 곳: 지금 병력 자리에서 조금 떨어진 길 위 칸
    const target = { x: Math.round(start.x + 30), y: Math.round(start.y) }
    if (!applyCommand(game, { tick: s.tick, player: 0, kind: 'rally', building: -1, x: target.x, y: target.y })) {
      target.x = Math.round(start.x)
      target.y = Math.round(start.y + 30)
      expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'rally', building: -1, x: target.x, y: target.y })).toBe(true)
    }
    for (let i = 0; i < 200; i++) step(game, [])
    expect(Math.hypot(t.x - target.x, t.y - target.y)).toBeLessThan(3)
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'rallyHome', building: -1 })).toBe(true)
    for (let i = 0; i < 200; i++) step(game, [])
    expect(Math.hypot(t.x - start.x, t.y - start.y)).toBeLessThan(3)
  })

  it('추가 점령은 돈이 들고, 무너지면 회색이 되어 인컴이 끊기고, 다시 들어가면 공짜로 되찾는다', () => {
    const game = createGame(world, { seed: 1 })
    const s = game.state
    const p = s.players[0]
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => p.base >= 0)
    const mid = world.stores.findIndex((w) => w.kind === 'mid')
    p.money = SIM.stores.mid.captureCost - 1
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'capture', store: mid })).toBe(false)
    p.money = SIM.stores.mid.captureCost
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'capture', store: mid })).toBe(true)
    runUntil(game, () => s.stores[mid].owner === 0, 2000)
    expect(s.stores[mid].owner).toBe(0)
    expect(p.base).toBe(0)
    expect(p.money).toBeLessThan(SIM.stores.mid.captureCost)
    // 몬스터에게 무너지면 회색 (캐릭터는 빼 둔다: 몬스터가 캐릭터부터 쫓으니)
    p.alive = false
    s.stores[mid].hp = 1
    s.monsters.push({ x: world.stores[mid].x - 8, y: world.stores[mid].y, hp: 1e9, cooldown: 0, boss: 0 })
    s.phase = 'wave'
    s.toSpawn = 0
    s.bossPending = 0
    runUntil(game, () => s.stores[mid].owner < 0, 2000)
    expect(s.stores[mid].owner).toBe(-1)
    expect(s.stores[mid].lost).toBe(0)
    expect(s.phase).toBe('wave')
    // 인컴이 끊긴다: 본진 몫만 들어온다
    s.monsters = []
    p.alive = true
    p.money = 0
    for (let i = 0; i < 10; i++) step(game)
    expect(p.money).toBeCloseTo(SIM.stores.small.income, 5)
    // 공짜로 되찾는다
    p.money = 0
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'capture', store: mid })).toBe(true)
    runUntil(game, () => s.stores[mid].owner === 0, 2000)
    expect(s.stores[mid].owner).toBe(0)
    expect(s.stores[mid].lost).toBe(-1)
  })

  it('점령은 가게 근처에서만: 멀면 가게 앞까지 걸어가고, 조이스틱으로 벗어나면 멈춘다', () => {
    const game = createGame(world, { seed: 1 })
    const far = world.stores.findIndex((s) => s.kind === 'big')
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: far })
    expect(game.state.players[0].goal).not.toBeNull()
    for (let i = 0; i < 20; i++) step(game)
    const p = game.state.players[0]
    expect(p.x * p.x + p.y * p.y).toBeGreaterThan(100)
    applyCommand(game, { tick: 0, player: 0, kind: 'steer', x: 100, y: 0 })
    for (let i = 0; i < 20; i++) step(game)
    expect(p.capturing).toBe(-1)
    expect(p.base).toBe(-1)
  })

  it('조이스틱: 그 방향으로 걷고, 맵 밖으로는 못 나가고, 놓으면 선다', () => {
    const game = createGame(world, { seed: 1 })
    const p = game.state.players[0]
    const steer = (x: number, y: number, ticks: number) => {
      applyCommand(game, { tick: 0, player: 0, kind: 'steer', x, y })
      for (let i = 0; i < ticks; i++) step(game)
    }
    // 남서쪽 1초: 12m (건물 없는 쪽)
    steer(-100, -100, 10)
    expect(p.x).toBeCloseTo(-12 / Math.SQRT2, 3)
    expect(p.y).toBeCloseTo(-12 / Math.SQRT2, 3)
    // 길을 따라 서쪽으로 오래: 맵 원(반경 500m) 끝에서 선다
    p.x = 0
    p.y = 0
    steer(-100, 0, 600)
    expect(Math.sqrt(p.x * p.x + p.y * p.y)).toBeCloseTo(500, 3)
    applyCommand(game, { tick: 0, player: 0, kind: 'steer', x: 0, y: 0 })
    const x = p.x
    for (let i = 0; i < 10; i++) step(game)
    expect(p.steer).toBeNull()
    expect(p.x).toBe(x)
  })

  it('캐릭터는 건물을 뚫지 못하고 벽을 따라 미끄러진다', () => {
    const w = buildWorld(walledTown())
    const game = createGame(w, { seed: 1 })
    const p = game.state.players[0]
    expect(p.x * p.x + p.y * p.y).toBeLessThan(1)
    // 북동쪽 (20, 20)에 건물: 대각선으로 밀면 건물에 막혀 벽을 따라 돈다
    applyCommand(game, { tick: 0, player: 0, kind: 'steer', x: 100, y: 100 })
    let inside = false
    for (let i = 0; i < 100; i++) {
      step(game)
      if (w.walls.some((wall) => insideRing(wall.ring, p.x, p.y))) inside = true
    }
    expect(inside).toBe(false)
    expect(p.x + p.y).toBeGreaterThan(60)
  })

  it('바리게이트: 아무 데나 원하는 방향·길이로 놓고, 한도는 연구로 늘린다', () => {
    const game = createGame(world, { seed: 1 })
    const s = game.state
    const p = s.players[0]
    p.money = 10_000
    const put = (x1: number, y1: number, x2: number, y2: number) => applyCommand(game, { tick: 0, player: 0, kind: 'barricade', x1, y1, x2, y2 })
    // 길이 4~30m만
    expect(put(40, 40, 41, 41)).toBe(false)
    expect(put(40, 40, 80, 40)).toBe(false)
    // 길이 아닌 곳에 비스듬히 OK, 한도 3개
    expect(put(40, 60, 50, 70)).toBe(true)
    expect(put(140, 60, 150, 70)).toBe(true)
    expect(put(240, 60, 250, 70)).toBe(true)
    expect(put(340, 60, 350, 70)).toBe(false)
    // 연구는 본진이 있어야, 비용은 100 → 150
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'research', item: 'barricades' })).toBe(false)
    p.base = 0
    s.stores[0].owner = 0
    const m0 = p.money
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'research', item: 'barricades' })).toBe(true)
    expect(m0 - p.money).toBe(100)
    expect(researchCost('barricades', 1)).toBe(150)
    expect(put(340, 60, 350, 70)).toBe(true)
    // 철거하면 자리가 빈다
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'demolish', barricade: 0 })).toBe(true)
    expect(put(440, 0, 440, 10)).toBe(true)
  })

  it('캐릭터는 바리게이트를 넘지 못한다', () => {
    const game = createGame(world, { seed: 1 })
    const p = game.state.players[0]
    p.money = 1000
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'barricade', x1: 30, y1: -6, x2: 30, y2: 6 })).toBe(true)
    applyCommand(game, { tick: 0, player: 0, kind: 'steer', x: 100, y: 0 })
    for (let i = 0; i < 100; i++) step(game)
    expect(p.x).toBeLessThan(30)
    expect(p.x).toBeGreaterThan(25)
    // 걸어가기도 막힌다: 바리게이트 둘레를 다 닫으면 바깥으로 못 간다
    boxIn(game, p.x, p.y)
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'move', x: 200, y: 0 })).toBe(false)
  })

  it('타워·병영은 건물 가까이에서만 짓고, 무너진 건물에는 다시 못 짓는다', () => {
    const game = createGame(world, { seed: 1 })
    const s = game.state
    const p = s.players[0]
    p.money = 10_000
    const b = world.buildings.findIndex((w) => w.x > 300 && w.y > 300)
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'tower', building: b })).toBe(false)
    p.x = world.buildings[b].x + 15
    p.y = world.buildings[b].y
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'tower', building: b })).toBe(true)
    // 몬스터에게 부서지면 무너진 건물 (캐릭터는 잠깐 빼 둔다: 몬스터가 캐릭터부터 쫓으니)
    p.alive = false
    s.buildings[b].hp = 1
    s.monsters.push({ x: world.buildings[b].x - 11, y: world.buildings[b].y - 2, hp: 1e9, cooldown: 0, boss: 0 })
    s.phase = 'wave'
    s.toSpawn = 0
    runUntil(game, () => s.buildings[b].kind !== 1, 600)
    expect(s.buildings[b].kind).toBe(3)
    p.alive = true
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'tower', building: b })).toBe(false)
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'barracks', building: b })).toBe(false)
  })

  it('몬스터 목표: 캐릭터 → 막히지 않은 건물 → 다 막히면 바리게이트. 겹치지 않고 앞줄만 때린다', () => {
    const game = createGame(world, { seed: 1 })
    const s = game.state
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => s.players[0].base >= 0)
    // 본진(50, 8)과 캐릭터를 바리게이트 네모 안에 넣는다
    const p = s.players[0]
    p.x = 40
    p.y = 8
    boxIn(game, 46, 8)
    s.troops = []
    step(game)
    // 몬스터 120마리를 바깥 한 곳에
    for (let i = 0; i < 120; i++) s.monsters.push({ x: 150 + (i % 10) * 0.3, y: 50 + Math.floor(i / 10) * 0.3, hp: 1e9, cooldown: 0, boss: 0 })
    s.phase = 'wave'
    s.toSpawn = 0
    s.bossPending = 0
    // 이 테스트에서는 바리게이트가 버틴다 (몰려든 모양을 본다)
    for (const b of s.barricades) b.hp = 1e6
    const hp0 = s.barricades.map((b) => b.hp)
    for (let i = 0; i < 1500; i++) step(game)
    // 바리게이트를 쳤고 본진·캐릭터에게는 못 왔다. 앞줄만 바리게이트에 닿는다
    expect(s.barricades.some((b, k) => b.hp < hp0[k] - 1)).toBe(true)
    expect(p.hp).toBe(SIM.player.hp)
    const touching = s.monsters.filter((m) => s.barricades.some((b) => {
      const dx = b.x2 - b.x1
      const dy = b.y2 - b.y1
      const t = Math.max(0, Math.min(1, ((m.x - b.x1) * dx + (m.y - b.y1) * dy) / (dx * dx + dy * dy)))
      return Math.hypot(b.x1 + dx * t - m.x, b.y1 + dy * t - m.y) <= SIM.monster.hitRange
    })).length
    expect(touching).toBeGreaterThan(3)
    // 둘레(112m)에 다 붙지 못한 몬스터는 뒤에서 기다린다
    expect(touching).toBeLessThan(120)
    expect(s.stores[0].hp).toBe(SIM.stores.small.hp)
    // 겹치지 않는다
    let minD = Infinity
    for (let i = 0; i < s.monsters.length; i++)
      for (let j = i + 1; j < s.monsters.length; j++) minD = Math.min(minD, Math.sqrt((s.monsters[i].x - s.monsters[j].x) ** 2 + (s.monsters[i].y - s.monsters[j].y) ** 2))
    expect(minD).toBeGreaterThan(SIM.monster.spacing * 0.6)
  })

  it('작업자: 본진에서 뽑고, 다친 바리게이트를 알아서 찾아가 고치고, 직접 보낸 곳을 먼저 고친다', () => {
    const game = createGame(world, { seed: 1 })
    const s = game.state
    const p = s.players[0]
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'worker' })).toBe(false)
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => p.base >= 0)
    p.money = 10_000
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'worker' })).toBe(true)
    expect(workerCount(s, 0)).toBe(1)
    // 바리게이트 둘: 하나는 가깝고 하나는 멀다
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'barricade', x1: 60, y1: 30, x2: 80, y2: 30 })).toBe(true)
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'barricade', x1: 150, y1: -40, x2: 150, y2: -20 })).toBe(true)
    // 회복은 막아 두고 둘 다 깎는다
    for (const b of s.barricades) {
      b.hp = 100
      b.calm = -1e9
    }
    runUntil(game, () => s.barricades[0].hp >= s.barricades[0].maxHp, 1500)
    expect(s.barricades[0].hp).toBe(s.barricades[0].maxHp)
    // 먼 바리게이트를 다시 깎고 가까운 것도 깎은 뒤, 먼 것으로 직접 보낸다
    s.barricades[0].hp = 100
    s.barricades[1].hp = 100
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'repair', target: 1 })).toBe(true)
    runUntil(game, () => s.barricades[1].hp >= s.barricades[1].maxHp, 2000)
    expect(s.barricades[1].hp).toBe(s.barricades[1].maxHp)
    expect(s.barricades[0].hp).toBeLessThan(s.barricades[0].maxHp)
    // 그다음엔 알아서 가까운 것을 고친다
    runUntil(game, () => s.barricades[0].hp >= s.barricades[0].maxHp, 2000)
    expect(s.barricades[0].hp).toBe(s.barricades[0].maxHp)
    // 한도
    while (workerCount(s, 0) < SIM.worker.limit) applyCommand(game, { tick: s.tick, player: 0, kind: 'worker' })
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'worker' })).toBe(false)
    // 몬스터에게 맞으면 쓰러진다
    const w = s.workers[0]
    w.hp = 1
    s.monsters.push({ x: w.x + 1, y: w.y, hp: 1e9, cooldown: 0, boss: 0 })
    p.alive = false
    s.phase = 'wave'
    s.toSpawn = 0
    s.bossPending = 0
    runUntil(game, () => workerCount(s, 0) < SIM.worker.limit, 600)
    expect(workerCount(s, 0)).toBeLessThan(SIM.worker.limit)
  })

  it('바리게이트 레벨업: 5레벨까지, 레벨마다 체력 1.6배, 철거하면 들인 돈의 75%', () => {
    const game = createGame(world, { seed: 1 })
    const s = game.state
    const p = s.players[0]
    p.money = 10_000
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'barricade', x1: 60, y1: 30, x2: 80, y2: 30 })).toBe(true)
    const b = s.barricades[0]
    for (let lv = 2; lv <= 5; lv++) expect(applyCommand(game, { tick: 0, player: 0, kind: 'upgrade', barricade: 0 })).toBe(true)
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'upgrade', barricade: 0 })).toBe(false)
    expect(b.level).toBe(5)
    expect(b.maxHp).toBeCloseTo(SIM.barricade.hp * 1.6 ** 4, 6)
    expect(b.spent).toBe(50 + 75 + 110 + 160 + 240)
    const before = p.money
    applyCommand(game, { tick: 0, player: 0, kind: 'demolish', barricade: 0 })
    expect(p.money - before).toBe(Math.floor(635 * 0.75))
  })

  it('판 안 연구와 티어, 연구소 단계, 인피니티 보스', () => {
    const game = createGame(world, { seed: 1, lab: { startMoney: 2, freeTroops: 1, income: 5 } })
    const s = game.state
    const p = s.players[0]
    expect(p.money).toBe(SIM.startMoney + 20)
    expect(applyCommand(game, { tick: 0, player: 0, kind: 'research', item: 'towerDamage' })).toBe(false)
    applyCommand(game, { tick: 0, player: 0, kind: 'capture', store: 0 })
    runUntil(game, () => p.base >= 0)
    expect(s.troops).toHaveLength(2)
    p.money = 10_000
    expect(towerDamage(p)).toBe(SIM.tower.damage)
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'research', item: 'towerDamage' })).toBe(true)
    expect(towerDamage(p)).toBeCloseTo(SIM.tower.damage * 1.05, 6)
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'research', item: 'tier' })).toBe(true)
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'research', item: 'tier' })).toBe(true)
    expect(applyCommand(game, { tick: s.tick, player: 0, kind: 'research', item: 'tier' })).toBe(false)
    expect(p.tier).toBe(3)
    expect(troopCost(p)).toBe(SIM.troop.cost * 4)
    expect(towerDamage(p)).toBeCloseTo(SIM.tower.damage * 4 * 1.05, 6)
    // 인컴: 연구소 5단계 +15%
    const m0 = p.money
    step(game)
    expect(p.money - m0).toBeCloseTo(SIM.stores.small.income * 1.15 * 0.1, 6)
    expect(bossStats(10)?.hp).toBe(3000)
    expect(bossStats(15)).toBeNull()
    expect(bossStats(30)!.hp).toBeGreaterThan(12000)
  })

  it('같은 시드와 명령 기록이면 몇 번을 돌려도 마지막 해시가 같다', () => {
    const a = simulate(world, makeStrategy('wall', 'small'), { seed: 7, maxSeconds: 600 })
    const b = simulate(world, makeStrategy('wall', 'small'), { seed: 7, maxSeconds: 600 })
    expect(a.hash).toBe(b.hash)
    const again = replay(world, a.commands, { seed: 7, ticks: a.ticks })
    expect(hashState(again.state)).toBe(a.hash)
    const other = simulate(world, makeStrategy('wall', 'small'), { seed: 8, maxSeconds: 600 })
    expect(other.hash).not.toBe(a.hash)
  }, 30_000)

  it('시뮬레이터: 한 판을 몇 초 안에 끝까지', () => {
    for (const [name, kind] of [['idle', 'small'], ['wall', 'small']] as const) {
      const r = simulate(world, makeStrategy(name, kind), { seed: 1 })
      console.log(`${r.strategy}: ${r.outcome} 웨이브 ${r.wave}, ${r.seconds}초, 잡은 몬스터 ${r.kills}, 바리게이트 ${r.barricades}, 타워 ${r.towers}, 병력 ${r.troops}, 계산 ${r.elapsedMs}ms`)
      expect(r.elapsedMs).toBeLessThan(30_000)
      expect(r.outcome).not.toBe('timeout')
    }
  }, 60_000)
})
