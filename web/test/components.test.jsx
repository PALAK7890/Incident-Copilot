import React from 'react';
import {act,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {beforeEach,test,expect,vi} from 'vitest';
import userEvent from '@testing-library/user-event';
import {ApiError} from '../src/lib/api';
import {App} from '../src/components/App';
import {DetailPanel} from '../src/components/DetailPanel';
import {createWorld} from '../src/scene/createWorld';
import {addConnection} from '../src/lib/connections';
import {connection,detail,incident,suspect} from './fixtures';

vi.mock('../src/scene/createWorld',()=>({createWorld:vi.fn()}));
let scene, side;
beforeEach(()=>{
  scene={update:vi.fn(),select:vi.fn(),resize:vi.fn(),setFilter:vi.fn(),dispose:vi.fn(),onSelect:vi.fn(fn=>{side=fn;})};
  createWorld.mockImplementation((container,options)=>{options.createRenderer?.();return scene;});
});
function setup(rows,options={}){
  const project=options.empty?null:addConnection(connection)[0];
  const client={listIncidents:vi.fn().mockResolvedValue(rows),fetchAllIncidents:vi.fn().mockResolvedValue(rows),
    getIncident:vi.fn(async id=>detail(rows.find(r=>r.id===id))),resolveIncident:vi.fn().mockResolvedValue({}),
    analyzeIncident:vi.fn().mockResolvedValue({})};
  const view=render(<App makeClient={()=>client} createRenderer={options.renderer}/>);
  return {project,client,...view};
}
const button=(name,scope=screen)=>scope.getByRole('button',{name});
const list=()=>fireEvent.click(button('List'));
const projectRows=()=>within(document.querySelector('.project-rows'));
const pick=async message=>fireEvent.click(await projectRows().findByRole('button',{name:new RegExp(message)}));
const panel=()=>screen.getByRole('complementary',{name:'Incident detail'});

test('W29 list and panel render hostile messages as inert text',async()=>{
  const message='<img src=x onerror=alert(1)>';
  setup([incident('a',{message})]); list();
  fireEvent.click(await projectRows().findByRole('button',{name:m=>m.includes(message)}));
  expect(await within(await screen.findByRole('complementary')).findByText(message)).toBeTruthy();
  expect(screen.getAllByText(message)).toHaveLength(4); expect(document.querySelector('img')).toBeNull();
});
test('W30 suspects appear by rank with score and nomination-specific evidence',()=>{
  const first=suspect(1,{nomination:'risk_file',evidence:[{reason:'dependency_manifest',files:['package.json']}],finalScore:.93,message:'dependency change'});
  const second=suspect(2,{message:'stack match',llmReasoning:'Touches the failing line'});
  render(<DetailPanel incident={detail(incident(),{suspects:[second,first]})} label="Payments"/>);
  fireEvent.click(screen.getByText('More details'));
  const items=screen.getAllByRole('listitem');
  expect(within(items[0]).getByText('93% match')).toBeTruthy();
  expect(within(items[0]).getByText('package.json')).toBeTruthy();
  expect(within(items[0]).getByText('Changed config or dependencies')).toBeTruthy();
  expect(within(items[1]).getByText('80% match')).toBeTruthy(); expect(within(items[1]).getByText(second.llmReasoning)).toBeTruthy();
  expect(within(items[1]).queryByText('Changed config or dependencies')).toBeNull();
});
test('W31 filters update the scene and the visible totals',async()=>{
  setup([incident('a',{eventCount:200}),incident('b',{eventCount:7})]);
  const total=screen.getByText('Total events').parentElement;
  expect(await within(total).findByText('207')).toBeTruthy();
  fireEvent.click(button(/^Urgent/));
  expect(scene.setFilter.mock.lastCall[0].has('urgent')).toBe(false);
  expect(within(total).getByText('7')).toBeTruthy();
});
test('W32 list and scene share a single selected incident',async()=>{
  const {project}=setup([incident('a',{message:'First failure'}),incident('b',{message:'Second failure'})]); list();
  await pick('First failure'); await screen.findByRole('complementary');
  expect(within(panel()).getByText('First failure')).toBeTruthy();
  expect(scene.update.mock.lastCall[0].selection).toEqual({projectId:project.id,id:'a'});
  act(()=>side({projectId:project.id,id:'b'}));
  await waitFor(()=>expect(within(panel()).getByText('Second failure')).toBeTruthy());
  expect(button(/Second failure/,projectRows()).getAttribute('aria-pressed')).toBe('true');
});
test('W33 renderer failure leaves selection, filters and resolve available',async()=>{
  const {client}=setup([incident()],{renderer:()=>{throw Error('no webgl');}});
  expect(await screen.findByText(/WebGL is unavailable/)).toBeTruthy();
  fireEvent.click(button(/^Easy/)); expect(screen.queryByRole('button',{name:/Payment failed/})).toBeNull();
  fireEvent.click(button(/^Easy/)); await pick('Payment failed'); await screen.findByRole('complementary');
  fireEvent.click(button('Resolve')); await waitFor(()=>expect(client.getIncident).toHaveBeenCalledTimes(2));
  expect(client.resolveIncident).toHaveBeenCalledWith('incident-a');
});
test('W34 form validates, masks stored keys and disconnects the island',async()=>{
  setup([],{empty:true});
  const submit=()=>fireEvent.click(button('Connect project'));
  submit(); expect(await screen.findByRole('alert')).toBeTruthy();
  const set=(label,value)=>fireEvent.change(screen.getByLabelText(label),{target:{value}});
  set('Project label',connection.label); set('API endpoint','file:///test'); set('Project key',connection.apiKey);
  submit(); expect(await screen.findByText(/HTTP or HTTPS/)).toBeTruthy();
  set('API endpoint',connection.endpoint); submit();
  await screen.findByText(/Payments has no incidents/); fireEvent.click(button('Manage projects'));
  expect(screen.getByText('••••-key')).toBeTruthy(); expect(screen.getByLabelText('Project key').value).toBe('');
  expect(document.body.textContent).not.toContain(connection.apiKey);
  fireEvent.click(button('Disconnect Payments'));
  expect(scene.update.mock.lastCall[0].islands).toEqual([]); expect(sessionStorage.length).toBe(0);
});
test('W35 first connection and empty islands have distinct instructions',async()=>{
  const first=setup([],{empty:true}); expect(screen.getByText(/Enter your project label/)).toBeTruthy();
  first.unmount(); setup([]); expect(await screen.findByText('Payments has no incidents yet.')).toBeTruthy();
});
test('W36 actions wait for success, refetch, retain state on error and explain conflicts',async()=>{
  const row=incident(); const {client}=setup([row]); list(); await pick('Payment failed'); await screen.findByRole('complementary');
  let done; client.resolveIncident.mockImplementationOnce(()=>new Promise(resolve=>{done=resolve;}));
  fireEvent.click(button('Resolve')); expect(button('Resolve').disabled).toBe(true); expect(button('Re-analyze').disabled).toBe(true);
  expect(client.getIncident).toHaveBeenCalledTimes(1);
  client.getIncident.mockResolvedValueOnce(detail({...row,status:'resolved'}));
  await act(async()=>done()); await within(panel()).findByText('Resolved',{selector:'strong'});
  expect(client.getIncident).toHaveBeenCalledTimes(2);
  client.analyzeIncident.mockRejectedValueOnce(Error('Service unavailable'));
  fireEvent.click(button('Re-analyze')); await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toBe('Service unavailable'); expect(within(panel()).getByText('Resolved',{selector:'strong'})).toBeTruthy();
  client.analyzeIncident.mockRejectedValueOnce(Object.assign(Error('Conflict'),{code:'conflict'}));
  fireEvent.click(button('Re-analyze')); expect(await screen.findByText('Analysis is already running')).toBeTruthy();
  expect(client.getIncident).toHaveBeenCalledTimes(2);
});

test('M43 renders related incidents and recurrence safely and explains empty history',()=>{
  const row = {incidentId:'old',title:'<img src=x onerror=alert(1)>',status:'resolved',similarity:.91,
    sameFingerprint:true,eventCount:5,resolutionNote:'Refresh cache',fixCommitSha:'abcd123'};
  const view = render(<DetailPanel incident={detail(incident(),{similar:[row],regressionOf:'old'})}/>);
  const memory = within(screen.getByRole('region',{name:'Similar past incidents'}));
  for (const value of [row.title,'Matched the same error in the same function.',
    'Resolved, 5 events',row.resolutionNote,row.fixCommitSha]) expect(memory.getByText(value)).toBeTruthy();
  expect(screen.getByText('This error came back after “'+row.title+'” was resolved.')).toBeTruthy();
  expect(document.querySelector('img')).toBeNull();
  view.rerender(<DetailPanel incident={detail(incident(),{similar:[]})}/>);
  expect(screen.getByText('No similar past incidents in this project.')).toBeTruthy();
});
test('M44 validate optional fix details, refetch on success and show resolution failures',async()=>{
  const {client} = setup([incident()]); list(); await pick('Payment failed'); await screen.findByRole('complementary');
  const note = screen.getByLabelText(/What fixed it/), sha = screen.getByLabelText(/Fix commit SHA/);
  expect(note.maxLength).toBe(1000);
  fireEvent.change(sha,{target:{value:'invalid'}}); fireEvent.click(button('Resolve'));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(client.resolveIncident).not.toHaveBeenCalled();
  fireEvent.change(sha,{target:{value:'abcd123'}}); fireEvent.change(note,{target:{value:'Restore cache'}});
  client.resolveIncident.mockRejectedValueOnce(Error('Resolution failed'));
  fireEvent.click(button('Resolve')); await screen.findByText('Resolution failed');
  expect(client.getIncident).toHaveBeenCalledTimes(1);
  fireEvent.click(button('Resolve')); await waitFor(()=>expect(client.getIncident).toHaveBeenCalledTimes(2));
  expect(client.resolveIncident).toHaveBeenLastCalledWith('incident-a',{note:'Restore cache',fixCommitSha:'abcd123'});
});

test('L35 show the scheduled retry and keep the previous incident list visible', async () => {
  vi.useFakeTimers();
  const {client,unmount} = setup([incident('a',{message:'Payment unavailable'})]);
  try {
    list(); await act(async () => {});
    expect(button(/Payment unavailable/,projectRows())).toBeTruthy();
    client.fetchAllIncidents.mockRejectedValueOnce(new ApiError('rate_limited', 70));
    await act(() => vi.advanceTimersByTimeAsync(15000));
    expect(screen.getByRole('alert').textContent).toContain('Too many requests. Retrying in 70 seconds.');
    expect(button(/Payment unavailable/,projectRows())).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(70000));
    expect(screen.queryByRole('alert')).toBeNull();
  } finally { unmount(); vi.useRealTimers(); }
});

