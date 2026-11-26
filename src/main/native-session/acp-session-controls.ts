import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type {
  SessionOptionDescriptor,
  SessionOptionValue
} from '../../shared/native-chat-session-options'
import {
  readOnlyNativeSessionControls,
  type NativeSessionControlsSnapshot
} from '../../shared/native-session-controls'
import { NativeSessionApprovals } from './native-session-approvals'
import {
  acpOptionsSnapshotSchema,
  mapAcpConfigOptions,
  mapAcpModels,
  withCurrentModelChoice
} from './acp-session-option-snapshot'

const updateSchema = z.object({
  sessionId: z.string(),
  update: z.object({
    sessionUpdate: z.string(),
    currentModeId: z.string().optional(),
    configOptions: z.array(z.unknown()).optional(),
    currentModelId: z.string().regex(/\S/).optional(),
    availableModels: z.array(z.unknown()).optional(),
    availableCommands: z
      .array(z.object({ name: z.string(), description: z.string().optional() }))
      .optional()
  })
})
const permissionSchema = z.object({
  sessionId: z.string(),
  toolCall: z.object({ title: z.string().optional() }).passthrough(),
  options: z.array(z.object({ optionId: z.string(), name: z.string() })).min(1)
})
const permissionMetadataSchema = z.object({
  'codebuddy.ai/toolName': z.string().trim().min(1).optional(),
  'codebuddy.ai/effectiveToolName': z.string().trim().min(1).optional(),
  'codebuddy.ai/description': z.string().trim().min(1).optional()
})

/** Uses only options/commands advertised by the existing ACP process. */
export class AcpSessionControls {
  private options: SessionOptionDescriptor[] = []
  private commands: NativeSessionControlsSnapshot['commands'] = []
  private interactive = false
  private legacyModel = false
  private readonly earlyUpdates = new Map<string, unknown>()
  readonly approvals: NativeSessionApprovals

  constructor(
    private readonly binding: NativeSessionBinding,
    private readonly host: {
      request(method: string, params: Record<string, unknown>): Promise<unknown>
      sessionId(): string
      ready?(): boolean
      busy(): boolean
      changed(awaitingApproval?: boolean): void
      setOverride?(id: string, value: string): Promise<boolean>
      normalizeOptions?(options: SessionOptionDescriptor[]): SessionOptionDescriptor[]
      /** Offer the agent's reported ACP modes as a control (Grok always does). */
      exposeModes?: boolean
    }
  ) {
    this.approvals = new NativeSessionApprovals((_binding, awaitingApproval) =>
      host.changed(awaitingApproval)
    )
  }

  remember(raw: unknown): void {
    const parsed = acpOptionsSnapshotSchema.safeParse(raw)
    if (!parsed.success) {
      return
    }
    const retainedMode = this.options.find((option) => option.id === 'acpMode')
    const retainedModel = this.legacyModel
      ? this.options.find((option) => option.id === 'model')
      : undefined
    if (parsed.data.configOptions) {
      this.options = mapAcpConfigOptions(parsed.data.configOptions)
    }
    if (!this.options.some((option) => option.category === 'model')) {
      const model = mapAcpModels(parsed.data.models) ?? retainedModel
      if (model) {
        this.options.push(model)
      }
      this.legacyModel = Boolean(model)
    } else if (parsed.data.configOptions) {
      this.legacyModel = false
    } else if (this.legacyModel) {
      const model = mapAcpModels(parsed.data.models)
      if (model) {
        this.options = this.options.map((option) => (option.id === 'model' ? model : option))
      }
    }
    if (retainedMode && !parsed.data.modes && !this.options.includes(retainedMode)) {
      this.options.push(retainedMode)
    }
    if (parsed.data.modes && (this.binding.agent === 'grok' || this.host.exposeModes)) {
      const modes = parsed.data.modes
      this.options = [
        ...this.options.filter((option) => option.id !== 'acpMode'),
        {
          id: 'acpMode',
          label: 'Mode',
          category: 'mode',
          valueSource: 'reported',
          transport: 'agent-session',
          settable: true,
          kind: {
            type: 'select',
            currentValue: modes.currentModeId,
            choices: modes.availableModes.map((mode) => ({
              value: mode.id,
              label: mode.name,
              description: mode.description
            }))
          }
        }
      ]
    }
    this.options = withoutDuplicateMode(this.options)
    this.options = this.host.normalizeOptions?.(this.options) ?? this.options
  }

