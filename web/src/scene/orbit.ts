import * as T from 'three';

type Point = {x: number; y: number};
export function orbit(canvas: HTMLElement, camera: T.PerspectiveCamera, reducedMotion: boolean,
  click: (x: number, y: number) => void, hover: (point: Point | null) => void) {
  const target = new T.Vector3(), destination = new T.Vector3();
  const pointers = new Map<number, Point>();
  let theta = 0.63, phi = 0.87, radius = 24, interacted = false, dragged = false;
  let start: Point = {x: 0, y: 0};
  const distance = () => {
    const [a, b] = [...pointers.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    interacted = true;
    if (!pointers.size) { start = {x: e.clientX, y: e.clientY}; dragged = false; }
    else dragged = true;
    pointers.set(e.pointerId, {x: e.clientX, y: e.clientY});
    canvas.setPointerCapture?.(e.pointerId);
    hover(null);
  }
  function move(e: PointerEvent) {
    const prev = pointers.get(e.pointerId);
    const point = {x: e.clientX, y: e.clientY};
    if (!prev) { if (!pointers.size) hover(point); return; }
    const oldDistance = distance();
    pointers.set(e.pointerId, point);
    dragged ||= Math.hypot(point.x - start.x, point.y - start.y) > 4;
    if (pointers.size === 2) {
      const nextDistance = distance();
      if (nextDistance && oldDistance) radius = T.MathUtils.clamp(radius * oldDistance / nextDistance, 8, 90);
    } else if (dragged) {
      theta -= (point.x - prev.x) * 0.008;
      phi = T.MathUtils.clamp(phi - (point.y - prev.y) * 0.007, 0.25, 1.45);
    }
  }
  function up(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    if (!dragged && e.type === 'pointerup') click(e.clientX, e.clientY);
  }
  function wheel(e: WheelEvent) {
    e.preventDefault(); interacted = true;
    radius = T.MathUtils.clamp(radius * Math.exp(T.MathUtils.clamp(e.deltaY * 0.001, -1, 1)), 8, 90);
  }
  const leave = () => hover(null);
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', leave);
  canvas.addEventListener('wheel', wheel, {passive: false});
  return {
    focus(point: T.Vector3) { destination.copy(point); },
    fit(extent: number) { if (!interacted) radius = T.MathUtils.clamp(extent * 2.8, 18, 90); },
    tick(dt: number) {
      if (!interacted && !reducedMotion) theta += dt * 0.035;
      target.lerp(destination, reducedMotion ? 1 : 1 - Math.exp(-6 * dt));
      camera.position.setFromSphericalCoords(radius, phi, theta).add(target);
      camera.lookAt(target);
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
