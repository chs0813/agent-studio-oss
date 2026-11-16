export const entry = {
  id: 'fixture-k1',
  title: 'Bounded retry procedure',
  type: 'method',
  status: 'candidate',
  summary: 'Use a bounded timeout and preserve the original execution reference.',
  body: 'Review this procedure against the original evidence before promotion.',
  scope: 'project',
  systems: ['codex'],
  topics: ['reliability'],
  evidence_count: 2
}
export const stats = {
  as_of: '2026-11-01T10:00:00Z',
  window: '7d',
  health: {
    daily: { status: 'ok' },
    distill: { status: 'warning' },
    index: { status: 'ok' },
    database_bytes: 1024
  },
  knowledge: {
    pending: 1,
    oldest_pending_days: 1,
    new_candidates_this_week: 1,
    approved_this_week: 2,
    retired_this_week: 0
  },
  usage: { delivered: 8, used: 6, reference_rate: 0.75, status: 'ok' },
  systems: [
    {
      system: 'codex',
      status: 'ok',
      events_24h: 8,
      events_7d: 20,
      last_event_at: '2026-11-01T10:00:00Z'
    }
  ]
}
export const rulesFixture = {
  rotationUsedPercent: 90,
  quotaSnapshotMaxAgeSeconds: 300,
  quotaProbeSeconds: 60,
  quotaRecoveryMode: 'manual'
}
export const usageFixture = {
  status: 'ok',
  updatedAt: Date.now(),
  session: { usedPercent: 24, resetsAt: Date.now() + 3600000 },
  weekly: { usedPercent: 56, resetsAt: Date.now() + 86400000 }
}
export const subscriptionsFixture = {
  observedAt: '2026-11-01T10:00:00Z',
  target: { runtime: 'host', wslDistro: null },
  targets: [{ runtime: 'host', wslDistro: null }],
  providers: [
    {
      provider: 'claude',
      selectedAccountId: 'claude-demo',
      accounts: [
        {
          accountId: 'claude-demo',
          displayLabel: 'claude-demo@example.test',
          usage: usageFixture,
          usedPercent: 56
        },
        {
          accountId: 'claude-backup',
          displayLabel: 'backup@example.test',
          usage: null,
          usedPercent: null
        }
      ]
    },
    {
      provider: 'codex',
      selectedAccountId: 'codex-demo',
      accounts: [
        {
          accountId: 'codex-demo',
          displayLabel: 'codex-demo@example.test',
          usage: usageFixture,
          usedPercent: 56
        }
      ]
    }
  ],
  rules: rulesFixture,
  decisions: [
    {
      id: 'fixture-decision',
      kind: 'quota',
      at: '2026-11-01T10:00:00Z',
      state: 'wait',
      reason: 'subscription_execution_busy',
      objectId: 'fixture-session'
    }
  ],
  decisionsAvailable: true
}

export const toolsFixture = {
  sources: [
    {
      id: 'a'.repeat(64),
      provider: 'codex',
      label: 'Codex native user',
      revision: 'b'.repeat(64),
      status: 'available',
      canRegister: true
    }
  ],
  servers: [
    {
      ref: { sourceId: 'a'.repeat(64), name: 'fixture-native-tool', revision: 'c'.repeat(64) },
      provider: 'codex',
      transport: 'stdio',
      available: true
    }
  ],
  distribution: 'additional-session-tools',
  inherited: 'native-user-and-project'
}
export const fileRootsFixture = [
  {
    id: 'folder:public',
    path: '/fixture/公共',
    displayName: '公共 · fixture-local',
    executionHostId: 'local',
    repoId: null,
    kind: 'public'
  }
]
export const fileEntriesFixture = [
  { name: '品牌', isDirectory: true, isSymlink: false },
  { name: '模板', isDirectory: true, isSymlink: false },
  { name: '素材库', isDirectory: true, isSymlink: false },
  { name: 'brand.md', isDirectory: false, isSymlink: false },
  { name: 'brand.md.meta.json', isDirectory: false, isSymlink: false }
]

export const knowledgeOriginalFixture = {
  id: 'k-0123456789abcdef',
  type: 'method',
  status: 'candidate',
  title: 'Bounded retry procedure',
  scope: 'project',
  systems: ['codex'],
  signature: 'fixture-method-signature',
  evidence: ['fixture-evidence'],
  updated: '2026-11-01',
  approved_by: null,
  supersedes: null,
  topics: ['reliability'],
  review_after: '2026-11-08'
}
export const knowledgeDetailFixture = {
  ok: true,
  detail: {
    knowledgeId: knowledgeOriginalFixture.id,
    sourceRevision: 'a'.repeat(64),
    snapshot: { metadata: knowledgeOriginalFixture, body: entry.body }
  }
}
export const knowledgeReviewFixture = {
  ...entry,
  ...knowledgeOriginalFixture,
  source_metadata: knowledgeOriginalFixture,
  source_revision: 'a'.repeat(64)
}
