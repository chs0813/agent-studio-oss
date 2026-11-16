export const originalKnowledgeMetadata = {
  id: 'k-0123456789abcdef',
  type: 'method',
  status: 'candidate',
  title: 'Canonical title',
  scope: 'project',
  systems: ['codex'],
  signature: 'method-signature',
  evidence: [],
  updated: '2026-11-01',
  approved_by: null,
  supersedes: null,
  topics: [],
  review_after: '2026-11-08'
}
export const knowledgeDetailFixture = (
  status = 'candidate',
  revision = 'a'.repeat(64),
  id = originalKnowledgeMetadata.id
) => ({
  ok: true,
  detail: {
    knowledgeId: id,
    sourceRevision: revision,
    snapshot: { metadata: { ...originalKnowledgeMetadata, status, id }, body: 'Original body' }
  }
})
export const knowledgeRowFixture = () => ({
  ...originalKnowledgeMetadata,
  summary: 'List summary',
  body: 'Original body',
  source_metadata: originalKnowledgeMetadata,
  source_revision: 'a'.repeat(64)
})
