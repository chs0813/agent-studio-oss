import {
  studioKnowledgeReadSchema,
  studioKnowledgeListSchema,
  studioKnowledgeReviewListSchema,
  studioKnowledgeStatsSchema,
  type StudioKnowledgeReply
} from '../../shared/studio-knowledge'
import type { EvolveCommandClient } from './evolve-command-client'

export async function readStudioKnowledge(
  client: Pick<EvolveCommandClient, 'reviewList' | 'knowledgeList' | 'stats'>,
  input: unknown
): Promise<StudioKnowledgeReply> {
  const request = studioKnowledgeReadSchema.parse(input)
  if (request.kind === 'reviews') {
    // Evolve's published review_list has no cursor; never simulate pagination over canonical snapshots.
    if (request.cursor !== undefined) {
      return { ok: false, error: 'invalid' }
    }
    const response = await client.reviewList({ limit: request.limit })
    if (!response.ok) {
      return { ok: false, error: response.error.code }
    }
    const result = studioKnowledgeReviewListSchema.safeParse(response.result)
    return result.success
      ? { ok: true, kind: request.kind, value: result.data }
      : { ok: false, error: 'invalid' }
  }
  const { kind, ...payload } = request
  const response =
    kind === 'knowledge' ? await client.knowledgeList(payload) : await client.stats(payload)
  if (!response.ok) {
    return { ok: false, error: response.error.code }
  }
  if (kind === 'stats') {
    const result = studioKnowledgeStatsSchema.safeParse(response.result)
    return result.success ? { ok: true, kind, value: result.data } : { ok: false, error: 'invalid' }
  }
  const result = studioKnowledgeListSchema.safeParse(response.result)
  return result.success ? { ok: true, kind, value: result.data } : { ok: false, error: 'invalid' }
}
