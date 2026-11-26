import { resolveTurnModelChoice } from '../../shared/studio-thinking-level'
import { ClaudeNativeModeControl } from './claude-native-mode-control'
import {
  CLAUDE_DEFAULT_PERMISSION_MODE,
  ClaudeAgentSessionSettings,
  type ManagedAgentModelSettings
} from './claude-agent-session-settings'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import type { SessionOptionValue } from '../../shared/native-chat-session-options'
import { NativeSessionApprovals } from './native-session-approvals'
import { ClaudeSessionDirectories } from './claude-session-directories'
import { askClaudeUserQuestions } from './claude-ask-user-question'
import { isClaudeWorkspaceAutoAllowed } from '../claude/claude-workspace-permission-policy'
import { isClaudeRoomTool } from './claude-cli-room-mcp'
import { ClaudeTurnInputClosing } from './claude-turn-input-closing'
import type { NativeSessionChildProcess } from './native-session-process'
import {
  ClaudeModelCatalog,
  claudeCatalogEntry,
  claudeModelOptions,
  readClaudeSessionModel
} from './claude-native-model'

const permissionRequest = z.object({
  type: z.literal('control_request'),
  request_id: z.string(),
  request: z.object({
    subtype: z.literal('can_use_tool'),
    tool_name: z.string(),
    input: z.record(z.string(), z.unknown()),
    tool_use_id: z.string().optional()
  })
})
const modes = ['default', 'auto', 'acceptEdits', 'dontAsk', 'plan', 'bypassPermissions']

/** Selectable native CLI modes; provider reports confirm the effective mode. */
export class ClaudeNativeControls {
  private readonly settings = new ClaudeAgentSessionSettings()
  private readonly reported = new Map<string, string>()
  /** A model/effort chosen in Studio and not yet carried by a turn. */
  private readonly picks = new Map<string, { model?: string; effort?: string }>()
  readonly models = new ClaudeModelCatalog()
  readonly modeControl = new ClaudeNativeModeControl()
  private readonly inputClosing = new ClaudeTurnInputClosing()
  readonly approvals: NativeSessionApprovals
  /** Directories `/add-dir` added; each later turn passes them as `--add-dir`. */
  readonly directories = new ClaudeSessionDirectories()

  constructor(
    private readonly changed: (binding: NativeSessionBinding, awaitingApproval?: boolean) => void
  ) {
    this.approvals = new NativeSessionApprovals(changed)
  }

  persistModesTo(modesFile: () => string, shared?: ManagedAgentModelSettings): void {
    this.settings.persistBeside(modesFile, shared)
    this.directories.persistTo(() => join(dirname(modesFile()), 'claude-session-directories.json'))
  }

  /** `/add-dir <path>` for Claude: kept for the session and passed on every later turn. */
  runDirectoryCommand(
    agent: string,
    binding: NativeSessionBinding,
    command: string,
    argument: string | undefined
  ): boolean {
    if (agent !== 'claude' || command !== 'add-dir') {
      return false
    }
    this.directories.addFromCommand(binding.sessionId, argument, binding.cwd ?? undefined)
    return true
  }

  private selectedMode(binding: NativeSessionBinding): string {
    return this.settings.permissionMode(binding) ?? CLAUDE_DEFAULT_PERMISSION_MODE
  }

  read(binding: NativeSessionBinding): NativeSessionControlsSnapshot {
    const selected = this.reported.get(binding.sessionId) ?? this.selectedMode(binding)
    return {
      options: [
        {
          id: 'permissionMode',
          label: 'Permissions',
          description:
            'Applies to every session of this Agent. Active turns use the native control acknowledgement.',
          category: 'mode',
          kind: {
            type: 'select',
            currentValue: selected,
            choices: modes.map((value) => ({ value, label: value }))
          },
          valueSource: this.reported.has(binding.sessionId)
            ? 'reported'
            : selected
              ? 'dispatched'
              : 'unknown',
          transport: 'agent-session',
          settable: true
        }
      ],
      commands: [
        { name: 'compact', description: 'Compact conversation context' },
        { name: 'plan', description: 'Enter native plan mode' }
      ],
      approvals: this.approvals.list(binding)
    }
  }

