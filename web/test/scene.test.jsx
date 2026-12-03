import React from 'react';
import {act,render} from '@testing-library/react';
import {test,vi,expect} from 'vitest';
import {WorldView} from '../src/components/WorldView';
import {statuses} from '../src/lib/incidents';
import {incident,detail,suspect} from './fixtures';

function harness(reduced){
  vi.stubGlobal('matchMedia',vi.fn(()=>({matches:reduced,addEventListener:vi.fn(),removeEventListener:vi.fn()})));
  vi.spyOn(document,'hidden','get').mockReturnValue(false);
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({
    measureText:t=>({width:t.length*20}),fillText:vi.fn(),fillRect:vi.fn(),
  });
  let step;
  vi.stubGlobal('requestAnimationFrame',vi.fn(fn=>{step=fn;return 21;}));
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  const renderer={domElement:document.createElement('canvas'),setPixelRatio:vi.fn(),setSize:vi.fn(),
    render:vi.fn(),dispose:vi.fn()};
  const factory=()=>renderer, active=new Set(statuses), onSelect=vi.fn(), onUnavailable=vi.fn();
  const row=incident('a',{eventCount:250});
  const model={islands:[{id:'p',label:'Payments',incidents:[row]}],selection:{projectId:'p',id:'a'},
    detail:detail(row,{suspects:[suspect()]})};
  const element=m=><WorldView model={m} active={active} onSelect={onSelect} onUnavailable={onUnavailable} createRenderer={factory}/>;
  const view=render(element(model));
  function tick(time){act(()=>step(time));return renderer.render.mock.lastCall;}
  return {renderer,view,model,tick,update:m=>view.rerender(element(m))};
}

test('W37 repeated polls reuse meshes and unmount releases all scene resources and the frame',()=>{
  const {renderer,view,model,tick,update}=harness(false);
  const [scene]=tick(5);
  const objects=()=>{const items=[];scene.traverse(obj=>items.push(obj));return items;};
  const first=objects(), resources=new Set();
  for(const obj of first){
    if(obj.geometry)resources.add(obj.geometry);
    for(const mat of [].concat(obj.material??[])){resources.add(mat);if(mat.map)resources.add(mat.map);}
  }
  const spies=[...resources].map(r=>vi.spyOn(r,'dispose'));
  update({...model,islands:[{...model.islands[0],incidents:[{...model.islands[0].incidents[0]}]}]});
  tick(35); expect(objects().map(o=>o.uuid)).toEqual(first.map(o=>o.uuid));
  expect(spies.every(s=>s.mock.calls.length===0)).toBe(true);
  const canvas=renderer.domElement; view.unmount();
  expect(spies.every(s=>s.mock.calls.length>=1)).toBe(true);
  expect(renderer.dispose).toHaveBeenCalledOnce(); expect(cancelAnimationFrame).toHaveBeenCalledWith(21);
  expect(canvas.isConnected).toBe(false);
});

test('W38 reduced motion suppresses camera rotation, open rings and emissive pulses',()=>{
  for(const reduced of [true,false]){
    const {view,tick}=harness(reduced);
    const [scene,cam]=tick(10), position=cam.position.clone(), rings=[];
    let body;
    scene.traverse(o=>{if(o.geometry?.type==='RingGeometry')rings.push(o);if(o.userData.selection)body=o;});
    const intensity=body.material.emissiveIntensity;
    tick(110); expect(position.equals(cam.position)).toBe(reduced);
    expect(rings.length).toBe(reduced?0:1); expect(body.material.emissiveIntensity===intensity).toBe(reduced);
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)'); view.unmount();
  }
});
