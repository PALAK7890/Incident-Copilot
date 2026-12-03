import * as T from 'three';
import { severity, selectTowers, statuses } from '../lib/incidents';
import { islandCenters, platformRadius, towerHeight, towerSlot } from '../lib/layout';
import type { Incident, Selection, Severity, WorldModel } from '../lib/types';
import { colors, labelSprite, outlined, platform, release } from './assets';
import { orbit } from './orbit';

type Renderer = Pick<T.WebGLRenderer, 'domElement' | 'setPixelRatio' | 'setSize' | 'render' | 'dispose'>;
export type Hover = { title: string; count: number; x: number; y: number } | null;
type Options = {reducedMotion: boolean; createRenderer?: () => Renderer; onHover?: (hit: Hover) => void};

function newTower() {
  const body = outlined(new T.BoxGeometry(1, 1, 1), new T.MeshStandardMaterial({roughness: 0.6}), colors.open);
  const group = new T.Group();
  group.add(body);
  return {group, body, pulse: null as T.Mesh<T.RingGeometry, T.MeshBasicMaterial> | null,
    incident: null as Incident | null, level: 'open' as Severity};
}
function newIsland(label: string) {
  const group = new T.Group(), base = platform(), sprite = labelSprite(label);
  group.add(base, sprite);
  return {group, base, sprite, label, towers: new Map<string, ReturnType<typeof newTower>>()};
}

export function createWorld(container: HTMLElement, options: Options) {
  const renderer = options.createRenderer?.() ?? new T.WebGLRenderer({antialias: true, alpha: false});
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  container.append(canvas);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  scene.background = new T.Color('#071318');
  scene.fog = new T.FogExp2('#071318', 0.012);
  const grid = new T.GridHelper(240, 120, '#2f7f88', '#1b4a52');
  grid.position.y = -0.58;
  scene.add(grid, new T.AmbientLight('#e6f2f2', 1.8));
  const light = new T.DirectionalLight('#e6f2f2', 2);
  light.position.set(8, 20, 7);
  scene.add(light);
  const camera = new T.PerspectiveCamera(42, 1, 0.1, 350);
  const islands = new Map<string, ReturnType<typeof newIsland>>();
  const ray = new T.Raycaster();
  let targets: T.Object3D[] = [], filter = new Set(statuses);
  let model: WorldModel = {islands: [], detail: null, selection: null};
  let selected: Selection | null = null, callback: (selection: Selection) => void = () => {};
  let satellites: T.Group | null = null, signature = '';
  let frame = 0, previousTime = 0, disposed = false;
  const center = new T.Vector3();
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
    options.onHover?.(item && point ? {title: item.message, count: item.eventCount,
      x: point.x - rect.left, y: point.y - rect.top} : null);
  });

  function refreshSelection() {
    const tower = selected && islands.get(selected.projectId)?.towers.get(selected.id);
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
          const color = suspect.nomination === 'risk_file' ? '#ffce67' : '#ffffff';
          const size = 0.18 + (suspect.finalScore ?? suspect.score) * 0.4;
          const satellite = new T.Mesh(new T.SphereGeometry(size, 12, 8), new T.MeshBasicMaterial({color}));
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
      controls.focus(center);
      if (satellites) satellites.position.y = height;
    } else controls.focus(center.set(0, 0, 0));
  }

  function setFilter(values: Iterable<Severity>) {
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
      island.group.position.set(x, 0, z);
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
        tower.incident = incident; tower.level = severity(incident);
        const color = colors[tower.level], material = tower.body.material as T.MeshStandardMaterial;
        material.color.set(color); material.emissive.set(color); material.emissiveIntensity = 0.35;
        ((tower.body.children[0] as T.LineSegments).material as T.LineBasicMaterial).color.set(color);
        tower.body.scale.y = towerHeight(incident.eventCount); tower.body.position.y = tower.body.scale.y / 2;
        if (incident.status === 'open' && !options.reducedMotion) {
          if (!tower.pulse) {
            tower.pulse = new T.Mesh(new T.RingGeometry(0.76, 0.80, 32),
              new T.MeshBasicMaterial({color, transparent: true, depthWrite: false, side: T.DoubleSide}));
            tower.pulse.rotation.x = -Math.PI / 2; tower.pulse.position.y = 0.03;
            tower.group.add(tower.pulse);
          }
          tower.pulse.material.color.set(color);
        } else if (tower.pulse) { release(tower.pulse); tower.pulse = null; }
      }
    });
    controls.fit(extent);
    selected = model.selection;
    setFilter(filter);
  }
  function resize() {
    const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight);
    camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height, false);
  }
  function render(time: number) {
    if (disposed || document.hidden) return;
    const dt = previousTime ? Math.min((time - previousTime) / 1000, 0.1) : 0;
    previousTime = time;
    controls.tick(dt);
    if (!options.reducedMotion) {
      const pulse = (time % 1700) / 1700;
      for (const island of islands.values()) for (const tower of island.towers.values()) {
        if (!tower.group.visible) continue;
        if (tower.pulse) { tower.pulse.scale.setScalar(1 + pulse); tower.pulse.material.opacity = 1 - pulse; }
        if (tower.level === 'critical') (tower.body.material as T.MeshStandardMaterial).emissiveIntensity =
          0.55 + 0.3 * Math.sin(time / 340);
      }
      if (satellites) satellites.rotation.y += dt * 0.45;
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
      controls.dispose(); release(scene); islands.clear(); targets = [];
      renderer.dispose(); canvas.remove();
    }};
}
