import type {Extent} from './extent';
import BaseObject from './Object';
import Geometry from './geom/Geometry';
import type {StyleLike} from './style/Style';

/** `spv/Feature` */
export default class Feature<G extends Geometry = Geometry> extends BaseObject {
  private id_: string | number | undefined;
  private geometryName_ = 'geometry';
  private style_: StyleLike | null = null;

  constructor(geometryOrProperties?: G | Record<string, any>) {
    super();
    if (geometryOrProperties) {
      if (typeof (geometryOrProperties as Geometry).getExtent === 'function') {
        this.setGeometry(geometryOrProperties as G);
      } else {
        this.setProperties(geometryOrProperties as Record<string, any>);
      }
    }
  }

  clone(): Feature<G> {
    const clone = new Feature<G>(this.getProperties());
    clone.setGeometryName(this.getGeometryName());
    const g = this.getGeometry();
    if (g) clone.setGeometry(g.clone() as G);
    clone.setId(this.getId());
    clone.setStyle(this.getStyle());
    return clone;
  }

  getGeometry(): G | undefined {
    return this.get(this.geometryName_);
  }
  getId(): string | number | undefined {
    return this.id_;
  }
  getGeometryName(): string {
    return this.geometryName_;
  }
  getStyle(): StyleLike | null {
    return this.style_;
  }
  setGeometry(geometry: G | undefined): void {
    this.set(this.geometryName_, geometry);
  }
  setStyle(style: StyleLike | null | undefined): void {
    this.style_ = style ?? null;
    this.changed();
  }
  setId(id: string | number | undefined): void {
    this.id_ = id;
    this.changed();
  }
  setGeometryName(name: string): void {
    this.geometryName_ = name;
  }
  getExtent(): Extent | undefined {
    return this.getGeometry()?.getExtent();
  }
}
