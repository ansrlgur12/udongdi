import { LowResRender, makeRenderer } from './LowResRender'
import { memo, useEffect, useMemo, useState } from 'react'
import { Canvas } from '@react-three/fiber/native'
import type { Point } from '@udongdi/shared/types'
import { parseTileKey } from '@udongdi/shared/geo'
import { useGame } from '../store/game'
import { useMapTiles, type MapTile } from '../store/mapTiles'
import { TileStreamer } from './TileStreamer'
import { RoadMesh } from './RoadMesh'
import { BuildingMesh } from './BuildingMesh'
import { SandAreas, WaterAreas, WaterwayLines } from './WaterMesh'
import { HideWhenFar } from './Lod'
import { StreetLights } from './StreetLights'
import { DayNight } from './DayNight'
import { FarGround, FarSea, TerrainBlock, TerrainMesh } from './TerrainMesh'
import { SeoulTower } from './SeoulTower'
import { FlagMarker } from './FlagMarker'
import { FollowCamera } from './FollowCamera'
import { PickerBridge } from './PickerBridge'
import { DefenseOverlay } from './DefenseOverlay'
import { SwarmLayer } from './SwarmLayer'
import { PlayLayer } from './PlayLayer'
import { ShooterLayer } from './ShooterLayer'
import { CAMERA_FOV_DEG, followTarget, type CameraRig } from './cameraRig'
import type { ScenePicker } from './scenePicker'
import { bootStep } from '../lib/crashReport'

interface Props {
  rig: CameraRig
  picker: ScenePicker
  /** false면 그리기를 멈춘다 (지도를 안 보는 화면) */
  active: boolean
}

/** 먼 땅은 이만큼(타일 수) 가로·세로로 묶어 한 메시로 그린다 */
const LITE_BLOCK = 4

/** 가로등은 이보다 가까이 볼 때만 */
const LAMPS_MAX_CAMERA_DISTANCE_M = 1000
/** 이보다 멀면 건물을 모두 숨기고 땅·도로·물만 (지도처럼) */
const BUILDINGS_MAX_CAMERA_DISTANCE_M = 2800

/** 새 타일은 한 프레임에 다 만들지 않고 땅 → 도로 → 하천 → 건물 → 가로등 순으로 한 프레임씩 */
const TILE_STAGES = 4

/** 타일 하나를 몇 단계까지 만들었는지. 한 프레임에 한 단계씩 올린다 (지도를 옮길 때 끊김을 나눈다) */
function useStage(max: number) {
  const [stage, setStage] = useState(0)
  useEffect(() => {
    if (stage >= max) return
    const id = requestAnimationFrame(() => setStage((s) => s + 1))
    return () => cancelAnimationFrame(id)
  }, [stage, max])
  return stage
}

/**
 * 타일 하나의 도로·하천·건물. 타일 객체가 그대로면 다시 만들지 않는다.
 * 건물은 detailed(화면 중심 가까운 타일)일 때만 만든다.
 */
const TileMeshes = memo(function TileMeshes({ tile, detailed, rig }: { tile: MapTile; detailed: boolean; rig: CameraRig }) {
  const stage = useStage(tile.lite ? 0 : TILE_STAGES)
  // 먼 타일의 땅은 TerrainBlock이 묶어서 그린다. 가는 하천은 멀리서 안 보이니 뺀다
  if (tile.lite) return null
  return (
    <>
      <TerrainMesh tileKey={tile.key} />
      {stage >= 1 && tile.roads && <RoadMesh positions={tile.roads.positions} segments={tile.roads.segments} rig={rig} tileKey={tile.key} />}
      {stage >= 2 && tile.waterways.length > 0 && <WaterwayLines waterways={tile.waterways} />}
      {stage >= 3 && detailed && tile.buildings.length > 0 && (
        <HideWhenFar rig={rig} maxDistance={BUILDINGS_MAX_CAMERA_DISTANCE_M}>
          <BuildingMesh buildings={tile.buildings} kinds={tile.kinds} tileKey={tile.key} />
        </HideWhenFar>
      )}
      {stage >= 4 && detailed && tile.roads && (
        <HideWhenFar rig={rig} maxDistance={LAMPS_MAX_CAMERA_DISTANCE_M}>
          <StreetLights positions={tile.roads.positions} segments={tile.roads.segments} tileKey={tile.key} />
        </HideWhenFar>
      )}
    </>
  )
})

/**
 * 받은 지도 타일 (땅·도로·물·건물). 타일 목록이 바뀔 때만 다시 그린다.
 * 게임 상태가 바뀌어도 여기는 다시 그리지 않는다
 */
