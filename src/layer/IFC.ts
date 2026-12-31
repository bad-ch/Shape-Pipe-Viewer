import * as THREE from 'three';
import SiteModelLayer, {type ModelSite, type Options as SiteModelOptions} from './SiteModel';
import type {SolidRange} from '../cut/solids';
import type IFC from '../source/IFC';
import type {IFCElement, IFCPart} from '../source/IFC';

export type IFCLayerOptions = SiteModelOptions & {
  source?: IFC;
  /** IFC classes not shown, for example `['IfcRoof', 'IfcSlab']` (default `['IfcSpace']`, the rooms). */
  hiddenTypes?: string[];
  /** Colour of the selected element. */
  highlightColor?: THREE.ColorRepresentation;
  /** With `excavate`: elements for which this is false stay buried, for example utilities and soil layers. */
  excavateFilter?: (element: IFCElement) => boolean;
};

export type IFCPick = {element: IFCElement; point: THREE.Vector3; distance: number};

/** Classes which stay in the ground when the model excavates the terrain (rooms do not dig either). */
const FOUNDATIONS = new Set(['IfcFooting', 'IfcPile', 'IfcSpace']);

/** All parts of one class, storey and colour merged into one mesh, so that large models need few draw calls. */
type Batch = {type: string; storey: number; color: number[]; digs: boolean; parts: IFCPart[]; owners: number[]};

/** The storey id used for elements outside of storeys. */
const NO_STOREY = 0;

/**
 * The parts in model coordinates as one geometry, and where the elements (`owners`, one per part) are in it: a cut box
 * fills their cross-sections one by one.
 */
