// A real tunnel under swissALTI3D: the three tubes of the A2 Belchen tunnel through the Jura. Unselected they are grey
// "x-ray" shapes inside the mountain, a click shows one in full. Routes from OpenStreetMap; the height of the roadway is
// assumed to change evenly from portal to portal.
import * as THREE from 'three';
import {MeshBasicNodeMaterial, MeshStandardNodeMaterial, type NodeMaterial} from 'three/webgpu';
import {cameraFar, cameraNear, positionView, viewZToLogarithmicDepth} from 'three/tsl';
import ModelLayer from 'spv/layer/Model';
import TileLayer from 'spv/layer/Tile';
import VectorLayer from 'spv/layer/Vector';
import Feature from 'spv/Feature';
import {LineString} from 'spv/geom/geometries';
import type SpvMap from 'spv/Map';
import {fromLonLat, getUnitsPerMeter} from 'spv/proj';
import DTMSwissALTI3D from 'spv/source/DTMSwissALTI3D';
import VectorSource from 'spv/source/Vector';
import XYZ from 'spv/source/XYZ';
import Stroke from 'spv/style/Stroke';
import Style from 'spv/style/Style';
import {awsTerrainTiles, createMap, type Example} from './common';

type Route = {
  title: string;
  colour: number;
  /** `[lon, lat]` from portal to portal (OpenStreetMap). */
  points: [number, number][];
  /** Height (m a.s.l., swissALTI3D) of the ground above the route, at equal distances from the first to the last point. */
  ground: number[];
};

/** From west to east. */
const ROUTES: Route[] = [
  {
    title: 'Belchen, west tube',
    colour: 0xff9f1c,
    points: [
      [7.81611, 47.37859], [7.816094, 47.378326], [7.81608, 47.377913], [7.816103, 47.37749], [7.816142, 47.377111], [7.816236, 47.376461],
      [7.816401, 47.375794], [7.816706, 47.374915], [7.817102, 47.374111], [7.81743, 47.373535], [7.817846, 47.372934], [7.818399, 47.372248],
      [7.819163, 47.371441], [7.820353, 47.370344], [7.821015, 47.369725], [7.822377, 47.368425], [7.823969, 47.366675], [7.825372, 47.364943],
      [7.826708, 47.363261], [7.827686, 47.362044], [7.829478, 47.359802], [7.830343, 47.358713], [7.83211, 47.356435], [7.833014, 47.355215],
      [7.833705, 47.354204], [7.834266, 47.353357], [7.834545, 47.35292],
    ],
    ground: [605, 678, 680, 686, 714, 726, 722, 735, 729, 714, 712, 730, 741, 765, 792, 829, 862, 899, 944, 887, 878, 870, 832, 776, 740, 718, 707, 725, 773, 764, 701, 656, 618],
  },
  {
    title: 'Belchen, middle tube',
    colour: 0x22b8ff,
    points: [
      [7.816362, 47.37858], [7.816408, 47.378333], [7.816493, 47.377932], [7.816601, 47.37753], [7.816731, 47.377143], [7.816958, 47.376608],
      [7.81734, 47.375881], [7.817901, 47.37507], [7.818312, 47.374553], [7.819216, 47.373418], [7.82058, 47.37171], [7.82136, 47.370725],
      [7.822095, 47.369804], [7.82301, 47.368656], [7.824457, 47.366857], [7.825852, 47.365102], [7.827195, 47.36342], [7.82843, 47.361877],
      [7.829936, 47.359976], [7.830863, 47.358836], [7.83263, 47.356586], [7.833486, 47.355378], [7.834262, 47.354192], [7.834727, 47.353375],
      [7.834992, 47.35283],
    ],
    ground: [613, 673, 668, 674, 697, 699, 707, 692, 691, 702, 716, 728, 746, 768, 793, 830, 872, 911, 937, 887, 882, 875, 812, 769, 740, 719, 715, 744, 764, 757, 699, 657, 618],
  },
  {
    title: 'Belchen, east tube',
    colour: 0x7ddc5a,
    points: [
      [7.83535, 47.3529], [7.835146, 47.353368], [7.834689, 47.354286], [7.833952, 47.355524], [7.833078, 47.35675], [7.831354, 47.358959],
      [7.830396, 47.360143], [7.828886, 47.362049], [7.82764, 47.363609], [7.826339, 47.365243], [7.824924, 47.367006], [7.822563, 47.369971],
      [7.820983, 47.371955], [7.819721, 47.37355], [7.818849, 47.374629], [7.818379, 47.375222], [7.817807, 47.375973], [7.817363, 47.376714],
      [7.817145, 47.377182], [7.816992, 47.377548], [7.816846, 47.377956], [7.816738, 47.37831], [7.816676, 47.378607],
    ],
    ground: [616, 664, 712, 764, 805, 758, 726, 722, 742, 771, 810, 877, 897, 897, 934, 914, 871, 829, 790, 767, 753, 739, 720, 702, 681, 677, 687, 677, 683, 666, 660, 665, 610],
  },
];

