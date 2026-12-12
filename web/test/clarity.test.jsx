import React from 'react';
import {readFileSync} from 'node:fs';
import {fireEvent,render,screen,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {test,expect,vi} from 'vitest';
import {App} from '../src/components/App';
import {addConnection} from '../src/lib/connections';
import {createApiClient} from '../src/lib/api';
import {connection,detail,incident,recordedDetail,suspect} from './fixtures';
import {internal} from './plain-cases';

vi.mock('../src/scene/createWorld',()=>({createWorld:()=>({
  update:vi.fn(),resize:vi.fn(),setFilter:vi.fn(),dispose:vi.fn(),onSelect:vi.fn(),
})}));
const css=readFileSync('src/styles.css','utf8');
const hostile='<img src=x onerror=alert(1)>';
function populated(text=hostile) {
  const row=incident('one',{message:text,eventCount:212});
  const facts=detail(row,{githubRepo:recordedDetail.githubRepo,embeddingStatus:'done',llmStatus:'done',
    latestEvent:{...recordedDetail.latestEvent,message:text,
      frames:[{file:'src/'+text,functionName:text,line:1,column:3}]},
    suspects:[suspect(1,{nomination:'stack_match',message:text,htmlUrl:'javascript:alert(1)'}),
      suspect(2,{nomination:'risk_file',htmlUrl:'data:text/html,test'})],
    similar:[{incidentId:'old',status:'resolved',title:text,resolutionNote:text,eventCount:3,sameFingerprint:true}]});
  addConnection(connection);
  const client={fetchAllIncidents:async()=>[row],getIncident:async()=>facts,analyzeIncident:async()=>{throw Error(text);}};
  return render(<App makeClient={()=>client}/>);
}
async function select() {
  fireEvent.click(screen.getByRole('button',{name:'List'}));
  const summary=await screen.findByRole('region',{name:'Needs attention'});
  fireEvent.click(within(summary).getByRole('button'));
  await screen.findByRole('complementary');
}
test('C17 all incident text is inert across the panel, sidebar, summary, list and banner',async()=>{
  populated();await select();
  fireEvent.click(screen.getByRole('button',{name:'Re-analyze'}));await screen.findByRole('alert');
  for(const selector of ['.rail','.project-rows','.attention','.detail','.notice','.stack','.suspects']){
    expect(document.querySelector(selector).textContent).toContain(hostile);
  }
  expect(document.querySelector('img, a[href^="javascript:"], a[href^="data:"]')).toBeNull();
});
test('C21 no internal labels or raw states leak into the dashboard',async()=>{
  populated('Card expired');await select();
  fireEvent.click(screen.getByText('More details'));
  fireEvent.click(screen.getByRole('button',{name:'Re-analyze'}));await screen.findByRole('alert');
  expect(document.body.textContent).not.toMatch(internal);
  expect(document.body.textContent).not.toMatch(/\b(?:investigating|pending|running|done|skipped)\b/);
});
test('C25 first run and connected empty projects provide copyable, key-free SDK instructions',async()=>{
  const user=userEvent.setup(),copy=vi.spyOn(navigator.clipboard,'writeText').mockResolvedValue();
  const empty=render(<App/>);
  expect(document.querySelectorAll('.getting-started ol li')).toHaveLength(3);
  expect(screen.getByText('No projects connected.')).toBeTruthy();
  const code=screen.getByLabelText('Node.js test error');
  code.focus();await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('button',{name:'Copy snippet'}));
  await user.keyboard('{Enter}');
  expect(copy).toHaveBeenCalledWith(expect.stringContaining('await captureException('));
  empty.unmount();addConnection(connection);
  render(<App makeClient={()=>({fetchAllIncidents:async()=>[]})}/>);
  await screen.findByText('No errors received yet.');
  const snippet=screen.getByLabelText('Node.js test error');
  expect(snippet.textContent).not.toContain(connection.apiKey);
  expect(snippet.textContent).toContain('incident-copilot-sdk');
  await user.click(screen.getByRole('button',{name:'Copy snippet'}));
  expect(copy).toHaveBeenLastCalledWith(snippet.textContent);
  await user.click(screen.getByRole('button',{name:/Payments\s*0/}));
  expect(screen.getByText('No incidents to show yet.')).toBeTruthy();
});
test('C26 the repository comes from the API without storing any extra connection field',async()=>{
  addConnection(connection);
  const client=createApiClient({...connection,fetch:async url=>Response.json(url.endsWith('/'+recordedDetail.id)
    ? recordedDetail : {incidents:[incident(recordedDetail.id,{message:recordedDetail.message})]})});
  render(<App makeClient={()=>client}/>);await select();
  expect(screen.getByRole('link').href).toBe('https://github.com/PALAK7890/Incident-Copilot/blob/c5755fd/src/demo/seed.ts#L14');
  expect(screen.getByText(recordedDetail.latestEvent.environment)).toBeTruthy();
  expect(screen.getByText(recordedDetail.latestEvent.release)).toBeTruthy();
  expect(JSON.stringify(sessionStorage)).not.toContain(recordedDetail.githubRepo);
  expect(localStorage.length).toBe(0);
  expect(document.body.textContent).not.toContain(connection.apiKey);
});
test('C27 new actions have names, tab stops, visible focus and keyboard activation',async()=>{
  const user=userEvent.setup();populated('T'.repeat(240));await select();
  expect(css).toMatch(/:focus-visible\s*\{[^}]*outline: 2px solid/);
  for (const name of ['Show full message','Show 1 library frame','Copy stack','About this match']){
    const scope=name==='About this match'?within(screen.getByRole('region',{name:'Most likely cause'})):screen;
    const control=scope.getByRole('button',{name});
    expect(control.tabIndex).toBe(0);control.focus();await user.keyboard('{Enter}');
    if(name!=='Copy stack')expect(control.getAttribute('aria-expanded')).toBe('true');
    else expect(screen.getByText('Copied')).toBeTruthy();
  }
  const more=screen.getByText('More details');more.focus();expect(document.activeElement).toBe(more);
  // jsdom lacks the native Enter default action for summary. Exercise disclosure here and Enter in Chromium.
  await user.click(more);
  expect(more.closest('details').open).toBe(true);
  expect(screen.getByRole('link').textContent).toContain('src/');
});
test('C28 attention indicators carry a word, a shape and priority color',async()=>{
  populated('Checkout failed');await select();
  for(const node of document.querySelectorAll('.attention .priority')){
    expect(node.textContent).toBe('Urgent');expect(node.querySelector('svg path')).toBeTruthy();
    expect(node.classList.contains('priority-urgent')).toBe(true);
  }
  expect(css).toContain('.priority-urgent { --shape: var(--cherry); }');
  expect(css).toMatch(/button\[data-new\].*4px 0 var\(--rose\)/);
});
test('C29 long names have bounded rows and the detail sheet adapts across breakpoints',async()=>{
  const text='Long'.repeat(200);populated(text);await select();
  for(const width of [360,1440]){
    vi.stubGlobal('innerWidth',width);fireEvent(window,new Event('resize'));
    expect(!!document.querySelector('.bottom-sheet')).toBe(width<720);
    expect(document.querySelector('.attention-row').title).toBe(text);
    expect(document.querySelector('.stack a').textContent).toContain(text);
  }
  expect(css).toMatch(/@container \(max-width: 490px\)[\s\S]*\.attention-title \{ grid-row: 2/);
  expect(css).toMatch(/\.attention-title strong \{[^}]*text-overflow: ellipsis/);
  expect(css).toMatch(/\.detail li \{[^}]*overflow-wrap: anywhere/);
});
