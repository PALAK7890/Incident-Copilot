import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { connect } from '../src/db.js';
import { seedDemo } from '../src/demo/seed.js';

export async function runSeed(args: string[], env = process.env, open = connect,
  io = {log: (line: string) => console.log(line), error: (line: string) => console.error(line)}) {
  let selector: {id: string} | {name: string};
  try {
    const {values} = parseArgs({args,options:{
      'project-id':{type:'string'}, 'project-name':{type:'string'}, 'allow-production':{type:'boolean'},
    }});
    if (env.NODE_ENV === 'production' && !values['allow-production']) {
      io.error('Seeding production requires --allow-production.'); return 2;
    }
    const id=values['project-id'], name=values['project-name']?.trim();
    if (id !== undefined && name === undefined && z.uuid().safeParse(id).success) selector={id};
    else if (name && id === undefined) selector={name};
    else throw new Error();
  } catch {
    io.error('Select a project using --project-id UUID or --project-name NAME.'); return 2;
  }
  try {
    const db=open();
    try {
      const {projectId,apiKey,inserted,skipped}=await seedDemo(db,selector);
      if (apiKey) io.log(JSON.stringify({projectId,apiKey}));
      io.log('Synthetic incidents inserted: ' + inserted + ', skipped: ' + skipped);
    } finally { await db.end(); }
    return 0;
  } catch {
    io.error('Seed failed. Check the selected project, database and migrations.'); return 1;
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await runSeed(process.argv.slice(2));