// ---- geometry (metres, Y up, -Z north) ---------------------------------------------------------------------------------

/** Half width and wall height of the horseshoe cross section, about the size of a two lane road tunnel. */
const HALF = 5.5;
const WALL = 2;
const CROWN = WALL + HALF;

/** Cross sections as `[across, up]`. Floor with side walls, and the arch: together they close the tube. */
const TROUGH: [number, number][] = [[-HALF, WALL], [-HALF, 0], [HALF, 0], [HALF, WALL]];
const ARCH: [number, number][] = Array.from({length: 17}, (_, i) => {
  const a = (i / 16) * Math.PI;
  return [HALF * Math.cos(a), WALL + HALF * Math.sin(a)];
});

/** Unit vector to the right of the path at station `i` (horizontal: the cross section stays upright). */
function across(path: THREE.Vector3[], i: number): THREE.Vector3 {
  const t = path[Math.min(i + 1, path.length - 1)].clone().sub(path[Math.max(i - 1, 0)]);
  return new THREE.Vector3(-t.z, 0, t.x).normalize();
}

const offsetPoint = (path: THREE.Vector3[], i: number, [u, v]: [number, number]) => path[i].clone().addScaledVector(across(path, i), u).setY(path[i].y + v);

/** The surface a cross section line sweeps along the path. */
function sweep(path: THREE.Vector3[], section: [number, number][]): THREE.BufferGeometry {
  const positions: number[] = [];
  const index: number[] = [];
  const n = section.length;
  for (let i = 0; i < path.length; i++) {
    for (const corner of section) positions.push(...offsetPoint(path, i, corner).toArray());
    if (i === 0) continue;
    for (let k = 0; k + 1 < n; k++) {
      const a = (i - 1) * n + k;
      const b = i * n + k;
      index.push(a, b, b + 1, a, b + 1, a + 1);
    }
  }
  const indexed = new THREE.BufferGeometry();
  indexed.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  indexed.setIndex(index);
  // separate triangles, so that the corners of the cross section stay sharp
  const geometry = indexed.toNonIndexed();
  geometry.computeVertexNormals();
  return geometry;
}

// ---- materials ---------------------------------------------------------------------------------------------------------

/**
 * Draws a material through the terrain. Its depth is squeezed towards the camera, in front of everything else, but the
 * parts of the tunnel still hide each other correctly (which `depthTest: false` would not do).
 */
function throughGround<M extends NodeMaterial>(material: M): M {
  material.depthNode = viewZToLogarithmicDepth(positionView.z, cameraNear, cameraFar).mul(0.01);
  // drawn with the transparent objects, i.e. after the grey shapes of the other tunnels
  material.transparent = true;
  return material;
}

const solid = (color: number, extra: Record<string, unknown> = {}) => throughGround(new MeshStandardNodeMaterial({color, roughness: 0.85, side: THREE.DoubleSide, ...extra}));

// ---- tunnel ------------------------------------------------------------------------------------------------------------

class Tunnel {
  readonly layer: ModelLayer;
  readonly length: number;
  /** `[x, y, height]` along the middle of the tube, for picking. */
  readonly axis: number[][];
  /** Thickest layer of ground above the roof (m) and `[x, y, height]` of the ground there. */
  readonly cover: number;
  readonly summit: number[];
  /** Route on the ground straight above the tube. */
  readonly trace: Feature;
  /** Grey shape, seen through the terrain. */
  private ghost_ = new THREE.Group();
  private ghostMaterial_ = new MeshBasicNodeMaterial({color: 0x8d939a, transparent: true, opacity: 0.5, depthTest: false, depthWrite: false});
  /** Road, lights and portal rings: only of the selected tunnel. */
  private details_ = new THREE.Group();
  /** Vertical lines from the roof up to the ground: they show how deep the tube is. */
  private stems_: THREE.LineSegments<THREE.BufferGeometry, THREE.LineDashedMaterial>;
  private shell_: {mesh: THREE.Mesh; grey: THREE.Material; full: THREE.Material}[] = [];

