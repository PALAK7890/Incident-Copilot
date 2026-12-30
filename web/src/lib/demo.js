// A per-tab, disposable API implementation. It never receives an endpoint or a key.
const cases = [
  [
    'database',
    [],
    'TimeoutError: Connection pool exhausted',
    264,
    'db/pool',
    'A report held connections after its deadline.',
    'Release the connection in finally and bound report concurrency.',
  ],
  [
    'payments',
    ['database'],
    'Error: Payment authorization timed out',
    96,
    'billing/charge',
    'Database waits exceeded the payment deadline.',
    'Cap retries and confirm idempotency before replaying a charge.',
  ],
  [
    'identity',
    ['database'],
    'Error: Session lookup unavailable',
    32,
    'auth/session',
    'Session reads were waiting for a free connection.',
    'Reserve capacity for authentication and check sign-in success.',
  ],
  [
    'checkout',
    ['payments', 'identity'],
    'TypeError: Cannot read properties of undefined (reading name)',
    24,
    'orders/guest',
    'Guest orders omit the customer record.',
    'Use Guest when the customer is missing and test both order types.',
  ],
  [
    'worker',
    ['database'],
    'RangeError: Heap limit reached',
    11,
    'jobs/export',
    'An export accumulated every row in memory.',
    'Stream results in batches and monitor heap use.',
  ],
  [
    'gateway',
    ['checkout', 'identity'],
    'Error: Bad upstream response after deployment',
    203,
    'edge/router',
    'The gateway sent requests to the wrong upstream version.',
    'Roll back the route and verify a canary request.',
  ],
];
export function createDemo(start = Date.now()) {
  const drafts = new Map();
  const ago = (minutes) => new Date(start - minutes * 60000).toISOString();
  const rows = cases.map(([service, dependencies, message, eventCount], i) => {
    const first = 28 - i * 4;
    const samples = [0, 1, 2, 4, 6].map((offset, j) => ({
      at: ago(first - offset),
      count: Math.floor(eventCount / 5) + Number(j < eventCount % 5),
    }));
    return {
      id: service,
      service,
      dependencies,
      message,
      eventCount,
      samples,
      fingerprint: service,
      environment: 'simulation',
      release: 'v2.8.1',
      firstSeen: samples[0].at,
      lastSeen: samples.at(-1).at,
      status: i === 4 ? 'resolved' : i === 2 ? 'investigating' : 'open',
      resolvedAt: i === 4 ? ago(3) : null,
    };
  });
  const get = (id) => rows.find((row) => row.id === id);
  const list = async () => rows.map((row) => ({ ...row }));
  function detail(id) {
    const row = get(id),
      i = rows.indexOf(row);
    const [, , , , file, cause, fix] = cases[i],
      path = 'src/' + file + '.js',
      line = 12 + i;
    const frame = { file: path, line, column: 9, functionName: id, inApp: true };
    return {
      ...row,
      resolutionNote: row.resolutionNote || (row.resolvedAt ? fix : null),
      analysisStatus: 'done',
      analyzedAt: row.analyzedAt ?? row.firstSeen,
      llmStatus: 'skipped',
      similar: [],
      postmortemStatus: drafts.has(id) ? 'draft' : null,
      latestEvent: {
        id,
        createdAt: row.lastSeen,
        release: row.release,
        environment: row.environment,
        stackTrace: row.message + '\n    at ' + id + ' (' + path + ':' + line + ':9)',
        frames: [frame],
      },
      suspects: [
        {
          rank: 1,
          commitSha: 'de0a00' + i,
          message: cause,
          score: 0.88,
          nomination: 'stack_match',
          evidence: [
            { ...frame, matchedRepoPath: path, fileMatched: true, lineMatched: true, frameIndex: 0 },
          ],
        },
      ],
    };
  }
  return {
    demo: true,
    listIncidents: list,
    fetchAllIncidents: list,
    getIncident: async (id) => detail(id),
    resolveIncident: async (id, body = {}) =>
      Object.assign(get(id), {
        status: 'resolved',
        resolvedAt: new Date().toISOString(),
        resolutionNote: body.note,
        fixCommitSha: body.fixCommitSha,
      }),
    analyzeIncident: async (id) => {
      get(id).analyzedAt = new Date().toISOString();
      return { analysisStatus: 'done' };
    },
    suggestFix: async id => {
      get(id).fixProposal = {id, status:'pending', original:'const name = order.customer.name;',
        replacement:"const name = order.customer?.name ?? 'Guest';", reason:'Guest orders have no customer object.',
        test:"expect(displayName({})).toBe('Guest');"};
    },
    reviewFix: async (id,{status}) => Object.assign(get(id).fixProposal,
      {status,reviewedBy:'Demo responder',reviewedAt:new Date().toISOString()}),
    ask: async (id, question) => {
      const row = get(id),
        [, , , , file, cause, fix] = cases[rows.indexOf(row)];
      const advice = /test|verify|fix|recover/i.test(question) ? fix : cause + ' ' + fix;
      return {
        source: 'Simulation',
        answer: row.service + ' · ' + row.eventCount + ' events. ' + advice,
        citations: ['src/' + file + '.js'],
      };
    },
    generateDraft: async (id) => {
      const r = detail(id);
      drafts.set(id, {
        status: 'draft',
        version: 1,
        edited: false,
        generatedBy: 'template',
        updatedAt: new Date().toISOString(),
        content: {
          summary: r.message,
          impact: r.eventCount + ' simulated events',
          rootCause: r.suspects[0].message,
          contributingFactors: ['Simulated dependency failure'],
          actionItems: [{ title: r.resolutionNote || 'Verify recovery', priority: 'high', owner: null }],
          timeline: [
            { at: r.firstSeen, kind: 'first_seen', text: 'First error' },
            { at: r.resolvedAt, kind: 'resolved', text: 'Resolved' },
          ],
        },
      });
      return 'pending';
    },
    getDraft: async (id) => drafts.get(id),
    saveDraft: async (id, content) => {
      const d = drafts.get(id);
      return Object.assign(d, {
        content: { ...content, timeline: d.content.timeline },
        version: d.version + 1,
        edited: true,
      });
    },
    downloadDraft: async (id) => {
      const d = drafts.get(id).content;
      return new Blob(
        [
          [
            '# ' + id + ' drill',
            d.summary,
            d.impact,
            d.rootCause,
            ...d.contributingFactors,
            ...d.actionItems.map((a) => a.title),
          ].join('\n\n'),
        ],
        { type: 'text/markdown' },
      );
    },
  };
}
