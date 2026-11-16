import type { ManagedAgentModelSettings } from './claude-agent-session-settings'
import { codexTurnChoice } from '../../shared/studio-thinking-level'
import {
  CODEX_GRANULAR_APPROVALS,
  codexGranularApproval,
  codexGranularApprovalOptions,
  codexSandboxPolicy
} from './codex-permission-options'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import type {
  SessionOptionDescriptor,
  SessionOptionValue
} from '../../shared/native-chat-session-options'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'
import { getAgentSessionOptionCatalog } from '../../shared/agent-session-option-catalog'
import {
  applyStructuredAgentSessionOptions,
  createStructuredAgentSessionOptionState,
  structuredAgentSessionOptionSnapshot
} from '../../shared/structured-agent-session-options'
import { readCodexAppServerModelOptions } from '../codex/codex-app-server-model-options'
import type { NativeSessionApprovals } from './native-session-approvals'
import { tolerateCodexMissingRollout } from './managed-codex-session-lifecycle'

type CodexApprovalsReviewer = 'user' | 'auto_review' | 'guardian_subagent'

const DEFAULT_CODEX_APPROVALS_REVIEWER: CodexApprovalsReviewer = 'auto_review'
// guardian_subagent remains a legacy App Server wire value; new Studio selections use these names.
const SELECTABLE_CODEX_APPROVALS_REVIEWERS = [
  'auto_review',
  'user'
] as const satisfies readonly CodexApprovalsReviewer[]

type Host = {
  effort?(id: string): string | undefined
  readOnly?(binding: NativeSessionBinding): boolean
  request(method: string, params: Record<string, unknown>): Promise<unknown>
  resume(binding: NativeSessionBinding): Promise<unknown>
  facts(sessionId: string): NativeSessionRuntimeFacts | null
  remember(binding: NativeSessionBinding, response: unknown): void
  busy(sessionId: string): boolean
  approvals: NativeSessionApprovals
  modelSettings?: ManagedAgentModelSettings
}

export class CodexSessionControls {
  private readonly picks = new Map<
    string,
    {
      model?: string
      effort?: string
      approvalPolicy?: NonNullable<NativeSessionRuntimeFacts['approvalPolicy']>
      sandbox?: string
      approvalsReviewer?: CodexApprovalsReviewer
    }
  >()
  constructor(private readonly host: Host) {}

  turnOptions(binding: NativeSessionBinding): Record<string, unknown> {
    const picks = this.picks.get(codexPickKey(binding)) ?? {}
    const chosen = codexTurnChoice(binding, picks, this.host)
    const sandboxPolicy = codexSandboxPolicy(picks.sandbox)
    return {
      approvalsReviewer: picks.approvalsReviewer ?? DEFAULT_CODEX_APPROVALS_REVIEWER,
      ...(chosen.model ? { model: chosen.model } : {}),
      ...(chosen.effort ? { effort: chosen.effort } : {}),
      ...(picks.approvalPolicy ? { approvalPolicy: picks.approvalPolicy } : {}),
      ...(sandboxPolicy ? { sandboxPolicy } : {}),
      ...(this.host.readOnly?.(binding)
        ? {
            sandboxPolicy: { type: 'readOnly', networkAccess: false },
            approvalPolicy: 'on-request',
            approvalsReviewer: 'user'
          }
        : {})
    }
  }

