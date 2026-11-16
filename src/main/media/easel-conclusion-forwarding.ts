import { createHash } from 'node:crypto'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import { open } from 'node:fs/promises'
import { extname } from 'node:path'
import { TextDecoder } from 'node:util'
import { z } from 'zod'
import { EvolveCommandClient } from '../studio-knowledge/evolve-command-client'
import { easelOutputProjectReadSchema } from '../../shared/media/easel-output-directory'
import { outputScope, assertScopeUnchanged } from './easel-output-scope'
import type { EaselExecutionContext } from './easel-module-execution'

export const EASEL_CONCLUSION_SKILLS = [
  'skill-algorithm-updates',
  'skill-news-intelligence',
  'skill-competitor-analysis',
  'skill-cross-platform-diff',
  'skill-content-postmortem'
] as const
const skillSchema = z.enum(EASEL_CONCLUSION_SKILLS)
const requestSchema = z
  .object({
    skillId: z.string(),
    path: easelOutputProjectReadSchema.shape.path,
    platform: z.string().trim().min(1).max(80).optional(),
    topics: z.array(z.string().min(1).max(80)).max(20).default([]),
    kind: z.enum(['method', 'lesson']).default('method')
  })
  .strict()
const provenanceSchema = z
  .object({
    ticketId: z.string().min(1).max(200),
    agentId: z.string().min(1).max(200).nullable().default(null),
    scope: z.string().regex(/^(?:global|(?:dept|project):[\p{L}\p{N}_-]+)$/u)
  })
  .strict()
const parametersSchema = z
  .object({
    reviewDays: z.number().int().min(1).max(3650).default(90),
    maxBytes: z.number().int().min(1).max(1_048_576).default(48_000)
  })
  .strict()
type ConclusionClient = Pick<EvolveCommandClient, 'ingest' | 'recordConclusion'>
export type EaselConclusionProvenance = {
  skillId: string
  events: Pick<StudioRuntimeEventStore, 'append'>
  ticketId: string
  agentId: string | null
  scope: string
  context: EaselExecutionContext
}

async function readConclusion(path: string, maxBytes: number): Promise<string> {
  const file = await open(path, 'r')
  try {
    const info = await file.stat()
    if (!info.isFile() || info.size > maxBytes) {
      throw new Error('easel_conclusion_invalid_file')
    }
    const bytes = Buffer.alloc(maxBytes + 1)
    let length = 0
    while (length < bytes.length) {
      const read = await file.read(bytes, length, bytes.length - length, length)
      if (!read.bytesRead) {
        break
      }
      length += read.bytesRead
    }
    if (length > maxBytes) {
      throw new Error('easel_conclusion_too_large')
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)).trim()
    if (!text) {
      throw new Error('easel_conclusion_empty')
    }
    return text
  } finally {
    await file.close()
  }
}

/** Host-only handoff of a finished conclusion, never a raw news/publishing/asset side effect. */
export async function forwardEaselConclusion(
  owner: EaselConclusionProvenance,
  input: unknown,
  client: ConclusionClient = new EvolveCommandClient(),
  parameters: unknown = {},
  now = Date.now
) {
  const request = requestSchema.parse(input)
  const skillId = skillSchema.parse(
    request.skillId.startsWith('skill-') ? request.skillId : `skill-${request.skillId}`
  )
  const originalSkill = skillSchema.parse(
    owner.skillId.startsWith('skill-') ? owner.skillId : `skill-${owner.skillId}`
  )
  if (originalSkill !== skillId) {
    throw new Error('easel_conclusion_source_mismatch')
  }
  const provenance = provenanceSchema.parse({
    ticketId: owner.ticketId,
    agentId: owner.agentId,
    scope: owner.scope
  })
  const limits = parametersSchema.parse(parameters)
  if (owner.context.executionHostId !== 'local') {
    throw new Error('easel_conclusion_requires_original_host')
  }
  if (!['.md', '.txt'].includes(extname(request.path).toLowerCase())) {
    throw new Error('easel_conclusion_requires_report')
  }
  if (skillId === 'skill-algorithm-updates' && !request.platform) {
    throw new Error('easel_conclusion_platform_required')
  }
  const scope = await outputScope(owner.context, request.path)
  const text = await readConclusion(scope.target, limits.maxBytes)
  await assertScopeUnchanged(scope, request.path)
  const source = `Easel ${skillId}; Studio ticket ${provenance.ticketId}; source ${request.path}`
  const objectId = `easel-conclusion:${createHash('sha256')
    .update(JSON.stringify([provenance.ticketId, skillId, scope.target, text]))
    .digest('hex')}`
  const record = (state: string, reason: string) =>
    owner.events.append({
      kind: 'delivery',
      objectId,
      ticketId: provenance.ticketId,
      agentId: provenance.agentId,
      state,
      reason,
      level: state === 'unknown' ? 'warn' : 'info',
      at: new Date(now()).toISOString()
    })
  record('forwarding', 'easel_conclusion')
  try {
    const policy = skillId === 'skill-algorithm-updates'
    const response =
      skillId === 'skill-content-postmortem'
        ? await client.recordConclusion({
            kind: request.kind,
            summary: `${source}\n\n${text}`,
            task_id: provenance.ticketId
          })
        : await client.ingest({
            path: scope.target,
            note: source,
            scope: provenance.scope,
            source_system: 'studio',
            ...(provenance.agentId ? { source_agent: provenance.agentId } : {}),
            topics: [
              ...new Set([
                ...(policy ? ['平台政策', request.platform ?? ''] : []),
                ...request.topics
              ])
            ],
            ...(policy
              ? {
                  review_after: new Date(now() + limits.reviewDays * 86_400_000)
                    .toISOString()
                    .slice(0, 10)
                }
              : {})
          })
    record(
      response.ok ? 'forwarded' : 'unknown',
      response.ok ? 'evolve_accepted' : `evolve_${response.error.code}`
    )
    return response
  } catch (error) {
    record('unknown', 'evolve_handoff_uncertain')
    throw error
  }
}
