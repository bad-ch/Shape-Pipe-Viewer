import * as THREE from 'three';
import {PointsNodeMaterial} from 'three/webgpu';
import {LineSegments2} from 'three/addons/lines/webgpu/LineSegments2.js';
import {LineSegmentsGeometry} from 'three/addons/lines/LineSegmentsGeometry.js';
import LineMaterial from '../render/LineMaterial';
import {createPointSprites, disposePointSprites, isPointSprites} from '../render/pointSprites';
import Layer, {type Options as LayerOptions} from './Layer';
import type SpvMap from '../Map';
import type Feature from '../Feature';
import type Geometry from '../geom/Geometry';
import type {Coordinate} from '../extent';
import type {FrameState} from '../render/FrameState';
import type VectorSource from '../source/Vector';
import type TerrainLayer from './Terrain';
import type {SolidRange} from '../cut/solids';
import Excavation, {type ExcavationMode} from '../terrain/Excavation';
import {GeometryCollection, LineString, MultiLineString, MultiPoint, MultiPolygon, Point, Polygon} from '../geom/geometries';
import {MultiPolyhedron, Polyhedron, Prism} from '../geom/solids';
import {colorToString, getFeatureStyles, toStyleFunction} from '../render/canvasVector';
import {createDefaultStyle, type ColorLike, type StyleFunction, type StyleLike} from '../style/Style';
import type Style from '../style/Style';
import FontIcon from '../style/FontIcon';

/**
 * How the heights of the features are interpreted:
 * - `'absolute'`: the Z of the coordinates is the height above sea level (missing Z = 0),
 * - `'relativeToGround'`: the Z (missing Z = 0) is added to the terrain elevation,
 * - `'clampToGround'`: on the terrain surface, Z is ignored.
 */
export type AltitudeMode = 'absolute' | 'relativeToGround' | 'clampToGround';

export type Options<S extends VectorSource = VectorSource> = LayerOptions<S> & {
  /** Layer style; `undefined` = default style, `null` = nothing is drawn. Fill, stroke (width in px), circle and font icons are used. */
  style?: StyleLike | null;
  /** Default `'absolute'`. */
  altitudeMode?: AltitudeMode;
  /** Extrusion of polygons in metres: a number, the name of a feature property or a function (`undefined`/`0` = flat). */
  extrude?: number | string | ((feature: Feature) => number | undefined);
  /** Metres added to all heights (default 0), e.g. to lift ground clamped lines above coarse terrain levels. */
  heightOffset?: number;
  /** Ground relative modes: line segments are subdivided to follow the terrain (max length in metres, default 20). */
  maxSegmentLength?: number;
  /**
   * Lets the polygons push the terrain away: `'pit'` (all ground above them), `'tunnel'` (only ground inside an
   * extrusion) or `false` (default). Lines and points never dig.
   */
  excavate?: ExcavationMode | false;
  /** Pit mode: earth walls up to the ground (default true). */
  walls?: boolean;
  wallColor?: THREE.ColorRepresentation;
};

type Bucket<T> = Map<string, T>;
/** `alpha` is that of the style, `opacity` includes that of the layer. */
type MeshBucket = {color: THREE.Color; alpha: number; opacity: number; positions: number[]; solids: SolidRange[]};
type LineBucket = {color: THREE.Color; opacity: number; width: number; positions: number[]};
type PointBucket = {size: number; texture: THREE.Texture; positions: number[]};

/**
 * Vector layer rendered as three.js geometry in the 3D scene instead of being draped on the terrain:
 * points are screen sized symbols (circles, or {@link FontIcon}s standing on their coordinate), lines have a constant pixel width, polygons are triangulated
 * (and optionally extruded) surfaces, all placed at their own heights (see {@link AltitudeMode}).
 */
