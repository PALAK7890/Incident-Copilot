import React from 'react';
import {act,render} from '@testing-library/react';
import {test,vi,expect} from 'vitest';
import {WorldView} from '../src/components/WorldView';
import {priorities} from '../src/lib/priority';
import {tokens,priorityColors} from '../src/styles/tokens';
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
  const factory=()=>renderer, active=new Set(priorities), onSelect=vi.fn(), onUnavailable=vi.fn();
  const row=incident('a',{eventCount:250});
  const model={islands:[{id:'p',label:'Payments',incidents:[row]}],selection:{projectId:'p',id:'a'},
    detail:detail(row,{suspects:[suspect()]})};
  const element=m=><WorldView model={m} active={active} onSelect={onSelect} onUnavailable={onUnavailable} createRenderer={factory}/>;
  const view=render(element(model));
  function tick(time){act(()=>step(time));return renderer.render.mock.lastCall;}
  return {renderer,view,model,tick,update:m=>view.rerender(element(m))};
}

test('U19 W37 repeated polls reuse meshes and unmount releases all scene resources and the frame',()=>{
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

test('U15 W38 reduced motion skips landing and pulses, and the camera never auto-rotates',()=>{
  for(const reduced of [true,false]){
    const {view,tick,model,update}=harness(reduced);
    update({...model,selection:null,detail:null});
    const [scene,cam]=tick(10), position=cam.position.clone();
    let body;
    scene.traverse(o=>{if(o.userData.selection)body=o;});
    expect(body.material.color.getHexString()).toBe(priorityColors.urgent.slice(1).toLowerCase());
    expect(scene.background.getHexString()).toBe(tokens.butter.slice(1).toLowerCase());
    expect(!!scene.getObjectByName('Urgent pulse')).toBe(!reduced);
    expect(body.parent.parent.position.y > 0).toBe(!reduced);
    tick(800);
    expect(body.parent.parent.position.y).toBe(0);
    expect(position.equals(cam.position)).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith('(prefers-reduced-motion: reduce)'); view.unmount();
  }
});

test('U19 polling changes the roof and color without replacing the tower body',()=>{
  const {view,tick,model,update}=harness(false);
  const [scene]=tick(10);
  let body;
  scene.traverse(obj=>{if(obj.userData.selection)body=obj;});
  const cases=[['mid',20,'open','BoxGeometry'],['easy',19,'investigating','SphereGeometry'],
    ['resolved',5000,'resolved','BoxGeometry'],['urgent',200,'investigating','ConeGeometry']];
  for (const [level,eventCount,status,geometry] of cases) {
    const island=model.islands[0];
    update({...model,islands:[{...island,incidents:[{...island.incidents[0],eventCount,status}]}]});
    expect(body.parent.children.some(c=>c!==body && c.geometry?.type===geometry)).toBe(true);
    expect(body.material.color.getHexString()).toBe(priorityColors[level].slice(1).toLowerCase());
    expect(body.children[0].material.isLineDashedMaterial === true).toBe(level==='resolved');
    expect(body.position.y).toBeGreaterThan(0);
  }
  view.unmount();
});

test('missing WebGL 2 falls back without renderer errors or a mounted canvas', () => {
  const context = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const errors = vi.spyOn(console, 'error');
  const unavailable = vi.fn();
  const {container} = render(<WorldView model={{islands: []}} active={new Set(priorities)}
    onSelect={vi.fn()} onUnavailable={unavailable}/>);
  expect(context).toHaveBeenCalledExactlyOnceWith('webgl2', {antialias: true, alpha: false});
  expect(unavailable).toHaveBeenCalledOnce();
  expect(errors).not.toHaveBeenCalled();
  expect(container.querySelector('canvas')).toBeNull();
});

test('keyboard controls orbit, zoom and reset the camera without continuous reduced-motion redraws',()=>{
  const {view,renderer,tick}=harness(true);
  const [,camera]=tick(10);
  const start=camera.position.clone();
  tick(75);
  expect(renderer.render).toHaveBeenCalledOnce();
  const host=view.container.querySelector('.renderer');
  function press(key,time){
    const event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});
    act(()=>host.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    tick(time);
  }
  press('ArrowRight',100);
  expect(camera.position.distanceTo(start)).toBeGreaterThan(1);
  const rotated=camera.position.clone();
  press('+',170);
  expect(camera.position.length()).toBeLessThan(rotated.length());
  press('Home',250);
  expect(camera.position.distanceTo(start)).toBeLessThan(.001);
  expect(renderer.render).toHaveBeenCalledTimes(4);
  view.unmount();
});
