import * as THREE from 'three';
import BaseObject from '../Object';
import type {FrameState} from '../render/FrameState';

export type LightOptions = {
  color?: THREE.ColorRepresentation;
  intensity?: number;
  visible?: boolean;
};

/**
 * Base class of the map lights (3D specific). Lights wrap a three.js light; add them with `map.addLight(light)`.
 * Properties (`color`, `intensity`, `visible`) are observable (`change:intensity`, …).
 */
export default abstract class Light extends BaseObject {
  protected object3D_: THREE.Light;

  constructor(object3D: THREE.Light, options: LightOptions = {}) {
    super();
    this.object3D_ = object3D;
    this.set('color', options.color ?? 0xffffff, true);
    this.set('intensity', options.intensity ?? 1, true);
    this.set('visible', options.visible !== false, true);
    this.applyProperties_();
    this.on('propertychange', () => {
      this.applyProperties_();
      this.changed();
    });
  }

  protected applyProperties_(): void {
    this.object3D_.color.set(this.getColor());
    this.object3D_.intensity = this.getIntensity();
    this.object3D_.visible = this.getVisible();
  }

  /** The underlying three.js light (for advanced customisation). */
  getObject3D(): THREE.Light {
    return this.object3D_;
  }
  getColor(): THREE.ColorRepresentation {
    return this.get('color');
  }
  setColor(c: THREE.ColorRepresentation): void {
    this.set('color', c);
  }
  getIntensity(): number {
    return this.get('intensity');
  }
  setIntensity(i: number): void {
    this.set('intensity', i);
  }
  getVisible(): boolean {
    return this.get('visible');
  }
  setVisible(v: boolean): void {
    this.set('visible', v);
  }

  /** Called every frame by the map (placement relative to the view). */
  update(_frameState: FrameState): void {}

  /** Objects to add to the scene (light and optionally its target). */
  getSceneObjects(): THREE.Object3D[] {
    return [this.object3D_];
  }

  protected override disposeInternal(): void {
    this.object3D_.dispose?.();
    super.disposeInternal();
  }
}
