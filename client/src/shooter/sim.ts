import { cellCenter, cellOf, downhill, INF, inWall, navField, nearestOpen, type NavField, type World } from '@udongdi/shared/sim'
import { CARDS, drawOffers, hasSynergy, MAX_LEVEL, pistolDamage, type CardId, type Loadout, type Offer } from './cards'

/**
 * 슈팅 모드 계산 (앱 안에서만, 실시간). 디펜스 판(shared/sim)의 동네 지도(World: 건물 벽, 2m 칸 지도)를 그대로 쓴다.
 * 좌표: 로컬 m (x 동쪽, y 북쪽). 바라보는 각 yaw는 지도 카메라와 같게: 0이면 북쪽, 방향 = (-sin yaw, cos yaw).
 *
 * - 캐릭터: 조이스틱으로 걷고 건물 벽은 미끄러진다. 오르막은 느리고 내리막은 빠르다
 * - 몬스터: 캐릭터에서 퍼지는 칸 지도(길찾기)를 따라 골목까지 쫓아온다. 서로 밀어 겹치지 않는다
 * - 무기: 자동으로 쏜다. 권총·산탄은 바라보는 쪽, 살짝 조준 보조. 우산·폭죽·번개는 알아서
 * - 처치하면 경험치, 레벨이 오르면 카드 3장 중 하나
 */

export type MonType = 'walker' | 'runner' | 'tank' | 'boss'

export interface Mon {
  id: number
  type: MonType
  x: number
  y: number
  hp: number
  maxHp: number
  speed: number
  dmg: number
  /** 공격 대기 (초) */
  cd: number
  xp: number
  /** 몸 반지름 (맞는 판정·밀기) */
  r: number
  /** 마지막으로 맞은 시각 (번쩍) */
  hitAt: number
  /** 바라보는 쪽 */
  fx: number
  fy: number
  /** 우산에 다시 맞기까지 (초) */
  umb: number
  /** 보스 탄 대기 */
  shoot: number
  /** 막 휘두른 시각 (공격 동작) */
  swingAt: number
}

export interface EnemyShot {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  dmg: number
}

/** 그리기·화면용 사건 (store가 읽고 비운다) */
export type ShooterFx =
  | { kind: 'bullet' | 'pellet' | 'zap'; ax: number; ay: number; bx: number; by: number }
  | { kind: 'rocket'; ax: number; ay: number; bx: number; by: number; dur: number }
  | { kind: 'boom'; x: number; y: number; r: number }
  | { kind: 'hit'; x: number; y: number }
  | { kind: 'kill'; x: number; y: number; boss: boolean }
  | { kind: 'hurt'; fromX: number; fromY: number; dmg: number }
  | { kind: 'boss' }

interface Pending {
  at: number
  x: number
  y: number
  r: number
  dmg: number
}

export interface ShooterGame {
  world: World
  height: (x: number, y: number) => number
  t: number
  player: {
    x: number
    y: number
    hp: number
    maxHp: number
    /** 바라보는 각 (카메라와 같은 값) */
    yaw: number
    moveX: number
    moveY: number
    moving: boolean
    /** 지금 걷는 쪽 비탈 (오르막 +) */
    slope: number
  }
  load: Loadout
  level: number
  xp: number
  /** 다음 레벨까지 */
  need: number
  /** 아직 고르지 않은 레벨업 수 */
  levelUps: number
  kills: number
  mons: Mon[]
  shots: EnemyShot[]
  pending: Pending[]
  fx: ShooterFx[]
  over: boolean
  /** 조준 보조가 고른 적 (카메라를 살짝 그쪽으로) */
  assist: Mon | null
  // 내부
  nextId: number
  spawnAcc: number
  nextBoss: number
  cooldown: Record<string, number>
  umbrellaAngle: number
  field: NavField | null
  fieldCell: number
  fieldAt: number
  noBar: Int32Array
}

export const SHOOT = {
  playerSpeed: 6,
  playerRadius: 0.35,
  playerHp: 100,
  /** 몬스터가 이 거리(m)에서 나타난다 */
  spawnMin: 38,
  spawnMax: 70,
  /** 이보다 멀어진 몬스터는 가까이 다시 나타난다 */
  leash: 120,
  /** 길찾기 칸 지도를 퍼뜨리는 거리 (칸 비용 10 = 2m) */
  fieldMaxCost: 1300,
  fieldEvery: 0.3,
  /** 몬스터끼리 떨어지는 거리 배율 (좁은 골목에서도 흘러가게 조금 겹치게 둔다) */
  spacing: 0.85,
  bossEvery: 180,
  assistDeg: 11,
  pistolRange: 45,
}

