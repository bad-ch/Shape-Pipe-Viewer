import type {Extent} from '../extent';
import {METERS_PER_UNIT, type Units} from './Units';

export type PointResolutionFunction = (resolution: number, point: number[]) => number;

export type ProjectionOptions = {
  code: string;
  units?: Units;
  extent?: Extent;
  axisOrientation?: string;
  global?: boolean;
  metersPerUnit?: number;
  worldExtent?: Extent;
  getPointResolution?: PointResolutionFunction;
  /** Original proj4 definition when known. */
  wkt?: string;
};

/** `spv/proj/Projection` */
export default class Projection {
  private code_: string;
  private units_: Units | undefined;
  private extent_: Extent | null;
  private worldExtent_: Extent | null;
  private axisOrientation_: string;
  private global_: boolean;
  private canWrapX_: boolean;
  private getPointResolutionFunc_?: PointResolutionFunction;
  private metersPerUnit_?: number;

  constructor(options: ProjectionOptions) {
    this.code_ = options.code;
    this.units_ = options.units;
    this.extent_ = options.extent !== undefined ? options.extent : null;
    this.worldExtent_ = options.worldExtent !== undefined ? options.worldExtent : null;
    this.axisOrientation_ = options.axisOrientation !== undefined ? options.axisOrientation : 'enu';
    this.global_ = options.global !== undefined ? options.global : false;
    this.canWrapX_ = !!(this.global_ && this.extent_);
    this.getPointResolutionFunc_ = options.getPointResolution;
    this.metersPerUnit_ = options.metersPerUnit;
  }

  canWrapX(): boolean {
    return this.canWrapX_;
  }
  getCode(): string {
    return this.code_;
  }
  getExtent(): Extent | null {
    return this.extent_;
  }
  getUnits(): Units | undefined {
    return this.units_;
  }
  getMetersPerUnit(): number | undefined {
    return this.metersPerUnit_ || (this.units_ ? METERS_PER_UNIT[this.units_] : undefined);
  }
  getWorldExtent(): Extent | null {
    return this.worldExtent_;
  }
  getAxisOrientation(): string {
    return this.axisOrientation_;
  }
  isGlobal(): boolean {
    return this.global_;
  }
  setGlobal(global: boolean): void {
    this.global_ = global;
    this.canWrapX_ = !!(global && this.extent_);
  }
  setExtent(extent: Extent): void {
    this.extent_ = extent;
    this.canWrapX_ = !!(this.global_ && extent);
  }
  setWorldExtent(worldExtent: Extent): void {
    this.worldExtent_ = worldExtent;
  }
  setGetPointResolution(func: PointResolutionFunction): void {
    this.getPointResolutionFunc_ = func;
  }
  getPointResolutionFunc(): PointResolutionFunction | undefined {
    return this.getPointResolutionFunc_;
  }
}
