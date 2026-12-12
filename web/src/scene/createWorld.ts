import * as T from 'three';
import { selectTowers } from '../lib/incidents';
import { islandCenters, platformRadius, towerHeight, towerSlot } from '../lib/layout';
import type { Incident, Selection, WorldModel } from '../lib/types';
import { labelSprite, outlined, platform, release, roof } from './assets';
import {priorityFilter, priorities, type PriorityFilter} from '../lib/priority';
import {tokens, priorityColors} from '../styles/tokens';
import { orbit } from './orbit';

type Renderer = Pick<T.WebGLRenderer, 'domElement' | 'setPixelRatio' | 'setSize' | 'render' | 'dispose'> & Partial<Pick<T.WebGLRenderer, 'shadowMap'>>;
export type Hover = { title: string; count: number; priority: PriorityFilter; x: number; y: number } | null;
type Options = {reducedMotion: boolean; createRenderer?: () => Renderer; onHover?: (hit: Hover) => void};

function newTower() {
  const body = outlined(new T.BoxGeometry(1, 1, 1), new T.MeshLambertMaterial({flatShading: true}), tokens.ink);
  const group = new T.Group();
  body.castShadow = body.receiveShadow = true;
  group.add(body);
  return {group, body, pulse: null as T.Mesh<T.RingGeometry, T.MeshBasicMaterial> | null,
    incident: null as Incident | null, level: 'easy' as PriorityFilter, cap: null as ReturnType<typeof roof> | null};
}
function newIsland(label: string) {
  const group = new T.Group(), base = platform(), sprite = labelSprite(label);
  group.add(base, sprite);
  return {group, base, sprite, label, towers: new Map<string, ReturnType<typeof newTower>>()};
}

function webGLRenderer() {
  const canvas = document.createElement('canvas');
  // Three logs an error when it cannot create a context. Reuse the probe on success.
  const context = canvas.getContext('webgl2', { antialias: true, alpha: false });
  if (!context) throw new Error('WebGL 2 unavailable');
  return new T.WebGLRenderer({ canvas, context });
}