export default class Vector3DLayer<S extends VectorSource = VectorSource> extends Layer<S> {
  private style_: StyleLike | null = null;
  private styleFunction_: StyleFunction = toStyleFunction(undefined);
  private altitudeMode_: AltitudeMode;
  private extrude_: Options['extrude'];
  private maxSegmentLength_: number;
  private heightOffset_: number;
  private group_: THREE.Group | null = null;
  private dirty_ = true;
  private lastBuild_ = -Infinity;
  /** Ground relative build that used vertices without a loaded terrain elevation. */
  private incomplete_ = false;
  /** Font icons, apart from `group_`: its vertical scale would shear the rotated planes. */
  private iconGroup_: THREE.Group | null = null;
  private fontListener_ = () => this.invalidate_();
  private loadendListener_: (() => void) | null = null;
  private excavate_: ExcavationMode | false;
  private walls_: boolean | undefined;
  private wallColor_: THREE.ColorRepresentation | undefined;
  private excavation_: Excavation | null = null;
  private terrain_: TerrainLayer | null = null;

  constructor(options: Options<S> = {}) {
    super(options);
    this.altitudeMode_ = options.altitudeMode ?? 'absolute';
    this.extrude_ = options.extrude;
    this.maxSegmentLength_ = options.maxSegmentLength ?? 20;
    this.heightOffset_ = options.heightOffset ?? 0;
    this.excavate_ = options.excavate ?? false;
    this.walls_ = options.walls;
    this.wallColor_ = options.wallColor;
    this.setStyle(options.style);
    this.addChangeListener('visible', () => {
      if (this.group_) this.group_.visible = this.getVisible();
      if (this.iconGroup_) this.iconGroup_.visible = this.getVisible();
      this.map_?.render();
    });
    this.addChangeListener('opacity', () => this.invalidate_());
  }

  getStyle(): StyleLike | null {
    return this.style_;
  }

  /** `undefined` resets to the default style, `null` disables rendering. */
  setStyle(style: StyleLike | null | undefined): void {
    this.style_ = style === undefined ? createDefaultStyle() : style;
    this.styleFunction_ = toStyleFunction(this.style_);
    this.invalidate_();
  }

  override followsTerrain(): boolean {
    return this.altitudeMode_ !== 'absolute';
  }

  getAltitudeMode(): AltitudeMode {
    return this.altitudeMode_;
  }

  getHeightOffset(): number {
    return this.heightOffset_;
  }

  getStyleFunction(): StyleFunction {
    return this.styleFunction_;
  }

  setAltitudeMode(mode: AltitudeMode): void {
    this.altitudeMode_ = mode;
    this.invalidate_();
  }

  getExcavate(): ExcavationMode | false {
    return this.excavate_;
  }

  /** Switches how (or if) the polygons push the terrain away. */
  setExcavate(mode: ExcavationMode | false): void {
    this.excavate_ = mode;
    if (mode) this.excavation_?.setMode(mode);
    this.register_();
    this.map_?.render();
  }

  /** Keeps the excavation on the active terrain of the map. */
  private register_(): void {
    const terrain = this.group_ && this.excavate_ ? this.map_!.getTerrain() : null;
    if (terrain === this.terrain_) return;
    if (this.excavation_) this.terrain_?.removeExcavation(this.excavation_);
    this.terrain_ = terrain;
    if (!terrain) return;
    this.excavation_ ??= new Excavation({object: this.group_!, mode: this.excavate_ || 'pit', walls: this.walls_, wallColor: this.wallColor_});
    terrain.addExcavation(this.excavation_);
  }

  override isSceneLayer(): boolean {
    return true;
  }

  protected override handleSourceChange(): void {
    super.handleSourceChange();
    this.invalidate_();
  }

  /** Builds the geometry again in the next frame. */
  protected invalidate_(): void {
    this.dirty_ = true;
    this.map_?.render();
  }

