import {expect, test} from 'vitest';
import {towerHeight, towerSlot, platformRadius, islandCenters} from '../src/lib/layout';
import {mergeIncidents, selectTowers} from '../src/lib/incidents';
import {priority} from '../src/lib/priority';
import {incident} from './fixtures';

test('U1 W7 volume boundaries determine priority and resolved incidents have none', () => {
  expect([19,20,199,200].map(eventCount => priority(incident('i',{eventCount}))))
    .toEqual(['easy','mid','mid','urgent']);
  expect(priority(incident('i',{status:'resolved',eventCount:5000}))).toBeNull();
});
test('U2 open and investigating incidents use the same thresholds', () => {
  for (const eventCount of [0,20,200,5000]) {
    expect(priority({status:'open',eventCount})).toEqual(priority({status:'investigating',eventCount}));
  }
});
test('W8 tower heights grow logarithmically', () => {
  [0,1,3,7].forEach((n,i) => expect(towerHeight(n)).toBeCloseTo([.8,1.35,1.9,2.45][i], 9));
});
test('W9 slots start in the center and spiral outward', () => {
  expect(towerSlot(0)).toEqual({x:0,z:0});
  expect(Math.abs(towerSlot(1).x + 2.286)).toBeLessThan(.01);
  expect(Math.abs(towerSlot(1).z - 2.094)).toBeLessThan(.01);
});
test('W10 platforms scale with capacity', () => {
  [1,7,60].forEach((n,i) => expect(Math.abs(platformRadius(n)-[6.5,6.63,13.95][i])).toBeLessThan(.01));
});
test('W11 all slots leave a platform margin', () => {
  for (const n of [1,7,30,60]) for (let k=0;k<n;k++) {
    const {x,z} = towerSlot(k); expect(Math.hypot(x,z)).toBeLessThanOrEqual(platformRadius(n)-1);
  }
});
test('W12 towers do not overlap', () => {
  const slots = Array.from({length:60},(_,i)=>towerSlot(i));
  slots.forEach((a,i)=>slots.slice(i+1).forEach(b=>expect(Math.hypot(a.x-b.x,a.z-b.z)).toBeGreaterThanOrEqual(1.2)));
});
const mixture = Array.from({length:100},(_,i)=>incident(String(i).padStart(3,'0'),{
  status: i % 5 === 0 ? 'open' : i % 5 === 1 ? 'investigating' : 'resolved', eventCount: i * 5,
  lastSeen: new Date(1700000000000 + (i % 23)*1000).toISOString(),
}));
const expected = rows => ['open','investigating','resolved'].flatMap(s=>rows.filter(i=>i.status===s)
  .sort((a,b)=>b.lastSeen.localeCompare(a.lastSeen)||a.id.localeCompare(b.id)));
test('W13 the busiest island is capped at 60 prioritized towers', () => {
  expect(selectTowers(mixture)).toEqual(expected(mixture).slice(0,60));
});
test('W14 smaller islands preserve priority and deterministic ties', () => {
  const rows = mixture.slice(0,12); expect(selectTowers(rows)).toEqual(expected(rows));
});
test('W15 one island is centered and three start at thirty degrees', () => {
  expect(islandCenters(1,6.5)).toEqual([{x:0,z:0}]);
  const [a] = islandCenters(3,6.5); expect(a.x).toBeCloseTo(12.990,2); expect(a.z).toBeCloseTo(7.5,2);
});
test('W16 six large islands have clearance', () => {
  const centers = islandCenters(6,14);
  centers.forEach((a,i)=>{const b=centers[(i+1)%6]; expect(Math.hypot(a.x-b.x,a.z-b.z)).toBeGreaterThanOrEqual(28);});
});
test('W17 merge preserves unchanged references and reports all id differences', () => {
  const prev=['a','b','c'].map(id=>incident(id));
  const next=[{...prev[0]}, incident('d'), {...prev[1],eventCount:9}];
  const result=mergeIncidents(prev,next);
  expect(result).toMatchObject({added:['d'],removed:['c'],changed:['b'],incidents:next});
  expect(result.incidents[0]).toBe(prev[0]); expect(result.incidents[2]).toBe(next[2]);
});
