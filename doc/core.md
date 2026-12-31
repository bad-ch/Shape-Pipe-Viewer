# Core classes

`Map`, `View`, layers, sources, features, geometries, interactions, controls and lights share these base classes.

## Observable

```ts
const key = object.on('change', listener);
object.once('change', listener);
object.un('change', listener);
unByKey(key);
object.changed();     // bump revision and fire 'change'
object.getRevision();
```

`on` also accepts a list of types and then returns a list of keys.

## BaseObject

A key-value store that reports changes.

```ts
layer.set('title', 'Base map');
layer.get('title');
layer.on('change:title', (e: any) => console.log(e.oldValue));
```

Methods: `get`, `set(key, value, silent?)`, `unset`, `getKeys`, `getProperties`, `setProperties`, `hasProperties`, `addChangeListener`, `removeChangeListener`, `applyProperties`, `notify`.

Events: `change:<key>` and `propertychange`.

## Collection

An observable array.

```ts
const layers = map.getLayers();
layers.on('add', (e: any) => console.log(e.element, e.index));
layers.insertAt(0, layer);
```

Methods: `getArray`, `getLength`, `item`, `push`, `pop`, `insertAt`, `setAt`, `remove`, `removeAt`, `extend`, `clear`, `forEach`. Events: `add`, `remove`. With the option `{unique: true}`, duplicates are rejected.
