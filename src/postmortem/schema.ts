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

// PostgreSQL JSONB cannot represent NUL or isolated UTF-16 surrogates.
export function boundedText(text: string, max: number, clean = redactSecrets) {
  return clean(text).slice(0,max).replace(/[\u0000\ud800-\udfff]/gu, '\ufffd');
}

export function cleanProse(value: Prose, clean = redactSecrets): Prose {
  return {
    summary: boundedText(value.summary,1500,clean), impact: boundedText(value.impact,1000,clean),
    rootCause: boundedText(value.rootCause,1500,clean),
    contributingFactors: value.contributingFactors.map(s => boundedText(s,300,clean)),
    actionItems: value.actionItems.map(item => ({...item, title: boundedText(item.title,200,clean),
      owner: item.owner && boundedText(item.owner,80,clean)})),
  };
}