  // ---- scene lifecycle ---------------------------------------------------------------------------------------------
  override attachToScene(map: SpvMap): void {
    this.map_ = map;
    this.group_ = new THREE.Group();
    this.group_.name = 'vector3d';
    this.group_.visible = this.getVisible();
    this.getSceneParent_(map).add(this.group_);
    this.iconGroup_ = new THREE.Group();
    this.iconGroup_.name = 'vector3d-icons';
    // flat symbols: a cut box only clips them, and they block no line of sight
    this.iconGroup_.userData.cut = false;
    this.iconGroup_.userData.lineOfSight = false;
    this.iconGroup_.visible = this.getVisible();
    this.getSceneParent_(map).add(this.iconGroup_);
    // icons drawn before their web font arrived are drawn again
    globalThis.document?.fonts?.addEventListener('loadingdone', this.fontListener_);
    // ground relative heights are sampled from the terrain: rebuild when (more detailed) terrain tiles arrived
    this.loadendListener_ = () => {
      if (this.altitudeMode_ !== 'absolute') this.invalidate_();
    };
    map.on('loadend', this.loadendListener_);
    this.dirty_ = true;
  }

  /** The object the geometry is added to. */
  protected getSceneParent_(map: SpvMap): THREE.Object3D {
    return map.getSceneRoot();
  }

  /** Called for every object built (surfaces first, then lines, then points). */
  protected decorate_(_object: THREE.Object3D): void {}

  /** Ground relative polygons are flat between their corners; above 0, faces are split into edges of about this length (m). */
  protected getFaceEdgeLength_(): number {
    return 0;
  }

  override detachFromScene(map: SpvMap): void {
    if (this.loadendListener_) map.un('loadend', this.loadendListener_);
    this.loadendListener_ = null;
    this.clearObjects_();
    this.group_?.removeFromParent();
    this.group_ = null;
    this.iconGroup_?.removeFromParent();
    this.iconGroup_ = null;
    globalThis.document?.fonts?.removeEventListener('loadingdone', this.fontListener_);
    this.register_();
    this.excavation_ = null;
  }

  override renderScene(fs: FrameState): void {
    const group = this.group_;
    const source = this.getSource();
    if (!group || !source) return;
    const view = fs.map.getView();
    const resolution = view.getResolution() ?? 1;
    void source.loadFeatures(fs.extent, resolution, view.getProjection());
    // ground relative: follow the terrain while its tiles load (at most once a second), and once more at `loadend`
    if (!this.dirty_ && this.altitudeMode_ !== 'absolute' && fs.time - this.lastBuild_ > 1000 && (this.incomplete_ || fs.map.getTerrain()?.isLoading())) {
      this.dirty_ = true;
    }
    if (this.dirty_) {
      this.dirty_ = false;
      this.lastBuild_ = fs.time;
      this.build_(fs, resolution);
    }
    // heights are built in metres: the vertical scale (Mercator, exaggeration) is applied to the group
    group.scale.set(1, fs.verticalScale, 1);
    this.placeIcons_(fs);
    this.register_();
  }

  private clearObjects_(): void {
    const group = this.group_;
    if (!group) return;
    for (const obj of [...group.children]) {
      obj.removeFromParent();
      const o = obj as THREE.Mesh;
      if (isPointSprites(obj)) disposePointSprites(obj);
      else o.geometry?.dispose();
      const mat = o.material as THREE.Material & {map?: THREE.Texture | null};
      mat?.map?.dispose();
      mat?.dispose();
    }
    for (const obj of [...(this.iconGroup_?.children ?? [])]) {
      obj.removeFromParent();
      const mesh = obj as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
      // shared between icons: disposing twice does no harm
      mesh.geometry.dispose();
      mesh.material.map?.dispose();
      mesh.material.dispose();
    }
  }

