import test from 'node:test';
import assert from 'node:assert/strict';
import { retentionDays } from '../src/config/operations.js';
import { validateProductionConfig } from '../src/config/production.js';

test('H10 retention settings default safely and production errors name the variable', () => {
  assert.equal(retentionDays({}),90);
  for (const n of ['0','45']) assert.equal(retentionDays({RETENTION_DAYS:n}),Number(n));
  for (const value of ['-1','3.5','x','private-sentinel','9007199254740993']) {
    assert.equal(retentionDays({RETENTION_DAYS:value}),90);
    const env={NODE_ENV:'production',PORT:'3000',DATABASE_URL:'postgres://localhost/db',
      CORS_ORIGINS:'http://localhost:5173',TRUST_PROXY:'0',RETENTION_DAYS:value};
    assert.deepEqual(validateProductionConfig(env,()=>{}).errors,['RETENTION_DAYS']);
  }
});
