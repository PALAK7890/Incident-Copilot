import { runCli } from '../cli.js';

// Fail closed if an offline evaluation ever tries to reach a model provider.
globalThis.fetch = async () => { throw new Error('Network disabled for eval:mined'); };
process.exitCode = await runCli(['--set=mined','--mode=deterministic','--mined-gate',...process.argv.slice(2)]);