  /** Screen size, orientation and height of the font icons; they change with the camera and the vertical scale. */
  private placeIcons_(fs: FrameState): void {
    const icons = this.iconGroup_;
    if (!icons?.children.length) return;
    const us = fs.unitScale;
    const viewRotation = fs.map.getView().getRotation();
    const forward = fs.camera.getWorldDirection(new THREE.Vector3());
    const offset = new THREE.Vector3();
    for (const mesh of icons.children) {
      const {coordinate, x, z, height, size, rotation, rotateWithView, alignToGround} = mesh.userData as IconData;
      // from the coordinate every frame: the lift of aligned icons must not add up
      mesh.position.set(x, height * fs.verticalScale * us, z);
      // constant size in px: proportional to the depth in front of the camera
      const depth = offset.copy(icons.position).add(mesh.position).sub(fs.camera.position).dot(forward);
      mesh.scale.setScalar(Math.max(0, (depth * fs.sseFactor * size) / fs.size[1]));
      // heading clockwise from north; a view rotation is counterclockwise
      const heading = rotation[2] - (rotateWithView ? 0 : viewRotation);
      mesh.rotation.set(-rotation[0], -heading, -rotation[1], 'YXZ');
      if (alignToGround) this.alignIcon_(fs, mesh, coordinate);
    }
  }

