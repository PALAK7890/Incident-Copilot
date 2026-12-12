import React from 'react';
import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {expect,test,vi} from 'vitest';
import {DetailPanel} from '../src/components/DetailPanel';
import {ApiError,createApiClient} from '../src/lib/api';
import {detail,incident,connection} from './fixtures';

const hostile='<img src=x onerror=alert(1)>';
const saved={status:'draft',generatedBy:'template',error:'daily_limit',version:4,edited:false,githubIssue:null,
  updatedAt:'2026-12-06T00:00:00Z',content:{summary:'First summary',impact:'Unknown',rootCause:'Investigating',
    contributingFactors:['Load'],actionItems:[{title:hostile,priority:'high',owner:null}],
    timeline:[{kind:'first_seen',at:'2026-12-06T00:00:00Z',text:'First occurrence'}]}};
const pending={...saved,status:'pending',generatedBy:null,content:null};
const client=()=>({getDraft:vi.fn().mockResolvedValue(saved),generateDraft:vi.fn().mockResolvedValue('pending'),
  saveDraft:vi.fn(),downloadDraft:vi.fn(),createIssue:vi.fn()});
function view(api,status='draft',state='resolved',githubRepo='owner/payments') {
  return render(<DetailPanel client={api} label="Local" incident={detail(incident('id',{status:state,message:hostile}),
    {postmortemStatus:status,githubRepo})}/>);
}
const click=name=>fireEvent.click(screen.getByRole('button',{name}));
test('P37 resolved incidents generate on demand and poll until draft, failure or deadline',async()=>{
  vi.useFakeTimers(); const api=client();
  const open=view(api,null,'open'); expect(screen.queryByRole('region',{name:'Postmortem'})).toBeNull(); open.unmount();
  const done=view(api,null); expect(api.getDraft).not.toHaveBeenCalled();
  await act(async()=>click('Generate draft')); expect(api.generateDraft).toHaveBeenCalledWith('id',false);
  expect(screen.getByText('Waiting to start the draft.')).toBeTruthy();
  const advance=ms=>act(async()=>vi.advanceTimersByTimeAsync(ms));
  await advance(2999); expect(api.getDraft).not.toHaveBeenCalled(); await advance(1);
  expect(screen.getByLabelText('Summary').value).toBe('First summary');
  await advance(6000); expect(api.getDraft).toHaveBeenCalledTimes(1); done.unmount();
  api.getDraft.mockResolvedValue({...pending,status:'failed'}); const fail=view(api,'running');
  await advance(3000); expect(screen.getByText(/generation failed/)).toBeTruthy();
  await advance(6000); expect(api.getDraft).toHaveBeenCalledTimes(2); fail.unmount();
  api.getDraft.mockResolvedValue(pending); view(api,'pending'); await advance(120000);
  expect(screen.getByText(/still working/)).toBeTruthy();
  const n=api.getDraft.mock.calls.length; expect(n).toBeGreaterThan(30); await advance(12000); expect(api.getDraft).toHaveBeenCalledTimes(n);
});
test('draft polling follows the service retry hint and resumes after the delay',async()=>{
  vi.useFakeTimers();
  const api=client();
  api.getDraft.mockRejectedValueOnce(new ApiError('rate_limited',30));
  view(api,'pending');
  const advance=ms=>act(async()=>vi.advanceTimersByTimeAsync(ms));
  await advance(3000);
  expect(screen.getByRole('alert').textContent).toContain('Retrying in 30 seconds');
  await advance(29999); expect(api.getDraft).toHaveBeenCalledTimes(1);
  await advance(1); expect(api.getDraft).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Summary').value).toBe('First summary');
});
test('detail refresh discovers drafts generated elsewhere without replacing unsaved prose',async()=>{
  const api=client();
  const panel=s=><DetailPanel client={api} label="Local" incident={detail(incident('id',{status:'resolved'}),{postmortemStatus:s})}/>;
  const page=render(panel(null)); expect(api.getDraft).not.toHaveBeenCalled();
  page.rerender(panel('draft')); const summary=await screen.findByLabelText('Summary');
  fireEvent.change(summary,{target:{value:'Work in progress'}}); page.rerender(panel('draft'));
  expect(screen.getByLabelText('Summary').value).toBe('Work in progress'); expect(api.getDraft).toHaveBeenCalledTimes(1);
});
test('P38 prose is editable, the timeline is read only, and hostile markup stays text',async()=>{
  view(client()); await screen.findByText('Built from recorded events');
  expect(screen.getByText(/built from recorded facts only/).textContent).toContain('Daily model limit reached');
  expect(screen.getByLabelText('Action 1').value).toBe(hostile); expect(document.querySelector('img')).toBeNull();
  expect(screen.getByText(/First occurrence/).querySelector('input,textarea')).toBeNull();
  fireEvent.change(screen.getByLabelText('Impact'),{target:{value:'Reviewed impact'}}); expect(screen.getByLabelText('Impact').value).toBe('Reviewed impact');
  click('Add factor'); fireEvent.change(screen.getByLabelText('Factor 2'),{target:{value:'Review'}});
  click('Remove factor 1'); expect(screen.getByLabelText('Factor 1').value).toBe('Review');
  click('Add action'); fireEvent.change(screen.getByLabelText('Action 2'),{target:{value:'Cover replay'}});
  expect(screen.getByLabelText('Action 2').value).toBe('Cover replay');
});
test('P39 conflicting saves preserve the local copy until reload and regeneration asks before overwrite',async()=>{
  const api=client(); view(api); await screen.findByLabelText('Summary');
  api.saveDraft.mockRejectedValue(new ApiError('version_conflict'));
  fireEvent.change(screen.getByLabelText('Summary'),{target:{value:'My unsaved text'}}); click('Save draft');
  await screen.findByText(/This draft changed since you opened it/);
  const {timeline,...expected}=saved.content;
  expect(api.saveDraft).toHaveBeenCalledWith('id',{...expected,summary:'My unsaved text'},4);
  expect(screen.getByLabelText('Summary').value).toBe('My unsaved text');
  api.getDraft.mockResolvedValue({...saved,version:5,edited:true,content:{...saved.content,summary:'Another edit'}});
  click('Reload draft'); await waitFor(()=>expect(screen.getByLabelText('Summary').value).toBe('Another edit'));
  click('Regenerate'); expect(api.generateDraft).not.toHaveBeenCalled(); click('Replace edited draft');
  await waitFor(()=>expect(api.generateDraft).toHaveBeenCalledWith('id',true));
});
test('P40 download authenticates by header and saves a blob with the incident filename',async()=>{
  const transport=vi.fn(async()=>new Response('# Draft', {headers:{'content-type':'text/markdown'}}));
  const real=createApiClient({...connection,fetch:transport}); const api={...client(),downloadDraft:real.downloadDraft};
  const create=vi.fn(()=> 'blob:local'),revoke=vi.fn();
  vi.stubGlobal('URL',class extends URL {static createObjectURL=create;static revokeObjectURL=revoke;});
  let filename;
  vi.spyOn(HTMLAnchorElement.prototype,'click').mockImplementation(function(){filename=this.download;});
  view(api); await screen.findByLabelText('Summary'); click('Download Markdown');
  await waitFor(()=>expect(revoke).toHaveBeenCalledWith('blob:local'));
  expect(filename).toBe('incident-id-postmortem.md'); expect(create.mock.calls[0][0].size).toBe(7);
  const [url,init]=transport.mock.calls[0]; expect(url).toBe(connection.endpoint+'/incidents/id/postmortem.md');
  expect(init.headers.Authorization).toBe('Bearer '+connection.apiKey); expect(url).not.toContain(connection.apiKey);
});
test('issue confirmation requires a named destination repository',async()=>{
  const api=client();
  view(api,'draft','resolved',null);
  await screen.findByLabelText('Summary');
  expect(screen.getByRole('button',{name:'Create GitHub issue'}).disabled).toBe(true);
  click('Create GitHub issue');
  expect(screen.queryByRole('button',{name:'Confirm issue creation'})).toBeNull();
  expect(screen.getByText(/Connect a GitHub repository to this project/)).toBeTruthy();
  expect(api.createIssue).not.toHaveBeenCalled();
});
test('a follow-up created in another tab disables publishing and links the existing issue',async()=>{
  const url='https://github.com/owner/payments/issues/7';
  const real=createApiClient({...connection,fetch:async()=>Response.json({error:'already_created',url},{status:409})});
  view({...client(),createIssue:real.createIssue});
  await screen.findByLabelText('Summary'); click('Create GitHub issue'); click('Confirm issue creation');
  expect((await screen.findByRole('link',{name:'View GitHub issue #7'})).getAttribute('href')).toBe(url);
  expect(screen.getByRole('button',{name:'Create GitHub issue'}).disabled).toBe(true);
});
test('P41 publication requires inline confirmation, reports upstream errors and keeps the issue link',async()=>{
  const url='https://github.com/owner/payments/issues/4';
  const transport=vi.fn().mockResolvedValueOnce(Response.json({error:'github_forbidden'},{status:502}))
    .mockResolvedValueOnce(Response.json({url,number:4},{status:201}));
  const real=createApiClient({...connection,fetch:transport});
  view({...client(),createIssue:real.createIssue}); await screen.findByLabelText('Summary'); click('Create GitHub issue');
  expect(screen.getByText(/The issue will be visible to everyone who can see this repository/).textContent).toContain('owner/payments');
  expect(transport).not.toHaveBeenCalled(); click('Confirm issue creation');
  await screen.findByText(/GitHub denied permission/); click('Create GitHub issue'); click('Confirm issue creation');
  expect((await screen.findByRole('link',{name:'View GitHub issue #4'})).getAttribute('href')).toBe(url);
  expect(screen.getByRole('button',{name:'Create GitHub issue'}).disabled).toBe(true);
  for (const [path,init] of transport.mock.calls) {
    expect(path).toBe(connection.endpoint+'/incidents/id/postmortem/issues'); expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({confirm:true});
  }
});

test('U11 U12 the version conflict appears in a neutral banner and the editor has its own scroll viewport',async()=>{
  const api=client();view(api);
  const summary=await screen.findByLabelText('Summary');
  expect(summary.closest('.editor-scroll.astryx-scrollable-area')).toBeTruthy();
  api.saveDraft.mockRejectedValueOnce(new ApiError('version_conflict'));
  fireEvent.change(summary,{target:{value:'Keep my edit'}});click('Save draft');
  const alert=await screen.findByRole('alert');
  expect(alert.closest('.notice.astryx-banner-frame')).toBeTruthy();
  expect(alert.textContent).toContain('Draft version conflict');
});