test('U8 all four priority indicators pair a colored shape with a word',async()=>{
  setup([incident('a',{eventCount:220})]); list(); await pick('Payment failed');
  await screen.findByRole('complementary');
  const surfaces=['.nav-body','.incident-list','.detail','.legend'];
  for(const selector of surfaces){
    const indicator=document.querySelector(selector+' .priority.priority-urgent');
    expect(indicator.textContent).toBe('Urgent');
    expect(indicator.querySelector('svg path')).toBeTruthy();
  }
  const legend=document.querySelector('.legend');
  expect([...legend.querySelectorAll('.priority')].map(el=>el.textContent)).toEqual(['Urgent','Mid','Easy','Resolved']);
  expect(legend.querySelector('.priority-easy circle')).toBeTruthy();
  expect(legend.querySelector('.priority-resolved path').getAttribute('fill')).toBe('none');
});

test('U9 project counts exclude resolved rows and rail navigation filters list and world',async()=>{
  setup([incident('a',{eventCount:220}),incident('b',{status:'resolved',message:'Fixed'} )]); list();
  const rail=within(screen.getByRole('navigation'));
  const project=await rail.findByRole('button',{name:/Payments\s*1/});
  const urgent=rail.getByRole('button',{name:/Urgent\s*1/});
  const keyboard=userEvent.setup();
  project.focus();await keyboard.keyboard('{ArrowDown}');expect(document.activeElement).toBe(urgent);
  await keyboard.keyboard('{Enter}');
  expect(scene.setFilter.mock.lastCall[0].has('urgent')).toBe(false);
  expect(within(document.querySelector('.incident-list')).queryByText('Payment failed')).toBeNull();
  expect(within(document.querySelector('.incident-list')).getByText('Fixed')).toBeTruthy();
});

