import assert from 'node:assert/strict';
import test from 'node:test';
import { GitHubClient } from '../src/github/client.js';
import { GitHubError } from '../src/github/error.js';
import { postmortemLimit } from '../src/postmortem/config.js';
import { validateProductionConfig } from '../src/config/production.js';

const repo='owner/demo', url='https://github.com/'+repo+'/issues/8';
const payload={title:'Follow-up',body:'Draft'};
test('P13 dedicated issue client sends the configured credential and github headers',async () => {
  const client=new GitHubClient({token:'issue-example',fetch:async (input,init) => {
    assert.equal(String(input),'https://api.github.com/repos/owner/demo/issues');
    assert.equal(init?.method,'POST'); assert.equal(init?.redirect,'error');
    const headers=new Headers(init.headers);
    assert.equal(headers.get('authorization'),'Bearer issue-example');
    assert.equal(headers.get('accept'),'application/vnd.github+json');
    assert.equal(headers.get('x-github-api-version'),'2022-11-28');
    assert.ok(headers.get('user-agent')); assert.deepEqual(JSON.parse(String(init.body)),payload);
    return Response.json({number:8,html_url:url});
  }});
  assert.deepEqual(await client.createIssue(repo,payload),{number:8,htmlUrl:url});
});
test('P14 validates repo and body before fetching and bounds the title',async () => {
  let calls=0;
  const client=new GitHubClient({token:'example',fetch:async (_url,init) => {
    calls++; assert.equal(JSON.parse(String(init?.body)).title.length,256);
    return Response.json({number:8,html_url:url});
  }});
  await assert.rejects(client.createIssue('../demo',payload),{message:'invalid_repo'});
  await assert.rejects(client.createIssue(repo,{...payload,body:'x'.repeat(65001)}),{message:'invalid_request'});
  assert.equal(calls,0); await client.createIssue(repo,{...payload,title:'a'.repeat(300)}); assert.equal(calls,1);
});
test('P15 maps issue errors without including upstream bodies or credentials', async () => {
  const cases: [number,string,Record<string,string>?][]=[[401,'unauthorized'],[403,'forbidden'],[410,'forbidden'],[404,'not_found'],
    [422,'invalid_request'],[429,'rate_limited'],[500,'http_error'],[403,'rate_limited',{'x-ratelimit-remaining':'0'}],
    [403,'rate_limited',{'retry-after':'60'}]];
  for (const [status,code,headers] of cases) {
    const client=new GitHubClient({token:'private-token',fetch:async()=>new Response('private-body',{status,headers})});
    await assert.rejects(client.createIssue(repo,payload), e => e instanceof GitHubError && e.message===code && !/private/.test(String(e.stack)));
  }
});
test('P16 validates daily limits and warns once about disabled issue creation', () => {
  assert.equal(postmortemLimit({}),20); assert.equal(postmortemLimit({PM_DAILY_LIMIT:'0'}),0);
  for (const val of ['','1.2','-1','bad-secret-value','9007199254740993']) {
    assert.equal(postmortemLimit({PM_DAILY_LIMIT:val}),20);
    const warnings:string[]=[];
    const r=validateProductionConfig({NODE_ENV:'production',PM_DAILY_LIMIT:val},s=>warnings.push(s));
    assert.ok(r.errors.includes('PM_DAILY_LIMIT'));
    assert.equal(warnings.filter(s=>s.includes('GITHUB_ISSUES_TOKEN')).length,1);
    assert.ok(!warnings.join().includes('bad-secret-value'));
  }
});