export function createWorld(container: HTMLElement, options: Options) {
  const renderer = options.createRenderer?.() ?? webGLRenderer();
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  container.append(canvas);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  scene.background = new T.Color(tokens.butter);
  scene.fog = new T.FogExp2(tokens.butter, .013);
  const ground = new T.Mesh(new T.PlaneGeometry(80, 80), new T.MeshBasicMaterial({color: tokens.oat}));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -.62;
  const grid = new T.GridHelper(80, 40, tokens.rose, tokens.rose);
  grid.position.y = -.615;
  grid.material.transparent = true;
  grid.material.opacity = .24;
  scene.add(ground, grid, new T.AmbientLight(new T.Color(1, 1, 1), 1.65));
  const light = new T.DirectionalLight(new T.Color(1, 1, 1), 1.4);
  light.position.set(-8, 20, 7);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.intensity = .55;
  light.shadow.radius = 2;
  light.shadow.bias = -.001;
  if (renderer.shadowMap) {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
  }
  scene.add(light);
  const camera = new T.PerspectiveCamera(42, 1, 0.1, 350);
  const islands = new Map<string, ReturnType<typeof newIsland>>();
  const ray = new T.Raycaster();
  let targets: T.Object3D[] = [], filter = new Set(priorities);
  let model: WorldModel = {islands: [], detail: null, selection: null};
  let selected: Selection | null = null, callback: (selection: Selection) => void = () => {};
  let satellites: T.Group | null = null, signature = '';
  let worldExtent = 0;
  let frame = 0, previousTime = 0, disposed = false;
  let landingStart: number | null = null;
  let landingIds: string[] = [];
  let landed = options.reducedMotion;
  const center = new T.Vector3();
  const selectedRing = new T.Mesh(new T.RingGeometry(.89, 1.02, 40),
    new T.MeshBasicMaterial({color: tokens.rose, side: T.DoubleSide}));
  selectedRing.rotation.x = -Math.PI / 2;
  selectedRing.visible = false;
  scene.add(selectedRing);
  function hit(x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    ray.setFromCamera(new T.Vector2((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2), camera);
    return ray.intersectObjects(targets, false)[0]?.object.userData.selection as Selection | undefined;
  }
  const controls = orbit(canvas, camera, options.reducedMotion, (x, y) => {
    const selection = hit(x, y);
    if (selection) callback(selection);
  }, point => {
    const s = point && hit(point.x, point.y);
    const item = s && islands.get(s.projectId)?.towers.get(s.id)?.incident;
    const rect = container.getBoundingClientRect();
    options.onHover?.(item && point ? {title: item.message, count: item.eventCount, priority: priorityFilter(item),
      x: point.x - rect.left, y: point.y - rect.top} : null);
  });

  function refreshSelection() {
    const tower = selected && islands.get(selected.projectId)?.towers.get(selected.id);
    for (const island of islands.values()) for (const item of island.towers.values()) {
      item.group.position.y = item === tower ? .3 : 0;
    }
    selectedRing.visible = !!tower?.group.visible;
    if (tower && selected) {
      const island = islands.get(selected.projectId)!;
      selectedRing.position.copy(tower.group.position).add(island.group.position);
      selectedRing.position.y = island.group.position.y + .025;
    }
    const suspects = model.detail && model.detail.id === selected?.id
      && model.selection?.projectId === selected?.projectId ? model.detail.suspects : [];
    const next = tower && tower.group.visible ? JSON.stringify([selected, suspects.map(s =>
      [s.commitSha, s.finalScore ?? s.score, s.nomination])]) : '';
    if (next !== signature) {
      if (satellites) release(satellites);
      satellites = null;
      signature = next;
      if (tower && next) {
        satellites = new T.Group();
        tower.group.add(satellites);
        for (const [i, suspect] of suspects.entries()) {
          const color = tokens.ink;
          const size = 0.18 + (suspect.finalScore ?? suspect.score) * 0.4;
          const satellite = new T.Mesh(new T.SphereGeometry(size, 12, 8), new T.MeshBasicMaterial({color}));
          if (suspect.nomination === 'risk_file') {
            const band = new T.Mesh(new T.TorusGeometry(size * 1.45, .035, 6, 24), new T.MeshBasicMaterial({color}));
            satellite.add(band);
          }
          const angle = i * Math.PI * 2 / suspects.length;
          satellite.position.set(1.75 * Math.cos(angle), 0.95, 1.75 * Math.sin(angle));
          const line = new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(), satellite.position]),
            new T.LineBasicMaterial({color, transparent: true, opacity: 0.65}));
          satellites.add(line, satellite);
        }
      }
    }
    if (tower && tower.group.visible) {
      tower.group.getWorldPosition(center);
      const height = towerHeight(tower.incident!.eventCount);
      center.y += height / 2;
      // Keep the selected building near the center without cropping its neighbors.
      center.x *= .48;
      center.z *= .48;
      controls.focus(center);
      if (satellites) satellites.position.y = height;
    } else controls.focus(center.set(0, 0, 0));
  }

  function setFilter(values: Iterable<PriorityFilter>) {
    filter = new Set(values);
    targets = [];
    for (const island of islands.values()) for (const tower of island.towers.values()) {
      tower.group.visible = filter.has(tower.level);
      if (tower.group.visible) targets.push(tower.body);
    }
    options.onHover?.(null);
    refreshSelection();
  }
  function select(value: Selection | string | null) {
    if (typeof value === 'string') {
      const island = [...islands].find(([, item]) => item.towers.has(value));
      selected = island ? {projectId: island[0], id: value} : null;
    } else selected = value;
    refreshSelection();
  }
  function drop(group: T.Group) {
    if (satellites && group.getObjectById(satellites.id)) { satellites = null; signature = ''; }
    release(group);
  }
  function update(next: WorldModel) {
    model = next;
    const ids = new Set(next.islands.map(i => i.id));
    for (const [id, island] of islands) if (!ids.has(id)) { drop(island.group); islands.delete(id); }
    const rows = next.islands.map(i => selectTowers(i.incidents));
    const radii = rows.map(list => platformRadius(list.length));
    const centers = islandCenters(rows.length, Math.max(0, ...radii));
    let extent = 0;
    if (!landed && !landingIds.length && next.islands.length) landingIds = next.islands.map(i => i.id);
    next.islands.forEach((data, index) => {
      let island = islands.get(data.id);
      if (!island) {
        island = newIsland(data.label);
        scene.add(island.group);
        islands.set(data.id, island);
      } else if (island.label !== data.label) {
        release(island.sprite);
        island.sprite = labelSprite(data.label); island.group.add(island.sprite); island.label = data.label;
      }
      const {x, z} = centers[index], radius = radii[index];
      extent = Math.max(extent, Math.hypot(x, z) + radius);
      island.group.position.set(x, island.group.position.y, z);
      island.base.scale.set(radius, 1, radius);
      island.sprite.position.set(0, 0.5, radius + 0.5);
      const visibleIds = new Set(rows[index].map(i => i.id));
      for (const [id, tower] of island.towers) if (!visibleIds.has(id)) { drop(tower.group); island.towers.delete(id); }
      for (const [k, incident] of rows[index].entries()) {
        let tower = island.towers.get(incident.id);
        if (!tower) {
          tower = newTower();
          tower.body.userData.selection = {projectId: data.id, id: incident.id};
          island.towers.set(incident.id, tower); island.group.add(tower.group);
        }
        const slot = towerSlot(k);
        tower.group.position.set(slot.x, 0, slot.z);
        if (incident === tower.incident) continue;
        const level = priorityFilter(incident);
        if (!tower.cap || level !== tower.level) {
          if (tower.cap) release(tower.cap);
          tower.cap = roof(level);
          tower.group.add(tower.cap);
          const edges = tower.body.children[0] as T.LineSegments<T.EdgesGeometry, T.LineBasicMaterial>;
          edges.material.dispose();
          edges.material = level === 'resolved' ? new T.LineDashedMaterial({color: tokens.oat, dashSize: .16, gapSize: .10})
            : new T.LineBasicMaterial({color: tokens.ink});
          if (level === 'resolved') edges.computeLineDistances();
        }
        tower.incident = incident;
        tower.level = level;
        const color = priorityColors[level];
        (tower.body.material as T.MeshLambertMaterial).color.set(color);
        const height = towerHeight(incident.eventCount);
        tower.body.scale.y = height;
        tower.body.position.y = height / 2;
        tower.cap.position.y = height + (level === 'urgent' ? .46 : level === 'easy' ? 0 : .085);
        if (level === 'urgent' && !options.reducedMotion) {
          if (!tower.pulse) {
            tower.pulse = new T.Mesh(new T.RingGeometry(0.76, 0.80, 32),
              new T.MeshBasicMaterial({color, transparent: true, opacity: .4, depthWrite: false, side: T.DoubleSide}));
            tower.pulse.name = 'Urgent pulse';
            tower.pulse.rotation.x = -Math.PI / 2; tower.pulse.position.y = 0.03;
            tower.group.add(tower.pulse);
          }
          tower.pulse.material.color.set(color);
        } else if (tower.pulse) { release(tower.pulse); tower.pulse = null; }
      }
    });
    const reach = Math.max(10, extent + 5);
    Object.assign(light.shadow.camera, {left: -reach, right: reach, top: reach, bottom: -reach, far: reach * 2 + 50});
    light.shadow.camera.updateProjectionMatrix();
    worldExtent = extent;
    controls.fit(extent);
    selected = model.selection;
    setFilter(filter);
  }
  function resize() {
    const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight);
    camera.aspect = width / height; camera.updateProjectionMatrix(); controls.fit(worldExtent); renderer.setSize(width, height, false);
  }
  function render(time: number) {
    if (disposed || document.hidden) return;
    const dt = previousTime ? Math.min((time - previousTime) / 1000, 0.1) : 0;
    previousTime = time;
    controls.tick(dt);
    if (!landed && landingIds.length) {
      landingStart ??= time;
      const elapsed = time - landingStart;
      landingIds.forEach((id, index) => {
        const island = islands.get(id);
        if (!island) return;
        const delay = 280 * index / Math.max(1, landingIds.length - 1);
        island.group.position.y = 1.2 * (1 - T.MathUtils.clamp((elapsed - delay) / (600 - delay), 0, 1)) ** 2;
      });
      if (selected) selectedRing.position.y = (islands.get(selected.projectId)?.group.position.y ?? 0) + .025;
      landed = elapsed >= 600;
    }
    if (!options.reducedMotion) {
      const pulse = (time % 1700) / 1700;
      for (const island of islands.values()) for (const tower of island.towers.values()) {
        if (tower.group.visible && tower.pulse) tower.pulse.scale.setScalar(1 + pulse);
      }
      if (satellites) satellites.rotation.y += dt * .45;
    }
    renderer.render(scene, camera); frame = requestAnimationFrame(render);
  }
  function visibility() {
    cancelAnimationFrame(frame); previousTime = 0;
    if (!document.hidden && !disposed) frame = requestAnimationFrame(render);
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  observer?.observe(container);
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', visibility);
  resize(); visibility();
  return {update, select, setFilter, resize, onSelect(cb: typeof callback) { callback = cb; },
    dispose() {
      if (disposed) return;
      disposed = true; cancelAnimationFrame(frame); observer?.disconnect();
      document.removeEventListener('visibilitychange', visibility); window.removeEventListener('resize', resize);
      controls.dispose(); light.shadow.dispose(); release(scene); islands.clear(); targets = [];
      renderer.dispose(); canvas.remove();
    }};
}
