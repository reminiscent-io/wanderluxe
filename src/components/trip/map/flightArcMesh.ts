import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Matrix4,
  Mesh,
  ShaderMaterial,
  Vector2,
} from 'three';
import type { ArcBuffers } from './flightArcGeometry';

export interface ArcStyle {
  /** Hex colour, e.g. the day's stroke colour. */
  color: string;
  opacity: number;
  /** Ribbon width in CSS pixels. */
  width: number;
}

/**
 * The ribbon is widened in screen space, so it holds one pixel width from a
 * world view down to street level; a tube sized in metres would be invisible
 * at one and a wall at the other.
 *
 * The edge direction is taken from the homogeneous positions without dividing
 * by w. Up close the far end of an arc is behind the camera, where a divide
 * flips sign and smears the ribbon across the screen.
 */
const VERTEX = /* glsl */ `
  uniform mat4 uMvp;
  uniform vec2 uViewport;
  uniform float uHalfWidth;
  attribute vec3 aNeighbour;
  attribute float aSide;
  attribute float aProgress;
  varying float vSide;
  varying float vProgress;
  void main() {
    vec4 here = uMvp * vec4(position, 1.0);
    vec4 there = uMvp * vec4(aNeighbour, 1.0);
    vec2 dir = (there.xy * here.w - here.xy * there.w) * uViewport;
    dir *= sign(here.w * there.w);
    float len = length(dir);
    dir = len > 1e-6 ? dir / len : vec2(1.0, 0.0);
    vec2 normal = vec2(-dir.y, dir.x);
    here.xy += normal * aSide * (uHalfWidth * 2.0 / uViewport) * here.w;
    vSide = aSide;
    vProgress = aProgress;
    gl_Position = here;
  }
`;

/**
 * Colours are written unconverted, as the hex that was asked for. A soft edge
 * stands in for antialiasing, and the ends fade so the arc lifts out of its
 * airport rather than starting as a cut ribbon.
 */
const FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vSide;
  varying float vProgress;
  void main() {
    float edge = 1.0 - smoothstep(0.55, 1.0, abs(vSide));
    float ends = smoothstep(0.0, 0.035, vProgress) * (1.0 - smoothstep(0.965, 1.0, vProgress));
    float alpha = uOpacity * edge * ends;
    if (alpha < 0.004) discard;
    gl_FragColor = vec4(uColor, alpha);
  }
`;

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export type ArcMesh = Mesh<BufferGeometry, ShaderMaterial>;

export function createArcMesh(buffers: ArcBuffers, style: ArcStyle): ArcMesh {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(buffers.positions, 3));
  geometry.setAttribute('aNeighbour', new BufferAttribute(buffers.neighbours, 3));
  geometry.setAttribute('aSide', new BufferAttribute(buffers.sides, 1));
  geometry.setAttribute('aProgress', new BufferAttribute(buffers.progress, 1));
  geometry.setIndex(new BufferAttribute(buffers.indices, 1));

  const material = new ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: {
      uMvp: { value: new Matrix4() },
      uViewport: { value: new Vector2(1, 1) },
      uHalfWidth: { value: style.width / 2 },
      uColor: { value: hexToRgb(style.color) },
      uOpacity: { value: style.opacity },
    },
  });

  const mesh = new Mesh(geometry, material);
  // Positions only make sense through uMvp; three's own camera cannot cull them.
  mesh.frustumCulled = false;
  return mesh;
}

export function styleArcMesh(mesh: ArcMesh, style: ArcStyle): void {
  mesh.material.uniforms.uColor.value = hexToRgb(style.color);
  mesh.material.uniforms.uOpacity.value = style.opacity;
  mesh.material.uniforms.uHalfWidth.value = style.width / 2;
}

export function disposeArcMesh(mesh: ArcMesh): void {
  mesh.geometry.dispose();
  mesh.material.dispose();
}