function merge(parts: IFCPart[], owners: number[]): {geometry: THREE.BufferGeometry; solids: SolidRange[]} {
  let vertexCount = 0;
  let indexCount = 0;
  for (const {geometry} of parts) {
    vertexCount += geometry.positions.length;
    indexCount += geometry.indices.length;
  }
  const positions = new Float32Array(vertexCount);
  const normals = new Float32Array(vertexCount);
  const indices = new Uint32Array(indexCount);
  const matrix = new THREE.Matrix4();
  const normalMatrix = new THREE.Matrix3();
  const v = new THREE.Vector3();
  let vertex = 0;
  let index = 0;
  const solids: Array<SolidRange & {box: THREE.Box3}> = [];
  for (const [p, part] of parts.entries()) {
    const source = part.geometry;
    matrix.fromArray(part.matrix);
    normalMatrix.getNormalMatrix(matrix);
    let solid = solids.at(-1);
    if (solid?.owner !== owners[p]) solids.push((solid = {start: index, count: 0, owner: owners[p], box: new THREE.Box3()}));
    solid.count += source.indices.length;
    for (let i = 0; i < source.positions.length; i += 3) {
      solid.box.expandByPoint(v.fromArray(source.positions, i).applyMatrix4(matrix));
      v.toArray(positions, vertex + i);
      v.fromArray(source.normals, i).applyMatrix3(normalMatrix).normalize().toArray(normals, vertex + i);
    }
    // a mirrored placement turns the faces inside out
    const mirrored = matrix.determinant() < 0;
    for (let i = 0; i < source.indices.length; i += 3) {
      indices[index++] = vertex / 3 + source.indices[i];
      indices[index++] = vertex / 3 + source.indices[i + (mirrored ? 2 : 1)];
      indices[index++] = vertex / 3 + source.indices[i + (mirrored ? 1 : 2)];
    }
    vertex += source.positions.length;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return {geometry, solids};
}

/**
 * Shows a building information model (3D specific) from an {@link IFC} source. Elements can be picked, highlighted and
 * hidden one by one, by class or by storey. Heading, scale, excavation and `TranslateModel` work as for `ModelLayer`; `excavate` is
 * `false` by default.
 */
export default class IFCLayer extends SiteModelLayer {
  private model3d_ = new THREE.Group();
  private meshes_: THREE.Mesh[] = [];
  /** The batches with parts of an element, to merge them anew when it is hidden or shown. */
  private batchesOf_ = new Map<number, Set<Batch & {mesh: THREE.Mesh}>>();
  private hiddenElements_ = new Set<number>();
  private selection_: THREE.Mesh | null = null;
  private elements_ = new Map<number, IFCElement>();
  /** Bounding box of every element in model coordinates, for picking. */
  private boxes_ = new Map<number, THREE.Box3>();
  private materials_ = new Map<string, THREE.MeshStandardMaterial>();
  private highlight_: THREE.MeshStandardMaterial;
  private built_: IFC | null = null;
  private excavateFilter_: ((element: IFCElement) => boolean) | undefined;

  constructor(options: IFCLayerOptions) {
    const {source, hiddenTypes, highlightColor, excavateFilter, ...rest} = options;
    super(rest);
    this.excavateFilter_ = excavateFilter;
    this.highlight_ = new THREE.MeshStandardMaterial({color: highlightColor ?? 0x00b7ff, emissive: highlightColor ?? 0x00466b, roughness: 0.6, side: THREE.DoubleSide});
    this.model3d_.name = 'ifc';
    this.set('hiddenTypes', hiddenTypes?.slice() ?? ['IfcSpace'], true);
    this.set('hiddenStoreys', [], true);
    this.set('hiddenElements', [], true);
    this.set('selected', [], true);
    this.addChangeListener('opacity', () => {
      for (const material of this.materials_.values()) this.applyOpacity_(material);
      this.map_?.render();
    });
    if (source) this.setSource(source);
  }

  override getSource(): IFC | null {
    return super.getSource() as IFC | null;
  }

  protected override onSourceSet(): void {
    this.build_();
  }

  protected override handleSourceChange(): void {
    this.build_();
    super.handleSourceChange();
  }

  // ---- elements ------------------------------------------------------------------------------------------------------------

  /** The id of the element selected last, or `null`. */
  getSelected(): number | null {
    return this.getSelection().at(-1) ?? null;
  }

  /** The ids of all selected elements. */
  getSelection(): number[] {
    return (this.get('selected') as number[]).slice();
  }

  /** Highlights one element (`null`: none). */
  setSelected(id: number | null): void {
    this.setSelection(id === null ? [] : [id]);
  }

  /** Highlights these elements. Hidden elements cannot be selected. Emits `change:selected`. */
  setSelection(ids: number[]): void {
    this.selection_?.removeFromParent();
    this.selection_?.geometry.dispose();
    this.selection_ = null;
    const selected = [...new Set(ids)].filter((id) => this.isElementVisible(id));
    if (selected.length) {
      const elements = selected.map((id) => this.elements_.get(id)!);
      const {geometry, solids} = merge(
        elements.flatMap((e) => e.parts),
        elements.flatMap((e) => e.parts.map(() => e.id)),
      );
      const mesh = new THREE.Mesh(geometry, this.highlight_);
      mesh.name = 'selection';
      mesh.userData.excavate = false;
      mesh.userData.solids = solids.filter((s) => this.elements_.get(s.owner as number)!.type !== 'IfcSpace');
      // after the element itself: at equal depth the last one wins
      mesh.renderOrder = 1;
      this.selection_ = mesh;
      this.model3d_.add(mesh);
      mesh.updateWorldMatrix(true, false);
    }
    if (selected.join() !== this.getSelection().join()) this.set('selected', selected);
    this.map_?.render();
  }

  getHiddenTypes(): string[] {
    return (this.get('hiddenTypes') as string[]).slice();
  }

  isTypeVisible(type: string): boolean {
    return !(this.get('hiddenTypes') as string[]).includes(type);
  }

  /** Shows or hides all elements of an IFC class. A hidden selected element is deselected. */
  setTypeVisible(type: string, visible: boolean): void {
    this.toggle_('hiddenTypes', type, visible);
  }

  /** Ids of the hidden storeys; `0` stands for the elements outside of storeys. */
  getHiddenStoreys(): number[] {
    return (this.get('hiddenStoreys') as number[]).slice();
  }

  isStoreyVisible(id: number): boolean {
    return !(this.get('hiddenStoreys') as number[]).includes(id);
  }

  /** Shows or hides a storey (see `IFC#getStoreys`; `0`: everything outside of storeys). */
  setStoreyVisible(id: number, visible: boolean): void {
    this.toggle_('hiddenStoreys', id, visible);
  }

  /** Ids of the elements hidden one by one. */
  getHiddenElements(): number[] {
    return [...this.hiddenElements_];
  }

  /** Shows or hides single elements. Hidden elements are deselected. Emits `change:hiddenElements`. */
  setElementsVisible(ids: number[], visible: boolean): void {
    const changed = ids.filter((id) => this.elements_.has(id) && this.hiddenElements_.has(id) === visible);
    if (!changed.length) return;
    const batches = new Set<Batch & {mesh: THREE.Mesh}>();
    for (const id of changed) {
      if (visible) this.hiddenElements_.delete(id);
      else this.hiddenElements_.add(id);
      for (const batch of this.batchesOf_.get(id) ?? []) batches.add(batch);
    }
    for (const batch of batches) this.mergeShown_(batch);
    this.set('hiddenElements', this.getHiddenElements());
    this.applyVisibility_();
  }

  /** True if the element exists and neither it, its class nor its storey is hidden. */
  isElementVisible(id: number): boolean {
    const element = this.elements_.get(id);
    return !!element && !this.hiddenElements_.has(id) && this.isTypeVisible(element.type) && this.isStoreyVisible(element.storey ?? NO_STOREY);
  }

  private toggle_(property: 'hiddenTypes' | 'hiddenStoreys', value: string | number, visible: boolean): void {
    const hidden = new Set(this.get(property) as Array<string | number>);
    if (visible) hidden.delete(value);
    else hidden.add(value);
    this.set(property, [...hidden]);
    this.applyVisibility_();
  }

  private applyVisibility_(): void {
    this.showMeshes_();
    // hidden parts no longer hold the terrain open (computed once, at the next frame)
    if (this.getExcavate()) this.update();
    const selected = this.getSelection();
    if (selected.some((id) => !this.isElementVisible(id))) this.setSelection(selected);
    this.map_?.render();
  }

  /** The mesh of a batch without the hidden elements. */
  private mergeShown_(batch: Batch & {mesh: THREE.Mesh}): void {
    const shown = batch.parts.map((_, i) => i).filter((i) => !this.hiddenElements_.has(batch.owners[i]));
    batch.mesh.userData.ifcEmpty = !shown.length;
    if (!shown.length) return;
    const {geometry, solids} = merge(
      shown.map((i) => batch.parts[i]),
      shown.map((i) => batch.owners[i]),
    );
    batch.mesh.geometry.dispose();
    batch.mesh.geometry = geometry;
    batch.mesh.userData.solids = solids;
  }

  private showMeshes_(): void {
    for (const mesh of this.meshes_) {
      mesh.visible = !mesh.userData.ifcEmpty && this.isTypeVisible(mesh.userData.ifcType) && this.isStoreyVisible(mesh.userData.ifcStorey);
      mesh.userData.excavate = mesh.visible && mesh.userData.ifcDigs;
    }
  }

  /** The nearest visible element hit by a ray in scene coordinates; what a cut box removed is not hit. */
  intersectRay(ray: THREE.Ray): IFCPick | null {
    if (!this.getSource() || !this.getVisible() || !this.elements_.size) return null;
    this.model3d_.updateWorldMatrix(true, false);
    // the ray in model coordinates; its direction is not normalized, so that the parameter stays the world distance
    const inverse = this.model3d_.matrixWorld.clone().invert();
    const local = new THREE.Ray(ray.origin.clone().applyMatrix4(inverse), new THREE.Vector3());
    local.direction.copy(ray.origin).add(ray.direction).applyMatrix4(inverse).sub(local.origin);

    const entry = new THREE.Vector3();
    const candidates: Array<{id: number; t: number}> = [];
    const length = local.direction.lengthSq();
    for (const [id, box] of this.boxes_) {
      if (!this.isElementVisible(id) || !local.intersectBox(box, entry)) continue;
      candidates.push({id, t: box.containsPoint(local.origin) ? 0 : entry.sub(local.origin).dot(local.direction) / length});
    }
    candidates.sort((a, b) => a.t - b.t);

    const matrix = new THREE.Matrix4();
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const point = new THREE.Vector3();
    const map = this.map_;
    const cut = map?.getCutBox();
    let best: {id: number; t: number} | null = null;
    for (const candidate of candidates) {
      if (best && candidate.t > best.t) break;
      for (const part of this.elements_.get(candidate.id)!.parts) {
        const {positions, indices} = part.geometry;
        matrix.fromArray(part.matrix);
        for (let i = 0; i < indices.length; i += 3) {
          a.fromArray(positions, indices[i] * 3).applyMatrix4(matrix);
          b.fromArray(positions, indices[i + 1] * 3).applyMatrix4(matrix);
          c.fromArray(positions, indices[i + 2] * 3).applyMatrix4(matrix);
          if (!local.intersectTriangle(a, b, c, false, point)) continue;
          const t = point.sub(local.origin).dot(local.direction) / length;
          if (best && t >= best.t) continue;
          if (cut && cut.contains(map!, ray.at(t, point))) continue;
          best = {id: candidate.id, t};
        }
      }
    }
    // an element cut open is also picked by its cross-section
    const cap = cut ? map!.getCutSections().intersectRay(ray, (mesh) => mesh.parent === this.model3d_) : null;
    if (cap && (!best || cap.distance < best.t) && this.isElementVisible(cap.owner as number)) best = {id: cap.owner as number, t: cap.distance};
    return best && {element: this.elements_.get(best.id)!, point: ray.at(best.t, new THREE.Vector3()), distance: best.t};
  }

  /** The element under a viewport pixel. */
  getElementAtPixel(pixel: number[]): IFCPick | null {
    const map = this.map_;
    if (!map) return null;
    const {origin, direction} = map.getView().getRayForPixel(pixel);
    const o = map.getOrigin();
    const us = map.getUnitScale();
    const ray = new THREE.Ray(
      new THREE.Vector3((origin[0] - o[0]) * us, origin[2] * us, -(origin[1] - o[1]) * us),
      new THREE.Vector3(direction[0], direction[2], -direction[1]).normalize(),
    );
    return this.intersectRay(ray);
  }

  // ---- scene objects -----------------------------------------------------------------------------------------------------------

  protected override getSite_(): ModelSite | null | undefined {
    if (!this.built_) return undefined;
    // the elevation of IfcSite is left out: the model stands on the terrain
    const site = this.built_.getSite();
    return site && {latitude: site.latitude, longitude: site.longitude};
  }

  protected override localBox_(): THREE.Box3 {
    const box = new THREE.Box3();
    for (const element of this.boxes_.values()) box.union(element);
    return box.translate(this.model3d_.position);
  }

  /** Creates the meshes when the source is ready; removes those of a former source. */
  private build_(): void {
    const source = this.getSource();
    const ready = source?.getState() === 'ready' ? source : null;
    if (ready === this.built_) return;
    const replaced = this.built_ !== null;
    this.clear_();
    this.built_ = ready;
    if (!ready) return;

    const batches = new Map<string, Batch>();
    for (const element of ready.getElements()) {
      this.elements_.set(element.id, element);
      this.boxes_.set(element.id, this.elementBox_(element));
      const storey = element.storey ?? NO_STOREY;
      const digs = !FOUNDATIONS.has(element.type) && (this.excavateFilter_?.(element) ?? true);
      for (const part of element.parts) {
        const key = `${element.type}|${storey}|${digs}|${part.color.join()}`;
        let batch = batches.get(key);
        if (!batch) batches.set(key, (batch = {type: element.type, storey, color: part.color, digs, parts: [], owners: []}));
        batch.parts.push(part);
        batch.owners.push(element.id);
      }
    }
    for (const batch of batches.values()) {
      const {geometry, solids} = merge(batch.parts, batch.owners);
      const mesh = new THREE.Mesh(geometry, this.material_(batch.color));
      mesh.name = batch.type;
      // rooms are not solid: their cross-sections stay open
      mesh.userData = {ifcType: batch.type, ifcStorey: batch.storey, ifcDigs: batch.digs, solids, cut: batch.type !== 'IfcSpace'};
      mesh.castShadow = batch.color[3] >= 1;
      mesh.receiveShadow = true;
      this.meshes_.push(mesh);
      this.model3d_.add(mesh);
      const built = {...batch, mesh};
      for (const id of new Set(batch.owners)) {
        if (!this.batchesOf_.has(id)) this.batchesOf_.set(id, new Set());
        this.batchesOf_.get(id)!.add(built);
      }
    }
    this.showMeshes_();

    this.model3d_.position.fromArray(ready.getOffset());
    this.showModel_(this.model3d_, replaced, ready.getHeading() ?? 0);
  }

  private elementBox_(element: IFCElement): THREE.Box3 {
    const box = new THREE.Box3();
    const matrix = new THREE.Matrix4();
    const v = new THREE.Vector3();
    for (const part of element.parts) {
      matrix.fromArray(part.matrix);
      const {positions} = part.geometry;
      for (let i = 0; i < positions.length; i += 3) box.expandByPoint(v.fromArray(positions, i).applyMatrix4(matrix));
    }
    return box;
  }

  private clear_(): void {
    this.setSelected(null);
    this.setModel(null);
    for (const mesh of this.meshes_) mesh.geometry.dispose();
    for (const material of this.materials_.values()) material.dispose();
    this.meshes_ = [];
    this.model3d_.clear();
    this.materials_.clear();
    this.elements_.clear();
    this.boxes_.clear();
    this.batchesOf_.clear();
    this.hiddenElements_.clear();
    // element and storey ids belong to one file
    this.set('hiddenElements', []);
    this.set('hiddenStoreys', []);
  }

  private material_(color: number[]): THREE.MeshStandardMaterial {
    const key = color.join();
    let material = this.materials_.get(key);
    if (!material) {
      // exporters do not agree on the winding of faces
      material = new THREE.MeshStandardMaterial({roughness: 0.85, metalness: 0, side: THREE.DoubleSide});
      material.color.setRGB(color[0], color[1], color[2], THREE.SRGBColorSpace);
      material.userData.opacity = color[3];
      this.applyOpacity_(material);
      this.materials_.set(key, material);
    }
    return material;
  }

  private applyOpacity_(material: THREE.MeshStandardMaterial): void {
    const opacity = material.userData.opacity * this.getOpacity();
    const transparent = opacity < 1;
    if (transparent !== material.transparent) material.needsUpdate = true;
    material.opacity = opacity;
    material.transparent = transparent;
    material.depthWrite = !transparent;
  }

  protected override disposeInternal(): void {
    this.clear_();
    this.highlight_.dispose();
    super.disposeInternal();
  }
}
