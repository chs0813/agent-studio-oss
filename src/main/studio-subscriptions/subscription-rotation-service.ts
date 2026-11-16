import { z } from 'zod'
import type { StudioRuntimeEventStore } from '../studio-ops/studio-runtime-event-store'
import {
  readSubscriptionAccountPool,
  type SubscriptionPoolSources
} from './subscription-account-pool'
import { decideSubscriptionRotation } from './subscription-rotation'

const requestSchema = z
  .object({
    executionHost: z.enum(['local', 'ssh']),
    decisionId: z.string().min(1).max(240),
    provider: z.enum(['claude', 'codex']),
    target: z
      .object({ runtime: z.enum(['host', 'wsl']), wslDistro: z.string().nullable() })
      .strict(),
    currentAccountId: z.string().min(1).nullable(),
    executionState: z.enum(['live', 'unverifiable', 'exited']),
    atTurnBoundary: z.boolean()
  })
  .strict()

export class SubscriptionRotationService {
  constructor(
    private readonly sources: SubscriptionPoolSources,
    private readonly events: Pick<StudioRuntimeEventStore, 'append'>,
    private readonly parameters: () => unknown,
    private readonly now = Date.now
  ) {}

  evaluate(input: z.input<typeof requestSchema>) {
    const request = requestSchema.parse(input)
    const pool =
      request.executionHost === 'local'
        ? readSubscriptionAccountPool(this.sources, request.provider, request.target)
        : { accounts: [], selectedAccountId: null }
    const localDecision = decideSubscriptionRotation(
      pool.accounts,
      request,
      this.parameters(),
      this.now()
    )
    const decision =
      request.executionHost === 'local'
        ? localDecision
        : {
            ...localDecision,
            reason: 'subscription_remote_owner_required'
          }
    this.events.append({
      kind: 'quota',
      objectId: request.decisionId,
      state: decision.action,
      reason: decision.reason,
      level: decision.action === 'handoff_required' ? 'warn' : 'info',
      at: new Date(this.now()).toISOString(),
      count: pool.accounts.length
    })
    return decision
  }
}