const MapLayers = memo(function MapLayers({ rig }: { rig: CameraRig }) {
  const tiles = useMapTiles((s) => s.tiles)
  const detail = useMapTiles((s) => s.detail)
  const origin = useMapTiles((s) => s.origin)

  // 먼 타일 땅은 4×4 타일씩 묶는다 (그리는 횟수 줄이기)
  const liteBlocks = useMemo(() => {
    const blocks = new Map<string, string[]>()
    for (const tile of tiles.values()) {
      if (!tile.lite) continue
      const [row, col] = parseTileKey(tile.key)
      const block = `${Math.floor(row / LITE_BLOCK)}_${Math.floor(col / LITE_BLOCK)}`
      const keys = blocks.get(block) ?? []
      keys.push(tile.key)
      blocks.set(block, keys)
    }
    return [...blocks].map(([block, keys]) => [block, keys.sort().join(',')] as const)
  }, [tiles])

  // 호수·강은 여러 타일에 같은 것이 들어 있으니 id로 한 번만 그린다
  const water = useMemo(() => {
    const unique = new Map<number, number[][]>()
    for (const tile of tiles.values()) {
      for (const [id, rings] of tile.water) if (!unique.has(id)) unique.set(id, rings)
    }
    return [...unique]
  }, [tiles])
  const beaches = useMemo(() => {
    const unique = new Map<number, number[][]>()
    for (const tile of tiles.values()) {
      for (const [id, rings] of tile.beaches) if (!unique.has(id)) unique.set(id, rings)
    }
    return [...unique]
  }, [tiles])

  return (
    <>
      <WaterAreas water={water} origin={origin} />
      <SandAreas beaches={beaches} origin={origin} />
      {liteBlocks.map(([block, keys]) => (
        <TerrainBlock key={block} keys={keys} />
      ))}
      {[...tiles.values()].map((tile) => (
        <TileMeshes key={tile.key} tile={tile} detailed={detail.has(tile.key)} rig={rig} />
      ))}
    </>
  )
})

/** 고른 동네의 맵 중심 깃발 (위치를 고른 뒤 3D 지도에서) */
const CenterFlag = memo(function CenterFlag({ rig }: { rig: CameraRig }) {
  const status = useGame((s) => s.status)
  if (status !== 'map' && status !== 'verify') return null
  return <FlagMarker point={ORIGIN_POINT} color="#e5484d" rig={rig} />
})

const ORIGIN_POINT: Point = [0, 0]

/**
 * 3D 지도 화면. App이 다시 그려져도(핀 끌기, 로딩 화면 등) props가 그대로면 다시 그리지 않는다.
 * Canvas가 다시 그려지면 그 안의 3D 장면 전체를 다시 맞춰 보느라 무겁기 때문에,
 * 바뀌는 상태는 그것을 쓰는 작은 컴포넌트(MapLayers, CenterFlag)가 각자 읽는다.
 */
export const RoadScene = memo(function RoadScene({ rig, picker, active }: Props) {

  // 3D(GL)는 기기 쪽 코드라 죽어도 자바스크립트 오류가 안 남는다. 어디서 꺼졌는지 알 수 있게 단계를 남긴다
  useEffect(() => {
    bootStep('3D 지도(GL) 만드는 중')
  }, [])

  return (
    // 아이폰은 화면 밀도(3배)로 그려서 계단 현상이 거의 안 보인다. 멀티샘플링(4배)은 끈다 (축소했을 때 무거움)
    <Canvas style={CANVAS_STYLE} frameloop={active ? 'always' : 'never'} gl={GL_OPTIONS} camera={CAMERA} onCreated={onGlCreated}>
      <LowResRender />
      <DayNight />
      <FarGround />
      <FarSea rig={rig} />
      <HideWhenFar rig={rig} maxDistance={BUILDINGS_MAX_CAMERA_DISTANCE_M}>
        <SeoulTower />
      </HideWhenFar>

      <MapLayers rig={rig} />
      <CenterFlag rig={rig} />
      <DefenseOverlay rig={rig} />
      <SwarmLayer rig={rig} />
      <PlayLayer rig={rig} />
      <ShooterLayer rig={rig} />

      <TileStreamer rig={rig} />
      <FollowCamera target={followTarget} rig={rig} />
      <PickerBridge picker={picker} />
    </Canvas>
  )
})

// Canvas에 넘기는 값은 늘 같은 객체로 (다시 그릴 때 설정을 새로 맞추지 않게)
const CANVAS_STYLE = { flex: 1 }
const GL_OPTIONS = makeRenderer
const onGlCreated = () => bootStep('3D 지도(GL) 준비 완료')
const CAMERA = { position: [0, 200, 150] as [number, number, number], fov: CAMERA_FOV_DEG, near: 2, far: 24000 }
