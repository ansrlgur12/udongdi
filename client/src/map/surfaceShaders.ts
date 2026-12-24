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

/** 건물 벽 무늬. 정점 속성 aFace = (벽 따라 m, 바닥에서 높이 m, 벽 길이 m; 0이면 무늬 없음) */
export function addFacade(material: Material) {
  material.customProgramCacheKey = () => 'facade'
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aFace;\nvarying vec3 vFace;\nvarying float vFaceDist;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFace = aFace;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvFaceDist = -mvPosition.z;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vFace;\nvarying float vFaceDist;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
if (vFace.z > 0.5) {
  float len = vFace.z;
  float u = vFace.x;
  float h = vFace.y;
  float cols = max(1.0, floor(len / 5.0));
  float cw = len / cols;
  float colIdx = floor(u / cw);
  float cu = u - colIdx * cw;
  float mid = cw * 0.5;
  float fl = floor(h / 3.0);
  float fy = h - fl * 3.0;
  float fade = 1.0 - smoothstep(80.0, 230.0, vFaceDist);
  vec3 base = diffuseColor.rgb;
  vec3 col = base;
  // 정점마다 같은 값이 보간되며 생기는 아주 작은 오차가 커지지 않게, 반올림한 값으로 단순한 해시
  float rnd = fract(colIdx * 0.618 + floor(len + 0.5) * 0.371 + floor(h / 200.0));
  if (h < 0.0) {
    col *= 0.62;
  } else if (fl < 0.5) {
    if (h < 0.25) col *= 0.6;
    else if (fy > 2.3 && fy < 2.9) {
      vec3 sign = rnd < 0.25 ? vec3(0.86, 0.3, 0.26) : rnd < 0.5 ? vec3(0.22, 0.5, 0.85) : rnd < 0.75 ? vec3(0.95, 0.72, 0.2) : vec3(0.25, 0.65, 0.4);
      col = sign;
    } else if (fy > 0.3 && fy < 2.2 && cu > 0.3 && cu < cw - 0.3) {
      col = vec3(0.15, 0.2, 0.26) + vec3(0.14, 0.15, 0.16) * smoothstep(0.3, 2.2, fy);
      if (abs(cu - mid) < 0.05) col = vec3(0.75);
    }
  } else {
    if (fy < 0.16) col *= 0.8;
    if (abs(cu - mid) < 0.78 && fy > 0.87 && fy < 2.53) {
      bool frame = abs(cu - mid) > 0.7 || fy < 0.95 || fy > 2.45 || abs(cu - mid) < 0.04;
      col = frame ? vec3(0.9, 0.9, 0.88) : vec3(0.2, 0.27, 0.35) + vec3(0.16) * smoothstep(0.95, 2.45, fy);
    }
  }
  diffuseColor.rgb = mix(base, col, fade);
}`,
      )
  }
  material.needsUpdate = true
}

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
