import { GROK_SESSION_OPTION_CATALOG } from '../../shared/agent-session-option-catalog-grok'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionControlsSnapshot } from '../../shared/native-session-controls'
import {
  isNativeChatModelOption,
  type SessionOptionValue
} from '../../shared/native-chat-session-options'
import type { GrokAcpBridge } from './grok-acp-bridge'
import { GROK_PERMISSION_MODES } from './grok-acp-support'
import { normalizeGrokSessionModel } from './grok-session-cwd'
import type { AcpSessionSelectionMemory } from './acp-session-selection-memory'

function choicesFor(model: string | null | undefined) {
  const catalogModel = GROK_SESSION_OPTION_CATALOG.models.find((entry) => entry.id === model)
  const effort = (
    catalogModel?.options ??
    GROK_SESSION_OPTION_CATALOG.unknownModelOptions ??
    []
  ).find((option) => option.id === 'effort')
  return effort?.kind.type === 'select' ? effort.kind.choices : []
}

export function hasNativeGrokEffort(snapshot: NativeSessionControlsSnapshot): boolean {
  return snapshot.options.some(
    (option) => option.id === 'effort' || option.category === 'thought_level'
  )
}

export class GrokAcpProcessControls {
  private readonly selected = new Map<string, string>()
  private readonly permissions = new Map<string, string>()
  private readonly models = new Map<string, string>()
  private readonly changing = new Set<string>()

  constructor(private readonly memory?: AcpSessionSelectionMemory) {}

  decorateReportedModel(
    snapshot: NativeSessionControlsSnapshot,
    model: string | null | undefined
  ): void {
    if (snapshot.options.some(isNativeChatModelOption)) {
      return
    }
    const normalized = normalizeGrokSessionModel(model)
    const id = normalized === 'agent-gateway/auto' ? 'agent-gateway-auto' : normalized
    if (id) {
      snapshot.reportedModel = { id, source: 'session-configuration' }
    }
  }

  decorate(
    binding: NativeSessionBinding,
    model: string | null | undefined,
    snapshot: NativeSessionControlsSnapshot
  ): void {
    if (!hasNativeGrokEffort(snapshot)) {
      const choices = choicesFor(model)
      const effort = this.effectiveBinding(binding).effort?.trim()
      if (choices.length > 0) {
        snapshot.options.push({
          id: 'effort',
          label: 'Reasoning effort',
          category: 'thought_level',
          transport: 'agent-session',
          valueSource: effort ? 'dispatched' : 'unknown',
          settable: true,
          kind: { type: 'select', currentValue: effort || undefined, choices }
        })
      }
    }
    this.decoratePermission(binding, snapshot)
  }

  private decoratePermission(
    binding: NativeSessionBinding,
    snapshot: NativeSessionControlsSnapshot
  ): void {
    snapshot.options.push({
      id: 'permissionMode',
      label: 'Permissions',
      category: 'mode',
      transport: 'agent-session',
      valueSource: 'dispatched',
      settable: true,
      kind: {
        type: 'select',
        // Why: the menu said `auto` while the process ran with bypassPermissions.
        currentValue: this.permissionMode(binding.sessionId),
        choices: GROK_PERMISSION_MODES.map((value) => ({ value, label: value }))
      }
    })
  }

  async write(
    binding: NativeSessionBinding,
    id: string,
    value: SessionOptionValue,
    host: {
      bridge: GrokAcpBridge
      stop(): Promise<void>
      start(): Promise<void>
      discard(): Promise<void>
    }
  ): Promise<void> {
    if (id === 'effort') {
      await host.bridge.resume()
      if (hasNativeGrokEffort(host.bridge.controls.read())) {
        await host.bridge.controls.set(id, value)
        return
      }
      await this.set(binding, this.models.get(binding.sessionId) ?? binding.model, value, {
        busy: () => host.bridge.isBusy(),
        changing: (active) => this.markChanging(binding.sessionId, active),
        ...host
      })
      return
    }
    if (id === 'permissionMode') {
      await this.setPermission(binding, value, host)
      return
    }
    // A native option is only known after the session is loaded in this process; a freshly
    // created member-task session has no live bridge yet.
    await host.bridge.resume()
    const snapshot = await host.bridge.controls.set(id, value)
    const model = snapshot.options.find((option) => option.id === 'model')
    if (id === 'model' && model?.kind.type === 'select' && model.kind.currentValue) {
      this.models.set(binding.sessionId, model.kind.currentValue)
      this.memory?.remember('grok', binding.sessionId, id, model.kind.currentValue)
    }
  }

