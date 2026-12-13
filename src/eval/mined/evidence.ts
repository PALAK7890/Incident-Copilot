import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { funnelSchema, minedSchema } from './schema.js';

const hash=z.string().regex(/^[0-9a-f]{64}$/);
const manifestSchema=z.strictObject({
  protocolHash:hash, files:z.record(z.string(),hash),date:z.iso.date(),
  tools:z.object({node:z.string().min(1),git:z.string().min(1)}),
});
export const directory='eval/mined';
export const baselinePath='eval/baseline-mined.json';

export function verifyBytes(name:string,bytes:Buffer,expected:string|undefined) {
  if (createHash('sha256').update(bytes).digest('hex')!==expected) throw new Error('SHA-256 mismatch: '+name);
}

export function readEvidence(root=directory) {
  const bytes=(name:string)=>readFileSync(join(root,name));
  const json=(name:string):unknown=>JSON.parse(bytes(name).toString('utf8'));
  const manifest=manifestSchema.parse(json('manifest.json'));
  verifyBytes('PROTOCOL.md',bytes('PROTOCOL.md'),manifest.protocolHash);
  const funnel=funnelSchema.parse(json('funnel.json'));
  const names=readdirSync(join(root,'fixtures')).sort().map(n=>'fixtures/'+n);
  for (const name of Object.keys(manifest.files)) if (!names.includes(name)) throw new Error('Missing fixture: '+name);
  const cases=names.map(name=>{
    const raw=bytes(name);
    verifyBytes(name,raw,manifest.files[name]);
    const item=minedSchema.parse(JSON.parse(raw.toString('utf8')));
    if (name!=='fixtures/'+item.id+'.json') throw new Error('Unexpected fixture name: '+name);
    return item;
  });
  if (manifest.date!==funnel.date || cases.length!==funnel.kept ||
      funnel.repositories.some(r=>cases.filter(c=>c.source.repo===r.repo && c.source.license===r.license).length!==r.kept))
    throw new Error('Mined evidence and funnel disagree');
  return {manifest,funnel,cases};
}
