import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { EvolveResponseSchema, type EvolveResponse } from '../../shared/studio-knowledge-api'
import type { StudioKnowledgeDetailResponse } from '../../shared/studio-knowledge-api'
import { studioKnowledgeReviewEntrySchema } from '../../shared/studio-knowledge'
export type { EvolveResponse } from '../../shared/studio-knowledge-api'
import {
  runProcess,
  type ProcessSpec,
  type ProcessResult
} from '../../shared/child-process/run-process'

const windowSchema = z.enum(['24h', '7d', '14d'])
const detailInputSchema = z.object({ knowledgeId: z.string().regex(/^k-[a-f0-9]{16}$/) }).strict()
const detailResultSchema = z
  .object({ items: z.array(studioKnowledgeReviewEntrySchema).length(1), cursor: z.null() })
  .strict()
const readStatsSchema = z.object({ window: windowSchema.optional() }).strict()
const reviewListSchema = z
  .object({
    type: z.enum(['sop', 'failure', 'decision', 'method', 'artifact']).optional(),
    limit: z.number().int().positive().optional(),
    cursor: z.string().min(1).optional()
  })
  .strict()
const knowledgeListSchema = z
  .object({
    filters: z
      .object({
        id: z
          .string()
          .regex(/^k-[a-f0-9]{16}$/)
          .optional(),
        type: z.string().min(1).optional(),
        status: z.string().min(1).optional(),
        scope: z.string().min(1).optional(),
        system: z.string().min(1).optional(),
        dept: z.string().min(1).optional(),
        project: z.string().min(1).optional(),
        topics: z.array(z.string()).optional()
      })
      .strict(),
    query: z.string().min(1).optional(),
    limit: z.number().int().positive(),
    cursor: z.string().min(1).optional()
  })
  .strict()
  .refine(
    (input) =>
      !input.filters.id ||
      (Object.keys(input.filters).length === 1 &&
        input.limit === 1 &&
        input.query === undefined &&
        input.cursor === undefined),
    { message: 'Exact ID reads cannot mix list selectors' }
  )
const reviewedStatusSchema = z
  .object({
    knowledge_id: z.string().min(1),
    status: z.enum(['active', 'retired']),
    approval_ref: z.string().min(1),
    decided_by: z.enum(['user', 'auto']),
    body: z.string().min(1).optional()
  })
  .strict()
const ingestSchema = z
  .object({
    url: z.string().optional(),
    path: z.string().optional(),
    note: z.string().optional(),
    scope: z.string().optional(),
    source_system: z.string().optional(),
    source_agent: z.string().optional(),
    review_after: z.string().optional(),
    topics: z.array(z.string()).optional()
  })
  .strict()
  .refine((value) => Boolean(value.path) !== Boolean(value.url))
