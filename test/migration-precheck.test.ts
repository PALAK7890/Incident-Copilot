import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('D16 the migration CLI explains pgvector permissions and availability before running schema changes', () => {
  const pgPath = import.meta.resolve('pg');
  for (const code of ['42501', '0A000', '58P01', 'available']) {
    // Substitute only the connection. Run the built entry point, transaction, and SQL file runner.
    const preload = `
      import pg from ${JSON.stringify(pgPath)};
      pg.Pool.prototype.connect = async () => ({
        async query(sql) {
          if (sql === 'CREATE EXTENSION IF NOT EXISTS vector' && ${JSON.stringify(code)} !== 'available')
            throw Object.assign(new Error('private-driver-detail'), {code: ${JSON.stringify(code)}});
          if (sql.startsWith('INSERT INTO schema_migrations')) console.log('migration applied');
          return {rowCount: 0};
        },
        release() {}
      });
    `;
    const result = spawnSync(process.execPath, ['--import', 'data:text/javascript,' + encodeURIComponent(preload),
      fileURLToPath(new URL('../src/migrate.js', import.meta.url))], {
      encoding: 'utf8', env: { DATABASE_URL: 'postgres://localhost/simulated' }, timeout: 10000,
    });
    assert.equal(result.status, code === 'available' ? 0 : 1);
    if (code === 'available') assert.match(result.stdout, /migration applied/);
    else {
      assert.match(result.stderr, /pgvector.*administrator/);
      assert.doesNotMatch(result.stderr, /private-driver-detail/);
      assert.doesNotMatch(result.stdout, /migration applied/);
    }
  }
});

test('the initial project key is accepted on a fresh database only', {
  skip: !process.env.DATABASE_URL && 'Requires PostgreSQL',
}, async (t) => {
  const {default: pg} = await import('pg');
  const {randomUUID} = await import('node:crypto');
  const {createKey, hashKey} = await import('../src/keys.js');
  const schema = 'bootstrap_' + randomUUID().replaceAll('-', '');
  const url = new URL(process.env.DATABASE_URL!);
  const db = new pg.Pool({connectionString: url.href});
  await db.query('CREATE SCHEMA ' + schema);
  t.after(async () => {
    try { await db.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); }
    finally { await db.end(); }
  });
  url.searchParams.set('options', '-c search_path=' + schema + ',public');
  function migrate(hash: string) {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('../src/migrate.js', import.meta.url))], {
      encoding: 'utf8', env: {DATABASE_URL: url.href, INITIAL_PROJECT_KEY_HASH: hash}, timeout: 20000,
    });
    assert.ok(!result.stdout.includes(hash) && !result.stderr.includes(hash));
    return result.status;
  }
  const hash = hashKey(createKey());
  assert.equal(migrate('invalid-hash'), 1);
  assert.equal(migrate(hash), 0);
  const projects = () => db.query('SELECT name, api_key_hash FROM ' + schema + '.projects');
  assert.deepEqual((await projects()).rows, [{name: 'Incident Copilot', api_key_hash: hash}]);
  assert.equal(migrate(hashKey(createKey())), 0);
  assert.deepEqual((await projects()).rows, [{name: 'Incident Copilot', api_key_hash: hash}]);
  await db.query('DELETE FROM ' + schema + '.projects');
  assert.equal(migrate(hash), 0);
  assert.equal((await projects()).rowCount, 0);
});
