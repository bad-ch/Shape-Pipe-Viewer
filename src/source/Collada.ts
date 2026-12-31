import * as THREE from 'three';
import Source, {type Options as SourceOptions} from './Source';
import {ResponseError} from '../net';

export type Options = SourceOptions & {
  /** URL of a `.dae` file (COLLADA 1.4 / 1.5). Either `url` or `data` is required. */
  url?: string;
  /** Content of a `.dae` file, for example of a file dropped by the user. */
  data?: string | ArrayBuffer | Uint8Array;
  headers?: Record<string, string>;
  /** Extra `fetch` options. */
  fetchOptions?: RequestInit;
  /** Base URL of the textures, ending with `/` (default: the folder of `url`). */
  resourcePath?: string;
};

/** The `<asset>` element of the document. */
export type ColladaAsset = {
  title: string;
  author: string;
  authoringTool: string;
  created: string;
  /** Length of one unit of the file in metres. */
  unit: number;
  upAxis: 'X_UP' | 'Y_UP' | 'Z_UP';
};

/** `<geographic_location>` of the asset: WGS 84 position of the model origin. */
export type ColladaSite = {
  latitude: number;
  longitude: number;
  /** Metres, `null` when absent. */
  altitude: number | null;
  /** `altitude` is above the ground or above sea level. */
  altitudeMode: 'relativeToGround' | 'absolute';
};

const UP_AXES = ['X_UP', 'Y_UP', 'Z_UP'];

/** Text of the file in the encoding its XML declaration names (UTF-8 else). */
function decode(data: Uint8Array): string {
  if (data[0] === 0x50 && data[1] === 0x4b) throw new Error('Collada source: a ZIP archive (KMZ, ZAE) is not supported, unpack the .dae file');
  const head = new TextDecoder().decode(data.subarray(0, 200));
  const encoding = /^\uFEFF?<\?xml[^>]*encoding=["']([\w-]+)["']/.exec(head)?.[1];
  try {
    return new TextDecoder(encoding ?? 'utf-8').decode(data);
  } catch {
    return new TextDecoder().decode(data);
  }
}

/** The first child element with this name. */
function child(parent: Element | null | undefined, name: string): Element | null {
  return Array.from(parent?.children ?? []).find((c) => c.localName === name) ?? null;
}

const content = (parent: Element | null | undefined, name: string): string => child(parent, name)?.textContent?.trim() ?? '';

/**
 * Reads the asset element of the document, which comes before all libraries. Only that part is parsed: the rest of the
 * file is left to the `ColladaLoader`.
 */
function readAsset(text: string): {asset: ColladaAsset; site: ColladaSite | null} {
  const block = /<asset[\s>][\s\S]*?<\/asset>/.exec(text)?.[0];
  const root = block ? new DOMParser().parseFromString(block, 'application/xml').documentElement : null;
  const contributor = child(root, 'contributor');
  const upAxis = content(root, 'up_axis');
  const asset: ColladaAsset = {
    title: content(root, 'title'),
    author: content(contributor, 'author'),
    authoringTool: content(contributor, 'authoring_tool'),
    created: content(root, 'created'),
    unit: Number(child(root, 'unit')?.getAttribute('meter')) || 1,
    upAxis: (UP_AXES.includes(upAxis) ? upAxis : 'Y_UP') as ColladaAsset['upAxis'],
  };

  const location = child(child(root, 'coverage'), 'geographic_location');
  const number = (name: string) => (content(location, name) ? Number(content(location, name)) : NaN);
  const latitude = number('latitude');
  const longitude = number('longitude');
  const altitude = number('altitude');
  // some exporters write 0/0 when nothing is set
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || (!latitude && !longitude)) return {asset, site: null};
  const altitudeMode = child(location, 'altitude')?.getAttribute('mode') === 'absolute' ? 'absolute' : 'relativeToGround';
  return {asset, site: {latitude, longitude, altitude: Number.isFinite(altitude) ? altitude : null, altitudeMode}};
}

/** Geometries, materials and textures of all objects. */
function disposeScene(scene: THREE.Object3D): void {
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh;
    mesh.geometry?.dispose();
    for (const material of mesh.material ? [mesh.material].flat() : []) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
  });
}

/**
 * A 3D model in the COLLADA format (`.dae`, 3D specific), read by the three.js `ColladaLoader`. `ColladaLayer` shows it.
 * Cameras and lights of the file are left out: the lights of the map apply.
 */