const MON_BASE: Record<MonType, { hp: number; speed: number; dmg: number; xp: number; r: number }> = {
  walker: { hp: 12, speed: 3.6, dmg: 6, xp: 1, r: 0.45 },
  runner: { hp: 7, speed: 6.2, dmg: 4, xp: 1, r: 0.4 },
  tank: { hp: 48, speed: 2.6, dmg: 12, xp: 4, r: 0.75 },
  boss: { hp: 700, speed: 3.0, dmg: 25, xp: 40, r: 1.6 },
}

export function createShooter(world: World, height: (x: number, y: number) => number): ShooterGame {
  // 시작: 맵 중심에서 가장 가까운 열린 칸
  const c = nearestOpen(world.nav, world.nav.solid, null, 0, 0, 40)
  const at = { x: 0, y: 0 }
  if (c >= 0) cellCenter(world.nav, c, at)
  return {
    world,
    height,
    t: 0,
    player: { x: at.x, y: at.y, hp: SHOOT.playerHp, maxHp: SHOOT.playerHp, yaw: 0, moveX: 0, moveY: 0, moving: false, slope: 0 },
    load: { pistol: 1 },
    level: 1,
    xp: 0,
    need: xpNeed(1),
    levelUps: 0,
    kills: 0,
    mons: [],
    shots: [],
    pending: [],
    fx: [],
    over: false,
    assist: null,
    nextId: 1,
    spawnAcc: 0,
    nextBoss: SHOOT.bossEvery,
    cooldown: {},
    umbrellaAngle: 0,
    field: null,
    fieldCell: -1,
    fieldAt: -1,
    noBar: new Int32Array(world.nav.n * world.nav.n).fill(-1),
  }
}

export function xpNeed(level: number) {
  return 5 + level * 4
}

const lv = (g: ShooterGame, c: CardId) => g.load[c] ?? 0

/** 레벨업 카드 3장 */
export function offers(g: ShooterGame): Offer[] {
  return drawOffers(g.load, Math.random)
}

/** 카드를 고른다 */
export function pick(g: ShooterGame, o: Offer) {
  if (g.levelUps <= 0) return
  g.levelUps--
  if (o.card === 'snack') {
    g.player.hp = Math.min(g.player.maxHp, g.player.hp + 30)
    return
  }
  g.load[o.card] = Math.min(MAX_LEVEL, (g.load[o.card] ?? 0) + 1)
  if (o.card === 'vitamin') {
    const max = SHOOT.playerHp + lv(g, 'vitamin') * 20
    g.player.hp += max - g.player.maxHp
    g.player.maxHp = max
  }
}

// ── 공용 ──────────────────────────────────────────────

const dmgMult = (g: ShooterGame) => 1 + lv(g, 'lens') * 0.1
const rateMult = (g: ShooterGame) => 1 / (1 + lv(g, 'magazine') * 0.08)
const areaMult = (g: ShooterGame) => 1 + lv(g, 'speaker') * 0.15
const dirOf = (yaw: number) => ({ x: -Math.sin(yaw), y: Math.cos(yaw) })

/** 캐릭터가 서 있을 수 없는 곳 (벽 안·맵 밖). 몸 반지름만큼 네 방향도 본다 */
function blocked(g: ShooterGame, x: number, y: number) {
  const R = g.world.map.radiusM - 2
  if (x * x + y * y > R * R) return true
  const r = SHOOT.playerRadius
  const w = g.world
  return inWall(w, x, y) || inWall(w, x + r, y) || inWall(w, x - r, y) || inWall(w, x, y + r) || inWall(w, x, y - r)
}

/** 몬스터용 가벼운 막힘: 칸 지도의 막힌 칸 */
function solidAt(g: ShooterGame, x: number, y: number) {
  const nav = g.world.nav
  return nav.solid[cellOf(nav, x, y)] === 1
}