  /** Permission controls plus the model and thinking pickers Claude itself reports. */
  async snapshot(binding: NativeSessionBinding, refresh = false) {
    const base = this.read(binding)
    const [models, recorded] = await Promise.all([
      this.models.list(refresh),
      readClaudeSessionModel(binding)
    ])
    const pick = this.picks.get(binding.sessionId)
    const agent = this.settings.model(binding)
    const chosen = resolveTurnModelChoice({
      binding,
      saved: { model: pick?.model ?? agent.model, effort: pick?.effort ?? agent.effort },
      recorded
    })
    base.options.unshift(
      ...claudeModelOptions(models, {
        model: chosen.model ?? null,
        effort: chosen.effort ?? null,
        picked: pick !== undefined
      })
    )
    return base
  }

  /** Records a next-turn model or effort; a running turn keeps the one it started with. */
  async pick(binding: NativeSessionBinding, id: string, value: SessionOptionValue) {
    const models = await this.models.list()
    const current = this.picks.get(binding.sessionId) ?? {}
    if (typeof value !== 'string') {
      throw new Error('native_session_control_unsupported')
    }
    if (id === 'model' && models.some((model) => model.id === value)) {
      this.picks.set(binding.sessionId, { ...current, model: value })
      this.settings.setModel(binding, { model: value })
    } else if (id === 'effort') {
      const model =
        current.model ??
        this.settings.model(binding).model ??
        (await readClaudeSessionModel(binding)).model
      if (!claudeCatalogEntry(models, model)?.effortLevels.includes(value)) {
        throw new Error('native_session_control_unsupported')
      }
      this.picks.set(binding.sessionId, { ...current, effort: value })
      this.settings.setModel(binding, { effort: value })
    } else {
      throw new Error('native_session_control_unsupported')
    }
    this.changed(binding)
    return this.snapshot(binding)
  }

  isModelControl(id: string): boolean {
    return id === 'model' || id === 'effort'
  }

