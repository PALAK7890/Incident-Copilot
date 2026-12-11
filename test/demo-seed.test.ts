import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import { incidentFixture } from './support/incident-fixture.js';
import { database } from './support/postmortem-fixture.js';
import { runSeed } from '../scripts/seed-demo.js';
import { seedDemo } from '../src/demo/seed.js';
import { hashKey } from '../src/keys.js';
import { redactSecrets } from '../src/redact.js';

test('H19 a synthetic project contains fourteen incidents and two draft postmortems',database,async t=>{
  const f=await incidentFixture(t); await seedDemo(f.db,{name:'Example'});
  const counts=await f.db.query('SELECT status,count(*)::int AS n FROM incidents GROUP BY status ORDER BY status');
  assert.deepEqual(counts.rows,[{status:'investigating',n:2},{status:'open',n:5},{status:'resolved',n:7}]);
  assert.equal((await f.db.query("SELECT 1 FROM incidents WHERE message NOT LIKE '[demo] %' OR embed_status<>'pending'")).rowCount,0);
  assert.equal((await f.db.query("SELECT 1 FROM postmortems WHERE generated_by='template'")).rowCount,2);
  assert.equal((await f.db.query("SELECT incident_id FROM events GROUP BY incident_id HAVING count(*) BETWEEN 1 AND 3")).rowCount,14);
});
test('H20 reseeding preserves all rows including timestamps',database,async t=>{
  const f=await incidentFixture(t); const first=await seedDemo(f.db,{name:'Demo'});
  async function snapshot(){
    const rows=[];
    for(const table of ['incidents','events','suspects','postmortems','projects'])
      rows.push((await f.db.query('SELECT to_jsonb(t) AS row FROM '+table+' t ORDER BY to_jsonb(t)::text')).rows);
    return rows;
  }
  const before=await snapshot(); const again=await seedDemo(f.db,{id:first.projectId},Date.now()+86400000);
  assert.equal(again.skipped,14); assert.equal(again.inserted,0); assert.deepEqual(await snapshot(),before);
});
test('H21 production guard rejects the seed before opening a database',async()=>{
  let opened=false; const logs:string[]=[];
  assert.equal(await runSeed(['--project-name','Demo'],{NODE_ENV:'production'},()=>{opened=true;throw Error();},
    {log:s=>logs.push(s),error:s=>logs.push(s)}),2);
  assert.equal(opened,false); assert.match(logs.join(' '),/--allow-production/);
});
test('H22 only project creation prints a key and the database stores its hash',database,async t=>{
  const f=await incidentFixture(t); const logs:string[]=[];
  const run=()=>runSeed(['--project-name','New demo'],{},()=>new pg.Pool(f.db.options),{log:s=>logs.push(s),error:assert.fail});
  assert.equal(await run(),0); const {apiKey,projectId}=JSON.parse(logs[0]!);
  assert.match(apiKey,/^ic_[0-9a-f]{64}$/);
  const project=(await f.db.query('SELECT * FROM projects WHERE id=$1',[projectId])).rows[0];
  assert.equal(project.api_key_hash,hashKey(apiKey)); assert.ok(!JSON.stringify(project).includes(apiKey));
  logs.length=0; assert.equal(await run(),0); assert.equal(logs.length,1); assert.ok(!logs.join().includes(apiKey));
});
test('H23 the dashboard feed and details expose critical volume and suspect evidence',database,async t=>{
  const f=await incidentFixture(t), p=await seedDemo(f.db,{name:'Demo'}); const key=p.apiKey!;
  const {incidents}=await (await f.request('/incidents',key)).json(); assert.equal(incidents.length,14);
  assert.ok(incidents.some((i:{eventCount:number;status:string})=>i.status==='open' && i.eventCount>=200));
  for(const i of incidents){
    const d=await f.detail(key,i.id); assert.ok(d.latestEvent.frames.length);
    if(i.status!=='resolved') assert.ok(d.suspects[0].evidence.length);
  }
});
test('H24 a resolved demo recurrence identifies its predecessor',database,async t=>{
  const f=await incidentFixture(t),p=await seedDemo(f.db,{name:'Demo'});
  const {rows}=await f.db.query("SELECT id FROM incidents WHERE fingerprint='demo-stock-version' ORDER BY first_seen");
  assert.equal(rows.length,2); assert.equal((await f.detail(p.apiKey!,rows[1].id)).regressionOf,rows[0].id);
});
test('H25 seeded incident data contains no recognized credentials',database,async t=>{
  const f=await incidentFixture(t); await seedDemo(f.db,{name:'Demo'});
  for(const table of ['incidents','events','suspects','postmortems']){
    const data=JSON.stringify((await f.db.query('SELECT * FROM '+table)).rows); assert.equal(redactSecrets(data),data);
  }
});