  /** Tips an icon by the slope of the terrain below it. */
  private alignIcon_(fs: FrameState, mesh: THREE.Object3D, coordinate: Coordinate): void {
    const map = fs.map;
    // the slope across the icon
    const d = mesh.scale.x / fs.unitScale / 2;
    if (!(d > 0)) return;
    const slope = (dx: number, dy: number) => {
      const a = map.getElevation([coordinate[0] - dx, coordinate[1] - dy]);
      const b = map.getElevation([coordinate[0] + dx, coordinate[1] + dy]);
      return a === undefined || b === undefined ? 0 : ((b - a) / (2 * d)) * fs.verticalScale;
    };
    // scene axes: x east, y up, -z north
    const normal = new THREE.Vector3(-slope(d, 0), 1, slope(0, d)).normalize();
    mesh.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal));
    // the ground is not a plane: a little above it, in proportion to the icon
    mesh.position.addScaledVector(normal, 0.08 * mesh.scale.x);
  }

  // ---- geometry building -------------------------------------------------------------------------------------------
  private build_(fs: FrameState, resolution: number): void {
    const map = fs.map;
    const group = this.group_!;
    this.clearObjects_();
    const source = this.getSource()!;
    // local origin of the vertex positions; the map moves the group when it rebases its floating origin
    const anchor = fs.origin.slice(0, 2);
    group.userData.anchor = [anchor[0], anchor[1], 0];
    group.position.copy(map.toScene([anchor[0], anchor[1], 0]));
    const icons = this.iconGroup_!;
    icons.userData.anchor = group.userData.anchor;
    icons.position.copy(group.position);

    const us = map.getUnitScale();
    const mode = this.altitudeMode_;
    const layerOpacity = this.getOpacity();
    const meshes: Bucket<MeshBucket> = new Map();
    const lines: Bucket<LineBucket> = new Map();
    const points: Bucket<PointBucket> = new Map();
    const iconMaterials: Bucket<THREE.MeshBasicMaterial> = new Map();
    const iconGeometries: Bucket<THREE.PlaneGeometry> = new Map();
    const pos = (c: Coordinate, h: number, out: number[]) => out.push((c[0] - anchor[0]) * us, h * us, -(c[1] - anchor[1]) * us);
    this.incomplete_ = false;
    const ground = (c: Coordinate): number => {
      if (mode === 'absolute') return 0;
      const e = map.getElevation(c);
      if (e === undefined) this.incomplete_ = true;
      return e ?? 0;
    };
    const height = (c: Coordinate): number => (mode === 'clampToGround' ? 0 : (c[2] ?? 0)) + ground(c) + this.heightOffset_;
    const segLength = this.maxSegmentLength_ / us;

    const meshBucket = (color: ColorLike): MeshBucket | null => {
      const parsed = parseColor(color);
      if (!parsed || parsed.alpha * layerOpacity <= 0) return null;
      const key = `${parsed.color.getHexString()}|${parsed.alpha}`;
      let b = meshes.get(key);
      if (!b) meshes.set(key, (b = {color: parsed.color, alpha: parsed.alpha, opacity: parsed.alpha * layerOpacity, positions: [], solids: []}));
      return b;
    };
    const lineBucket = (style: Style): LineBucket | null => {
      const stroke = style.getStroke();
      const color = stroke?.getColor();
      const parsed = color !== undefined ? parseColor(color) : null;
      if (!stroke || !parsed || parsed.alpha * layerOpacity <= 0) return null;
      const width = stroke.getWidth() ?? 1;
      const key = `${parsed.color.getHexString()}|${parsed.alpha}|${width}`;
      let b = lines.get(key);
      if (!b) lines.set(key, (b = {color: parsed.color, opacity: parsed.alpha * layerOpacity, width, positions: []}));
      return b;
    };
    const addIcon = (c: Coordinate, image: FontIcon) => {
      const key = image.getAppearanceKey();
      let material = iconMaterials.get(key);
      if (!material) {
        const texture = iconTexture(image, fs.pixelRatio);
        material = new THREE.MeshBasicMaterial({map: texture, transparent: true, opacity: layerOpacity, alphaTest: 0.3 * layerOpacity, side: THREE.DoubleSide});
        iconMaterials.set(key, material);
      }
      const [ax, ay] = image.getAnchor();
      let geometry = iconGeometries.get(`${ax}|${ay}`);
      // unit square with the anchor in the origin
      if (!geometry) iconGeometries.set(`${ax}|${ay}`, (geometry = new THREE.PlaneGeometry(1, 1).translate(0.5 - ax, ay - 0.5, 0)));
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData = {
        coordinate: c,
        x: (c[0] - anchor[0]) * us,
        z: -(c[1] - anchor[1]) * us,
        height: height(c) + image.getHeightOffset(),
        size: image.getSize(),
        rotation: image.getRotation(),
        rotateWithView: image.getRotateWithView(),
        alignToGround: image.getAlignToGround(),
      } satisfies IconData;
      icons.add(mesh);
    };
    const pointBucket = (style: Style): PointBucket | null => {
      const image = style.getImage();
      if (!image || image instanceof FontIcon) return null;
      const fill = image.getFill()?.getColor();
      const stroke = image.getStroke();
      const strokeWidth = stroke?.getColor() !== undefined ? (stroke?.getWidth() ?? 1) : 0;
      const key = `${image.getRadius()}|${fill ?? ''}|${stroke?.getColor() ?? ''}|${strokeWidth}`;
      let b = points.get(key);
      if (!b) {
        const size = 2 * image.getRadius() + strokeWidth;
        points.set(key, (b = {size, texture: circleTexture(image.getRadius(), fill ?? null, stroke?.getColor() ?? null, strokeWidth, layerOpacity), positions: []}));
      }
      return b;
    };

    // lines: densified for ground relative modes so that they follow the terrain
    const addLine = (coords: Coordinate[], b: LineBucket, h: (c: Coordinate) => number = height) => {
      for (let i = 0; i + 1 < coords.length; i++) {
        const a = coords[i];
        const c = coords[i + 1];
        const n = mode === 'absolute' ? 1 : Math.min(256, Math.max(1, Math.ceil(Math.hypot(c[0] - a[0], c[1] - a[1]) / segLength)));
        let prev = a;
        for (let k = 1; k <= n; k++) {
          const t = k / n;
          const next = k === n ? c : [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] !== undefined && c[2] !== undefined ? a[2] + (c[2] - a[2]) * t : a[2]];
          pos(prev, h(prev), b.positions);
          pos(next, h(next), b.positions);
          prev = next;
        }
      }
    };

    const addPolygon = (rings: Coordinate[][], style: Style, feature: Feature) => {
      const open = rings.map((r) => (r.length > 1 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1] ? r.slice(0, -1) : r)).filter((r) => r.length >= 3);
      if (!open.length) return;
      const extrusion = this.extrusionOf_(feature);
      const flat = open.flat();
      const bases = flat.map(height);
      const top = extrusion > 0 ? Math.min(...bases) + extrusion : undefined;
      const fillColor = style.getFill()?.getColor();
      const mb = fillColor !== null && fillColor !== undefined ? meshBucket(fillColor) : null;
      if (mb) {
        const start = mb.positions.length / 3;
        // walls (of solids) have no area seen from above: they are triangulated seen from the side
        const side = top === undefined ? uprightAxis(open[0], bases, us) : null;
        const v2 = (c: Coordinate, h: number) =>
          side === null ? new THREE.Vector2(c[0] - anchor[0], c[1] - anchor[1]) : new THREE.Vector2((c[side] - anchor[side]) * us, h);
        let n = 0;
        const rings = open.map((r) => r.map((c) => v2(c, bases[n++])));
        const faces = THREE.ShapeUtils.triangulateShape(rings[0], rings.slice(1));
        // triangulateShape may reorder the winding: make all faces point up
        const level = top === undefined && side === null && mode !== 'absolute' ? this.faceLevel_(faces.map((f) => f.map((i) => flat[i])), us) : 0;
        const split = (a: Coordinate, b: Coordinate, c: Coordinate, depth: number) => {
          if (!depth) {
            for (const v of [a, b, c]) pos(v, height(v), mb.positions);
            return;
          }
          const [ab, bc, ca] = [middle(a, b), middle(b, c), middle(c, a)];
          split(a, ab, ca, depth - 1);
          split(ab, b, bc, depth - 1);
          split(ca, bc, c, depth - 1);
          split(ab, bc, ca, depth - 1);
        };
        for (const f of faces) {
          const [i, j, k] = side !== null || cross2(flat[f[0]], flat[f[1]], flat[f[2]]) >= 0 ? f : [f[0], f[2], f[1]];
          if (level) split(flat[i], flat[j], flat[k], level);
          else for (const idx of [i, j, k]) pos(flat[idx], top ?? bases[idx], mb.positions);
        }
        if (top !== undefined) {
          let offset = 0;
          for (const ring of open) {
            for (let i = 0; i < ring.length; i++) {
              const a = ring[i];
              const c = ring[(i + 1) % ring.length];
              const ha = bases[offset + i];
              const hc = bases[offset + ((i + 1) % ring.length)];
              pos(a, ha, mb.positions), pos(c, hc, mb.positions), pos(c, top, mb.positions);
              pos(a, ha, mb.positions), pos(c, top, mb.positions), pos(a, top, mb.positions);
            }
            offset += ring.length;
          }
        }
        // a solid of its own for the cross-sections of a cut box
        mb.solids.push({start, count: mb.positions.length / 3 - start});
      }
      const lb = lineBucket(style);
      if (lb) {
        for (const ring of open) {
          const closed = [...ring, ring[0]];
          addLine(closed, lb);
          if (top !== undefined) {
            addLine(closed, lb, () => top);
            for (const c of ring) pos(c, height(c), lb.positions), pos(c, top, lb.positions);
          }
        }
      }
    };

    // the faces of a solid are cut and filled together
    const asOneSolid = (add: () => void) => {
      const before = new Map([...meshes.values()].map((b) => [b, {vertices: b.positions.length / 3, solids: b.solids.length}]));
      add();
      for (const b of meshes.values()) {
        const {vertices, solids} = before.get(b) ?? {vertices: 0, solids: 0};
        const count = b.positions.length / 3 - vertices;
        if (count) b.solids.splice(solids, Infinity, {start: vertices, count});
      }
    };

    const addGeometry = (g: Geometry, style: Style, feature: Feature) => {
      if (g instanceof Point || g instanceof MultiPoint) {
        const coordinates = g instanceof Point ? [g.getCoordinates()] : g.getCoordinates();
        const image = style.getImage();
        if (image instanceof FontIcon) {
          if (layerOpacity > 0) for (const c of coordinates) addIcon(c, image);
          return;
        }
        const pb = pointBucket(style);
        if (pb) for (const c of coordinates) pos(c, height(c), pb.positions);
      } else if (g instanceof LineString || g instanceof MultiLineString) {
        const lb = lineBucket(style);
        if (lb) for (const l of g instanceof LineString ? [g.getCoordinates()] : g.getCoordinates()) addLine(l, lb);
      } else if (g instanceof Polygon) {
        addPolygon(g.getCoordinates(), style, feature);
      } else if (g instanceof Polyhedron || g instanceof MultiPolyhedron) {
        asOneSolid(() => {
          for (const p of g.getCoordinates()) addPolygon(p, style, feature);
        });
      } else if (g instanceof MultiPolygon) {
        for (const p of g.getCoordinates()) addPolygon(p, style, feature);
      } else if (g instanceof Prism) {
        asOneSolid(() => {
          for (const c of g.getGeometries()) addGeometry(c, style, feature);
        });
      } else if (g instanceof GeometryCollection) {
        for (const c of g.getGeometries()) addGeometry(c, style, feature);
      }
    };

    if (this.style_ !== null) {
      for (const feature of source.getFeatures()) {
        const geometry = feature.getGeometry();
        if (!geometry) continue;
        for (const style of getFeatureStyles(feature, resolution, this.styleFunction_)) addGeometry(geometry, style, feature);
      }
    }

    for (const b of meshes.values()) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
      geometry.computeVertexNormals();
      const material = new THREE.MeshLambertMaterial({
        color: b.color,
        transparent: b.opacity < 1,
        opacity: b.opacity,
        side: THREE.DoubleSide,
        depthWrite: b.opacity >= 1,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1,
      });
      // translucent styles do not block a line of sight, dimming the layer does not change that
      material.userData.opacity = b.alpha;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.userData.solids = b.solids;
      group.add(mesh);
      this.decorate_(mesh);
    }
    for (const b of lines.values()) {
      const geometry = new LineSegmentsGeometry();
      geometry.setPositions(b.positions);
      const material = new LineMaterial({linewidth: b.width, transparent: b.opacity < 1, opacity: b.opacity});
      if (mode !== 'absolute') {
        // lines on the ground: pulled towards the camera in the depth buffer so that the terrain does not hide them
        material.polygonOffset = true;
        material.polygonOffsetFactor = -4;
        material.polygonOffsetUnits = -4;
      }
      material.color.copy(b.color);
      const line = new LineSegments2(geometry, material);
      line.computeLineDistances();
      group.add(line);
      this.decorate_(line);
    }
    for (const b of points.values()) {
      const material = new PointsNodeMaterial({size: b.size, sizeAttenuation: false, map: b.texture, transparent: true, alphaTest: 0.05, depthWrite: false});
      const pts = createPointSprites(new Float32Array(b.positions), material);
      pts.renderOrder = 1;
      group.add(pts);
      this.decorate_(pts);
    }
    // the vertical scale is applied to the group: positions are in metres
    group.scale.set(1, fs.verticalScale, 1);
    this.excavation_?.update();
  }

  /** How often the triangles of a ground relative polygon are split in four. */
  private faceLevel_(faces: Coordinate[][], unitScale: number): number {
    const length = this.getFaceEdgeLength_();
    if (!(length > 0)) return 0;
    let longest = 0;
    for (const [a, b, c] of faces) {
      for (const [p, q] of [[a, b], [b, c], [c, a]]) longest = Math.max(longest, Math.hypot(q[0] - p[0], q[1] - p[1]) * unitScale);
    }
    let level = Math.max(0, Math.min(5, Math.ceil(Math.log2(longest / length))));
    while (level && faces.length * 4 ** level > 8192) level--;
    return level;
  }

  private extrusionOf_(feature: Feature): number {
    const e = this.extrude_;
    if (e === undefined) return 0;
    const v = typeof e === 'number' ? e : typeof e === 'string' ? Number(feature.get(e)) : e(feature);
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
  }

  protected override disposeInternal(): void {
    this.clearObjects_();
    super.disposeInternal();
  }
}

