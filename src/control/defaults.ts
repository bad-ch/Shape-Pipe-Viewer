import Collection from '../Collection';
import Attribution from './Attribution';
import type Control from './Control';
import Rotate from './Rotate';
import Zoom from './Zoom';

export type DefaultsOptions = {attribution?: boolean; rotate?: boolean; zoom?: boolean};

/** `spv/control/defaults`: Zoom, Rotate (compass) and Attribution. */
export function defaults(options: DefaultsOptions = {}): Collection<Control> {
  const controls: Control[] = [];
  if (options.zoom !== false) controls.push(new Zoom());
  if (options.rotate !== false) controls.push(new Rotate());
  if (options.attribution !== false) controls.push(new Attribution());
  return new Collection(controls);
}

export default {defaults};
