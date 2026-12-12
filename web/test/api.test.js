import {test,expect,vi} from 'vitest';
import {createApiClient,normalizeEndpoint} from '../src/lib/api';
import {connection,incident,suspect,detail,recordedDetail} from './fixtures';
const client = fetch => createApiClient({...connection,fetch});
const response = (data,status=200) => Response.json(data,{status});
test('W18 list uses the authenticated GET contract',async()=>{
  const fetch=vi.fn(async()=>response({incidents:[incident()]}));
  await client(fetch).listIncidents({status:'open',limit:12,offset:7});
  const [[url,init]]=fetch.mock.calls;
  expect(url).toBe(connection.endpoint+'/incidents?status=open&limit=12&offset=7');
  expect(url).not.toContain(connection.apiKey); expect(init.method).toBe('GET');
  expect(init.headers.Authorization).toBe('Bearer '+connection.apiKey);
});
test('W19 offset pages exhaust on an empty page and stop at the cap',async()=>{
  for(const [count,cap,expectedOffsets] of [[100,200,[0,100]],[300,999,[0,100]],[190,130,[0,100]],[2,200,[0]]]){
    const rows=Array.from({length:count},(_,i)=>incident(String(i)));
    const offsets=[];
    const api=client(async address=>{
      const query=new URL(address).searchParams, offset=Number(query.get('offset')), limit=Number(query.get('limit'));
      offsets.push(offset); return response({incidents:rows.slice(offset,offset+limit)});
    });
    expect(await api.fetchAllIncidents(cap)).toEqual(rows.slice(0,Math.min(cap,200)));
    expect(offsets).toEqual(expectedOffsets);
  }
});
test('W20 detail retains the server evidence, scores, optional nomination and llm fields',async()=>{
  const item=detail(incident(),{suspects:[suspect(1,{nomination:'risk_file',evidence:[{reason:'dependency_manifest',files:['package.json']}],finalScore:.91,llmConfidence:.8})]});
  expect(await client(async()=>response(item)).getIncident(item.id)).toEqual(item);
});
test('incident detail keeps release and environment from the latest event, including nulls',async()=>{
  const read=event=>client(async()=>response({...recordedDetail,latestEvent:event})).getIncident(recordedDetail.id);
  expect(await read(recordedDetail.latestEvent)).toEqual(recordedDetail);
  for(const field of ['release','environment']){
    const event={...recordedDetail.latestEvent,[field]:null};
    expect((await read(event)).latestEvent).toEqual(event);
  }
});
test('incident detail rejects missing or malformed deployment fields',async()=>{
  for(const field of ['release','environment'])for(const value of [undefined,1,{},[]]){
    const latestEvent={...recordedDetail.latestEvent,[field]:value};
    const api=client(async()=>response({...recordedDetail,latestEvent}));
    await expect(api.getIncident(recordedDetail.id)).rejects.toMatchObject({code:'bad_response'});
  }
});
test('W21 HTTP and network failures expose safe categorized errors',async()=>{
  for(const [status,code] of [[401,'unauthorized'],[404,'not_found'],[429,'rate_limited'],[503,'server'],[0,'network']]){
    const api=client(async()=>{if(!status)throw Error(connection.apiKey);return response({error:connection.apiKey},status);});
    const error=await api.listIncidents().catch(e=>e);
    expect(error.code).toBe(code); expect(error.message).not.toContain(connection.apiKey);
  }
});
test('W22 missing fields, invalid nested data and invalid JSON become bad_response',async()=>{
  for(const obj of [{},null,{...detail(),id:undefined},{...detail(),suspects:[null]}])
    await expect(client(async()=>response(obj)).getIncident('x')).rejects.toMatchObject({code:'bad_response'});
  await expect(client(async()=>new Response('[')).listIncidents()).rejects.toMatchObject({code:'bad_response'});
});
test('W23 actions use the real POST paths and distinguish conflicts',async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(response(incident())).mockResolvedValueOnce(response({incidentId:'x',analysisStatus:'pending'},202)).mockResolvedValueOnce(response({},409));
  const api=client(fetch); await api.resolveIncident('x'); await api.analyzeIncident('x');
  await expect(api.analyzeIncident('x')).rejects.toMatchObject({code:'conflict'});
  expect(fetch.mock.calls.map(([url,o])=>[url.replace(connection.endpoint,''),o.method]))
    .toEqual([['/incidents/x/resolve','POST'],['/incidents/x/analyze','POST'],['/incidents/x/analyze','POST']]);
});
test('W24 endpoint validation runs before making requests',()=>{
  expect(normalizeEndpoint(connection.endpoint+'///')).toBe(connection.endpoint);
  for(const endpoint of ['javascript:alert(1)','file:///a','bad','http:/host','https:host','https:////host','https://name:pass@x.test','https://x.test/?key=x'])
    expect(()=>createApiClient({...connection,endpoint})).toThrow();
});

test('M44 resolution posts JSON only when details are supplied',async()=>{
  const fetch=vi.fn(async()=>response(incident()));
  const api=client(fetch); await api.resolveIncident('i'); await api.resolveIncident('i',{note:'Restore cache'});
  expect(fetch.mock.calls[0][1].body).toBeUndefined();
  expect(fetch.mock.calls[0][1].headers['Content-Type']).toBeUndefined();
  expect(fetch.mock.calls[1][1].headers['Content-Type']).toBe('application/json');
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({note:'Restore cache'});
});
