import {examples} from './registry';

const list = document.getElementById('list')!;
const groups = new Map<string, typeof examples>();
for (const e of examples) {
  if (!groups.has(e.group)) groups.set(e.group, []);
  groups.get(e.group)!.push(e);
}
for (const [group, items] of groups) {
  const h = document.createElement('h2');
  h.textContent = group;
  const grid = document.createElement('div');
  grid.className = 'grid';
  for (const e of items) {
    const a = document.createElement('a');
    a.className = 'card';
    a.href = `./viewer.html?id=${e.id}`;
    a.innerHTML = `<b>${e.title}</b><span>${e.description}</span>`;
    grid.appendChild(a);
  }
  list.append(h, grid);
}
