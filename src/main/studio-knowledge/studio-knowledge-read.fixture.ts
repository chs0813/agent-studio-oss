export const sourceMetadata = {
  id: 'k-0123456789abcdef',
  type: 'method',
  status: 'candidate',
  title: 'Canonical source',
  scope: 'global',
  systems: ['codex'],
  signature: 'canonical source',
  evidence: ['event-1'],
  updated: '2026-11-01',
  approved_by: null,
  supersedes: null,
  topics: ['engineering'],
  review_after: '2027-11-01'
}
export const sourceEntry = {
  id: sourceMetadata.id,
  type: sourceMetadata.type,
  status: sourceMetadata.status,
  title: sourceMetadata.title,
  summary: 'A summary is not the original body',
  scope: sourceMetadata.scope,
  systems: sourceMetadata.systems,
  topics: sourceMetadata.topics,
  source_metadata: sourceMetadata,
  body: '## Original\n Preserve the whole original body.\n',
  source_revision: 'a'.repeat(64)
}
