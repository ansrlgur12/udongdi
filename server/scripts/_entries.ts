import { readFileSync } from 'node:fs'
import { buildWorld, createGame, step } from '@udongdi/shared/sim'
const map = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const world = buildWorld(map)
const onMain = (v: number) => Array.from(world.adj[v]).some((e) => world.mainEdge[e] === 1)
const bad = world.entries.filter((v) => !onMain(v))
console.log('entries', world.entries.length, 'not connected to center', bad.length)
let main = 0
for (let e = 0; e < world.edgeLen.length; e++) main += world.mainEdge[e]
console.log('edges', world.edgeLen.length, 'main', main)
// 시드 1: 어떤 구역이 고립인지
const g = createGame(world, { seed: 1 })
while (g.state.wave < 5 && g.state.tick < 200000) step(g)
console.log('seed1 zones', g.state.zones.map((v) => `${v}${onMain(v) ? '' : '(고립)'}`).join(' '))