  async read(binding: NativeSessionBinding): Promise<NativeSessionControlsSnapshot> {
    // Why: before its first turn a thread has no rollout, but the composer still needs choices.
    await tolerateCodexMissingRollout(this.host.resume(binding), binding.sessionId)
    const goal = z
      .object({ goal: z.object({ objective: z.string() }).nullable() })
      .safeParse(
        await this.host
          .request('thread/goal/get', { threadId: binding.sessionId })
          .catch(() => null)
      )
    const picks = this.picks.get(codexPickKey(binding)) ?? {}
    const chosen = codexTurnChoice(binding, picks, this.host)
    const facts = this.host.facts(binding.sessionId)
    const effort = chosen.effort
    const reportedModel = chosen.model ?? facts?.model ?? binding.model
    const model = reportedModel?.trim() || undefined
    const result = await readCodexAppServerModelOptions({
      connection: { request: (method, params) => this.host.request(method, params ?? {}) },
      current: { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
    })
    const seed = getAgentSessionOptionCatalog('codex')
    if (!seed) {
      throw new Error('native_codex_catalog_missing')
    }
    const options = structuredAgentSessionOptionSnapshot(
      applyStructuredAgentSessionOptions(
        createStructuredAgentSessionOptionState('codex'),
        seed,
        result
      )
    )
    if (!model) {
      const modelOption = options.find((option) => option.id === 'model')
      if (modelOption?.kind.type === 'select') {
        modelOption.kind.currentValue = undefined
        modelOption.valueSource = 'unknown'
      }
    }
    const sandbox =
      picks.sandbox ??
      (facts?.sandbox
        ? {
            readOnly: 'read-only',
            workspaceWrite: 'workspace-write',
            dangerFullAccess: 'danger-full-access',
            externalSandbox: 'external-sandbox'
          }[facts.sandbox.type]
        : undefined)
    options.push(
      this.select(
        'sandboxMode',
        'Sandbox',
        sandbox,
        this.host.readOnly?.(binding)
          ? ['read-only']
          : ['read-only', 'workspace-write', 'danger-full-access']
      )
    )
    const reviewer = this.select(
      'approvalsReviewer',
      'Approval reviewer',
      this.host.readOnly?.(binding)
        ? 'user'
        : (picks.approvalsReviewer ?? DEFAULT_CODEX_APPROVALS_REVIEWER),
      this.host.readOnly?.(binding) ? ['user'] : SELECTABLE_CODEX_APPROVALS_REVIEWERS
    )
    reviewer.valueSource = 'dispatched'
    options.push(reviewer)
    const policy = picks.approvalPolicy ?? facts?.approvalPolicy
    options.push(
      this.select(
        'approvalPolicy',
        'Approval policy',
        typeof policy === 'string' ? policy : policy ? 'granular' : undefined,
        this.host.readOnly?.(binding)
          ? ['on-request']
          : ['untrusted', 'on-request', 'never', 'granular']
      )
    )
    if (!this.host.readOnly?.(binding)) {
      options.push(...codexGranularApprovalOptions(policy ?? null))
    }
    for (const option of options) {
      const selected =
        option.id === 'sandboxMode'
          ? picks.sandbox
          : option.id === 'approvalPolicy' || option.id.startsWith('approval.')
            ? picks.approvalPolicy
            : option.id === 'model'
              ? picks.model
              : option.id === 'effort'
                ? picks.effort
                : undefined
      if (selected !== undefined) {
        // thread/resume rejoins an already-loaded thread; its overrides are not applied.
        // turn/start is the native control boundary for subsequent turns.
        option.valueSource = 'dispatched'
        option.description = 'Changes apply to the next turn in this session.'
      }
    }
    return {
      options,
      commands: [
        { name: 'compact', description: 'Compact conversation context' },
        ...(goal.success
          ? [
              {
                name: 'goal',
                description: 'Set the native thread goal',
                input: 'text' as const,
                currentValue: goal.data.goal?.objective,
                clearCommand: 'goal-clear'
              }
            ]
          : [])
      ],
      approvals: this.host.approvals.list(binding)
    }
  }

  private select(
    id: string,
    label: string,
    currentValue: string | undefined,
    values: readonly string[]
  ): SessionOptionDescriptor {
    return {
      id,
      label,
      category: 'mode',
      kind: {
        type: 'select',
        currentValue,
        choices: values.map((value) => ({ value, label: value }))
      },
      valueSource: currentValue ? 'reported' : 'unknown',
      transport: 'agent-session',
      settable: true
    }
  }

  async set(
    binding: NativeSessionBinding,
    id: string,
    value: SessionOptionValue
  ): Promise<NativeSessionControlsSnapshot> {
    if (this.host.busy(binding.sessionId)) {
      throw new Error('native_session_busy')
    }
    const snapshot = await this.read(binding)
    const option = snapshot.options.find((entry) => entry.id === id)
    const valid =
      option?.kind.type === 'select'
        ? typeof value === 'string' && option.kind.choices.some((choice) => choice.value === value)
        : option?.kind.type === 'boolean' && typeof value === 'boolean'
    if (!valid) {
      throw new Error('native_session_control_unsupported')
    }
    const current = this.picks.get(codexPickKey(binding))
    const next = { ...current }
    if (id.startsWith('approval.') && typeof value === 'boolean') {
      const key = id.slice('approval.'.length)
      if (!Object.hasOwn(CODEX_GRANULAR_APPROVALS, key)) {
        throw new Error('native_session_control_unsupported')
      }
      next.approvalPolicy = codexGranularApproval(
        current?.approvalPolicy ?? this.host.facts(binding.sessionId)?.approvalPolicy ?? null
      )
      next.approvalPolicy.granular[key] = value
    } else if (typeof value === 'string') {
      if (id === 'approvalsReviewer') {
        if (value !== 'auto_review' && value !== 'user') {
          throw new Error('native_session_control_unsupported')
        }
        next.approvalsReviewer = value
      } else if (id === 'approvalPolicy') {
        next.approvalPolicy =
          value === 'granular'
            ? codexGranularApproval(
                current?.approvalPolicy ??
                  this.host.facts(binding.sessionId)?.approvalPolicy ??
                  null
              )
            : value
      } else if (id === 'sandboxMode') {
        next.sandbox = value
      } else if (id === 'model') {
        next.model = value
      } else if (id === 'effort') {
        next.effort = value
      }
    }
    if (id === 'model') {
      delete next.effort
    }
    if (this.host.busy(binding.sessionId)) {
      throw new Error('native_session_busy')
    }
    this.host.modelSettings?.rememberPick(binding, id, value)
    this.picks.set(codexPickKey(binding), next)
    return this.read(binding)
  }

  async command(binding: NativeSessionBinding, command: string, argument?: string): Promise<void> {
    if (command === 'goal-clear') {
      await this.host.resume(binding)
      await this.host.request('thread/goal/clear', { threadId: binding.sessionId })
      return
    }
    if (command === 'goal') {
      if (!argument?.trim()) {
        throw new Error('native_goal_objective_required')
      }
      await this.host.resume(binding)
      await this.host.request('thread/goal/set', {
        threadId: binding.sessionId,
        objective: argument.trim()
      })
      return
    }
    if (command !== 'compact') {
      throw new Error('native_session_command_unsupported')
    }
    if (this.host.busy(binding.sessionId)) {
      throw new Error('native_session_busy')
    }
    await this.host.resume(binding)
    await this.host.request('thread/compact/start', { threadId: binding.sessionId })
  }
}

/** A managed Agent's Codex choices apply to all of its sessions (chat, Room, DM, ticket). */
function codexPickKey(binding: NativeSessionBinding): string {
  return binding.managedAgentId ? `agent:${binding.managedAgentId}` : binding.sessionId
}