  constructor(readonly route: Route) {
    const origin = fromLonLat(route.points[0]);
    const k = getUnitsPerMeter('EPSG:3857', origin);
    const first = route.ground[0];
    const last = route.ground[route.ground.length - 1];
    const local = route.points.map((p) => {
      const [x, y] = fromLonLat(p);
      return new THREE.Vector3((x - origin[0]) / k, 0, -(y - origin[1]) / k);
    });
    const curve = new THREE.CatmullRomCurve3(local, false, 'centripetal');
    this.length = curve.getLength();
    const path = curve.getSpacedPoints(Math.ceil(this.length / 10));
    // constant gradient from portal to portal
    path.forEach((p, i) => (p.y = ((last - first) * i) / (path.length - 1)));
    const toMap = (p: THREE.Vector3, height: number) => [origin[0] + p.x * k, origin[1] - p.z * k, height];
    this.axis = path.map((p) => toMap(p, first + p.y + CROWN / 2));

    /** Height of the ground above station `i`. */
    const ground = (i: number) => {
      const at = (i / (path.length - 1)) * (route.ground.length - 1);
      const j = Math.min(Math.floor(at), route.ground.length - 2);
      return THREE.MathUtils.lerp(route.ground[j], route.ground[j + 1], at - j);
    };
    const covers = path.map((p, i) => ground(i) - (first + p.y + CROWN));
    this.cover = Math.round(Math.max(...covers));
    const deepest = covers.indexOf(Math.max(...covers));
    this.summit = toMap(path[deepest], ground(deepest));
    this.trace = new Feature(new LineString(path.map((p) => toMap(p, 0).slice(0, 2))));

    const model = new THREE.Group();
    const shell = (section: [number, number][], full: THREE.Material) => {
      const grey = new THREE.MeshStandardMaterial({color: 0x9aa0a6, roughness: 1, side: THREE.DoubleSide});
      const mesh = new THREE.Mesh(sweep(path, section), grey);
      model.add(mesh);
      this.shell_.push({mesh, grey, full});
      return mesh;
    };
    shell(TROUGH, solid(0xc9c3b4));
    // the arch of a selected tunnel is glass-like, to look inside
    shell(ARCH, solid(route.colour, {opacity: 0.4, depthWrite: false})).renderOrder = 3;

    // ghost: the whole tube plus its edges, so that the shape reads against any background
    for (const section of [TROUGH, ARCH]) {
      const mesh = new THREE.Mesh(sweep(path, section), this.ghostMaterial_);
      mesh.renderOrder = 1;
      this.ghost_.add(mesh);
    }
    const edge = new THREE.LineBasicMaterial({color: 0xc9ced3, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false});
    for (const corner of [[-HALF, 0], [HALF, 0], [0, CROWN]] as [number, number][]) {
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(path.map((_, i) => offsetPoint(path, i, corner))), edge);
      line.renderOrder = 1;
      this.ghost_.add(line);
    }