  /** Moves a pending Studio pick onto this turn; an explicit per-turn choice still wins. */
  takePick(binding: NativeSessionBinding): NativeSessionBinding {
    const pick = this.picks.get(binding.sessionId)
    this.picks.delete(binding.sessionId)
    const model = binding.model ?? pick?.model
    const effort = binding.effort ?? pick?.effort
    return { ...binding, ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
  }

  /**
   * Fills what the turn did not choose with what Claude last recorded for this session.
   * Why: each CLI turn is a fresh process that would otherwise fall back to the global
   * default instead of keeping the session's model.
   */
  async withRecordedModel(binding: NativeSessionBinding): Promise<NativeSessionBinding> {
    // The Agent's own choice applies to all its sessions before any session's history.
    const saved = this.settings.model(binding)
    const recorded =
      (binding.model ?? saved.model) && (binding.effort ?? saved.effort)
        ? {}
        : await readClaudeSessionModel(binding)
    return { ...binding, ...resolveTurnModelChoice({ binding, saved, recorded }) }
  }

  set(
    binding: NativeSessionBinding,
    id: string,
    value: SessionOptionValue
  ): NativeSessionControlsSnapshot {
    this.validateMode(id, value)
    if (typeof value !== 'string') {
      throw new Error('native_session_control_unsupported')
    }
    this.reported.delete(binding.sessionId)
    this.settings.setPermissionMode(binding, value)
    return this.read(binding)
  }

  validateMode(id: string, value: SessionOptionValue): void {
    if (id !== 'permissionMode' || typeof value !== 'string' || !modes.includes(value)) {
      throw new Error('native_session_control_unsupported')
    }
  }

  async setLive(
    binding: NativeSessionBinding,
    child: Pick<NativeSessionChildProcess, 'stdin'>,
    id: string,
    value: SessionOptionValue
  ): Promise<NativeSessionControlsSnapshot> {
    this.validateMode(id, value)
    if (typeof value !== 'string') {
      throw new Error('native_session_control_unsupported')
    }
    await this.modeControl.set(binding, child, value)
    this.settings.setPermissionMode(binding, value)
    this.reported.set(binding.sessionId, value)
    this.changed(binding)
    return this.read(binding)
  }

  args(binding: NativeSessionBinding, args: string[]): string[] {
    if (binding.agent !== 'claude') {
      return args
    }
    return [
      ...args,
      ...this.directories.args(binding.sessionId),
      '--permission-prompt-tool',
      'stdio',
      '--permission-mode',
      this.selectedMode(binding)
    ]
  }

  writeInput(
    binding: NativeSessionBinding,
    child: Pick<NativeSessionChildProcess, 'stdin'>,
    payload: string,
    onError: (error: Error) => void
  ): void {
    if (binding.agent === 'claude') {
      child.stdin.on('error', onError)
      child.stdin.write(`${payload}\n`)
    } else {
      child.stdin.end(`${payload}\n`)
    }
  }

  frame(
    binding: NativeSessionBinding,
    child: Pick<NativeSessionChildProcess, 'stdin'>,
    raw: unknown
  ): void {
    if (binding.agent !== 'claude') {
      return
    }
    this.modeControl.frame(binding, raw)
    const initialization = z
      .object({
        type: z.literal('system'),
        subtype: z.literal('init'),
        session_id: z.literal(binding.sessionId),
        permissionMode: z.string().min(1)
      })
      .safeParse(raw)
    if (initialization.success) {
      this.reported.set(binding.sessionId, initialization.data.permissionMode)
      this.changed(binding)
    }
    const ended = () => child.stdin.destroyed
    if (this.inputClosing.closesAfter(child, raw, { binding, ended })) {
      child.stdin.end()
    }
    const parsed = permissionRequest.safeParse(raw)
    if (!parsed.success) {
      return
    }
    const { request, request_id } = parsed.data
    const respond = (decision: string | null, updatedInput = request.input): void => {
      if (!child.stdin.destroyed && child.stdin.writable) {
        const response =
          decision === 'allow'
            ? { behavior: 'allow', updatedInput, toolUseID: request.tool_use_id }
            : {
                behavior: 'deny',
                message: 'User declined this operation',
                toolUseID: request.tool_use_id
              }
        child.stdin.write(
          `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id, response } })}\n`
        )
      }
    }
    // Room tools are authorized by the Room grant they check, not by a per-call prompt.
    if (
      isClaudeRoomTool(request.tool_name) ||
      isClaudeWorkspaceAutoAllowed(binding.cwd ?? null, request.tool_name, request.input)
    ) {
      respond('allow')
      return
    }
    if (request.tool_name === 'AskUserQuestion') {
      void askClaudeUserQuestions(this.approvals, binding, request.input).then((answered) =>
        answered ? respond('allow', answered) : respond('deny')
      )
      return
    }
    // Why: the CLI still routes its built-in safety checks (e.g. `python3 -` heredocs) to the
    // prompt tool in bypassPermissions mode; the person chose to skip approvals, so Studio does.
    const mode = this.reported.get(binding.sessionId) ?? this.selectedMode(binding)
    if (mode === 'bypassPermissions') {
      respond('allow')
      return
    }
    void this.approvals
      .request(binding, {
        title: request.tool_name,
        detail: JSON.stringify(request.input, null, 2),
        options: [
          { id: 'allow', label: 'Allow once' },
          { id: 'deny', label: 'Deny' }
        ]
      })
      .then(respond)
  }
}
