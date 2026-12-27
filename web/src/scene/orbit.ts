import * as T from 'three';

type Point = {x: number; y: number};
export type CameraCommand = 'closer' | 'farther' | 'home' | 'overhead' | 'left' | 'right' | 'up' | 'down';
const initial = {theta: 0.92, phi: 1.035};
export function orbit(
  canvas: HTMLElement,
  camera: T.PerspectiveCamera,
  reducedMotion: boolean,
  click: (x: number, y: number) => void,
  hover: (point: Point | null) => void,
) {
  const target = new T.Vector3(),
    destination = new T.Vector3();
  const pointers = new Map<number, Point>();
  let theta = initial.theta,
    phi = initial.phi,
    zoom = 1,
    fitted = 24,
    dragged = false;
  let goalTheta = theta,
    goalPhi = phi,
    goalZoom = zoom;
  let start: Point = {x: 0, y: 0};
  const distance = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  function dolly(factor: number) {
    goalZoom = T.MathUtils.clamp(goalZoom * factor, Math.max(0.12, 6 / fitted), 2.3);
    hover(null);
  }
  function command(action: CameraCommand) {
    hover(null);
    switch (action) {
      case 'home':
        goalTheta = initial.theta + Math.round((theta - initial.theta) / (2 * Math.PI)) * 2 * Math.PI;
        goalPhi = initial.phi;
        goalZoom = 1;
        break;
      case 'overhead':
        goalPhi = 0.02;
        goalTheta = Math.round(theta / (2 * Math.PI)) * 2 * Math.PI;
        goalZoom = 1;
        break;
      case 'closer':
        dolly(0.8);
        break;
      case 'farther':
        dolly(1.25);
        break;
      case 'left':
        goalTheta -= Math.PI / 6;
        break;
      case 'right':
        goalTheta += Math.PI / 6;
        break;
      case 'up':
        goalPhi = Math.max(0.02, goalPhi - 0.15);
        break;
      case 'down':
        goalPhi = Math.min(1.43, goalPhi + 0.15);
        break;
    }
  }
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    if (!pointers.size) {
      start = {x: e.clientX, y: e.clientY};
      dragged = false;
    } else dragged = true;
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    canvas.setPointerCapture?.(e.pointerId);
    hover(null);
  }
  function move(e: PointerEvent) {
    const prev = pointers.get(e.pointerId);
    const point = {x: e.clientX, y: e.clientY};
    if (!prev) {
      if (!pointers.size) hover(point);
      return;
    }
    const old = distance();
    pointers.set(e.pointerId, point);
    dragged ||= Math.hypot(point.x - start.x, point.y - start.y) > 4;
    if (pointers.size === 2) {
      const next = distance();
      if (old && next) dolly(old / next);
    } else if (dragged) {
      goalTheta -= (point.x - prev.x) * 0.008;
      goalPhi = T.MathUtils.clamp(goalPhi - (point.y - prev.y) * 0.007, 0.02, 1.43);
    }
  }
  function up(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    if (!dragged && e.type === 'pointerup') click(e.clientX, e.clientY);
  }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    dolly(Math.exp(T.MathUtils.clamp(e.deltaY * (e.deltaMode === 1 ? 0.032 : 0.0012), -0.6, 0.6)));
  }
  const leave = () => hover(null);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('wheel', wheel, {passive: false});
  return {
    command,
    focus(point: T.Vector3) {
      destination.copy(point);
    },
    fit(extent: number) {
      const distance = extent / Math.tan(T.MathUtils.degToRad(camera.fov / 2));
      fitted = Math.max(12, distance * Math.max(1.015, 1.28 / camera.aspect));
    },
    tick(dt: number) {
      const moving =
        Math.abs(goalZoom - zoom) + Math.abs(goalPhi - phi) + Math.abs(goalTheta - theta) > 1e-5 ||
        target.distanceToSquared(destination) > 1e-8;
      const ease = reducedMotion || !dt ? 1 : 1 - Math.exp(-13 * dt);
      target.lerp(destination, ease);
      zoom += (goalZoom - zoom) * ease;
      phi += (goalPhi - phi) * ease;
      theta += (goalTheta - theta) * ease;
      const distance = fitted * zoom * (1 + 0.34 * Math.max(0, 1 - phi));
      camera.position.setFromSphericalCoords(distance, phi, theta).add(target);
      camera.lookAt(target);
      camera.updateMatrixWorld();
      return moving;
    },
    dispose() {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      canvas.removeEventListener('pointerleave', leave);
      canvas.removeEventListener('wheel', wheel);
      pointers.clear();
    },
  };
}
