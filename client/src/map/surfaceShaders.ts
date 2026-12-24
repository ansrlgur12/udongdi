import type { Material } from 'three'

/**
 * 가까이서 봐도 밋밋하지 않게 재질에 무늬를 더한다 (셰이더 한 줄 덧붙이기, 정점 수는 그대로).
 * - 땅·길: 2m마다 등고선(10m마다 진하게). 오르막일수록 줄이 촘촘하다. 땅은 가파를수록 어둡고 갈색으로
 * - 건물 벽: 층 띠, 창문(밤 창문 불빛 자리와 같게), 1층은 가게 유리와 간판 띠
 * 멀리서는 무늬가 자글거리지 않게 흐려진다.
 */

/** 땅(terrain=true)·길에 등고선 */
export function addContours(material: Material, terrain: boolean) {
  material.customProgramCacheKey = () => (terrain ? 'contour-terrain' : 'contour-road')
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurfW;\nvarying vec3 vSurfN;\nvarying float vSurfDist;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurfW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvSurfN = normalize(mat3(modelMatrix) * objectNormal);')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvSurfDist = -mvPosition.z;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSurfW;\nvarying vec3 vSurfN;\nvarying float vSurfDist;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float cy = vSurfW.y / 2.0;
  float fw = fwidth(cy);
  float d = abs(fract(cy - 0.5) - 0.5) / max(fw * 1.6, 1e-4);
  float line = 1.0 - min(d, 1.0);
  float major = mod(floor(cy + 0.5), 5.0) < 0.5 ? 1.0 : 0.55;
  float fade = (1.0 - smoothstep(120.0, 380.0, vSurfDist)) * (1.0 - smoothstep(0.25, 0.7, fw));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * ${terrain ? '0.55' : '0.6'}, line * major * fade);
  ${
    terrain
      ? `float steep = 1.0 - clamp(vSurfN.y, 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.55, 0.45, 0.3), smoothstep(0.03, 0.35, steep) * 0.45);
  float shade = dot(vSurfN, normalize(vec3(-0.6, 0.75, -0.3)));
  diffuseColor.rgb *= mix(0.72, 1.12, clamp(shade, 0.0, 1.0));`
      : ''
  }
}`,
      )
  }
  material.needsUpdate = true
}

/**
 * 건물 벽 무늬 (종류별). 정점 속성 aFace = (벽 따라 m, 바닥에서 높이 m, 벽 길이 m; 0이면 무늬 없음, 종류 + 10 × 건물 높이).
 * 종류(BuildingMesh KIND): 0 모름·7 종교(층 띠·창문), 1 아파트(발코니 난간 띠·넓은 창·필로티·꼭대기 색띠),
 * 2 상가(1층 가게 유리·층마다 간판), 3 오피스(유리 커튼월), 4 주택·빌라(작은 창·필로티 주차장),
 * 5 학교·관공서(길게 이어진 창), 6 공장·창고(골함석 줄·높은 창 띠·큰 문).
 * 창문 자리는 밤 창문 불빛(BuildingMesh WINDOWS)과 같다.
 */
export function addFacade(material: Material) {
  material.customProgramCacheKey = () => 'facade2'
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aFace;\nvarying vec4 vFace;\nvarying float vFaceDist;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = aFace;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFaceDist = -mvPosition.z;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec4 vFace;\nvarying float vFaceDist;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FACADE_GLSL}`)
  }
  material.needsUpdate = true
}