export default class Collada extends Source {
  private url_: string | undefined;
  private data_: Options['data'];
  private fetchOptions_: RequestInit;
  private resourcePath_: string | undefined;
  private scene_: THREE.Group | null = null;
  private asset_: ColladaAsset | null = null;
  private site_: ColladaSite | null = null;
  private error_: Error | null = null;
  private ready_: Promise<void>;
  /** Invalidates loads that are still running after `refresh` or `dispose`. */
  private generation_ = 0;

  constructor(options: Options) {
    super({...options, state: 'loading'});
    if (!options.url && !options.data) throw new Error('Collada source: `url` or `data` is required');
    this.url_ = options.url;
    this.data_ = options.data;
    this.resourcePath_ = options.resourcePath;
    this.fetchOptions_ = {...options.fetchOptions, headers: {...(options.fetchOptions?.headers as Record<string, string>), ...options.headers}};
    this.ready_ = this.load_();
    this.ready_.catch(() => {});
  }

  /** Resolves when the model is parsed. Textures may still arrive afterwards. */
  ready(): Promise<void> {
    return this.ready_;
  }

  getError(): Error | null {
    return this.error_;
  }

  getUrl(): string | undefined {
    return this.url_;
  }

  /**
   * The model in metres with Y up and -Z north, `null` until it is ready. The object belongs to the source:
   * `ColladaLayer` shows a copy of it. Animations of the file are in `getScene().children[0].animations`.
   */
  getScene(): THREE.Group | null {
    return this.scene_;
  }

  getAsset(): ColladaAsset | null {
    return this.asset_ && {...this.asset_};
  }

  /** Position of the model origin, `null` if the file is not georeferenced. */
  getSite(): ColladaSite | null {
    return this.site_ && {...this.site_};
  }

  /** Reads the file again. */
  override refresh(): void {
    this.close_();
    this.setState('loading');
    this.ready_ = this.load_();
    this.ready_.catch(() => {});
  }

  protected override disposeInternal(): void {
    this.close_();
    super.disposeInternal();
  }

  private close_(): void {
    this.generation_++;
    if (this.scene_) disposeScene(this.scene_);
    this.scene_ = null;
    this.asset_ = null;
    this.site_ = null;
  }

  private async load_(): Promise<void> {
    const generation = this.generation_;
    this.error_ = null;
    try {
      // the loader is large: it is loaded on first use
      const [{ColladaLoader}, text] = await Promise.all([import('three/addons/loaders/ColladaLoader.js'), this.read_()]);
      if (generation !== this.generation_) return;
      this.parse_(new ColladaLoader(this.manager_(generation)), text);
    } catch (err) {
      if (generation !== this.generation_) return;
      this.close_();
      this.error_ = err as Error;
      this.setState('error');
      throw err;
    }
    this.setState('ready');
  }

  /** Redraws the map when the textures have arrived. */
  private manager_(generation: number): THREE.LoadingManager {
    return new THREE.LoadingManager(() => {
      if (generation === this.generation_) this.changed();
    });
  }

  private async read_(): Promise<string> {
    const data = this.data_;
    if (typeof data === 'string') return data;
    if (data) return decode(data instanceof Uint8Array ? data : new Uint8Array(data));
    const response = await globalThis.fetch(this.url_!, this.fetchOptions_);
    if (!response.ok) throw new ResponseError(response);
    return decode(new Uint8Array(await response.arrayBuffer()));
  }

  private parse_(loader: {parse(text: string, path: string): {scene: THREE.Object3D} | null}, text: string): void {
    // a web server may answer a missing file with an HTML page and status 200
    if (!/<COLLADA[\s>]/.test(text)) throw new Error('Collada source: not a COLLADA file');
    const base = this.resourcePath_ ?? (this.url_ && !this.data_ ? THREE.LoaderUtils.extractUrlBase(this.url_) : '');
    let result: {scene: THREE.Object3D} | null = null;
    let cause: unknown;
    try {
      result = loader.parse(text, base);
    } catch (err) {
      // the loader trips over documents without the parts it expects
      cause = err;
    }
    if (!result) throw new Error('Collada source: the file could not be parsed', {cause});

    const unused: THREE.Object3D[] = [];
    let geometries = 0;
    result.scene.traverse((object) => {
      if ((object as THREE.Light).isLight || (object as THREE.Camera).isCamera) unused.push(object);
      else if ((object as THREE.Mesh).geometry) geometries++;
    });
    for (const object of unused) object.removeFromParent();
    if (!geometries) throw new Error('Collada source: the file has no geometry');

    const {asset, site} = readAsset(text);
    this.asset_ = asset;
    this.site_ = site;
    // the loader turns and scales its scene to metres and Y up: keep that below a neutral root
    this.scene_ = new THREE.Group();
    this.scene_.name = 'collada';
    this.scene_.add(result.scene);
  }
}
