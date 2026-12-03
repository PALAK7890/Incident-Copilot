export const towerHeight = (count: number) => 0.8 + Math.log2(count + 1) * 0.55;

export function towerSlot(k: number) {
  const radius = k === 0 ? 0 : 1.7 + Math.sqrt(k) * 1.4;
  return { x: radius * Math.cos(k * 2.4), z: radius * Math.sin(k * 2.4) };
}

export const platformRadius = (n: number) => Math.max(6.5, 3.2 + Math.sqrt(Math.max(n - 1, 0)) * 1.4);

export function islandCenters(m: number, largest: number) {
  if (m === 1) return [{ x: 0, z: 0 }];
  const radius = Math.max(15, largest * 1.1 / Math.sin(Math.PI / m));
  return Array.from({length: m}, (_, i) => {
    const angle = i * 2 * Math.PI / m + Math.PI / 6;
    return { x: radius * Math.cos(angle), z: radius * Math.sin(angle) };
  });
}