const outcomeSchema = z
  .object({
    task_id: z.string().min(1),
    title: z.string().min(1),
    project: z.string().min(1),
    link: z.string().regex(/^(?:https?|obsidian):\/\//)
  })
  .strict()
const conclusionRecordSchema = z
  .object({
    kind: z.enum(['method', 'lesson']),
    summary: z.string().min(1),
    task_id: z.string().min(1)
  })
  .strict()
const contextPackSchema = z
  .object({
    task: z.string().min(1),
    project: z.string().min(1).optional(),
    dept: z.string().min(1).optional()
  })
  .strict()
const feedbackSchema = z
  .object({
    knowledge_id: z.string().regex(/^k-[a-f0-9]{16}$/),
    used: z.boolean(),
    helped: z.boolean().optional()
  })
  .strict()
export type EvolveRun = (spec: ProcessSpec) => Promise<ProcessResult>
const failure = (code: 'timeout' | 'empty' | 'unavailable' | 'invalid'): EvolveResponse => ({
  schema_version: 'evolve-api.v1',
  ok: false,
  error: { code }
})

function defaultPython(): string {
  if (process.platform === 'darwin') {
    for (const path of [
      '/opt/homebrew/opt/python@3.14/bin/python3.14',
      '/opt/homebrew/bin/python3',
      '/usr/local/bin/python3'
    ]) {
      if (existsSync(path)) {
        return path
      }
    }
  }
  return process.platform === 'win32' ? 'python' : 'python3'
}

/** Matches published evolve-api.v1. Results stay with Evolve; no Studio knowledge copy. */
export class EvolveCommandClient {
  constructor(
    private readonly options: {
      runtimeRoot?: string
      python?: string
      timeoutMs?: number
      maxInputBytes?: number
      maxOutputBytes?: number
      run?: EvolveRun
    } = {}
  ) {}

  stats(input: unknown = {}): Promise<EvolveResponse> {
    return this.execute('stats', readStatsSchema.parse(input))
  }
  reviewList(input: unknown = {}): Promise<EvolveResponse> {
    return this.execute('review_list', reviewListSchema.parse(input))
  }
  knowledgeList(input: unknown): Promise<EvolveResponse> {
    return this.execute('knowledge_list', knowledgeListSchema.parse(input))
  }
  async detail(input: unknown): Promise<StudioKnowledgeDetailResponse> {
    const { knowledgeId } = detailInputSchema.parse(input)
    const response = await this.knowledgeList({ filters: { id: knowledgeId }, limit: 1 })
    if (!response.ok) {
      return { ok: false, error: response.error }
    }
    const parsed = detailResultSchema.safeParse(response.result)
    const item = parsed.success ? parsed.data.items[0] : undefined
    if (!item || item.id !== knowledgeId) {
      return { ok: false, error: { code: 'invalid' } }
    }
    return {
      ok: true,
      detail: {
        knowledgeId,
        sourceRevision: item.source_revision,
        snapshot: { metadata: item.source_metadata, body: item.body }
      }
    }
  }
  /** Not an approval grant: upstream verifies the original reviewed object and authority. */
  applyReviewedStatus(input: unknown): Promise<EvolveResponse> {
    return this.execute('set_status', reviewedStatusSchema.parse(input))
  }

  ingest(input: unknown): Promise<EvolveResponse> {
    return this.execute('ingest', ingestSchema.parse(input))
  }
  recordConclusion(input: unknown): Promise<EvolveResponse> {
    return this.execute('record', conclusionRecordSchema.parse(input))
  }
  /** The few active knowledge cards that match a task; read-only on the Evolve side. */
  contextPack(input: unknown): Promise<EvolveResponse> {
    return this.execute('context_pack', contextPackSchema.parse(input))
  }
  /** Whether a delivered knowledge card was actually used, and whether it helped. */
  feedback(input: unknown): Promise<EvolveResponse> {
    return this.execute('feedback', feedbackSchema.parse(input))
  }
  /** Registers a finished non-media work result with its link (Evolve outcome library). */
  registerOutcome(input: unknown): Promise<EvolveResponse> {
    return this.execute('register_outcome', outcomeSchema.parse(input))
  }

  private async execute(
    verb:
      | 'context_pack'
      | 'feedback'
      | 'stats'
      | 'review_list'
      | 'knowledge_list'
      | 'set_status'
      | 'ingest'
      | 'record'
      | 'register_outcome',
    input: unknown
  ): Promise<EvolveResponse> {
    const payload = JSON.stringify(input)
    if (Buffer.byteLength(payload, 'utf8') > (this.options.maxInputBytes ?? 65_536)) {
      return failure('invalid')
    }
    let processResult: ProcessResult
    try {
      processResult = await (this.options.run ?? runProcess)({
        program: this.options.python ?? defaultPython(),
        args: ['-m', 'evolve', verb],
        cwd: this.options.runtimeRoot ?? join(homedir(), '.local', 'share', 'agent-evolve-runtime'),
        input: payload,
        timeoutMs: this.options.timeoutMs ?? 10_000,
        maxOutputBytes: this.options.maxOutputBytes ?? 1_048_576
      })
    } catch {
      return failure('unavailable')
    }
    if (processResult.timedOut) {
      return failure('timeout')
    }
    if (processResult.outputTruncated) {
      return failure('invalid')
    }
    if (!processResult.stdout.trim()) {
      return failure(processResult.code === 0 ? 'empty' : 'unavailable')
    }
    try {
      const parsed = EvolveResponseSchema.safeParse(JSON.parse(processResult.stdout))
      if (!parsed.success) {
        return failure('invalid')
      }
      if (parsed.data.ok && processResult.code !== 0) {
        return failure('unavailable')
      }
      return parsed.data
    } catch {
      return failure('invalid')
    }
  }
}

const evolve = new EvolveCommandClient()
export const readEvolveStats = (): Promise<EvolveResponse> => evolve.stats()
