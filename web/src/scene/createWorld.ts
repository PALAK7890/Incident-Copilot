import * as T from 'three';
import {selectTowers} from '../lib/incidents';
import {islandCenters, platformRadius, towerHeight, towerSlot} from '../lib/layout';
import type {Incident, Selection, WorldModel} from '../lib/types';
import {labelSprite, outlined, platform, release, roof} from './assets';
import {priorityFilter, priorities, type PriorityFilter} from '../lib/priority';
import {tokens, lightTokens, priorityColors} from '../styles/tokens';
import {orbit} from './orbit';
import {field, particles, facade, lightPool, district, beacon} from './city';

type Renderer = Pick<T.WebGLRenderer, 'domElement' | 'setPixelRatio' | 'setSize' | 'render' | 'dispose'> &
  Partial<Pick<T.WebGLRenderer, 'shadowMap'>>;
type Hover = {title: string; count: number; priority: PriorityFilter; x: number; y: number} | null;
type Options = {
  reducedMotion: boolean;
  createRenderer?: () => Renderer;
  onHover?: (hit: Hover) => void;
  onFrame?: () => void;
};

function newTower() {
  const body = outlined(new T.BoxGeometry(1, 1, 1), facade(), tokens.ink);
  const group = new T.Group();
  const pool = lightPool(),
    glow = beacon();
  group.add(body, pool, glow);
  return {
    group,
    body,
    pool,
    glow,
    pulse: null as T.Mesh<T.RingGeometry, T.MeshBasicMaterial> | null,
    incident: null as Incident | null,
    level: 'easy' as PriorityFilter,
    cap: null as ReturnType<typeof roof> | null,
  };
}
function newIsland(label: string) {
  const group = new T.Group(),
    {base, top} = platform(),
    sprite = labelSprite(label);
  group.add(base, sprite);
  return {
    group,
    base,
    top,
    blocks: null as T.InstancedMesh | null,
    capacity: -1,
    sprite,
    label,
    links: new T.Group(),
    linkKey: '',
    traffic: [] as {curve:T.QuadraticBezierCurve3; point:T.Mesh}[],
    towers: new Map<string, ReturnType<typeof newTower>>(),
  };
}

function webGLRenderer() {
  const canvas = document.createElement('canvas');
  // Three logs an error when it cannot create a context. Reuse the probe on success.
  const context = canvas.getContext('webgl2', {antialias: true, alpha: false});
  if (!context) throw new Error('WebGL 2 unavailable');
  return new T.WebGLRenderer({canvas, context});
}