const FACADE_GLSL = `
if (vFace.z > 0.5 && vFaceDist < 230.0) {
  float len = vFace.z;
  float u = vFace.x;
  float h = vFace.y;
  float H = floor((vFace.w + 0.5) / 10.0);
  float kind = floor(vFace.w + 0.5) - 10.0 * H;
  float fade = 1.0 - smoothstep(80.0, 230.0, vFaceDist);
  vec3 base = diffuseColor.rgb;
  vec3 col = base;
  vec3 glass = vec3(0.2, 0.27, 0.35);
  float seed = floor(len + 0.5) * 0.371 + H * 0.131;
  if (h < 0.0) {
    col *= 0.62;
  } else if (kind > 0.5 && kind < 1.5) {
    // 아파트
    float cols = max(1.0, floor(len / 3.6));
    float cw = len / cols;
    float cu = u - floor(u / cw) * cw;
    float fl = floor(h / 2.8);
    float fy = h - fl * 2.8;
    float rnd = fract(seed);
    if (fl < 0.5) {
      if (h < 2.6 && cu > 0.45 && cu < cw - 0.45) col = base * 0.42;
    } else if (h > H - 1.7) {
      col = rnd < 0.33 ? vec3(0.22, 0.45, 0.75) : rnd < 0.66 ? vec3(0.27, 0.6, 0.45) : vec3(0.85, 0.5, 0.25);
    } else {
      if (fy < 0.12) col = base * 0.82;
      else if (fy < 1.0) col = mix(base, vec3(1.0), 0.45);
      if (fy > 1.05 && fy < 2.55 && cu > 0.25 && cu < cw - 0.25) {
        col = glass + vec3(0.18) * smoothstep(1.05, 2.55, fy);
        if (abs(cu - cw * 0.5) < 0.05) col = vec3(0.86);
      }
    }
  } else if (kind > 1.5 && kind < 2.5) {
    // 상가
    float cols = max(1.0, floor(len / 4.5));
    float cw = len / cols;
    float ci = floor(u / cw);
    float cu = u - ci * cw;
    float fl = floor(h / 3.3);
    float fy = h - fl * 3.3;
    float sr = fract(ci * 0.618 + fl * 0.413 + seed);
    vec3 sign = sr < 0.2 ? vec3(0.86, 0.25, 0.22) : sr < 0.4 ? vec3(0.2, 0.45, 0.85) : sr < 0.55 ? vec3(0.97, 0.78, 0.2) : sr < 0.7 ? vec3(0.22, 0.62, 0.38) : vec3(0.96, 0.95, 0.92);
    if (fl < 0.5) {
      if (h < 0.25) col *= 0.6;
      else if (fy > 2.55 && fy < 3.2) col = sign;
      else if (fy > 0.3 && fy < 2.45 && cu > 0.3 && cu < cw - 0.3) {
        col = vec3(0.15, 0.2, 0.26) + vec3(0.14, 0.15, 0.16) * smoothstep(0.3, 2.45, fy);
        if (abs(cu - cw * 0.5) < 0.05) col = vec3(0.75);
      }
    } else {
      if (fy < 0.15) col *= 0.8;
      else if (fy > 0.25 && fy < 0.95 && sr < 0.7 && cu > 0.15 && cu < cw - 0.15) col = sign;
      if (fy > 1.1 && fy < 2.9 && cu > 0.2 && cu < cw - 0.2) col = glass + vec3(0.16) * smoothstep(1.1, 2.9, fy);
    }
  } else if (kind > 2.5 && kind < 3.5) {
    // 오피스 (낮은 것): 유리 커튼월
    float fl = floor(h / 3.8);
    float fy = h - fl * 3.8;
    col = vec3(0.3, 0.42, 0.53) + vec3(0.25) * (fy / 3.8);
    if (fract(u / 1.5) < 0.04 || fy < 0.3) col = vec3(0.78, 0.8, 0.82);
  } else if (kind > 3.5 && kind < 4.5) {
    // 주택·빌라
    float cols = max(1.0, floor(len / 3.2));
    float cw = len / cols;
    float cu = u - floor(u / cw) * cw;
    float fl = floor(h / 2.8);
    float fy = h - fl * 2.8;
    if (fl < 0.5 && H > 8.5) {
      if (h < 2.4 && cu > 0.35 && cu < cw - 0.35) col = base * 0.35;
    } else {
      if (fy < 0.1 && h > 0.5) col *= 0.88;
      float d = abs(cu - cw * 0.5);
      if (d < 0.6 && fy > 1.0 && fy < 2.2) col = (d > 0.52 || fy < 1.08 || fy > 2.12) ? vec3(0.95) : glass + vec3(0.12) * smoothstep(1.0, 2.2, fy);
    }
  } else if (kind > 4.5 && kind < 5.5) {
    // 학교·관공서: 길게 이어진 창
    float fl = floor(h / 3.6);
    float fy = h - fl * 3.6;
    if (fy < 0.2) col *= 0.85;
    if (fract(u / 4.0) > 0.12 && fy > 1.0 && fy < 2.6) col = glass + vec3(0.15) * smoothstep(1.0, 2.6, fy);
  } else if (kind > 5.5 && kind < 6.5) {
    // 공장·창고
    if (fract(u / 0.6) < 0.15) col *= 0.86;
    if (h > H - 2.2 && h < H - 1.2) col = vec3(0.35, 0.45, 0.52);
    float du = u - floor(u / 12.0) * 12.0;
    if (len > 10.0 && h < 4.5 && du > 3.0 && du < 8.0) col = base * 0.6 * (fract(h / 0.3) < 0.15 ? 0.85 : 1.0);
  } else {
    // 모름·종교: 층 띠와 창문
    float cols = max(1.0, floor(len / 5.0));
    float cw = len / cols;
    float cu = u - floor(u / cw) * cw;
    float fl = floor(h / 3.0);
    float fy = h - fl * 3.0;
    if (fy < 0.16 && h > 0.5) col *= 0.8;
    float d = abs(cu - cw * 0.5);
    if (d < 0.78 && fy > 0.87 && fy < 2.53) col = (d > 0.7 || fy < 0.95 || fy > 2.45 || d < 0.04) ? vec3(0.9, 0.9, 0.88) : glass + vec3(0.16) * smoothstep(0.95, 2.45, fy);
  }
  diffuseColor.rgb = mix(base, col, fade);
}`

