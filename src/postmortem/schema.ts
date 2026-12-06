import { z } from 'zod';
import { redactSecrets } from '../redact.js';

const required = (max: number) => z.string().trim().min(1).max(max);
export const itemSchema = z.strictObject({
  title: required(200), owner: z.string().max(80).nullable(), priority: z.enum(['high','medium','low']),
});
export const proseSchema = z.strictObject({
  summary: required(1500), impact: required(1000), rootCause: required(1500),
  contributingFactors: z.array(required(300)).max(6), actionItems: z.array(itemSchema).min(1).max(6),
});
export const contentSchema = proseSchema.extend({
  timeline: z.array(z.strictObject({ at: z.iso.datetime(), kind: z.string(), text: z.string().max(400) })),
});
export type Content = z.infer<typeof contentSchema>;
export type Prose = z.infer<typeof proseSchema>;

export function cleanProse(value: Prose, clean = redactSecrets): Prose {
  return {
    summary: clean(value.summary).slice(0,1500), impact: clean(value.impact).slice(0,1000),
    rootCause: clean(value.rootCause).slice(0,1500),
    contributingFactors: value.contributingFactors.map(s => clean(s).slice(0,300)),
    actionItems: value.actionItems.map(item => ({...item, title: clean(item.title).slice(0,200),
      owner: item.owner && clean(item.owner).slice(0,80)})),
  };
}
