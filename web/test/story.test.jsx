import React from 'react';
import {render,screen,within} from '@testing-library/react';
import {test,expect,vi} from 'vitest';
import userEvent from '@testing-library/user-event';
import {DetailPanel} from '../src/components/DetailPanel';
import {strengthHelp} from '../src/lib/plain';
import {detail,incident,recordedDetail,suspect} from './fixtures';
import {checks,searches,reviews,internal,now} from './plain-cases';

const {latestEvent:event,githubRepo}=recordedDetail;
const panel=fields=><DetailPanel label="Orders" now={now} incident={detail(incident(),{
  githubRepo,latestEvent:event,...fields})}/>;
const region=name=>within(screen.getByRole('region',{name}));
const button=name=>screen.getByRole('button',{name});
test('C13 detail sections follow the incident investigation',()=>{
  const {container}=render(panel());
  expect([...container.querySelectorAll('section > h3, summary')].map(h=>h.textContent)).toEqual([
    'What happened','Where it happened','Most likely cause','Similar past incidents','Actions','More details']);
});
test('C14 a long event expands after 200 characters, with exact and relative dates',async()=>{
  const user=userEvent.setup(),message='b'.repeat(200)+' suffix';
  const createdAt='2026-01-01T00:01:15Z';
  render(panel({latestEvent:{...event,message,createdAt,stackTrace:'TypeError: '+message},lastSeen:createdAt,eventCount:57}));
  const story=screen.getByRole('region',{name:'What happened'});
  expect(story.textContent).toContain('TypeError in Orders: '+'b'.repeat(200)+'…');
  expect(story.textContent).not.toContain('suffix');
  expect(story.textContent).toContain('57 events over 1 minute. First seen 2 minutes ago and last seen just now.');
  expect([...story.querySelectorAll('time')].map(t=>t.title)).toEqual([incident().firstSeen,createdAt]);
  await user.click(button('Show full message'));expect(story.textContent).toContain(message);
});
test('C15 application frames come first, with reported facts and keyboard library disclosure',async()=>{
  const stackTrace=event.stackTrace+'\n at query (node_modules/db.js:2:3)';
  const user=userEvent.setup(), view=render(panel({latestEvent:{...event,stackTrace}}));
  const where=region('Where it happened');
  for(const term of ['chooseProject in src/demo/seed.ts at line 14','Orders',event.environment,event.release,'Failed here'])
    expect(where.getByText(term)).toBeTruthy();
  expect(where.queryByText('query')).toBeNull();
  const toggle=button('Show 2 library frames'); toggle.focus(); await user.keyboard('{Enter}');
  expect(where.getByText('query')).toBeTruthy();expect(where.getByText(/node:internal/)).toBeTruthy();
  await user.keyboard(' ');expect(where.queryByText('query')).toBeNull();
  view.rerender(panel({latestEvent:{...event,environment:null,release:null}}));
  expect(where.getAllByText('not reported')).toHaveLength(2);
});
test('C16 only app locations with a pinned release and repository become links',async()=>{
  const user=userEvent.setup(),view=render(<DetailPanel label="Incident Copilot" now={now} incident={recordedDetail}/>);
  await user.click(button('Show 1 library frame'));
  const link=screen.getByRole('link');
  expect(link.href).toBe('https://github.com/PALAK7890/Incident-Copilot/blob/c5755fd/src/demo/seed.ts#L14');
  expect(link.rel).toBe('noopener noreferrer');expect(link.target).toBe('_blank');
  view.rerender(panel({latestEvent:{...event,release:'v1.2.0'}}));expect(screen.queryByRole('link')).toBeNull();
  view.rerender(panel({githubRepo:null}));expect(screen.queryByRole('link')).toBeNull();
});
test('C18 clipboard copies the raw stack and has a manual fallback',async()=>{
  const user=userEvent.setup(),writeText=vi.spyOn(navigator.clipboard,'writeText').mockResolvedValue();
  render(panel());await user.click(button('Copy stack'));
  expect(writeText).toHaveBeenCalledWith(event.stackTrace);
  expect(screen.getByText('Copied').getAttribute('aria-live')).toBe('polite');
  const original=Object.getOwnPropertyDescriptor(navigator,'clipboard');
  try {
    Object.defineProperty(navigator,'clipboard',{value:undefined,configurable:true});
    await user.click(button('Copy stack'));
    expect(screen.getByText(/Clipboard unavailable/)).toBeTruthy();
    expect(document.querySelector('pre').textContent).toBe(event.stackTrace);
  } finally {Object.defineProperty(navigator,'clipboard',original);}
});
test('C19 only the top match leads, with click and keyboard explanations',async()=>{
  const user=userEvent.setup();
  render(panel({suspects:[suspect(2,{message:'Second edit'}),suspect(1,{nomination:'stack_match'})]}));
  const cause=region('Most likely cause');
  for(const value of ['Changed the failing code','aaaaaaa','80% match'])expect(cause.getByText(value)).toBeTruthy();
  expect(cause.queryByText(/Second edit/)).toBeNull();
  expect(screen.getByText(/Second edit/).closest('details').open).toBe(false);
  await user.click(cause.getByRole('button',{name:'About this match'}));
  expect(cause.getByText(strengthHelp)).toBeTruthy();
  await user.keyboard('{Enter}');expect(cause.queryByText(strengthHelp)).toBeNull();
  await user.keyboard(' ');expect(cause.getByText(strengthHelp)).toBeTruthy();
});
test('C20 every loading and empty branch explains itself in the correct section',()=>{
  const view=render(panel());
  for(const [cases,section] of [[checks,'Most likely cause'],[reviews,'Most likely cause'],[searches,'Similar past incidents']]){
    for(const [fields,text] of cases){
      view.rerender(panel({...fields,suspects:cases===reviews?[suspect()]:[]}));
      const message=region(section).getByText(text);
      if(cases===checks)expect(message.closest('.notice')).toBeTruthy();
      expect(message.textContent).not.toMatch(internal);
    }
  }
});

test('source links use a unique monorepo path for the same failing frame',()=>{
  const frame={file:'src/orders.js',line:4,column:60,functionName:'getOrder'};
  const latestEvent={...event,frames:[frame]};
  const match=path=>suspect(1,{evidence:[{...frame,matchedRepoPath:path,fileMatched:true,lineMatched:true}]});
  const first=match('demo/src/orders.js');
  const view=render(panel({latestEvent,suspects:[first]}));
  const url=()=>screen.getByRole('link',{name:'src/orders.js:4'}).href;
  expect(url()).toBe('https://github.com/'+githubRepo+'/blob/'+event.release+'/demo/src/orders.js#L4');
  view.rerender(panel({latestEvent,suspects:[first,match('other/src/orders.js')]}));
  expect(url()).toBe('https://github.com/'+githubRepo+'/blob/'+event.release+'/src/orders.js#L4');
  view.rerender(panel({latestEvent,suspects:[match('../src/orders.js')]}));
  expect(screen.queryByRole('link')).toBeNull();
});

test('resolved incidents show the recorded fix and commit after reloading',()=>{
  render(panel({status:'resolved',resolutionNote:'Use a guest label',fixCommitSha:'abcd123',
    eventCount:24,lastSeen:incident().firstSeen}));
  const fix=region('Resolution');
  expect(fix.getByText('Use a guest label')).toBeTruthy();
  expect(fix.getByText('abcd123')).toBeTruthy();
  expect(screen.getByRole('region',{name:'What happened'}).textContent).toContain('24 events in under a minute.');
});
