import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('J16 typescript resolves the published declarations and express middleware type', () => {
  const require = createRequire(import.meta.url);
  execFileSync(process.execPath, [
    require.resolve('typescript/bin/tsc'), '--noEmit', '--strict', '--target', 'ES2022',
    '--module', 'NodeNext', fileURLToPath(new URL('./types-usage.ts', import.meta.url)),
  ], { stdio: 'pipe' });
});