/** 계단 디딤판: 정점 속성 aAlong(구간을 따라 m)로 0.35m마다 어두운 턱 줄. 멀면 흐려진다 */
export function addTreads(material: Material) {
  material.customProgramCacheKey = () => 'treads'
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlong;\nvarying float vAlong;\nvarying float vTreadDist;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong = aAlong;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvTreadDist = -mvPosition.z;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlong;\nvarying float vTreadDist;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float f = fract(vAlong / 0.35);
  float edge = smoothstep(0.0, 0.12, f) * (1.0 - smoothstep(0.82, 1.0, f));
  float fade = 1.0 - smoothstep(60.0, 200.0, vTreadDist);
  diffuseColor.rgb *= mix(1.0, mix(0.55, 1.05, edge), fade);
}`,
      )
  }
  material.needsUpdate = true
}

export type RoadSurface = 'asphaltMajor' | 'asphaltMinor' | 'brick'

/**
 * 길 바닥: 정점 속성 aAlong(구간을 따라 m), aLane(길 가운데에서 옆으로 m).
 * - asphaltMajor: 아스팔트 + 가운데 노란 겹선, 흰 점선 차선, 흰 가장자리선
 * - asphaltMinor: 아스팔트 (골목은 차선 없음)
 * - brick: 인도 보도블록 (월드 좌표로 엇갈린 벽돌, 블록마다 색이 조금씩 다르다) + 등고선
 */
export function addRoadSurface(material: Material, surface: RoadSurface, halfWidth: number) {
  material.customProgramCacheKey = () => `road-${surface}-${halfWidth}`
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlong;\nattribute float aLane;\nvarying float vAlong;\nvarying float vLane;\nvarying vec3 vRoadW;\nvarying float vRoadDist;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong = aAlong;\nvLane = aLane;\nvRoadW = (modelMatrix * vec4(transformed, 1.0)).xyz;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRoadDist = -mvPosition.z;')
    const body =
      surface === 'brick'
        ? `
  // 보도블록 20×10cm 엇갈려 쌓기 (월드 좌표)
  vec2 q = vec2(vRoadW.x / 0.2, vRoadW.z / 0.1);
  float rowI = floor(q.y);
  q.x += mod(rowI, 2.0) * 0.5;
  vec2 cell = floor(q);
  vec2 f = fract(q);
  float near = 1.0 - smoothstep(25.0, 70.0, vRoadDist);
  if (near > 0.0) {
  float mortar = (1.0 - smoothstep(0.0, 0.08, min(f.x, 1.0 - f.x))) + (1.0 - smoothstep(0.0, 0.14, min(f.y, 1.0 - f.y)));
  float rnd = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 c = diffuseColor.rgb * (0.86 + 0.24 * rnd);
  c = mix(c, diffuseColor.rgb * 0.62, clamp(mortar, 0.0, 1.0) * 0.8);
  diffuseColor.rgb = mix(diffuseColor.rgb, c, near);
  }
  // 등고선 (오르막이 보이게)
  float cy = vRoadW.y / 2.0;
  float fw = fwidth(cy);
  float dl = abs(fract(cy - 0.5) - 0.5) / max(fw * 1.6, 1e-4);
  float fadeC = (1.0 - smoothstep(120.0, 380.0, vRoadDist)) * (1.0 - smoothstep(0.25, 0.7, fw));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.6, (1.0 - min(dl, 1.0)) * fadeC);`
        : `
  // 아스팔트: 큰 얼룩과 잔 알갱이
  float near = 1.0 - smoothstep(30.0, 90.0, vRoadDist);
  float grain = 0.5;
  if (near > 0.0) {
    vec2 g = floor(vRoadW.xz * 6.0);
    grain = fract(sin(dot(g, vec2(12.9898, 78.233))) * 43758.5453);
  }
  vec2 g2 = floor(vRoadW.xz / 6.0);
  float patchv = fract(sin(dot(g2, vec2(39.3468, 11.135))) * 24634.6345);
  diffuseColor.rgb *= mix(1.0, 0.95 + 0.07 * grain, near) * (0.94 + 0.08 * patchv);
  ${
    surface === 'asphaltMajor'
      ? `float lane = vLane;
  float aw = abs(lane);
  float fadeM = 1.0 - smoothstep(150.0, 450.0, vRoadDist);
  vec3 paint = diffuseColor.rgb;
  // 가운데 노란 겹선
  if (aw > 0.06 && aw < 0.2) paint = vec3(0.95, 0.75, 0.15);
  // 차선 흰 점선 (가운데에서 2.5m)
  if (abs(aw - 2.5) < 0.07 && fract(vAlong / 8.0) < 0.5) paint = vec3(0.92);
  // 가장자리 흰 선
  if (abs(aw - (${halfWidth.toFixed(2)} - 0.35)) < 0.08) paint = vec3(0.92);
  diffuseColor.rgb = mix(diffuseColor.rgb, paint, fadeM);`
      : ''
  }`
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAlong;\nvarying float vLane;\nvarying vec3 vRoadW;\nvarying float vRoadDist;')
      .replace('#include <color_fragment>', `#include <color_fragment>\n{${body}\n}`)
  }
  material.needsUpdate = true
}
