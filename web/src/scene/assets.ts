import * as T from 'three';
import {deck, frame} from './city';
import type {PriorityFilter} from '../lib/priority';
import {priorityColors, tokens} from '../styles/tokens';

export function release(root: T.Object3D) {
  root.traverse((child) => {
    const mesh = child as T.Mesh;
    if (child instanceof T.InstancedMesh) child.dispose();
    mesh.geometry?.dispose();
    if (!mesh.material) return;
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const texture = (material as T.SpriteMaterial).map;
      texture?.dispose();
      material.dispose();
    }
  });
  root.removeFromParent();
}

export function outlined<M extends T.Material>(geometry: T.BufferGeometry, material: M, color: string) {
  const mesh = new T.Mesh(geometry, material);
  mesh.add(new T.LineSegments(new T.EdgesGeometry(geometry), new T.LineBasicMaterial({color})));
  return mesh;
}

export function platform() {
  const base = new T.Group();
  const top = deck();
  base.add(top, frame());
  const low = new T.Mesh(
    new T.CylinderGeometry(0.98, 0.93, 0.23, 128),
    new T.MeshLambertMaterial({color: tokens.oatDeep}),
  );
  low.position.y = -0.68;
  base.add(low);
  for (const [radius, width] of [
    [0.942, 0.005],
    [1.06, 0.0014],
    [1.22, 0.0008],
  ]) {
    const ring = new T.Mesh(
      new T.RingGeometry(radius - width, radius, 192),
      new T.MeshBasicMaterial({
        color: tokens.rose,
        transparent: true,
        opacity: radius < 1 ? 0.76 : 0.26,
        depthWrite: false,
      }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = radius < 1 ? -0.805 : -0.42;
    base.add(ring);
  }
  return {base, top};
}

export function roof(level: PriorityFilter) {
  const geometry =
    level === 'urgent'
      ? new T.ConeGeometry(0.69, 0.67, 4)
      : level === 'easy'
        ? new T.SphereGeometry(0.44, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2)
        : new T.BoxGeometry(0.96, 0.12, 0.96);
  const color = priorityColors[level];
  const cap = outlined(
    geometry,
    new T.MeshLambertMaterial({
      color,
      flatShading: true,
      emissive: color,
      emissiveIntensity: level === 'resolved' ? 0 : 0.22,
    }),
    color,
  );
  if (level === 'urgent') cap.rotation.y = Math.PI / 4;
  if (level === 'easy') cap.scale.y = 0.52;
  if (level !== 'resolved') {
    const rim = new T.Mesh(new T.BoxGeometry(1.1, 0.072, 1.1), new T.MeshBasicMaterial({color}));
    rim.rotation.y = -cap.rotation.y;
    rim.position.y = level === 'urgent' ? -0.335 : level === 'mid' ? -0.06 : 0;
    cap.add(rim);
  }
  return cap;
}

export function labelSprite(text: string) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = '700 32px "Hanken Grotesk", sans-serif';
  const label = text.slice(0, 64);
  canvas.width = Math.ceil(ctx.measureText(label).width) + 36;
  canvas.height = 56;
  ctx.font = '700 32px "Hanken Grotesk", sans-serif';
  ctx.fillStyle = tokens.oat;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = tokens.ink;
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 18, 28);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const sprite = new T.Sprite(new T.SpriteMaterial({map, depthWrite: false}));
  sprite.scale.set(canvas.width / 65, canvas.height / 65, 1);
  return sprite;
}
