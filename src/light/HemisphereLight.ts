import * as THREE from 'three';
import Light, {type LightOptions} from './Light';

export type HemisphereLightOptions = LightOptions & {
  skyColor?: THREE.ColorRepresentation;
  groundColor?: THREE.ColorRepresentation;
};

/** Sky/ground gradient light. */
export default class HemisphereLight extends Light {
  constructor(options: HemisphereLightOptions = {}) {
    const light = new THREE.HemisphereLight(options.skyColor ?? 0xbfd9ff, options.groundColor ?? 0x6b5d4a, 1);
    super(light, {intensity: 1.2, ...options});
  }

  protected override applyProperties_(): void {
    const l = this.object3D_ as THREE.HemisphereLight;
    l.intensity = this.getIntensity();
    l.visible = this.getVisible();
  }

  setSkyColor(c: THREE.ColorRepresentation): void {
    (this.object3D_ as THREE.HemisphereLight).color.set(c);
    this.changed();
  }
  setGroundColor(c: THREE.ColorRepresentation): void {
    (this.object3D_ as THREE.HemisphereLight).groundColor.set(c);
    this.changed();
  }
}
