import React from 'react';
import {act,fireEvent,render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {expect,test,vi} from 'vitest';
import {App} from '../src/components/App';
import {addConnection} from '../src/lib/connections';
import {createWorld} from '../src/scene/createWorld';
import {connection,detail,incident} from './fixtures';

vi.mock('../src/scene/createWorld',()=>({createWorld:vi.fn()}));
function setup(rows) {
  const project=addConnection(connection)[0];
  const scene={update:vi.fn(),resize:vi.fn(),setFilter:vi.fn(),dispose:vi.fn(),onSelect:vi.fn()};
  createWorld.mockReturnValue(scene);
  const client={fetchAllIncidents:vi.fn().mockResolvedValue(rows),
    getIncident:vi.fn(async id=>detail(rows.find(r=>r.id===id)))};
  const view=render(<App makeClient={()=>client}/>);
  fireEvent.click(screen.getByRole('button',{name:'List'}));
  return {project,client,scene,...view};
}
const summary=()=>within(screen.getByRole('region',{name:'Needs attention'}));
test('C22 select the top three with Enter or Space and synchronize every surface',async()=>{
  const user=userEvent.setup();
  const rows=[9,200,550,20].map(n=>incident(String(n),{message:'Case '+n,eventCount:n}));
  rows[0].status='investigating';
  const {project,scene}=setup(rows);
  await screen.findByRole('region',{name:'Needs attention'});
  expect(summary().getByText('4 unresolved incidents, 2 urgent.')).toBeTruthy();
  expect(screen.getByText('Being investigated').nextElementSibling.textContent).toBe('1');
  expect(screen.getByText('Open').nextElementSibling.textContent).toBe('3');
  const buttons=summary().getAllByRole('button');
  expect(buttons.map(b=>b.title)).toEqual(['Case 550','Case 200','Case 20']);
  for(const [index,press] of [[0,'{Enter}'],[1,' ']]){
    const b=buttons[index];b.focus();await user.keyboard(press);
    const panel=await screen.findByRole('complementary');
    expect(within(panel).getByText(b.title)).toBeTruthy();
    expect(b.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('.project-rows [aria-pressed=true]').textContent).toContain(b.title);
    expect(scene.update.mock.lastCall[0].selection).toEqual({projectId:project.id,id:b.title.split(' ')[1]});
  }
});
test('C22 resolved-only lists explain why no attention is required',async()=>{
  setup([incident('x',{status:'resolved'})]);await screen.findByRole('region',{name:'Needs attention'});
  expect(summary().getByText('Nothing needs attention. 1 resolved.')).toBeTruthy();
  expect(summary().queryByRole('button')).toBeNull();
});
test('C23 successful polls refresh the timestamp and new arrivals stay marked until selected',async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date('2026-01-01T03:00:00Z'));
  const rows=[incident('old')];
  const {client}=setup(rows);await act(async()=>{});
  expect(summary().getByText('Last updated just now')).toBeTruthy();
  expect(document.querySelector('[data-new]')).toBeNull();
  rows.push(incident('new',{message:'Late order'}));
  client.fetchAllIncidents.mockResolvedValueOnce([...rows]);
  await act(()=>vi.advanceTimersByTimeAsync(15000));
  const fresh=summary().getByRole('button',{name:/Late order/});
  expect(fresh.dataset.new).toBe('true');
  let finish;
  client.fetchAllIncidents.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
  await act(()=>vi.advanceTimersByTimeAsync(60000));
  expect(summary().getByText('Last updated 1 minute ago')).toBeTruthy();
  await act(async()=>finish(rows));
  expect(summary().getByText('Last updated just now')).toBeTruthy();
  expect(fresh.dataset.new).toBe('true');
  await act(async()=>fireEvent.click(fresh));
  expect(document.querySelector('[data-new]')).toBeNull();
});
