import * as THREE from 'three';
import type {FrameState} from '../render/FrameState';
import Light, {type LightOptions} from './Light';

export type DirectionalLightOptions = LightOptions & {
  /** Compass direction the light comes *from*, degrees clockwise from north (default 225 = south-west). */
  azimuth?: number;
  /** Height above the horizon in degrees (default 45). */
  elevation?: number;
  castShadow?: boolean;
  /** Shadow map size (default 2048). */
  shadowMapSize?: number;
};

/** Parallel light (sun-like) defined by compass azimuth and elevation angle; follows the view centre. */
export default class DirectionalLight extends Light {
  constructor(options: DirectionalLightOptions = {}) {
    super(new THREE.DirectionalLight(0xffffff, 1), {intensity: 2.4, ...options});
    this.set('azimuth', options.azimuth ?? 225, true);
    this.set('elevation', options.elevation ?? 45, true);
    const light = this.object3D_ as THREE.DirectionalLight;
    light.castShadow = !!options.castShadow;
    const size = options.shadowMapSize ?? 2048;
    light.shadow.mapSize.set(size, size);
    light.shadow.bias = -0.0005;
  }

  /** Degrees clockwise from north. */
  getAzimuth(): number {
    return this.get('azimuth');
  }
  setAzimuth(deg: number): void {
    this.set('azimuth', deg);
  }
  /** Degrees above the horizon. */
  getElevation(): number {
    return this.get('elevation');
  }
  setElevation(deg: number): void {
    this.set('elevation', deg);
  }
  getCastShadow(): boolean {
    return this.object3D_.castShadow;
  }
  setCastShadow(v: boolean): void {
    this.object3D_.castShadow = v;
    this.changed();
  }

  /** Unit vector (scene space, y up, z = −north) pointing from the ground towards the light. */
  getDirection(out = new THREE.Vector3()): THREE.Vector3 {
    const az = (this.getAzimuth() * Math.PI) / 180;
    const el = (this.getElevation() * Math.PI) / 180;
    return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  }

  override getSceneObjects(): THREE.Object3D[] {
    return [this.object3D_, (this.object3D_ as THREE.DirectionalLight).target];
  }

  override update(frameState: FrameState): void {
    const light = this.object3D_ as THREE.DirectionalLight;
    const {center, centerElevation} = frameState.viewState;
    const [ox, oy] = frameState.origin;
    const us = frameState.unitScale;
    const target = light.target.position.set((center[0] - ox) * us, centerElevation * frameState.verticalScale * us, -(center[1] - oy) * us);
    const dist = frameState.camera.position.distanceTo(target) * 2 + 1000;
    light.position.copy(this.getDirection()).multiplyScalar(dist).add(target);
    light.target.updateMatrixWorld();
    if (light.castShadow) {
      const s = light.shadow.camera as THREE.OrthographicCamera;
      const half = Math.max(frameState.camera.position.distanceTo(target) * 0.9, 50);
      if (s.right !== half) {
        s.left = -half;
        s.right = half;
        s.top = half;
        s.bottom = -half;
        s.near = 1;
        s.far = dist * 2 + half * 4;
        s.updateProjectionMatrix();
      }
    }
  }
}
