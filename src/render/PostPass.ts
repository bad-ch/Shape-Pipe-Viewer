import * as THREE from 'three';
import {NodeMaterial, QuadMesh, RenderTarget, type WebGPURenderer} from 'three/webgpu';
import {Fn, float, texture, uv} from 'three/tsl';
import type Haze from './Haze';
import type {HazeFrame} from './Haze';

/** Something drawn over the picture of the scene, computed from its depths, such as a line of sight. */
export interface PostOverlay {
  /** Once per frame, after the scene was drawn: update the uniforms, render what else the shader reads. */
  prepare(renderer: WebGPURenderer, camera: THREE.PerspectiveCamera, size: THREE.Vector2): void;
  /** TSL, called inside the shader function: `color` (linear) of the pixel with the overlay on it. */
  apply(color: any, depthTexture: THREE.DepthTexture, renderer: WebGPURenderer): any;
}

/**
 * Post processing: the scene is rendered into an off screen target with its depths, which is then drawn to the canvas
 * with haze (blur and fog) and/or an overlay.
 */
export default class PostPass {
  private target_: RenderTarget | null = null;
  private quad_: QuadMesh | null = null;
  private haze_: Haze | null = null;
  private overlay_: PostOverlay | null = null;
  private size_ = new THREE.Vector2();

  render(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, haze: Haze | null, overlay: PostOverlay | null, frame: HazeFrame): void {
    renderer.getDrawingBufferSize(this.size_);
    const {x: width, y: height} = this.size_;
    const target = this.ensureTarget_(renderer, width, height);
    // another shader for other ingredients
    if (haze !== this.haze_ || overlay !== this.overlay_) this.disposeQuad_();
    this.haze_ = haze;
    this.overlay_ = overlay;

    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    haze?.update(camera, width, height, frame);
    overlay?.prepare(renderer, camera, this.size_);
    renderer.setRenderTarget(previous);
    this.quad_ ??= createQuad(renderer, target, haze, overlay);
    this.quad_.render(renderer);
  }

  /** Frees the GPU resources; they are created again by the next `render`. */
  dispose(): void {
    this.target_?.depthTexture?.dispose();
    this.target_?.dispose();
    this.target_ = null;
    this.disposeQuad_();
  }

  private disposeQuad_(): void {
    // the geometry of a QuadMesh is shared
    (this.quad_?.material as THREE.Material | undefined)?.dispose();
    this.quad_ = null;
  }

  private ensureTarget_(renderer: WebGPURenderer, width: number, height: number): RenderTarget {
    if (!this.target_) {
      this.disposeQuad_();
      this.target_ = new RenderTarget(width, height, {
        colorSpace: THREE.SRGBColorSpace,
        // for the blur of the haze
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        depthTexture: new THREE.DepthTexture(width, height, THREE.FloatType),
        samples: renderer.samples,
      });
    } else if (this.target_.width !== width || this.target_.height !== height) {
      this.target_.setSize(width, height);
    }
    return this.target_;
  }
}

function createQuad(renderer: WebGPURenderer, target: RenderTarget, haze: Haze | null, overlay: PostOverlay | null): QuadMesh {
  const colorMap = texture(target.texture);
  const depthMap = texture(target.depthTexture!);
  const material = new NodeMaterial();
  material.depthTest = false;
  material.depthWrite = false;
  material.fragmentNode = Fn(() => {
    // linear: the renderer converts to the output colour space
    const color = haze ? haze.apply(renderer, colorMap, depthMap) : colorMap.sample(uv()).level(float(0));
    return overlay ? overlay.apply(color, target.depthTexture!, renderer) : color;
  })();
  return new QuadMesh(material);
}
