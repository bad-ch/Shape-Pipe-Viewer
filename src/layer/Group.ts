import Collection from '../Collection';
import type {EventsKey} from '../events/Target';
import {unByKey} from '../Observable';
import BaseLayer, {type Options as BaseOptions} from './Base';

export type Options = BaseOptions & {
  layers?: BaseLayer[] | Collection<BaseLayer>;
};

/** `spv/layer/Group` */
export default class LayerGroup extends BaseLayer {
  private collectionKeys_: EventsKey[] = [];
  private childKeys_ = new Map<BaseLayer, EventsKey[]>();
  private map_: any = null;

  constructor(options: Options = {}) {
    super(options);
    let layers = options.layers;
    if (!layers) {
      layers = new Collection<BaseLayer>();
    } else if (Array.isArray(layers)) {
      layers = new Collection<BaseLayer>(layers.slice(), {unique: true});
    }
    this.setLayers(layers);
  }

  private listenTo_(layer: BaseLayer): void {
    if (!this.childKeys_.has(layer)) {
      this.childKeys_.set(layer, [layer.on('propertychange', () => this.changed()) as EventsKey, layer.on('change', () => this.changed()) as EventsKey]);
    }
    if (this.map_) layer.setMap(this.map_);
  }

  private unlistenFrom_(layer: BaseLayer): void {
    this.childKeys_.get(layer)?.forEach(unByKey as any);
    this.childKeys_.delete(layer);
    if (this.map_) layer.setMap(null);
  }

  getLayers(): Collection<BaseLayer> {
    return this.get('layers');
  }

  setLayers(layers: Collection<BaseLayer>): void {
    this.collectionKeys_.forEach(unByKey as any);
    this.collectionKeys_ = [];
    for (const l of [...this.childKeys_.keys()]) this.unlistenFrom_(l);
    this.set('layers', layers);
    this.collectionKeys_.push(
      layers.on('add', (e: any) => {
        this.listenTo_(e.element);
        this.changed();
      }) as EventsKey,
      layers.on('remove', (e: any) => {
        this.unlistenFrom_(e.element);
        this.changed();
      }) as EventsKey,
    );
    layers.forEach((l) => this.listenTo_(l));
    this.changed();
  }

  override getLayersArray(array?: BaseLayer[]): BaseLayer[] {
    const result = array ?? [];
    this.getLayers().forEach((layer) => layer.getLayersArray(result));
    return result;
  }

  getLayersArrayWithSelf(array?: BaseLayer[]): BaseLayer[] {
    const result = array ?? [];
    result.push(this);
    return this.getLayersArray(result);
  }

  override setMap(map: any): void {
    this.map_ = map;
    this.getLayers().forEach((l) => l.setMap(map));
  }
}