test('U10 sidebar selection updates the list, world and detail',async()=>{
  const {project}=setup([incident('i',{message:'Queue stopped'})]);list();
  const rail=within(screen.getByRole('navigation'));
  fireEvent.click(await rail.findByRole('button',{name:/Payments\s*1/}));
  fireEvent.click(rail.getByRole('button',{name:'Queue stopped'}));
  expect(within(await screen.findByRole('complementary')).getByText('Queue stopped')).toBeTruthy();
  expect(scene.update.mock.lastCall[0].selection).toEqual({projectId:project.id,id:'i'});
  expect(projectRows().getByRole('button').getAttribute('aria-pressed')).toBe('true');
});

test('U13 hostile strings stay inert across the sidebar, list, detail and banner',async()=>{
  const message='<img src=x onerror=alert(1)>';
  const {client}=setup([incident('a',{message})]);list();
  const rail=within(screen.getByRole('navigation'));
  fireEvent.click(await rail.findByRole('button',{name:/Payments\s*1/}));
  fireEvent.click(rail.getByRole('button',{name:message}));
  await screen.findByRole('complementary');
  client.analyzeIncident.mockRejectedValueOnce(Error(message));fireEvent.click(button('Re-analyze'));
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').closest('.notice').textContent).toContain(message);
  for(const selector of ['.rail','.incident-list','.detail'])
    expect(document.querySelector(selector).textContent).toContain(message);
  expect(document.querySelector('img')).toBeNull();
});