type IconData = {coordinate: Coordinate; x: number; z: number; height: number; size: number; rotation: [number, number, number]; rotateWithView: boolean; alignToGround: boolean};

function iconTexture(icon: FontIcon, pixelRatio: number): THREE.Texture {
  const canvas = document.createElement('canvas');
  // supersampled: tilted icons are minified
  canvas.width = canvas.height = Math.ceil(icon.getSize() * Math.max(2, pixelRatio));
  const font = icon.getFont();
  // canvas text does not wait for web fonts; `loadingdone` rebuilds when this one arrives
  if (document.fonts && !document.fonts.check(font, icon.getGlyph())) document.fonts.load(font, icon.getGlyph()).catch(() => {});
  icon.draw(canvas.getContext('2d')!, canvas.width);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * For a (nearly) vertical ring the horizontal axis (0 or 1) along which it extends most, else `null`. `heights` are
 * metres, `unitScale` is metres per map unit.
 */
function uprightAxis(ring: Coordinate[], heights: number[], unitScale: number): 0 | 1 | null {
  // Newell's method: the normal of the plane of the ring
  let nx = 0;
  let ny = 0;
  let nz = 0;
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const x = (ring[i][0] - ring[0][0]) * unitScale;
    const y = (ring[i][1] - ring[0][1]) * unitScale;
    const x2 = (ring[j][0] - ring[0][0]) * unitScale;
    const y2 = (ring[j][1] - ring[0][1]) * unitScale;
    nx += (y - y2) * (heights[i] + heights[j]);
    ny += (heights[i] - heights[j]) * (x + x2);
    nz += (x - x2) * (y + y2);
  }
  if (Math.abs(nz) > 0.05 * Math.hypot(nx, ny, nz)) return null;
  return Math.abs(nx) > Math.abs(ny) ? 1 : 0;
}