/** a에서 b까지 벽에 처음 막히는 거리 (안 막히면 전체 길이) */
function rayFree(g: ShooterGame, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax
  const dy = by - ay
  const len = Math.sqrt(dx * dx + dy * dy)
  // 0.4m마다 (담·울타리는 두께 0.5m라 건너뛰지 않게)
  const STEP = 0.4
  const steps = Math.ceil(len / STEP)
  for (let k = 1; k <= steps; k++) {
    const t = Math.min(len, k * STEP)
    if (inWall(g.world, ax + (dx / len) * t, ay + (dy / len) * t)) return Math.max(0, t - 0.3)
  }
  return len
}

function hurtMon(g: ShooterGame, m: Mon, dmg: number) {
  if (m.hp <= 0) return
  m.hp -= dmg
  m.hitAt = g.t
  if (m.hp <= 0) {
    g.kills++
    g.xp += m.xp
    g.fx.push({ kind: 'kill', x: m.x, y: m.y, boss: m.type === 'boss' })
    while (g.xp >= g.need) {
      g.xp -= g.need
      g.level++
      g.need = xpNeed(g.level)
      g.levelUps++
    }
  }
}

function hurtPlayer(g: ShooterGame, dmg: number, fromX: number, fromY: number) {
  const p = g.player
  if (g.over) return
  p.hp -= dmg
  g.fx.push({ kind: 'hurt', fromX, fromY, dmg })
  if (p.hp <= 0) {
    p.hp = 0
    g.over = true
  }
}

/** 반지름 안 몬스터 중 가장 가까운 것 */
function nearest(g: ShooterGame, x: number, y: number, range: number, skip?: Set<Mon>): Mon | null {
  let best: Mon | null = null
  let bestD = range * range
  for (const m of g.mons) {
    if (m.hp <= 0 || skip?.has(m)) continue
    const d = (m.x - x) * (m.x - x) + (m.y - y) * (m.y - y)
    if (d < bestD) {
      bestD = d
      best = m
    }
  }
  return best
}

// ── 한 걸음 ───────────────────────────────────────────

export function stepShooter(g: ShooterGame, dt: number) {
  if (g.over || g.levelUps > 0) return
  g.t += dt
  movePlayer(g, dt)
  updateField(g)
  spawn(g, dt)
  moveMons(g, dt)
  separate(g)
  weapons(g, dt)
  enemyShots(g, dt)
  explode(g)
  regen(g, dt)
  g.mons = g.mons.filter((m) => m.hp > 0)
}

function movePlayer(g: ShooterGame, dt: number) {
  const p = g.player
  const l = Math.sqrt(p.moveX * p.moveX + p.moveY * p.moveY)
  p.moving = l > 0.05
  if (!p.moving) {
    p.slope = 0
    return
  }
  const ux = p.moveX / Math.max(1, l)
  const uy = p.moveY / Math.max(1, l)
  const base = SHOOT.playerSpeed * (1 + lv(g, 'shoes') * 0.1) * Math.min(1, l)
  // 비탈: 앞 1m 높이 차로 오르막이면 느리게, 내리막이면 빠르게
  const ahead = g.height(p.x + ux, p.y + uy) - g.height(p.x, p.y)
  p.slope = ahead
  const slopeMult = Math.min(1.25, Math.max(0.6, 1 - ahead * 1.6))
  const dist = base * slopeMult * dt
  const nx = p.x + ux * dist
  const ny = p.y + uy * dist
  if (!blocked(g, nx, ny)) {
    p.x = nx
    p.y = ny
  } else if (!blocked(g, nx, p.y)) p.x = nx
  else if (!blocked(g, p.x, ny)) p.y = ny
}

/** 캐릭터에서 퍼지는 길찾기 칸 지도 (캐릭터가 다른 칸으로 옮겼을 때, 0.3초에 한 번까지) */
function updateField(g: ShooterGame) {
  const nav = g.world.nav
  const c = cellOf(nav, g.player.x, g.player.y)
  if (c === g.fieldCell || g.t - g.fieldAt < SHOOT.fieldEvery) return
  g.fieldCell = c
  g.fieldAt = g.t
  g.field = navField(nav, [{ c, id: 0 }], nav.solid, g.noBar, -1, SHOOT.fieldMaxCost)
}

