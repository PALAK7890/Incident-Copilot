import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('D16 the migration CLI explains pgvector permissions and availability before running schema changes', () => {
  const pgPath = createRequire(import.meta.url).resolve('pg');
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
