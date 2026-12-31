import {NoBlending, NormalBlending} from 'three';
import {Line2NodeMaterial, type NodeBuilder} from 'three/webgpu';

/**
 * Fat lines of constant pixel width. Unlike its base class, translucent lines are alpha blended like every other
 * material, so that translucent objects behind them stay visible.
 */
export default class LineMaterial extends Line2NodeMaterial {
  constructor(parameters: {linewidth: number; transparent: boolean; opacity: number}) {
    super(parameters);
    this.alphaToCoverage = false;
    this.blending = NormalBlending;
  }

  override setupDiffuseColor(builder: NodeBuilder): void {
    const transparent = this.transparent;
    // the base class mixes a transparent line with a copy of the opaque scene in the shader: keep it out of that
    if (transparent) {
      this.transparent = false;
      this.blending = NoBlending;
    }
    super.setupDiffuseColor(builder);
    this.transparent = transparent;
    this.blending = NormalBlending;
  }
}
