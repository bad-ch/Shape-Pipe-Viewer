// Checkbox per map layer, top-most layer first. A layer is named by its `title` property; `title: null` hides it from the list.
import type BaseLayer from 'spv/layer/Base';
import type SpvMap from 'spv/Map';

function row(layer: BaseLayer, title: string): HTMLLabelElement {
  const label = document.createElement('label');
  label.className = 'layer';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = layer.getVisible();
  box.addEventListener('change', () => layer.setVisible(box.checked));
  layer.on('change:visible', () => (box.checked = layer.getVisible()));
  label.append(box, title);
  return label;
}

export function layerSwitcher(host: HTMLElement, map: SpvMap): void {
  const heading = document.createElement('h4');
  heading.textContent = 'Layers';
  host.appendChild(heading);
  for (const layer of [...map.getLayers().getArray()].reverse()) {
    const title = layer.get('title');
    if (title !== null) host.appendChild(row(layer, title ?? 'Layer'));
  }
}