function newMon(g: ShooterGame, type: MonType, x: number, y: number): Mon {
  const b = MON_BASE[type]
  // 시간이 갈수록 단단하고 아프게
  const scale = 1 + g.t / 70
  const hp = Math.round(b.hp * (type === 'boss' ? 1 + g.t / 300 : scale))
  const dmg = Math.round(b.dmg * (1 + g.t / 300))
  return { id: g.nextId++, type, x, y, hp, maxHp: hp, speed: b.speed, dmg, cd: 0.5, xp: b.xp, r: b.r, hitAt: -1, fx: 1, fy: 0, umb: 0, shoot: 2, swingAt: -1 }
}

/** 캐릭터에서 떨어진 열린 칸 (길로 닿는 곳) */
function spawnPoint(g: ShooterGame, min: number, max: number): { x: number; y: number } | null {
  const nav = g.world.nav
  const p = g.player
  const at = { x: 0, y: 0 }
  for (let k = 0; k < 12; k++) {
    const a = Math.random() * Math.PI * 2
    const d = min + Math.random() * (max - min)
    const x = p.x + Math.cos(a) * d
    const y = p.y + Math.sin(a) * d
    const c = nearestOpen(nav, nav.solid, null, x, y, 3)
    if (c < 0) continue
    if (g.field && g.field.cost[c] >= INF) continue
    cellCenter(nav, c, at)
    return { x: at.x, y: at.y }
  }
  return null
}

function spawn(g: ShooterGame, dt: number) {
  const t = g.t
  if (t >= g.nextBoss) {
    g.nextBoss += SHOOT.bossEvery
    const at = spawnPoint(g, 45, 60)
    if (at) {
      g.mons.push(newMon(g, 'boss', at.x, at.y))
      g.fx.push({ kind: 'boss' })
    }
  }
  const maxAlive = Math.min(170, 12 + t * 0.3)
  const every = Math.max(0.15, 0.9 - t / 400)
  g.spawnAcc += dt
  while (g.spawnAcc >= every) {
    g.spawnAcc -= every
    if (g.mons.length >= maxAlive) continue
    const r = Math.random()
    const type: MonType = t > 150 && r < 0.15 ? 'tank' : t > 60 && r < 0.4 ? 'runner' : 'walker'
    const at = spawnPoint(g, SHOOT.spawnMin, SHOOT.spawnMax)
    if (at) g.mons.push(newMon(g, type, at.x, at.y))
  }
}

function moveMons(g: ShooterGame, dt: number) {
  const nav = g.world.nav
  const p = g.player
  const f = g.field
  const at = { x: 0, y: 0 }
  for (const m of g.mons) {
    m.cd -= dt
    m.umb -= dt
    const dx = p.x - m.x
    const dy = p.y - m.y
    const d = Math.sqrt(dx * dx + dy * dy)
    // 너무 멀어지면 가까이 다시
    if (d > SHOOT.leash && m.type !== 'boss') {
      const s = spawnPoint(g, SHOOT.spawnMin, SHOOT.spawnMax)
      if (s) {
        m.x = s.x
        m.y = s.y
      }
      continue
    }
    // 때리기
    const reach = 0.9 + m.r
    if (d < reach) {
      m.fx = dx / (d || 1)
      m.fy = dy / (d || 1)
      if (m.cd <= 0) {
        m.cd = m.type === 'boss' ? 1.6 : 1
        m.swingAt = g.t
        hurtPlayer(g, m.dmg, m.x, m.y)
      }
      continue
    }
    // 보스: 탄을 쏜다
    if (m.type === 'boss') {
      m.shoot -= dt
      if (m.shoot <= 0 && d < 40 && rayFree(g, m.x, m.y, p.x, p.y) >= d - 0.5) {
        m.shoot = 2.5
        m.swingAt = g.t
        const sp = 15
        g.shots.push({ x: m.x, y: m.y, vx: (dx / d) * sp, vy: (dy / d) * sp, life: 4, dmg: 18 })
      }
    }
    // 어디로: 가까우면(길이 트여 있으면) 곧장, 아니면 길찾기 칸 지도를 따라
    let tx = p.x
    let ty = p.y
    const c = cellOf(nav, m.x, m.y)
    if (f && f.cost[c] < INF && d > 4) {
      const nc = downhill(nav, f, nav.solid, g.noBar, c, false)
      if (nc >= 0) {
        cellCenter(nav, nc, at)
        tx = at.x
        ty = at.y
      }
    }
    const ex = tx - m.x
    const ey = ty - m.y
    const el = Math.sqrt(ex * ex + ey * ey) || 1
    const step = m.speed * dt
    m.fx = ex / el
    m.fy = ey / el
    const nx = m.x + m.fx * Math.min(step, el)
    const ny = m.y + m.fy * Math.min(step, el)
    if (!solidAt(g, nx, ny)) {
      m.x = nx
      m.y = ny
    } else if (!solidAt(g, nx, m.y)) m.x = nx
    else if (!solidAt(g, m.x, ny)) m.y = ny
  }
}

