/**
 * 3단계 Node 시뮬레이터: 실제 동네 하나를 정해진 전략으로 끝까지 돌려, 몇 웨이브에서 무너지는지 본다.
 * 지도 타일이 있는 곳(출시 서버)에서 돌린다. 가게는 상가정보(없으면 OSM)를 쓴다.
 *
 *   npm run sim -w server -- --lat 37.5794 --lng 126.8895            # 상암동
 *   npm run sim -w server -- --lat 37.5794 --lng 126.8895 --seeds 5   # 시드 5개씩
 *   npm run sim -w server -- --lat ... --lng ... --save sangam.json   # 동네 파일로 저장
 *   npm run sim -w server -- --map sangam.json                        # 저장한 동네 파일로 (타일 없이)
 *   npm run sim -w server -- --map sangam.json --radius 400           # 반경을 바꿔서 (기본: 게임 반경)
 */
import { readFile, writeFile } from 'node:fs/promises'
import type { DefenseMap } from '@udongdi/shared/types'
import { buildWorld, makeStrategy, simulate, type StrategyName } from '@udongdi/shared/sim'
import { DEFENSE_RADIUS_M } from '@udongdi/shared/config'
import { defenseMap } from '../src/features/defense/defense.service'

const args = process.argv.slice(2)
const arg = (name: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}

let map: DefenseMap
const file = arg('map')
if (file) {
  map = JSON.parse(await readFile(file, 'utf8')) as DefenseMap
} else {
  const lat = Number(arg('lat'))
  const lng = Number(arg('lng'))
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    console.error('동네 위치를 주세요: --lat 37.5794 --lng 126.8895 (또는 --map 동네파일.json)')
    process.exit(1)
  }
  map = await defenseMap({ lat, lng }, { kakao: false })
  const save = arg('save')
  if (save) {
    await writeFile(save, JSON.stringify(map))
    console.log(`동네 파일 저장: ${save}`)
  }
}

// 저장한 동네가 게임 반경보다 크면 잘라서 쓴다 (--radius로 바꿀 수 있다)
const radius = Number(arg('radius') ?? DEFENSE_RADIUS_M)
if (map.radiusM > radius) map = cropMap(map, radius)
const world = buildWorld(map)
const count = (k: string) => world.stores.filter((s) => s.kind === k).length
console.log(
  `동네: 길 ${world.edgeLen.length}개, 진입로 ${world.entries.length}곳, 가게 ${world.stores.length}곳 (편의점 ${count('small')}, 마트 ${count('mid')}, 대형마트 ${count('big')}), 일반 건물 ${world.buildings.length}개`,
)
if (world.stores.length === 0) {
  console.error('점령할 가게가 없어 돌릴 수 없습니다')
  process.exit(1)
}

const seeds = Number(arg('seeds') ?? 1)
const plans: Array<[StrategyName, 'small' | 'mid' | 'big']> = [
  ['idle', 'small'],
  ['wall', 'small'],
  ['wall', 'mid'],
  ['wall', 'big'],
]
console.log('\n전략            결과   웨이브  판 시간  잡은 몬스터  바리게이트  타워  병력  계산')
for (const [name, kind] of plans) {
  if (name !== 'idle' && count(kind) === 0) continue
  for (let seed = 1; seed <= seeds; seed++) {
    const r = simulate(world, makeStrategy(name, kind), { seed })
    const min = Math.floor(r.seconds / 60)
    console.log(
      [
        `${r.strategy}#${seed}`.padEnd(15),
        r.outcome.padEnd(6),
        String(r.wave).padStart(6),
        `${min}분 ${r.seconds % 60}초`.padStart(8),
        String(r.kills).padStart(11),
        String(r.barricades).padStart(11),
        String(r.towers).padStart(5),
        String(r.troops).padStart(5),
        `${r.elapsedMs}ms`.padStart(7),
      ].join(' '),
    )
  }
}
process.exit(0)

/** 반경 r로 자른 동네 (양 끝이 원 안인 길만, 진입로는 잘린 길의 안쪽 끝) */
function cropMap(full: DefenseMap, r: number): DefenseMap {
  const inside = (v: number) => full.nodes[v * 2] ** 2 + full.nodes[v * 2 + 1] ** 2 <= r * r
  const within = (x: number, y: number) => x * x + y * y <= r * r
  const entries = new Set<number>()
  for (const e of full.edges) if (inside(e.a) !== inside(e.b)) entries.add(inside(e.a) ? e.a : e.b)
  const buildings: number[] = []
  const footprints: number[][] = []
  for (let i = 0; i < full.buildings.length; i += 3) {
    if (!within(full.buildings[i], full.buildings[i + 1])) continue
    buildings.push(full.buildings[i], full.buildings[i + 1], full.buildings[i + 2])
    if (full.footprints) footprints.push(full.footprints[i / 3])
  }
  return {
    ...full,
    radiusM: r,
    edges: full.edges.filter((e) => inside(e.a) && inside(e.b)),
    entries: [...entries],
    stores: full.stores.filter((s) => within(s.x, s.y)),
    buildings,
    ...(full.footprints ? { footprints } : {}),
  }
}
