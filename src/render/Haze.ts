import * as THREE from 'three';
import type {WebGPURenderer} from 'three/webgpu';
import {Fn, If, Loop, clamp, cos, float, length, log2, logarithmicDepthToViewZ, max, mix, perspectiveDepthToViewZ, sin, smoothstep, sqrt, uniform, uv, vec2, vec3, vec4} from 'three/tsl';

export type HazeOptions = {
  /** Distance from the camera up to which everything is sharp and clear; beyond it blur and fog increase. */
  distance: number;
  /** Length of the transition from clear to fully hazy, in the same unit (default: `distance`). */
  range?: number;
  /**
   * Unit of `distance` and `range`: `'meters'` (default) is a fixed distance from the camera; `'view'` is a multiple of
   * the distance from the camera to the view centre, so that the picture looks alike at every zoom.
   */
  units?: 'meters' | 'view';
  /** Blur radius in CSS px at full haze (default 6, `0` = fog only). */
  blur?: number;
  /** Share of the fog colour at full haze, `0` (blur only) … `1` (default 0.9). */
  density?: number;
  /** Fog colour (default: the map's background, so that the far distance melts into the sky). */
  color?: THREE.ColorRepresentation;
};

/** Start and end of the transition in scene units. */
export function hazeRange(options: HazeOptions, sceneUnitsPerMeter: number, viewDistance: number): [number, number] {
  const unit = options.units === 'view' ? viewDistance : sceneUnitsPerMeter;
  const start = Math.max(options.distance, 0) * unit;
  const range = Math.max((options.range ?? options.distance) * unit, unit * 1e-3);
  return [start, start + range];
}

const TAPS = 32;

export type HazeFrame = {
  sceneUnitsPerMeter: number;
  /** Camera to view centre, scene units. */
  viewDistance: number;
  pixelRatio: number;
  background: THREE.Color;
};

/**
 * Depth dependent blur and fog: the part of the post processing pass (see `PostPass`) which draws the picture of the
 * scene with a blur radius and fog share growing with the distance. Works with every material.
 */
export default class Haze {
  private options_: HazeOptions;
  private uniforms_ = {
    texel: uniform(new THREE.Vector2()),
    tanHalfFov: uniform(new THREE.Vector2()),
    near: uniform(1),
    far: uniform(1000),
    start: uniform(0),
    end: uniform(1),
    radius: uniform(0),
    density: uniform(0),
    fogColor: uniform(new THREE.Color()),
  };

  constructor(options: HazeOptions) {
    this.options_ = {...options};
  }

  getOptions(): HazeOptions {
    return {...this.options_};
  }

  setOptions(options: HazeOptions): void {
    this.options_ = {...options};
  }

  /** Sets the uniforms of a frame with a drawing buffer of `width` × `height` pixels. */
  update(camera: THREE.PerspectiveCamera, width: number, height: number, frame: HazeFrame): void {
    const o = this.options_;
    const u = this.uniforms_;
    const [start, end] = hazeRange(o, frame.sceneUnitsPerMeter, frame.viewDistance);
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    u.texel.value.set(1 / width, 1 / height);
    u.tanHalfFov.value.set(tan * camera.aspect, tan);
    u.near.value = camera.near;
    u.far.value = camera.far;
    u.start.value = start;
    u.end.value = end;
    u.radius.value = (o.blur ?? 6) * frame.pixelRatio;
    u.density.value = THREE.MathUtils.clamp(o.density ?? 0.9, 0, 1);
    if (o.color !== undefined) u.fogColor.value.set(o.color);
    else u.fogColor.value.copy(frame.background);
  }

  /**
   * The hazed colour (linear) of a pixel, in TSL, to be called inside a shader function: `colorMap` and `depthMap` are
   * the texture nodes of the picture of the scene. It compiles to WGSL (WebGPU) and GLSL (WebGL 2).
   */
  apply(renderer: WebGPURenderer, colorMap: any, depthMap: any): any {
    const {texel, tanHalfFov, near, far, start, end, radius, density, fogColor} = this.uniforms_;
    // 0 = clear … 1 = fully hazy (the sky is)
    const hazeAt = (at: any): any => {
      const depth: any = depthMap.sample(at).x;
      // nothing drawn: the depth is the clear value
      const sky = renderer.reversedDepthBuffer ? depth.lessThanEqual(0) : depth.greaterThanEqual(1);
      const toViewZ: any = renderer.logarithmicDepthBuffer ? logarithmicDepthToViewZ : perspectiveDepthToViewZ;
      const viewZ = toViewZ(depth, near, far).negate();
      const distance = viewZ.mul(length(vec3(at.mul(2).sub(1).mul(tanHalfFov), 1)));
      return sky.select(float(1), smoothstep(start, end, distance));
    };
    return Fn(() => {
      const vUv = uv();
      const haze = hazeAt(vUv).toVar();
      const color = colorMap.sample(vUv).level(float(0)).toVar();
      const r = radius.mul(haze).toVar();
      If(r.greaterThan(0.5), () => {
        // disc of samples on a golden angle spiral; the mip level closes the gaps between them
        const lod = max(0, log2(r.div(Math.sqrt(TAPS))).add(0.5)).toVar();
        const sum = vec3(0).toVar();
        const total = float(0).toVar();
        Loop(TAPS, ({i}: any) => {
          const angle = float(i).mul(2.39996323);
          const reach = sqrt(float(i).add(0.5).div(TAPS)).mul(r);
          const at = vUv.add(vec2(cos(angle), sin(angle)).mul(reach).mul(texel)).toVar();
          // sharp foreground must not bleed into the blurred distance behind it
          const weight = clamp(hazeAt(at).div(haze), 0.02, 1).toVar();
          sum.addAssign(colorMap.sample(at).level(lod).rgb.mul(weight));
          total.addAssign(weight);
        });
        // fades in, so that there is no visible edge where the blur starts
        color.rgb.assign(mix(color.rgb, sum.div(total), smoothstep(0.5, 1.5, r)));
      });
      return vec4(mix(color.rgb, fogColor, haze.mul(density)), color.a);
    })();
  }
}
