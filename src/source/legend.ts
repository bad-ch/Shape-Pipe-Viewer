/** One symbol of a legend: a picture and its label. */
export type LegendEntry = {
  label: string;
  /** URL of the symbol, usually a `data:` URL. */
  image: string;
  /** Size of the symbol in CSS px. */
  width: number;
  height: number;
};

/** The symbols of one layer of a service. */
export type LegendGroup = {
  layerId?: number;
  title: string;
  entries: LegendEntry[];
};

/** A source with legend graphics; the `Legend` control shows them. */
export type LegendSource = {
  /** Resolves with the same promise until the legend may have changed (`updateParams`, `refresh`). */
  getLegend(): Promise<LegendGroup[]>;
};