export function createWorld(container: HTMLElement, options: Options) {
  const renderer = options.createRenderer?.() ?? webGLRenderer();
  const canvas = renderer.domElement;
  canvas.setAttribute('aria-hidden', 'true');
  container.append(canvas);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new T.Scene();
  const sky = new T.Color(tokens.butter);
  scene.background = sky;
  const ground = field(),
    dust = particles();
  let dirty = true;
  function setTheme(light: boolean) {
    sky.set((light ? lightTokens : tokens).butter);
    ground.material.uniforms.sky.value.copy(sky);
    dust.visible = !light;
    dirty = true;
  }
  scene.add(ground, dust, new T.AmbientLight(new T.Color(1, 1, 1), 1.22));
  const light = new T.DirectionalLight(new T.Color(1, 1, 1), 1.75);
  light.position.set(-8, 20, 7);
  scene.add(light);
  const camera = new T.PerspectiveCamera(32, 1, 0.1, 1500);
  const islands = new Map<string, ReturnType<typeof newIsland>>();
  const ray = new T.Raycaster();
  let targets: T.Object3D[] = [],
    filter = new Set(priorities);
  let model: WorldModel = {islands: [], detail: null, selection: null};
  let selected: Selection | null = null,
    callback: (selection: Selection) => void = () => {};
  let satellites: T.Group | null = null,
    signature = '';
  let worldExtent = 0;
  let frame = 0,
    previousTime = 0,
    disposed = false;
  let landingStart: number | null = null;
  let landingIds: string[] = [];
  let landed = options.reducedMotion;
  const center = new T.Vector3();
  const anchor = new T.Vector3();
  let width = 1,
    height = 1;
  function project(projectId: string, id: string) {
    const tower = islands.get(projectId)?.towers.get(id);
    if (!tower?.group.visible || !tower.cap) return;
    tower.glow.getWorldPosition(anchor);
    anchor.project(camera);
    if (anchor.z < -1 || anchor.z > 1) return;
    return {x: ((anchor.x + 1) * width) / 2, y: ((1 - anchor.y) * height) / 2};
  }
  const selectedRing = new T.Mesh(
    new T.RingGeometry(0.89, 1.02, 40),
    new T.MeshBasicMaterial({color: tokens.rose, side: T.DoubleSide}),
  );
  selectedRing.rotation.x = -Math.PI / 2;
  selectedRing.visible = false;
  scene.add(selectedRing);
  function hit(x: number, y: number) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    ray.setFromCamera(
      new T.Vector2(((x - rect.left) / rect.width) * 2 - 1, 1 - ((y - rect.top) / rect.height) * 2),
      camera,
    );
    const object = ray.intersectObjects(targets, false)[0]?.object;
    return object?.userData.selection ?? object?.userData.capSelection;
  }
  const controls = orbit(
    canvas,
    camera,
    options.reducedMotion,
    (x, y) => {
      const selection = hit(x, y);
      if (selection) callback(selection);
    },
    (point) => {
      const s = point && hit(point.x, point.y);
      const item = s && islands.get(s.projectId)?.towers.get(s.id)?.incident;
      const rect = container.getBoundingClientRect();
      canvas.style.cursor = item ? 'pointer' : '';
      options.onHover?.(
        item && point
          ? {
              title: item.message,
              count: item.eventCount,
              priority: priorityFilter(item),
              x: point.x - rect.left,
              y: point.y - rect.top,
            }
          : null,
      );
    },
  );

  function refreshSelection() {
    const tower = selected && islands.get(selected.projectId)?.towers.get(selected.id);
    for (const island of islands.values())
      for (const item of island.towers.values()) {
        item.group.position.y = item === tower ? 0.3 : 0;
      }
    selectedRing.visible = !!tower?.group.visible;
    if (tower && selected) {
      const island = islands.get(selected.projectId)!;
      selectedRing.position.copy(tower.group.position).add(island.group.position);
      selectedRing.position.y = island.group.position.y + 0.025;
    }
    const suspects =
      model.detail && model.detail.id === selected?.id && model.selection?.projectId === selected?.projectId
        ? model.detail.suspects
        : [];
    const next =
      tower && tower.group.visible
        ? JSON.stringify([selected, suspects.map((s) => [s.commitSha, s.finalScore ?? s.score, s.nomination])])
        : '';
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
            const band = new T.Mesh(
              new T.TorusGeometry(size * 1.45, 0.035, 6, 24),
              new T.MeshBasicMaterial({color}),
            );
            satellite.add(band);
          }
          const angle = (i * Math.PI * 2) / suspects.length;
          satellite.position.set(1.75 * Math.cos(angle), 0.95, 1.75 * Math.sin(angle));
          const line = new T.Line(
            new T.BufferGeometry().setFromPoints([new T.Vector3(), satellite.position]),
            new T.LineBasicMaterial({color, transparent: true, opacity: 0.65}),
          );
          satellites.add(line, satellite);
        }
      }
    }
    if (tower && tower.group.visible) {
      tower.group.getWorldPosition(center);
      const height = towerHeight(tower.incident!.eventCount);
      center.y = Math.min(1, height * 0.13);
      // Keep the selected building near the center without cropping its neighbors.
      center.x *= 0.48;
      center.z *= 0.48;
      controls.focus(center);
      if (satellites) satellites.position.y = height;
    } else controls.focus(center.set(0, 0, 0));
  }

  function connectServices(island:ReturnType<typeof newIsland>) {
    const towers=[...island.towers.values()].filter(t=>t.incident?.service && t.group.visible);
    const key=JSON.stringify(towers.map(t=>[t.incident?.id,t.incident?.dependencies,t.group.position.x,t.group.position.z,t.glow.position.y]));
    if(key===island.linkKey)return;
    island.linkKey=key;
    release(island.links);
    island.links=new T.Group();
    island.traffic=[];
    island.group.add(island.links);
    for(const from of towers){
      for(const dependency of from.incident?.dependencies??[]){
        const to=towers.find(t=>t!==from && t.incident?.service===dependency && t.incident.environment===from.incident?.environment);
        if(!to || island.traffic.length>=120)continue;
        const a=from.group.position.clone().setY(from.glow.position.y);
        const b=to.group.position.clone().setY(to.glow.position.y);
        const midpoint=a.clone().lerp(b,.5).setY(Math.max(a.y,b.y)+1.5+a.distanceTo(b)*.28);
        const curve=new T.QuadraticBezierCurve3(a,midpoint,b);
        const line=new T.Line(new T.BufferGeometry().setFromPoints(curve.getPoints(36)),
          new T.LineBasicMaterial({color:tokens.rose,transparent:true,opacity:.72}));
        const point=new T.Mesh(new T.SphereGeometry(.078,8,6),new T.MeshBasicMaterial({color:tokens.ink}));
        point.position.copy(curve.getPoint(.65));
        island.links.add(line,point);
        island.traffic.push({curve,point});
      }
    }
  }

  function setFilter(values: Iterable<PriorityFilter>) {
    dirty = true;
    filter = new Set(values);
    targets = [];
    for (const island of islands.values())
      for (const tower of island.towers.values()) {
        tower.group.visible = filter.has(tower.level);
        if (tower.group.visible && tower.cap) targets.push(tower.body, tower.cap);
      }
    for(const island of islands.values())connectServices(island);
    canvas.style.cursor = '';
    options.onHover?.(null);
    refreshSelection();
  }
  function select(value: Selection | string | null) {
    dirty = true;
    if (typeof value === 'string') {
      const island = [...islands].find(([, item]) => item.towers.has(value));
      selected = island ? {projectId: island[0], id: value} : null;
    } else selected = value;
    refreshSelection();
  }
  function drop(group: T.Group) {
    if (satellites && group.getObjectById(satellites.id)) {
      satellites = null;
      signature = '';
    }
    release(group);
  }
  function update(next: WorldModel) {
    model = next;
    const ids = new Set(next.islands.map((i) => i.id));
    for (const [id, island] of islands)
      if (!ids.has(id)) {
        drop(island.group);
        islands.delete(id);
      }
    const rows = next.islands.map((i) => selectTowers(i.incidents));
    const radii = rows.map((list) => platformRadius(list.length));
    const centers = islandCenters(rows.length, Math.max(0, ...radii));
    let extent = 0;
    if (!landed && !landingIds.length && next.islands.length) landingIds = next.islands.map((i) => i.id);
    next.islands.forEach((data, index) => {
      let island = islands.get(data.id);
      if (!island) {
        island = newIsland(data.label);
        scene.add(island.group);
        islands.set(data.id, island);
      } else if (island.label !== data.label) {
        release(island.sprite);
        island.sprite = labelSprite(data.label);
        island.group.add(island.sprite);
        island.label = data.label;
      }
      const {x, z} = centers[index],
        radius = radii[index];
      extent = Math.max(extent, Math.hypot(x, z) + radius);
      island.group.position.set(x, island.group.position.y, z);
      island.base.scale.set(radius, 1, radius);
      island.sprite.visible = rows.length > 1;
      island.sprite.position.set(0, 0.6, radius + 0.65);
      island.top.material.uniforms.radius.value = radius;
      if (island.capacity !== rows[index].length) {
        if (island.blocks) release(island.blocks);
        island.capacity = rows[index].length;
        island.blocks = district(radius, island.capacity);
        island.group.add(island.blocks);
      }
      const visibleIds = new Set(rows[index].map((i) => i.id));
      for (const [id, tower] of island.towers)
        if (!visibleIds.has(id)) {
          drop(tower.group);
          island.towers.delete(id);
        }
      for (const [k, incident] of rows[index].entries()) {
        let tower = island.towers.get(incident.id);
        if (!tower) {
          tower = newTower();
          tower.body.userData.selection = {projectId: data.id, id: incident.id};
          island.towers.set(incident.id, tower);
          island.group.add(tower.group);
        }
        const slot = towerSlot(k);
        tower.group.position.set(slot.x, 0, slot.z);
        if (incident === tower.incident) continue;
        const level = priorityFilter(incident);
        if (!tower.cap || level !== tower.level) {
          if (tower.cap) release(tower.cap);
          tower.cap = roof(level);
          tower.cap.userData.capSelection = tower.body.userData.selection;
          tower.group.add(tower.cap);
          const edges = tower.body.children[0] as T.LineSegments<T.EdgesGeometry, T.LineBasicMaterial>;
          edges.material.dispose();
          edges.material =
            level === 'resolved'
              ? new T.LineDashedMaterial({color: tokens.muted, dashSize: 0.16, gapSize: 0.1})
              : new T.LineBasicMaterial({color: priorityColors[level]});
          if (level === 'resolved') edges.computeLineDistances();
        }
        tower.incident = incident;
        tower.level = level;
        const color = priorityColors[level];
        const height = towerHeight(incident.eventCount);
        const material = tower.body.material;
        material.color.set(color);
        material.uniforms.floors.value = Math.round(height * 5);
        material.uniforms.strength.value = level === 'resolved' ? 0.29 : 1;
        tower.pool.material.uniforms.tint.value.set(color).multiplyScalar(level === 'resolved' ? 0.14 : 1);
        tower.glow.material.uniforms.tint.value.set(color);
        tower.glow.visible = level !== 'resolved';
        tower.glow.scale.setScalar(level === 'urgent' ? 1.3 : 0.7);
        tower.glow.position.y = height + (level === 'urgent' ? 0.68 : level === 'easy' ? 0.26 : 0.16);
        tower.body.scale.y = height;
        tower.body.position.y = height / 2;
        tower.cap.position.y = height + (level === 'urgent' ? 0.335 : level === 'easy' ? 0 : 0.06);
        if (level === 'urgent' && !options.reducedMotion) {
          if (!tower.pulse) {
            tower.pulse = new T.Mesh(
              new T.RingGeometry(0.76, 0.84, 48),
              new T.MeshBasicMaterial({
                color,
                transparent: true,
                opacity: 0.4,
                depthWrite: false,
                side: T.DoubleSide,
              }),
            );
            tower.pulse.name = 'Urgent pulse';
            tower.pulse.rotation.x = -Math.PI / 2;
            tower.pulse.position.y = 0.03;
            tower.group.add(tower.pulse);
          }
          tower.pulse.material.color.set(color);
        } else if (tower.pulse) {
          release(tower.pulse);
          tower.pulse = null;
        }
      }
    });
    ground.material.uniforms.extent.value = extent;
    // Curves above connected roofs need additional headroom in the default orbit.
    const linked = rows.some(list => list.some(row => row.dependencies?.length));
    worldExtent = linked ? extent * 1.18 : extent;
    controls.fit(worldExtent);
    selected = model.selection;
    setFilter(filter);
  }
  function resize() {
    dirty = true;
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    controls.fit(worldExtent);
    renderer.setSize(width, height, false);
  }
  function render(time: number) {
    if (disposed || document.hidden) return;
    if (container.closest('[hidden]')) {
      previousTime = 0;
      frame = requestAnimationFrame(render);
      return;
    }
    const dt = previousTime ? Math.min((time - previousTime) / 1000, 0.1) : 0;
    // A static scene needs frames only after an interaction or a data change.
    const moving = controls.tick(dt);
    if (!dirty && !moving && landed && (options.reducedMotion || time - previousTime < 32)) {
      frame = requestAnimationFrame(render);
      return;
    }
    dirty = false;
    previousTime = time;
    if (!landed && landingIds.length) {
      landingStart ??= time;
      const elapsed = time - landingStart;
      landingIds.forEach((id, index) => {
        const island = islands.get(id);
        if (!island) return;
        const delay = (280 * index) / Math.max(1, landingIds.length - 1);
        island.group.position.y = 1.2 * (1 - T.MathUtils.clamp((elapsed - delay) / (600 - delay), 0, 1)) ** 2;
      });
      if (selected) selectedRing.position.y = (islands.get(selected.projectId)?.group.position.y ?? 0) + 0.025;
      landed = elapsed >= 600;
    }
    for (const island of islands.values()) {
      if (!options.reducedMotion) island.top.material.uniforms.clock.value = time / 1000;
      for (const tower of island.towers.values()) {
        if (tower.glow.visible) tower.glow.quaternion.copy(camera.quaternion);
      }
    }
    if (!options.reducedMotion) {
      const pulse = (time % 1700) / 1700;
      for (const island of islands.values())
        for (const tower of island.towers.values()) {
          if (tower.group.visible && tower.pulse) {
            tower.pulse.scale.setScalar(1 + pulse);
            tower.pulse.material.opacity = 0.9 * (1 - pulse);
          }
        }
      if (satellites) satellites.rotation.y += dt * 0.45;
    }
    if(!options.reducedMotion)for(const island of islands.values())
      for(const {curve,point} of island.traffic)curve.getPoint((time%2800)/2800,point.position);
    renderer.render(scene, camera);
    options.onFrame?.();
    frame = requestAnimationFrame(render);
  }
  function visibility() {
    cancelAnimationFrame(frame);
    previousTime = 0;
    dirty = true;
    if (!document.hidden && !disposed) frame = requestAnimationFrame(render);
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(resize);
  observer?.observe(container);
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', visibility);
  resize();
  visibility();
  return {
    update,
    select,
    setFilter,
    resize,
    setTheme,
    project,
    command: controls.command,
    onSelect(cb: typeof callback) {
      callback = cb;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frame);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('resize', resize);
      controls.dispose();
      light.shadow.dispose();
      release(scene);
      islands.clear();
      targets = [];
      renderer.dispose();
      canvas.remove();
    },
  };
}
