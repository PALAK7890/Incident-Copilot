import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryConfig, defaultThresholds } from '../src/memory/config.js';
import { createEmbeddingClient, configuredEmbedder, localEmbedder } from '../src/memory/embeddingClient.js';
import { validateProductionConfig } from '../src/config/production.js';

const input = 'private test input', apiKey = 'private-test-credential', model = 'test-model';
const vector = Array<number>(1536).fill(0);
const client = (transport: typeof fetch) => createEmbeddingClient({baseUrl:'https://example.test/v1///',model,apiKey,fetch:transport});
test('M12 send the embeddings request with the configured contract', async () => {
  await client(async (url,init) => {
    assert.equal(url,'https://example.test/v1/embeddings');
    assert.equal(init?.method,'POST');
    assert.equal(new Headers(init.headers).get('Authorization'),'Bearer ' + apiKey);
    assert.equal(new Headers(init.headers).get('Content-Type'),'application/json');
    assert.ok(init.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(String(init.body)),{model,input,dimensions:1536});
    return Response.json({data:[{embedding:vector}]});
  }).embed(input);
});
test('M13 accept only complete finite provider vectors', async () => {
  assert.deepEqual(await client(async () => Response.json({data:[{embedding:vector}]})).embed(input),vector);
  for (const data of [{}, {data:[{}]}, {data:[{embedding:[0]}]}, {data:[{embedding:[NaN,...vector.slice(1)]}]}]) {
    const transport = async () => ({ok:true, json:async () => data}) as Response;
    await assert.rejects(client(transport).embed(input), {message:'bad_response'});
  }
});
test('M14 provider, network and timeout failures expose only a code', async () => {
  for (const [status,code] of [[401,'unauthorized'],[429,'rate_limited'],[400,'bad_request'],[503,'unavailable'],
    [403,'http_error']] as const) {
    await assert.rejects(client(async () => new Response(apiKey + input + ' response', {status})).embed(input), {message:code,code});
  }
  for (const name of ['TimeoutError','AbortError','TypeError']) {
    await assert.rejects(client(async () => { throw Object.assign(new Error(apiKey + input),{name}); }).embed(input),
      {message:name === 'TypeError' ? 'http_error' : 'timeout'});
  }
});
test('M15 reject unsafe embedding endpoints at construction', () => {
  for (const baseUrl of ['file:///etc/test','data:text/plain,test','https://user:pass@example.test']) {
    assert.throws(() => createEmbeddingClient({baseUrl,apiKey,model}), /EMBEDDING_BASE_URL/);
  }
});
test('M16 settings use offline defaults and validate http configuration by variable name', () => {
  assert.equal(configuredEmbedder({},async () => {throw new Error('network');}),localEmbedder);
  const config = memoryConfig({});
  assert.deepEqual(config,{provider:'local',k:3,minSimilarity:defaultThresholds.local});
  for (const invalid of ['0','-1','bogus','Infinity','1.5']) assert.equal(memoryConfig({SIMILAR_K:invalid}).k,3);
  for (const invalid of ['-1','0','bad','2']) assert.equal(memoryConfig({SIMILAR_MIN_SIMILARITY:invalid}).minSimilarity,config.minSimilarity);
  assert.deepEqual(memoryConfig({EMBEDDING_PROVIDER:'http',SIMILAR_MIN_SIMILARITY:'1',SIMILAR_K:'4'}),
    {provider:'http',k:4,minSimilarity:1});
  const env = {NODE_ENV:'production', TRUST_PROXY:'0', DATABASE_URL:'postgres://example', CORS_ORIGINS:'https://example.test'};
  assert.deepEqual(validateProductionConfig({...env,EMBEDDING_PROVIDER:'http'},() => {}).errors.sort(),
    ['EMBEDDING_API_KEY','EMBEDDING_BASE_URL','EMBEDDING_MODEL']);
  assert.deepEqual(validateProductionConfig({...env,EMBEDDING_PROVIDER:'other'},() => {}).errors,['EMBEDDING_PROVIDER']);
  assert.throws(() => memoryConfig({EMBEDDING_PROVIDER:'other'}),/EMBEDDING_PROVIDER/);
  for (const value of [apiKey,localEmbedder.model,'ghp_' + 'x'.repeat(36)]) {
    assert.throws(() => createEmbeddingClient({model:value,apiKey,baseUrl:'https://example.test'}),{message:'Invalid EMBEDDING_MODEL'});
  }
});
