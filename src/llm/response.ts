import { z } from 'zod';
import { redactSecrets } from '../redact.js';

const responseSchema = z.object({
  summary: z.string().min(1).max(1000),
  rootCause: z.string().max(1000).optional(),
  suspects: z.array(z.object({
    commitSha: z.string(),
    confidence: z.number(),
    reasoning: z.string().min(1).max(1500),
    citations: z.array(z.object({ file: z.string(), line: z.number().int().positive().optional() })).max(5),
  })).max(10),
});

export type LlmResult = z.infer<typeof responseSchema> & { rootCause: string };
type InvalidReason = 'no_json' | 'invalid_json' | 'schema_mismatch' | 'no_valid_suspects';
type ParsedResponse = { ok: true; value: LlmResult } | { ok: false; reason: InvalidReason };
type Candidate = { sha: string; files: string[]; lines?: Map<string, Set<number>> };

function resolveCandidate(sha: string, candidates: Candidate[]) {
  const exact = candidates.find((candidate) => candidate.sha === sha);
  if (exact || sha.length < 7) return exact;
  const matches = candidates.filter((candidate) => candidate.sha.startsWith(sha));
  return matches.length === 1 ? matches[0] : undefined;
}

export function parseLlmResponse(text: string, candidates: Candidate[]): ParsedResponse {
  const source = text.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi, '');
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start < 0 || end < start) return { ok: false, reason: 'no_json' };

  let data: unknown;
  try {
    data = JSON.parse(source.slice(start, end + 1));
  } catch {
    return { ok: false, reason: 'invalid_json' };
  }
  const parsed = responseSchema.safeParse(data);
  if (!parsed.success) return { ok: false, reason: 'schema_mismatch' };

  const suspects = new Map<string, LlmResult['suspects'][number]>();
  for (const suspect of parsed.data.suspects) {
    const candidate = resolveCandidate(suspect.commitSha, candidates);
    if (!candidate || suspects.has(candidate.sha)) continue;
    suspects.set(candidate.sha, {
      commitSha: candidate.sha,
      confidence: Math.min(1, Math.max(0, suspect.confidence)),
      reasoning: redactSecrets(suspect.reasoning),
      citations: suspect.citations.filter(({ file, line }) => candidate.files.includes(file) &&
        (line === undefined || candidate.lines === undefined || candidate.lines.get(file)?.has(line)))
        .map(({ file, line }) => ({ file: redactSecrets(file), ...(line === undefined ? {} : { line }) })),
    });
  }
  if (!suspects.size) return { ok: false, reason: 'no_valid_suspects' };
  return {
    ok: true,
    value: {
      summary: redactSecrets(parsed.data.summary),
      rootCause: redactSecrets(parsed.data.rootCause ?? ''),
      suspects: [...suspects.values()],
    },
  };
}
