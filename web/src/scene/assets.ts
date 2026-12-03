import * as T from 'three';
import type { Severity } from '../lib/types';

export const colors: Record<Severity, string> = {
  critical: '#ff5e5b', open: '#ff9f43', investigating: '#3fd0d4', resolved: '#5fcf9a',
};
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
  const mesh = outlined(new T.CylinderGeometry(1, 1, 0.55, 6), new T.MeshStandardMaterial({
    color: '#0d2a31', roughness: 0.85,
  }), '#2f7f88');
  mesh.position.y = -0.275;
  return mesh;
}

export function labelSprite(text: string) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  ctx.font = '600 32px system-ui';
  const label = text.slice(0, 64);
  canvas.width = Math.ceil(ctx.measureText(label).width) + 36;
  canvas.height = 56;
  ctx.font = '600 32px system-ui';
  ctx.fillStyle = '#0d2a31';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#e6f2f2';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 18, 28);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const sprite = new T.Sprite(new T.SpriteMaterial({map, depthWrite: false}));
  sprite.scale.set(canvas.width / 65, canvas.height / 65, 1);
  return sprite;
}
