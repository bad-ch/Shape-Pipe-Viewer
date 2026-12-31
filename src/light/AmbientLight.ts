import * as THREE from 'three';
import Light, {type LightOptions} from './Light';

/** Uniform light (no direction). Note: with three.js physical light units, an intensity of ≈ π gives full albedo. */
export default class AmbientLight extends Light {
  constructor(options: LightOptions = {}) {
    super(new THREE.AmbientLight(0xffffff, 1), {intensity: 1.4, ...options});
  }
}
