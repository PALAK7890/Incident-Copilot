import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const text = z.string().min(1);
const event = z.strictObject({ id: text, errorType: text, message: text, stack: text });
const fixture = z.strictObject({
  id: text,
  history: z.array(event.extend({group: text, status: z.enum(['open','resolved']), resolutionNote: text.optional()})).min(1),
  queries: z.array(event.extend({expectedGroup: text.nullable()})).min(1),
});
export type Fixture = z.infer<typeof fixture>;
export type SetName = 'dev' | 'heldout';
export async function loadFixtures(set: SetName, root = 'eval/memory'): Promise<Fixture[]> {
  const dir = join(root, set);
  const names = (await readdir(dir)).filter(name => name.endsWith('.json')).sort();
  if (!names.length) throw new Error('empty_fixture_set');
  return Promise.all(names.map(async name => fixture.parse(JSON.parse(await readFile(join(dir,name),'utf8')))));
}
