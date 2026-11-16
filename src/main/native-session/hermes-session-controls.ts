import { hermesPermissionOptions } from './hermes-permission-options'
import { z } from 'zod'
import { hermesModelSelectionCommand } from './hermes-model-selection'
import { NativeSessionApprovals } from './native-session-approvals'
import { mergeHermesApprovals } from './hermes-server-approvals'
import type {
  NativeSessionApproval,
  NativeSessionControlsSnapshot
} from '../../shared/native-session-controls'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type {
  SessionOptionDescriptor,
  SessionOptionValue
} from '../../shared/native-chat-session-options'

const inventorySchema = z.object({
  model: z.string().default(''),
  provider: z.string().default(''),
  providers: z.array(
    z.object({
      slug: z.string(),
      name: z.string(),
      models: z.array(z.string()).default([]),
      capabilities: z.record(z.string(), z.object({ reasoning: z.boolean().optional() })).nullish()
    })
  )
})
const pendingSchema = z.object({
  approvals: z.array(
    z.object({
      request_id: z.string(),
      command: z.string().optional(),
      description: z.string().optional(),
      choices: z.array(z.enum(['once', 'session', 'always', 'deny'])).default([])
    })
  )
})
const valueSchema = z.object({
  value: z.union([z.string(), z.boolean()]).nullish(),
  confirm_required: z.boolean().optional(),
  confirm_message: z.string().optional(),
  error: z.string().optional()
})

type Host = {
  approvals?: (binding: NativeSessionBinding) => NativeSessionApproval[]
  call(
    binding: NativeSessionBinding,
    method: string,
    params?: Record<string, unknown>
  ): Promise<unknown>
  busy(binding: NativeSessionBinding): boolean
  yolo(sessionId: string): boolean | undefined
  send(binding: NativeSessionBinding, text: string): Promise<unknown>
  changed(binding: NativeSessionBinding, awaitingApproval?: boolean): void
}

export class HermesSessionControls {
  readonly confirmations: NativeSessionApprovals
  constructor(private readonly host: Host) {
    this.confirmations = new NativeSessionApprovals((binding, awaitingApproval) =>
      host.changed(binding, awaitingApproval)
    )
  }