const middle = (a: Coordinate, b: Coordinate): Coordinate => a.map((v, i) => (v + (b[i] ?? v)) / 2);

function cross2(a: Coordinate, b: Coordinate, c: Coordinate): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

/** CSS colour / `[r, g, b, a]` → three.js colour (sRGB input) and alpha; `null` for gradients and patterns. */
export function parseColor(color: ColorLike): {color: THREE.Color; alpha: number} | null {
  if (Array.isArray(color)) {
    return {color: new THREE.Color().setRGB(color[0] / 255, color[1] / 255, color[2] / 255, THREE.SRGBColorSpace), alpha: color[3] ?? 1};
  }
  if (typeof color !== 'string') return null;
  const s = color.trim();
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return {color: new THREE.Color().setRGB(+m[1] / 255, +m[2] / 255, +m[3] / 255, THREE.SRGBColorSpace), alpha: a};
  }
  const hex = /^#([0-9a-f]{4}|[0-9a-f]{8})$/i.exec(s);
  if (hex) {
    const h = hex[1].length === 4 ? hex[1].replace(/./g, (x) => x + x) : hex[1];
    return {color: new THREE.Color(`#${h.slice(0, 6)}`), alpha: parseInt(h.slice(6), 16) / 255};
  }
  return {color: new THREE.Color(s), alpha: 1};
}

function circleTexture(radius: number, fill: ColorLike | null, stroke: ColorLike | null, strokeWidth: number, opacity: number): THREE.Texture {
  const scale = 2; // supersampled
  const size = Math.ceil((2 * radius + strokeWidth) * scale) + 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.globalAlpha = opacity;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, radius * scale, 0, 2 * Math.PI);
  if (fill) {
    ctx.fillStyle = colorToString(fill);
    ctx.fill();
  }
  if (stroke && strokeWidth > 0) {
    ctx.strokeStyle = colorToString(stroke);
    ctx.lineWidth = strokeWidth * scale;
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