test('U11 connection and WebGL failures use neutral banners',async()=>{
  const empty=setup([],{empty:true});
  empty.client.listIncidents.mockRejectedValueOnce(new ApiError('unauthorized'));
  for(const [label,value] of [['Project label','Example'],['API endpoint',connection.endpoint],['Project key','bad']])
    fireEvent.change(screen.getByLabelText(label),{target:{value}});
  fireEvent.click(button('Connect project'));
  const error=await screen.findByRole('alert');
  expect(error.closest('.astryx-banner-frame.notice')).toBeTruthy();
  expect(error.textContent).toContain('key was rejected');
  empty.unmount();
  setup([],{renderer:()=>{throw Error('No WebGL');}});
  expect((await screen.findByText(/WebGL is unavailable/)).closest('.notice')).toBeTruthy();
});

test('U16 at 360px the rail becomes a top bar and the panel a sheet; at 1440px both are docked',async()=>{
  vi.stubGlobal('innerWidth',1440);
  setup([incident()]); list(); await pick('Payment failed'); await screen.findByRole('complementary');
  for(const width of [360,1440]){
    vi.stubGlobal('innerWidth',width);fireEvent(window,new Event('resize'));
    expect(!!document.querySelector('.top-bar')).toBe(width<720);
    expect(!!document.querySelector('.bottom-sheet')).toBe(width<720);
    expect(!!screen.queryByRole('button',{name:'Menu'})).toBe(width<720);
  }
});

test('U12 list and detail are independent scroll viewports outside the canvas',async()=>{
  setup([incident()]); list(); await pick('Payment failed'); await screen.findByRole('complementary');
  const listViewport=document.querySelector('.incident-list'), detailViewport=document.querySelector('.panel-body');
  expect(listViewport.classList.contains('astryx-scrollable-area')).toBe(true);
  expect(detailViewport.classList.contains('astryx-scrollable-area')).toBe(true);
  detailViewport.scrollTop=100;fireEvent.scroll(detailViewport);
  expect(document.querySelector('.stage').scrollTop).toEqual(0);
  expect(listViewport.scrollTop).toEqual(0);
});

test('U11 a rate-limit banner counts down while the previous rows remain visible',async()=>{
  vi.useFakeTimers();
  const {client}=setup([incident()]);
  list();await act(async()=>{});
  client.fetchAllIncidents.mockRejectedValueOnce(new ApiError('rate_limited',45));
  await act(async()=>vi.advanceTimersByTimeAsync(15000));
  expect(screen.getByRole('alert').closest('.notice')).toBeTruthy();
  expect(screen.getByRole('alert').textContent).toContain('45 seconds');
  await act(async()=>vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByRole('alert').textContent).toContain('42 seconds');
  expect(projectRows().getByText('Payment failed')).toBeTruthy();
});

test('U15 the scene receives the reduced-motion preference and reacts to changes',async()=>{
  const media=new EventTarget();media.matches=true;
  vi.stubGlobal('matchMedia',vi.fn(()=>media));
  setup([]);
  expect(createWorld.mock.lastCall[1].reducedMotion).toBe(true);
  act(()=>{media.matches=false;media.dispatchEvent(new Event('change'));});
  expect(createWorld.mock.lastCall[1].reducedMotion).toBe(false);
});
