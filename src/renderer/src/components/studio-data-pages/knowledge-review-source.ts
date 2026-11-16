import { z } from 'zod'
import { StudioKnowledgeSnapshotSchema } from '../../../../shared/studio-knowledge-approval'
import {
  studioKnowledgeEntrySchema,
  type StudioKnowledgeEntry
} from '../../../../shared/studio-knowledge'
const detailSchema = z.object({
  ok: z.literal(true),
  detail: z.object({
    knowledgeId: z.string(),
    sourceRevision: z.string().regex(/^[a-f0-9]{64}$/),
    snapshot: StudioKnowledgeSnapshotSchema
  })
})

export function canonicalKnowledgeSource(id: string, reply: unknown): StudioKnowledgeEntry {
  const { detail } = detailSchema.parse(reply)
  const { metadata, body } = detail.snapshot
  if (
    detail.knowledgeId !== id ||
    metadata.id !== id ||
    !metadata.title.trim() ||
    !metadata.scope.trim() ||
    !body.trim()
  ) {
    throw new Error('studio_knowledge_detail_invalid')
  }
  return studioKnowledgeEntrySchema.parse({
    ...metadata,
    summary: '',
    body,
    source_metadata: metadata,
    source_revision: detail.sourceRevision
  })
}

export function reviewDecision(
  source: StudioKnowledgeEntry,
  row: StudioKnowledgeEntry,
  fromReview: boolean
) {
  const changed = source.source_revision !== row.source_revision
  return {
    changed,
    approve:
      source.status === 'candidate' ||
      (source.status === 'active' && fromReview && !changed && Boolean(row.review_reasons?.length)),
    retire: source.status !== 'retired'
  }
}

export function reviewListSource(row: StudioKnowledgeEntry): StudioKnowledgeEntry | null {
  try {
    const source = canonicalKnowledgeSource(row.id, {
      ok: true,
      detail: {
        knowledgeId: row.id,
        sourceRevision: row.source_revision,
        snapshot: { metadata: row.source_metadata, body: row.body }
      }
    })
    return ['title', 'type', 'status', 'scope'].every((key) => row[key] === source[key])
      ? source
      : null
  } catch {
    return null
  }
}
