import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber/native'
import { Color, Fog, type AmbientLight, type DirectionalLight } from 'three'
import { useGame } from '../store/game'
import { GAME_START_HOUR, kstHour, setNight, skyAt } from './daylight'

/** 목표 하늘로 따라가는 빠르기 (화면이 바뀔 때 휙 바뀌지 않게) */
const EASE_PER_S = 1.5
/** 판 중 시각 (너무 어두우면 길과 몬스터가 안 보여 해 진 직후로) */
const PLAY_HOUR = 19.5

/**
 * 하늘색·안개·빛·밤 불빛을 시각에 맞춘다.
 * 메뉴는 지금 한국 시각, 지도 고르기는 아침, 판 중에는 저녁(밤 분위기).
 */
export function DayNight() {
  const scene = useThree((s) => s.scene)
  const ambient = useRef<AmbientLight>(null)
  const sun = useRef<DirectionalLight>(null)
  const night = useRef(0)
  const first = useRef(true)
  /** 매 프레임 쓰는 목표 하늘 (새로 만들지 않고 고쳐 쓴다) */
  const sky = useRef(skyAt(GAME_START_HOUR))

  useEffect(() => {
    const sky = skyAt(kstHour())
    scene.background = sky.sky.clone()
    scene.fog = new Fog(sky.sky.clone(), 600, 1800)
  }, [scene])

  useFrame((_, delta) => {
    const g = useGame.getState()
    // 게임 중(판)은 저녁: 가로등과 창문 불이 켜지는 어두운 분위기 (기획서: 밤 배경). 지도 고르기는 아침
    const hour = g.screen !== 'game' ? kstHour() : g.status === 'play' || g.status === 'shoot' ? PLAY_HOUR : GAME_START_HOUR
    const target = skyAt(hour, sky.current)
    const k = first.current ? 1 : 1 - Math.exp(-delta * EASE_PER_S)
    first.current = false

    ;(scene.background as Color).lerp(target.sky, k)
    scene.fog?.color.lerp(target.sky, k)
    if (ambient.current) {
      ambient.current.intensity += (target.ambient - ambient.current.intensity) * k
      ambient.current.color.lerp(target.ambientColor, k)
    }
    if (sun.current) {
      sun.current.intensity += (target.sun - sun.current.intensity) * k
      sun.current.color.lerp(target.sunColor, k)
      // 해가 동쪽에서 떠서 서쪽으로 진다 (밤에는 높이 뜬 달빛)
      const angle = ((hour - 6) / 12) * Math.PI
      const up = Math.sin(angle)
      sun.current.position.set(up > 0 ? Math.cos(angle) * 260 : 80, up > 0 ? 120 + up * 220 : 300, 180)
    }
    night.current += (target.night - night.current) * k
    setNight(night.current)
  })

  return (
    <>
      <ambientLight ref={ambient} intensity={0.9} />
      <directionalLight ref={sun} position={[120, 300, 180]} intensity={1.1} />
    </>
  )
}
