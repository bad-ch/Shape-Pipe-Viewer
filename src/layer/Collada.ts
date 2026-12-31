import * as THREE from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import SiteModelLayer, {type ModelSite, type Options as SiteModelOptions} from './SiteModel';
import type Collada from '../source/Collada';

export type ColladaLayerOptions = SiteModelOptions & {
  source?: Collada;
};

/**
 * Shows a COLLADA model (3D specific) from a {@link Collada} source. It is placed by the geographic location of the file,
 * unless `position` is given. Heading, scale, excavation and `TranslateModel` work as for `ModelLayer`; `excavate` is
 * `false` by default.
 */
export default class ColladaLayer extends SiteModelLayer {
  private built_: Collada | null = null;
  private object_: THREE.Object3D | null = null;
  private box_ = new THREE.Box3();
  private materials_: THREE.Material[] = [];

  constructor(options: ColladaLayerOptions) {
    const {source, ...rest} = options;
    super(rest);
    this.addChangeListener('opacity', () => {
      for (const material of this.materials_) this.applyOpacity_(material);
      this.map_?.render();
    });
    if (source) this.setSource(source);
  }

  override getSource(): Collada | null {
    return super.getSource() as Collada | null;
  }

  protected override onSourceSet(): void {
    this.build_();
  }

  protected override handleSourceChange(): void {
    this.build_();
    super.handleSourceChange();
  }

  protected override getSite_(): ModelSite | null | undefined {
    if (!this.built_) return undefined;
    const site = this.built_.getSite();
    if (!site) return null;
    const {latitude, longitude, altitude, altitudeMode} = site;
    if (altitude === null) return {latitude, longitude};
    return altitudeMode === 'absolute' ? {latitude, longitude, height: altitude} : {latitude, longitude, heightAboveGround: altitude};
  }

  protected override localBox_(): THREE.Box3 {
    const box = this.box_.clone();
    return this.object_ ? box.translate(this.object_.position) : box;
  }

  /** Copies the scene of the source when it is ready; removes that of a former source. */
  private build_(): void {
    const source = this.getSource();
    const ready = source?.getState() === 'ready' ? source : null;
    if (ready === this.built_) return;
    const replaced = this.built_ !== null;
    this.clear_();
    this.built_ = ready;
    if (!ready) return;

    // geometries and textures are shared with the source, materials are copied for the opacity of this layer
    const object = clone(ready.getScene()!);
    const copies = new Map<THREE.Material, THREE.Material>();
    const copy = (material: THREE.Material): THREE.Material => {
      let result = copies.get(material);
      if (!result) {
        result = material.clone();
        result.userData = {opacity: material.opacity, transparent: material.transparent};
        this.applyOpacity_(result);
        copies.set(material, result);
      }
      return result;
    };
    object.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.material) return;
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(copy) : copy(mesh.material);
      if (!mesh.isMesh) return;
      mesh.castShadow = [mesh.material].flat().every((m) => !m.userData.transparent);
      mesh.receiveShadow = true;
    });
    this.materials_ = [...copies.values()];
    object.updateMatrixWorld(true);
    this.box_.setFromObject(object, true);
    this.object_ = object;
    // a COLLADA file does not say where north is: -Z of the model is taken for it
    this.showModel_(object, replaced, 0);
  }

  private clear_(): void {
    this.setModel(null);
    for (const material of this.materials_) material.dispose();
    this.materials_ = [];
    this.object_ = null;
    this.box_.makeEmpty();
  }

  private applyOpacity_(material: THREE.Material): void {
    const opacity = material.userData.opacity * this.getOpacity();
    const transparent = material.userData.transparent || opacity < 1;
    if (transparent !== material.transparent) material.needsUpdate = true;
    material.opacity = opacity;
    material.transparent = transparent;
    material.depthWrite = !transparent;
  }

  protected override disposeInternal(): void {
    this.clear_();
    super.disposeInternal();
  }
}