  private async setPermission(
    binding: NativeSessionBinding,
    value: SessionOptionValue,
    host: {
      bridge: GrokAcpBridge
      stop(): Promise<void>
      start(): Promise<void>
      discard(): Promise<void>
    }
  ): Promise<void> {
    if (typeof value !== 'string' || !GROK_PERMISSION_MODES.some((mode) => mode === value)) {
      throw new Error('native_session_control_unsupported')
    }
    if (host.bridge.isBusy()) {
      throw new Error('native_session_busy')
    }
    const previous = this.permissions.get(binding.sessionId)
    this.markChanging(binding.sessionId, true)
    try {
      await host.stop()
      this.permissions.set(binding.sessionId, value)
      await host.start()
      this.memory?.remember('grok', binding.sessionId, 'permissionMode', value)
    } catch (error) {
      if (previous === undefined) {
        this.permissions.delete(binding.sessionId)
      } else {
        this.permissions.set(binding.sessionId, previous)
      }
      await host.discard()
      throw error
    } finally {
      this.markChanging(binding.sessionId, false)
    }
  }

  private markChanging(sessionId: string, active: boolean): void {
    if (active) {
      this.changing.add(sessionId)
    } else {
      this.changing.delete(sessionId)
    }
  }

  async set(
    binding: NativeSessionBinding,
    model: string | null | undefined,
    value: SessionOptionValue,
    host: {
      busy(): boolean
      changing(active: boolean): void
      stop(): Promise<void>
      start(): Promise<void>
      discard(): Promise<void>
    }
  ): Promise<void> {
    const choices = choicesFor(model)
    if (typeof value !== 'string' || !choices.some((choice) => choice.value === value)) {
      throw new Error('native_session_control_unsupported')
    }
    if (host.busy()) {
      throw new Error('native_session_busy')
    }
    const previous = this.selected.get(binding.sessionId)
    host.changing(true)
    try {
      await host.stop()
      this.selected.set(binding.sessionId, value)
      await host.start()
      this.memory?.remember('grok', binding.sessionId, 'effort', value)
    } catch (error) {
      if (previous === undefined) {
        this.selected.delete(binding.sessionId)
      } else {
        this.selected.set(binding.sessionId, previous)
      }
      await host.discard()
      throw error
    } finally {
      host.changing(false)
    }
  }

  effectiveBinding(binding: NativeSessionBinding): NativeSessionBinding {
    const effort = this.selected.get(binding.sessionId) ?? this.saved(binding.sessionId)?.effort
    return { ...binding, effort: effort ?? binding.effort }
  }

  permissionMode(sessionId: string): string {
    return this.permissions.get(sessionId) ?? this.saved(sessionId)?.mode ?? 'bypassPermissions'
  }

  sessionModel(sessionId: string): string | undefined {
    return this.models.get(sessionId) ?? this.saved(sessionId)?.model
  }

  /** Choices made before Studio restarted; the process maps above start empty. */
  private saved(sessionId: string) {
    return sessionId ? this.memory?.read('grok', sessionId) : undefined
  }

  isChanging(sessionId: string): boolean {
    return this.changing.has(sessionId)
  }

  clear(): void {
    this.selected.clear()
    this.permissions.clear()
    this.models.clear()
    this.changing.clear()
  }
}
