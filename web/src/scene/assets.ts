import * as T from 'three';
import type {PriorityFilter} from '../lib/priority';
import {priorityColors, tokens} from '../styles/tokens';

export function release(root: T.Object3D) {
  root.traverse(child => {
    const mesh = child as T.Mesh;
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

export function outlined(geometry: T.BufferGeometry, material: T.Material, color: string) {
  const mesh = new T.Mesh(geometry, material);
  mesh.add(new T.LineSegments(new T.EdgesGeometry(geometry), new T.LineBasicMaterial({color})));
  return mesh;
}

export function platform() {
  const base = outlined(new T.CylinderGeometry(1, 1, 0.30, 6),
    new T.MeshLambertMaterial({color: tokens.oat, flatShading: true}), tokens.ink);
  base.position.y = -0.15;
  const foot = outlined(new T.CylinderGeometry(1.035, 1.035, 0.20, 6),
    new T.MeshLambertMaterial({color: tokens.oatDeep, flatShading: true}), tokens.ink);
  foot.position.y = -0.25;
  base.add(foot);
  base.castShadow = foot.castShadow = base.receiveShadow = foot.receiveShadow = true;
  return base;
}

export function roof(level: PriorityFilter) {
  const geometry = level === 'urgent' ? new T.ConeGeometry(.82, .92, 4) : level === 'easy'
    ? new T.SphereGeometry(.58, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2) : new T.BoxGeometry(1.14, .17, 1.14);
  const cap = outlined(geometry, new T.MeshLambertMaterial({color: priorityColors[level], flatShading: true}), tokens.ink);
  if (level === 'urgent') cap.rotation.y = Math.PI / 4;
  if (level === 'easy') cap.scale.y = .55;
  cap.castShadow = cap.receiveShadow = true;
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