  update(raw: unknown): void {
    const parsed = updateSchema.safeParse(raw)
    if (
      parsed.success &&
      this.host.ready?.() === false &&
      (parsed.data.update.configOptions ||
        parsed.data.update.availableCommands ||
        parsed.data.update.currentModeId ||
        parsed.data.update.currentModelId ||
        parsed.data.update.availableModels)
    ) {
      const key = parsed.data.update.configOptions
        ? 'config'
        : parsed.data.update.availableCommands
          ? 'commands'
          : parsed.data.update.availableModels
            ? 'modelCatalog'
            : parsed.data.update.currentModelId
              ? 'modelValue'
              : 'mode'
      this.earlyUpdates.delete(key)
      this.earlyUpdates.set(key, raw)
      return
    }
    if (!parsed.success || parsed.data.sessionId !== this.host.sessionId()) {
      return
    }
    const update = parsed.data.update
    if (update.configOptions) {
      this.remember(update)
    }
    if (update.availableModels) {
      const model = this.options.find((option) => option.id === 'model')
      this.remember({
        models: {
          availableModels: update.availableModels,
          currentModelId:
            update.currentModelId ??
            (model?.kind.type === 'select' ? model.kind.currentValue : undefined)
        }
      })
    }
    if (update.currentModelId && this.legacyModel) {
      const model = this.options.find((option) => option.id === 'model')
      if (model?.kind.type === 'select') {
        model.kind.currentValue = update.currentModelId
      }
    }
    if (update.availableCommands) {
      this.commands = update.availableCommands
        .filter((command) =>
          ['compact', 'goal', 'plan', 'feedback', 'export'].includes(command.name)
        )
        .map((command) =>
          command.name === 'compact' ? command : { ...command, input: 'prompt' as const }
        )
    }
    const mode = this.options.find((option) => option.id === 'acpMode')
    if (update.currentModeId && mode?.kind.type === 'select') {
      mode.kind.currentValue = update.currentModeId
      this.options = this.host.normalizeOptions?.(this.options) ?? this.options
    }
    if (
      update.configOptions ||
      update.availableCommands ||
      update.currentModeId ||
      update.currentModelId ||
      update.availableModels
    ) {
      this.host.changed()
    }
  }

  read(): NativeSessionControlsSnapshot {
    const early = [...this.earlyUpdates.values()]
    this.earlyUpdates.clear()
    for (const update of early) {
      this.update(update)
    }
    this.interactive = true
    const snapshot = {
      options: structuredClone(withCurrentModelChoice(this.options)),
      commands: structuredClone(this.commands),
      approvals: this.approvals.list(this.binding)
    }
    return this.host.busy() ? readOnlyNativeSessionControls(snapshot) : snapshot
  }

  async set(id: string, value: SessionOptionValue): Promise<NativeSessionControlsSnapshot> {
    const option = this.options.find((entry) => entry.id === id)
    if (
      !option ||
      (option.kind.type === 'boolean'
        ? typeof value !== 'boolean'
        : typeof value !== 'string' ||
          !option.kind.choices.some((choice) => choice.value === value))
    ) {
      throw new Error('native_session_control_unsupported')
    }
    if (this.host.busy()) {
      throw new Error('native_session_busy')
    }
    if (typeof value === 'string' && (await this.host.setOverride?.(id, value))) {
      this.options = this.host.normalizeOptions?.(this.options) ?? this.options
      this.host.changed()
      return this.read()
    }
    if (
      id === 'model' &&
      this.legacyModel &&
      option.kind.type === 'select' &&
      typeof value === 'string'
    ) {
      const result = z.object({ modelId: z.string().optional() }).safeParse(
        await this.host.request('session/set_model', {
          sessionId: this.host.sessionId(),
          modelId: value
        })
      )
      if (!result.success || (result.data.modelId !== undefined && result.data.modelId !== value)) {
        throw new Error('native_session_control_result_invalid')
      }
      option.kind.currentValue = value
    } else if (id === 'acpMode' && option.kind.type === 'select' && typeof value === 'string') {
      await this.host.request('session/set_mode', {
        sessionId: this.host.sessionId(),
        modeId: value
      })
      option.kind.currentValue = value
    } else {
      this.remember(
        await this.host.request('session/set_config_option', {
          sessionId: this.host.sessionId(),
          configId: id,
          ...(option.kind.type === 'boolean' ? { type: 'boolean' } : {}),
          value
        })
      )
    }
    this.host.changed()
    return this.read()
  }

  async requestApproval(raw: unknown): Promise<string | null> {
    const parsed = permissionSchema.safeParse(raw)
    if (!this.interactive || !parsed.success || parsed.data.sessionId !== this.host.sessionId()) {
      return null
    }
    const request = parsed.data
    const metadata = permissionMetadataSchema.safeParse(request.toolCall._meta)
    const native = metadata.success ? metadata.data : undefined
    const detail =
      [
        native?.['codebuddy.ai/description'],
        request.toolCall.rawInput === undefined
          ? undefined
          : JSON.stringify(request.toolCall.rawInput, null, 2)
      ]
        .filter(Boolean)
        .join('\n\n') || undefined
    return this.approvals.request(this.binding, {
      title:
        request.toolCall.title ??
        native?.['codebuddy.ai/effectiveToolName'] ??
        native?.['codebuddy.ai/toolName'] ??
        'Permission request',
      detail,
      options: request.options.map((option) => ({ id: option.optionId, label: option.name }))
    })
  }
}

/**
 * Some servers (`agy acp`) report their modes twice, as ACP modes and as a config option. One
 * picker stays: the ACP one, which carries Studio's additions such as Antigravity's Turbo.
 */
function withoutDuplicateMode(options: SessionOptionDescriptor[]): SessionOptionDescriptor[] {
  const mode = options.find((option) => option.id === 'acpMode')
  const config = options.find((option) => option.id !== 'acpMode' && option.category === 'mode')
  if (!mode || !config) {
    return options
  }
  if (mode.kind.type === 'select' && config.kind.type === 'select') {
    mode.kind.currentValue = config.kind.currentValue
  }
  return options.filter((option) => option !== config)
}