    // a stem about every 250 m
    const stems: THREE.Vector3[] = [];
    const step = Math.round(path.length / Math.round(this.length / 250));
    for (let i = step; i < path.length - step / 2; i += step) {
      stems.push(offsetPoint(path, i, [0, CROWN]), path[i].clone().setY(ground(i) - first));
    }
    this.stems_ = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(stems),
      new THREE.LineDashedMaterial({color: 0xffffff, dashSize: 9, gapSize: 6, transparent: true, depthTest: false, depthWrite: false}),
    );
    this.stems_.computeLineDistances();
    this.stems_.renderOrder = 4;

    const road = new THREE.Mesh(sweep(path, [[-HALF + 1, 0.2], [HALF - 1, 0.2]]), solid(0x33373d));
    const marking = new THREE.Mesh(sweep(path, [[-0.25, 0.3], [0.25, 0.3]]), solid(0xffe066, {emissive: 0x665500}));
    this.details_.add(road, marking);
    const lamp = new THREE.BoxGeometry(1.2, 0.4, 1.2);
    const light = throughGround(new MeshBasicNodeMaterial({color: 0xfff6d5}));
    for (let i = 2; i < path.length - 1; i += 4) {
      const mesh = new THREE.Mesh(lamp, light);
      mesh.position.copy(offsetPoint(path, i, [0, CROWN - 0.5]));
      this.details_.add(mesh);
    }
    // portal rings around both ends
    const frame = solid(route.colour, {emissive: new THREE.Color(route.colour).multiplyScalar(0.35)});
    const ring: [number, number][] = [[-HALF, 0], ...ARCH.slice().reverse(), [HALF, 0]];
    const outer = ring.map(([u, v]): [number, number] => [u * 1.3, v === 0 ? 0 : WALL + (v - WALL) * 1.3]);
    for (const end of [path.slice(0, 3), path.slice(-3)]) {
      for (const section of [outer, ring]) this.details_.add(new THREE.Mesh(sweep(end, section), frame));
    }

    // concrete walls where the tube enters the mountain
    const walls = new THREE.Group();
    const wall = new THREE.Shape([new THREE.Vector2(-HALF - 4, -1), new THREE.Vector2(HALF + 4, -1), new THREE.Vector2(HALF + 4, CROWN + 3), new THREE.Vector2(-HALF - 4, CROWN + 3)]);
    wall.holes.push(new THREE.Path(ring.map(([u, v]) => new THREE.Vector2(u, v))));
    const concrete = new THREE.MeshStandardMaterial({color: 0xbdb8ad, roughness: 0.95, side: THREE.DoubleSide});
    const facade = new THREE.ExtrudeGeometry(wall, {depth: 1.5, bevelEnabled: false});
    for (const [end, next] of [[path[0], path[1]], [path[path.length - 1], path[path.length - 2]]]) {
      const mesh = new THREE.Mesh(facade, concrete);
      mesh.position.copy(end);
      mesh.rotation.y = Math.atan2(next.x - end.x, next.z - end.z);
      walls.add(mesh);
    }

    // only the shell pushes the terrain away (at the portals, where it breaks through the surface)
    for (const group of [this.ghost_, this.details_, walls]) group.userData.excavate = false;
    this.details_.visible = false;
    model.add(this.ghost_, this.details_, walls, this.stems_);

    this.layer = new ModelLayer({
      model,
      position: [origin[0], origin[1], first],
      excavate: 'tunnel',
      excavationResolution: 1024,
      properties: {title: route.title},
    });
  }

  /** Stems and ground route, which say how deep the tube is. */
  setDepthCue(shown: boolean, colour: number): void {
    this.stems_.visible = shown;
    this.stems_.material.color.set(colour);
    const css = `#${colour.toString(16).padStart(6, '0')}`;
    this.trace.setStyle(new Style(shown ? {stroke: new Stroke({color: css, width: 2.5, lineDash: [9, 7]})} : {}));
  }

  setSelected(selected: boolean): void {
    for (const {mesh, grey, full} of this.shell_) mesh.material = selected ? full : grey;
    this.details_.visible = selected;
    this.ghost_.visible = !selected;
  }

  setHover(hover: boolean): void {
    this.ghostMaterial_.opacity = hover ? 0.75 : 0.5;
    this.ghostMaterial_.color.set(hover ? 0xcdd2d8 : 0x8d939a);
  }

  /** Distance in pixels from `pixel` to the axis of the tunnel on screen (the terrain does not hide it). */
  distanceToPixel(map: SpvMap, pixel: number[]): number {
    let best = Infinity;
    let previous: number[] | null = null;
    for (const position of this.axis) {
      const p = map.getView().getPixelForPosition(position);
      if (p && previous) {
        const dx = p[0] - previous[0];
        const dy = p[1] - previous[1];
        const t = THREE.MathUtils.clamp(((pixel[0] - previous[0]) * dx + (pixel[1] - previous[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        best = Math.min(best, Math.hypot(previous[0] + t * dx - pixel[0], previous[1] + t * dy - pixel[1]));
      }
      previous = p;
    }
    return best;
  }
}

// ---- example -----------------------------------------------------------------------------------------------------------

/** How close (px) a click has to be to the axis of a tunnel. */
const PICK_TOLERANCE = 12;

const CSS = `
.tunnel-depth{position:absolute;z-index:4;left:0;top:0;pointer-events:none;transform-origin:0 0;font:12px/1.3 system-ui,sans-serif}
.tunnel-depth span{position:absolute;left:0;bottom:8px;transform:translateX(-50%);white-space:nowrap;padding:4px 9px;border-radius:7px;background:rgba(16,30,48,.9);color:#fff}
.tunnel-depth[hidden]{display:none}
.tunnel-list button{display:block;width:100%;margin:4px 0;padding:6px 10px;border:1px solid #d3dce6;border-left:5px solid var(--colour);
  border-radius:7px;background:#fff;font:inherit;text-align:left;cursor:pointer}
.tunnel-list button small{display:block;color:#667}
.tunnel-list button[aria-pressed=true]{background:#16263a;color:#fff}
.tunnel-list button[aria-pressed=true] small{color:#aebdd0}
`;

const example: Example = {
  id: 'tunnel-xray',
  group: '3D models on the terrain',
  title: 'Tunnel through a mountain (x-ray)',
  description:
    'The A2 Belchen tunnel through the Jura on swissALTI3D: grey shapes are inside the mountain, the dashed line is on the ground above. Click a tube to see it in full; Esc deselects.',
  ownLayerSwitcher: true,
  create: (target) => {
    const tunnels = ROUTES.map((route) => new Tunnel(route));
    const traces = new VectorLayer({properties: {title: 'Route on the ground'}, source: new VectorSource({features: tunnels.map((t) => t.trace)})});
    const map = createMap(target, {
      center: [7.8256, 47.366],
      zoom: 14.7,
      headingDeg: 62,
      tiltDeg: 60,
      exaggeration: 1,
      haze: null,
      dtm: new DTMSwissALTI3D({fallback: awsTerrainTiles()}),
      layers: [
        new TileLayer({
          properties: {title: 'SWISSIMAGE orthophoto'},
          source: new XYZ({
            url: 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg',
            maxZoom: 19,
            attributions: ['© swisstopo SWISSIMAGE', 'Tunnel routes © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'],
            crossOrigin: 'anonymous',
          }),
        }),
        traces,
        ...tunnels.map((t) => t.layer),
      ],
    });

    const style = document.createElement('style');
    style.textContent = CSS;
    const list = document.createElement('div');
    list.className = 'tunnel-list';
    (document.getElementById('layers') ?? map.getOverlayContainerStopEvent()).append(style, list);

    const depth = document.createElement('div');
    depth.className = 'tunnel-depth';
    const depthText = document.createElement('span');
    depth.appendChild(depthText);
    target.appendChild(depth);

    let selected: Tunnel | null = null;
    /** The tunnel whose depth is shown: the selected one, else the middle tube. */
    let measured = tunnels[1];
    // the label sticks to the ground above the deepest point
    map.on('postrender', () => {
      const pixel = map.getView().getPixelForPosition(measured.summit);
      depth.hidden = !pixel;
      if (pixel) depth.style.transform = `translate(${pixel[0]}px, ${pixel[1]}px)`;
    });
    let hovered: Tunnel | null = null;

    const buttons = tunnels.map((tunnel) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.style.setProperty('--colour', `#${tunnel.route.colour.toString(16).padStart(6, '0')}`);
      const info = document.createElement('small');
      info.textContent = `${(tunnel.length / 1000).toFixed(2)} km · up to ${tunnel.cover} m below ground`;
      button.append(tunnel.route.title, info);
      button.addEventListener('click', () => {
        const next = selected === tunnel ? null : tunnel;
        select(next);
        // from the list the tunnel may be off screen: fly to its middle
        if (next) map.getView().flyTo({center: next.axis[Math.floor(next.axis.length / 2)].slice(0, 2), zoom: 15, duration: 1200});
      });
      list.appendChild(button);
      return button;
    });

    const select = (tunnel: Tunnel | null) => {
      selected = tunnel;
      measured = tunnel ?? tunnels[1];
      depthText.textContent = `${measured.cover} m of mountain above the tunnel`;
      tunnels.forEach((t, i) => {
        t.setSelected(t === tunnel);
        t.setDepthCue(t === measured, tunnel ? t.route.colour : 0xffffff);
        buttons[i].setAttribute('aria-pressed', String(t === tunnel));
      });
      map.render();
    };
    select(null);

    const pick = (pixel: number[]): Tunnel | null => {
      let best: Tunnel | null = null;
      let distance = PICK_TOLERANCE;
      for (const t of tunnels) {
        const d = t.distanceToPixel(map, pixel);
        if (d <= distance) [best, distance] = [t, d];
      }
      return best;
    };

    map.on('singleclick', (e: any) => select(pick(e.pixel)));
    map.on('pointermove', (e: any) => {
      const next = e.dragging ? null : pick(e.pixel);
      if (next === hovered) return;
      hovered?.setHover(false);
      next?.setHover(true);
      hovered = next;
      map.getViewport()!.style.cursor = next ? 'pointer' : '';
      map.render();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') select(null);
    });

    return map;
  },
};

export default example;