  async read(binding: NativeSessionBinding): Promise<NativeSessionControlsSnapshot> {
    const [rawInventory, rawPending, rawReasoning, rawCommands, rawPermissions] = await Promise.all(
      [
        this.host.call(binding, 'model.options', { include_unconfigured: false }),
        this.host.call(binding, 'approval.pending'),
        this.host.call(binding, 'config.get', { key: 'reasoning' }),
        this.host.call(binding, 'commands.catalog'),
        this.host.call(binding, 'config.get', { key: 'approvals.mode' })
      ]
    )
    const inventory = inventorySchema.parse(rawInventory)
    const pending = pendingSchema.parse(rawPending)
    const model = inventory.model.trim()
    const providerId = inventory.provider.trim()
    const provider = inventory.providers.find(
      (entry) => entry.slug === providerId || `custom:${entry.slug}` === providerId
    )
    const hasReportedModel = Boolean(model && providerId)
    const currentValue = hasReportedModel
      ? JSON.stringify([provider?.slug ?? providerId, model])
      : undefined
    const choices = inventory.providers.flatMap((source) =>
      source.models.map((model) => ({
        value: JSON.stringify([source.slug, model]),
        label: model,
        group: source.name
      }))
    )
    if (currentValue && !choices.some((choice) => choice.value === currentValue)) {
      choices.unshift({ value: currentValue, label: model, group: providerId })
    }
    const options: SessionOptionDescriptor[] = [
      {
        id: 'model',
        label: 'Model',
        category: 'model',
        valueSource: hasReportedModel ? 'reported' : 'unknown',
        transport: 'agent-session',
        settable: true,
        kind: {
          type: 'select',
          currentValue,
          choices
        }
      }
    ]
    if (provider?.capabilities?.[model]?.reasoning) {
      const reasoning = valueSchema.parse(rawReasoning).value
      options.push({
        id: 'effort',
        label: 'Reasoning effort',
        category: 'thought_level',
        kind: {
          type: 'select',
          currentValue: typeof reasoning === 'string' ? reasoning : undefined,
          choices: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map(
            (value) => ({
              value,
              label: value
            })
          )
        },
        transport: 'agent-session',
        valueSource: typeof reasoning === 'string' && reasoning ? 'reported' : 'unknown',
        settable: true
      })
    }
    const permission = valueSchema.parse(rawPermissions).value
    options.push(
      ...hermesPermissionOptions(
        typeof permission === 'string' ? permission : undefined,
        this.host.yolo(binding.sessionId)
      )
    )
    const catalog = z.object({ pairs: z.array(z.array(z.string())).default([]) }).parse(rawCommands)
    const commands = catalog.pairs.flatMap(([name, description]) => {
      const command = name?.replace(/^\//, '')
      return command === 'compact' || command === 'compress'
        ? [{ name: 'compact', description }]
        : command === 'goal' || command === 'plan'
          ? [{ name: command, description, input: 'text' as const }]
          : []
    })
    return {
      options,
      commands,
      approvals: mergeHermesApprovals(
        this.confirmations.list(binding),
        this.host.approvals?.(binding) ?? [],
        pending.approvals
      )
    }
  }

  async set(
    binding: NativeSessionBinding,
    id: string,
    value: SessionOptionValue
  ): Promise<NativeSessionControlsSnapshot> {
    if (id !== 'permissionMode' && this.host.busy(binding)) {
      throw new Error('native_session_busy')
    }
    const snapshot = await this.read(binding)
    const option = snapshot.options.find((entry) => entry.id === id)
    if (id === 'permissionBypass' && typeof value === 'boolean') {
      const result = valueSchema.parse(
        await this.host.call(binding, 'config.set', {
          key: 'yolo',
          value: value ? 'on' : 'off',
          scope: 'session'
        })
      )
      if (result.error) {
        throw new Error(result.error)
      }
      this.host.changed(binding)
      return this.read(binding)
    }
    if (
      typeof value !== 'string' ||
      option?.kind.type !== 'select' ||
      !option.kind.choices.some((choice) => choice.value === value)
    ) {
      throw new Error('native_session_control_unsupported')
    }
    let key = id
    let nativeValue = value
    if (id === 'model') {
      nativeValue = hermesModelSelectionCommand(value)
    } else if (id === 'effort') {
      key = 'reasoning'
    } else if (id === 'permissionMode') {
      key = 'approvals.mode'
    }
    if (id !== 'permissionMode' && this.host.busy(binding)) {
      throw new Error('native_session_busy')
    }
    let result = valueSchema.parse(
      await this.host.call(binding, 'config.set', {
        key,
        value: nativeValue,
        scope: id === 'permissionMode' ? 'global' : 'session'
      })
    )
    if (id === 'model' && result.confirm_required && !result.error) {
      const decision = await this.confirmations.request(binding, {
        title: result.confirm_message ?? 'Confirm native model selection',
        options: [
          { id: 'confirm', label: 'Confirm' },
          { id: 'cancel', label: 'Cancel' }
        ]
      })
      if (decision !== 'confirm') {
        throw new Error('native_model_selection_cancelled')
      }
      if (this.host.busy(binding)) {
        throw new Error('native_session_busy')
      }
      result = valueSchema.parse(
        await this.host.call(binding, 'config.set', {
          key,
          value: nativeValue,
          scope: 'session',
          confirm_expensive_model: true
        })
      )
    }
    if (result.error || result.confirm_required) {
      throw new Error(
        result.error ?? result.confirm_message ?? 'native_model_confirmation_required'
      )
    }
    this.host.changed(binding)
    return this.read(binding)
  }

  async command(binding: NativeSessionBinding, command: string, argument?: string): Promise<void> {
    if (this.host.busy(binding)) {
      throw new Error('native_session_busy')
    }
    const snapshot = await this.read(binding)
    if (!snapshot.commands.some((entry) => entry.name === command)) {
      throw new Error('native_session_command_unsupported')
    }
    const result = z
      .object({
        type: z.string().optional(),
        message: z.string().nullish(),
        output: z.string().nullish(),
        status: z.string().nullish()
      })
      .parse(
        await this.host.call(binding, 'command.dispatch', {
          name: command,
          arg: command === 'goal' && argument ? `-- ${argument}` : (argument ?? '')
        })
      )
    if (result.type === 'send' && result.message) {
      await this.host.send(binding, result.message)
    } else if (result.type && result.type !== 'exec') {
      throw new Error('native_command_requires_interaction')
    }
    if (result.status === 'error') {
      throw new Error(result.output || 'native_command_failed')
    }
    this.host.changed(binding)
  }

  async acknowledge(binding: NativeSessionBinding, requestId: string): Promise<void> {
    if (this.confirmations.list(binding).some((entry) => entry.id === requestId)) {
      return
    }
    await this.host.call(binding, 'approval.received', { request_id: requestId })
  }

  async respond(binding: NativeSessionBinding, requestId: string, optionId: string): Promise<void> {
    if (this.confirmations.list(binding).some((entry) => entry.id === requestId)) {
      this.confirmations.respond(binding, requestId, optionId)
      return
    }
    const pending = pendingSchema.parse(await this.host.call(binding, 'approval.pending'))
    if (
      !pending.approvals.some(
        (approval) =>
          approval.request_id === requestId &&
          approval.choices.some((choice) => choice === optionId)
      )
    ) {
      throw new Error('native_approval_request_unavailable')
    }
    const response = z.object({ resolved: z.number() }).parse(
      await this.host.call(binding, 'approval.respond', {
        request_id: requestId,
        choice: optionId
      })
    )
    if (response.resolved !== 1) {
      throw new Error('native_approval_request_unavailable')
    }
    this.host.changed(binding)
  }
}