/** 몬스터끼리 밀어 겹침을 푼다 (2m 칸으로 가까운 것만 본다) */
function separate(g: ShooterGame) {
  const cell = 2
  const grid = new Map<number, Mon[]>()
  const key = (i: number, j: number) => i * 100003 + j
  for (const m of g.mons) {
    const k = key(Math.floor(m.x / cell), Math.floor(m.y / cell))
    const list = grid.get(k)
    if (list) list.push(m)
    else grid.set(k, [m])
  }
  for (const m of g.mons) {
    const i0 = Math.floor(m.x / cell)
    const j0 = Math.floor(m.y / cell)
    for (let di = -1; di <= 1; di++)
      for (let dj = -1; dj <= 1; dj++) {
        const list = grid.get(key(i0 + di, j0 + dj))
        if (!list) continue
        for (const o of list) {
          if (o.id <= m.id) continue
          const dx = o.x - m.x
          const dy = o.y - m.y
          const want = (m.r + o.r) * SHOOT.spacing
          const d2 = dx * dx + dy * dy
          if (d2 >= want * want || d2 < 1e-6) continue
          const d = Math.sqrt(d2)
          const push = (want - d) / 2
          const ux = dx / d
          const uy = dy / d
          // 큰 몬스터는 덜 밀린다
          const wm = o.r / (m.r + o.r)
          const wo = m.r / (m.r + o.r)
          const mx = m.x - ux * push * 2 * wm
          const my = m.y - uy * push * 2 * wm
          const ox = o.x + ux * push * 2 * wo
          const oy = o.y + uy * push * 2 * wo
          if (!solidAt(g, mx, my)) {
            m.x = mx
            m.y = my
          }
          if (!solidAt(g, ox, oy)) {
            o.x = ox
            o.y = oy
          }
        }
      }
  }
  // 캐릭터와도 겹치지 않게 (몬스터가 밀려난다)
  const p = g.player
  for (const m of g.mons) {
    const dx = m.x - p.x
    const dy = m.y - p.y
    const want = m.r + 0.45
    const d2 = dx * dx + dy * dy
    if (d2 >= want * want || d2 < 1e-6) continue
    const d = Math.sqrt(d2)
    const nx = p.x + (dx / d) * want
    const ny = p.y + (dy / d) * want
    if (!solidAt(g, nx, ny)) {
      m.x = nx
      m.y = ny
    }
  }
}

// ── 무기 ──────────────────────────────────────────────

/** 바라보는 쪽에서 조준 보조 각 안, 사거리 안, 벽에 안 가린 가장 가까운(각이 작은) 적 */
function assistTarget(g: ShooterGame, range: number): Mon | null {
  const p = g.player
  const f = dirOf(p.yaw)
  const cos = Math.cos((SHOOT.assistDeg * Math.PI) / 180)
  let best: Mon | null = null
  let bestScore = -Infinity
  for (const m of g.mons) {
    if (m.hp <= 0) continue
    const dx = m.x - p.x
    const dy = m.y - p.y
    const d = Math.sqrt(dx * dx + dy * dy)
    if (d > range || d < 0.1) continue
    const c = (dx * f.x + dy * f.y) / d
    if (c < cos) continue
    // 각이 작을수록, 가까울수록
    const score = c * 2 - d / range
    if (score > bestScore && rayFree(g, p.x, p.y, m.x, m.y) >= d - 0.6) {
      bestScore = score
      best = m
    }
  }
  return best
}

