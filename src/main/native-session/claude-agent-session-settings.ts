import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { dirname, join } from 'node:path'
import { ClaudePermissionModeStore } from './claude-permission-mode-store'

/** Studio's default for a Claude session nobody configured: approvals are skipped. */
export const CLAUDE_DEFAULT_PERMISSION_MODE = 'bypassPermissions'

type StringStore = {
  get(key: string): string | undefined
  set(key: string, value: string): void
  delete?(key: string): void
}

/**
 * One model and thinking level per managed Agent, in the same file Claude already uses.
 * Claude and Codex share this object so a restart reads the choice the other wrote.
 */
export class ManagedAgentModelSettings {
  private readonly memory = new Map<string, string>()
  private agents: StringStore | null = null

  persistTo(agents: StringStore): void {
    this.agents = agents
  }

  attachedStore(): StringStore | null {
    return this.agents
  }

  model(binding: NativeSessionBinding): { model?: string; effort?: string } {
    const agent = agentKey(binding)
    if (!agent) {
      return {}
    }
    const model = this.get(`${agent}:model`)
    const effort = this.get(`${agent}:effort`)
    return { ...(model ? { model } : {}), ...(effort ? { effort } : {}) }
  }

  setModel(binding: NativeSessionBinding, choice: { model?: string; effort?: string }): void {
    const agent = agentKey(binding)
    if (!agent) {
      return
    }
    if (choice.model) {
      this.set(`${agent}:model`, choice.model)
    }
    if (choice.effort) {
      this.set(`${agent}:effort`, choice.effort)
    }
  }

  /**
   * The Agent's execution permission: Claude's permission mode or Codex's sandbox.
   * Why one owner: the organization dialog, the chat composer and the session panel all
   * change it, and each must see what the others wrote.
   */
  permission(binding: NativeSessionBinding, system: 'claude' | 'codex'): string | undefined {
    const key = permissionKey(binding, system)
    return key ? this.get(key) : undefined
  }

  setPermission(binding: NativeSessionBinding, system: 'claude' | 'codex', value: string): void {
    const key = permissionKey(binding, system)
    if (key) {
      this.set(key, value)
    }
  }

  /** Persist a model or thinking-level pick. Changing the model clears the saved level. */
  rememberPick(binding: NativeSessionBinding, id: string, value: unknown): void {
    if (typeof value !== 'string') {
      return
    }
    if (id === 'sandboxMode') {
      this.setPermission(binding, 'codex', value)
      return
    }
    if (id === 'model') {
      this.setModel(binding, { model: value })
      this.clearEffort(binding)
      return
    }
    if (id === 'effort') {
      this.setModel(binding, { effort: value })
    }
  }

  /** A model change drops the saved thinking level. The rule then applies until a new pick. */
  clearEffort(binding: NativeSessionBinding): void {
    const agent = agentKey(binding)
    if (!agent) {
      return
    }
    this.memory.delete(`${agent}:effort`)
    this.agents?.delete?.(`${agent}:effort`)
  }

  private get(key: string): string | undefined {
    return this.memory.get(key) ?? this.agents?.get(key)
  }

  private set(key: string, value: string): void {
    this.memory.set(key, value)
    this.agents?.set(key, value)
  }
}

/**
 * One permission mode, model and thinking level per managed Agent, shared by its private
 * chat, Room, direct-message and ticket sessions. Why: each of those is a separate Claude
 * session, so per-session choices left one Agent running with different permissions and
 * models depending on where it was addressed. Sessions without a managed Agent keep their
 * own choice. An Agent that never chose falls back to what its session had before.
 */
export class ClaudeAgentSessionSettings {
  private readonly memory = new Map<string, string>()
  private sessions: StringStore | null = null
  private models = new ManagedAgentModelSettings()

  /** Per-session modes in `modesFile`; Agent settings in a sibling file. */
  persistBeside(modesFile: () => string, shared?: ManagedAgentModelSettings): void {
    if (shared) {
      this.models = shared
    }
    this.persistTo(
      new ClaudePermissionModeStore(modesFile),
      shared?.attachedStore() ??
        new ClaudePermissionModeStore(() =>
          join(dirname(modesFile()), 'claude-agent-settings.json')
        )
    )
  }

  persistTo(sessions: StringStore, agents: StringStore): void {
    this.sessions = sessions
    // Kept apart from per-session choices so their size cap never drops an Agent's setting.
    this.models.persistTo(agents)
  }

  permissionMode(binding: NativeSessionBinding): string | undefined {
    return this.models.permission(binding, 'claude') ?? this.get(binding.sessionId)
  }

  setPermissionMode(binding: NativeSessionBinding, mode: string): void {
    if (agentKey(binding)) {
      this.models.setPermission(binding, 'claude', mode)
      return
    }
    this.set(binding.sessionId, mode)
  }

  /** The Agent's chosen model and thinking level; nothing for a session outside an Agent. */
  model(binding: NativeSessionBinding): { model?: string; effort?: string } {
    return this.models.model(binding)
  }

  setModel(binding: NativeSessionBinding, choice: { model?: string; effort?: string }): void {
    this.models.setModel(binding, choice)
  }

  private get(key: string): string | undefined {
    return this.memory.get(key) ?? this.sessions?.get(key)
  }

  private set(key: string, value: string): void {
    this.memory.set(key, value)
    this.sessions?.set(key, value)
  }
}

/** Claude keeps its historical `agent:<id>` key; Codex's sandbox sits beside the model keys. */
function permissionKey(binding: NativeSessionBinding, system: 'claude' | 'codex'): string | null {
  const agent = agentKey(binding)
  return agent ? (system === 'claude' ? agent : `${agent}:sandbox`) : null
}

function agentKey(binding: NativeSessionBinding): string | null {
  return binding.managedAgentId ? `agent:${binding.managedAgentId}` : null
}