/** (ax, ay)에서 (ux, uy) 쪽으로 range만큼 총알: 벽에 막히고, 맞은 순서대로 pierce+1마리까지 */
function hitscan(g: ShooterGame, ax: number, ay: number, ux: number, uy: number, range: number, dmg: number, pierce: number, kind: 'bullet' | 'pellet') {
  const len = rayFree(g, ax, ay, ax + ux * range, ay + uy * range)
  const hits: Array<{ m: Mon; t: number }> = []
  for (const m of g.mons) {
    if (m.hp <= 0) continue
    const rx = m.x - ax
    const ry = m.y - ay
    const t = rx * ux + ry * uy
    if (t < 0 || t > len) continue
    const px = rx - ux * t
    const py = ry - uy * t
    if (px * px + py * py <= (m.r + 0.15) * (m.r + 0.15)) hits.push({ m, t })
  }
  hits.sort((a, b) => a.t - b.t)
  let end = len
  for (let k = 0; k < hits.length && k <= pierce; k++) {
    hurtMon(g, hits[k].m, dmg)
    g.fx.push({ kind: 'hit', x: hits[k].m.x, y: hits[k].m.y })
    end = hits[k].t
  }
  if (hits.length <= pierce) end = len
  g.fx.push({ kind, ax, ay, bx: ax + ux * end, by: ay + uy * end })
}

function ready(g: ShooterGame, key: string, dt: number, every: number) {
  const c = (g.cooldown[key] ?? 0) - dt
  if (c > 0) {
    g.cooldown[key] = c
    return false
  }
  g.cooldown[key] = c + every
  if (g.cooldown[key] < 0) g.cooldown[key] = every
  return true
}

function weapons(g: ShooterGame, dt: number) {
  const p = g.player
  const dm = dmgMult(g)
  const rate = rateMult(g)
  const area = areaMult(g)
  const pierce = Math.min(3, lv(g, 'pierce'))

  // 조준: 보조 대상이 있으면 그쪽, 없으면 바라보는 쪽
  const target = assistTarget(g, SHOOT.pistolRange)
  g.assist = target
  let aim = dirOf(p.yaw)
  if (target) {
    const dx = target.x - p.x
    const dy = target.y - p.y
    const d = Math.sqrt(dx * dx + dy * dy) || 1
    aim = { x: dx / d, y: dy / d }
  }

  // 권총
  const pl = lv(g, 'pistol')
  if (pl > 0 && ready(g, 'pistol', dt, 0.34 * rate)) {
    const ap = hasSynergy(g.load, 'ap')
    const dmg = pistolDamage(pl) * dm * (ap ? 1.3 : 1)
    const pc = pierce + (ap ? 1 : 0)
    const spread = pl >= 3 ? [-0.04, 0.04] : [0]
    for (const s of spread) {
      const c = Math.cos(s)
      const sn = Math.sin(s)
      hitscan(g, p.x, p.y, aim.x * c - aim.y * sn, aim.x * sn + aim.y * c, SHOOT.pistolRange, dmg, pc, 'bullet')
    }
  }

  // 산탄
  const sl = lv(g, 'shotgun')
  if (sl > 0) {
    const run = hasSynergy(g.load, 'run') && p.moving ? 0.7 : 1
    if (ready(g, 'shotgun', dt, 1.1 * rate * run)) {
      const n = 4 + sl
      const cone = 0.5
      for (let k = 0; k < n; k++) {
        const s = -cone / 2 + (cone * (k + 0.5)) / n + (Math.random() - 0.5) * 0.05
        const c = Math.cos(s)
        const sn = Math.sin(s)
        hitscan(g, p.x, p.y, aim.x * c - aim.y * sn, aim.x * sn + aim.y * c, 16, (4 + sl * 2) * dm, pierce, 'pellet')
      }
    }
  }

  // 회전 우산
  const ul = lv(g, 'umbrella')
  if (ul > 0) {
    const storm = hasSynergy(g.load, 'storm')
    const count = 1 + Math.ceil(ul / 2) + (storm ? 2 : 0)
    const radius = 2.4 * area * (storm ? 1.3 : 1)
    g.umbrellaAngle += dt * 3.2
    for (let k = 0; k < count; k++) {
      const a = g.umbrellaAngle + (k * Math.PI * 2) / count
      const bx = p.x + Math.cos(a) * radius
      const by = p.y + Math.sin(a) * radius
      for (const m of g.mons) {
        if (m.hp <= 0 || m.umb > 0) continue
        const dx = m.x - bx
        const dy = m.y - by
        if (dx * dx + dy * dy <= (m.r + 0.8) * (m.r + 0.8)) {
          m.umb = 0.45
          hurtMon(g, m, (6 + ul * 3) * dm)
          g.fx.push({ kind: 'hit', x: m.x, y: m.y })
        }
      }
    }
  }

  // 폭죽
  const fl = lv(g, 'firework')
  if (fl > 0 && ready(g, 'firework', dt, 2 * rate)) {
    const m = nearest(g, p.x, p.y, 30)
    if (m) {
      const big = hasSynergy(g.load, 'big')
      const dur = 0.55
      g.pending.push({ at: g.t + dur, x: m.x, y: m.y, r: (3 + fl * 0.4) * area * (big ? 1.5 : 1), dmg: (14 + fl * 8) * dm * (big ? 1.3 : 1) })
      g.fx.push({ kind: 'rocket', ax: p.x, ay: p.y, bx: m.x, by: m.y, dur })
    }
  }

  // 정전기
  const zl = lv(g, 'static')
  if (zl > 0 && ready(g, 'static', dt, 1.4 * rate)) {
    let from = { x: p.x, y: p.y }
    const skip = new Set<Mon>()
    let m = nearest(g, p.x, p.y, 12 * area)
    const jumps = 2 + zl + (hasSynergy(g.load, 'over') ? 3 : 0)
    for (let k = 0; k < jumps && m; k++) {
      skip.add(m)
      g.fx.push({ kind: 'zap', ax: from.x, ay: from.y, bx: m.x, by: m.y })
      hurtMon(g, m, (8 + zl * 4) * dm)
      from = { x: m.x, y: m.y }
      m = nearest(g, from.x, from.y, 6 * area, skip)
    }
  }
}

function explode(g: ShooterGame) {
  for (let i = g.pending.length - 1; i >= 0; i--) {
    const e = g.pending[i]
    if (g.t < e.at) continue
    g.pending.splice(i, 1)
    g.fx.push({ kind: 'boom', x: e.x, y: e.y, r: e.r })
    for (const m of g.mons) {
      const dx = m.x - e.x
      const dy = m.y - e.y
      if (dx * dx + dy * dy <= (e.r + m.r) * (e.r + m.r)) hurtMon(g, m, e.dmg)
    }
  }
}

function enemyShots(g: ShooterGame, dt: number) {
  const p = g.player
  for (let i = g.shots.length - 1; i >= 0; i--) {
    const s = g.shots[i]
    s.x += s.vx * dt
    s.y += s.vy * dt
    s.life -= dt
    const dx = s.x - p.x
    const dy = s.y - p.y
    if (dx * dx + dy * dy < 1.0) {
      hurtPlayer(g, s.dmg, s.x - s.vx, s.y - s.vy)
      g.fx.push({ kind: 'boom', x: s.x, y: s.y, r: 1.5 })
      g.shots.splice(i, 1)
    } else if (s.life <= 0 || inWall(g.world, s.x, s.y)) {
      g.fx.push({ kind: 'boom', x: s.x, y: s.y, r: 1.2 })
      g.shots.splice(i, 1)
    }
  }
}

function regen(g: ShooterGame, dt: number) {
  const v = lv(g, 'vitamin')
  if (v === 0) return
  const jog = hasSynergy(g.load, 'jog') && g.player.moving ? 2 : 1
  g.player.hp = Math.min(g.player.maxHp, g.player.hp + v * 0.5 * jog * dt)
}

/** 카드 이름 (화면용) */
export function cardName(c: CardId | 'snack') {
  return c === 'snack' ? '떡볶이 간식' : CARDS[c].name
}

/** 회전 우산 자리 (그리기용, 계산과 같은 식) */
export function umbrellaBlades(g: ShooterGame): Array<{ x: number; y: number }> {
  const ul = lv(g, 'umbrella')
  if (ul === 0) return []
  const storm = hasSynergy(g.load, 'storm')
  const count = 1 + Math.ceil(ul / 2) + (storm ? 2 : 0)
  const radius = 2.4 * areaMult(g) * (storm ? 1.3 : 1)
  const out: Array<{ x: number; y: number }> = []
  for (let k = 0; k < count; k++) {
    const a = g.umbrellaAngle + (k * Math.PI * 2) / count
    out.push({ x: g.player.x + Math.cos(a) * radius, y: g.player.y + Math.sin(a) * radius })
  }
  return out
}
