import type { ManagedAgentInstance } from '../../shared/managed-agent-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import type { PluginPanelActionOutcome } from '../../shared/plugins/plugin-panel-bridge'
import type { EaselExecutionContext } from './easel-module-execution'
import { canonicalDirectory } from '../room-v2/room-v2-native-owner-paths'

import {
  nativeExportDefinitions,
  parseNativeExportRequest,
  type EaselNativeExportRequest
} from './easel-native-export-requests'
type Dependencies = {
  available: () => boolean
  getAgent: (id: string) => ManagedAgentInstance | undefined
  resolveContext: (selector: string) => Promise<EaselExecutionContext | null>
  convert: (
    request: EaselNativeExportRequest,
    selector: string
  ) => Promise<PluginPanelActionOutcome>
}

/** Reuses provider-owned calls and the consented plugin facade; no model-supplied owner. */
export class EaselNativeExportTools {
  private readonly tools = new Map<string, NativeSessionToolSet>()
  private readonly lifetime = new AbortController()

  constructor(private readonly deps: Dependencies) {}

  resolve(binding: NativeSessionBinding): NativeSessionToolSet | undefined {
    if (this.lifetime.signal.aborted || !this.deps.available()) {
      return undefined
    }
    const owner = this.owner(binding)
    if (!owner) {
      return undefined
    }
    const key = JSON.stringify(owner)
    const existing = this.tools.get(key)
    if (existing) {
      return existing
    }
    const tools: NativeSessionToolSet = {
      signal: this.lifetime.signal,
      namespaceKey: `easel-exports:${key}`,
      definitions: nativeExportDefinitions,
      execute: async (request) => {
        try {
          if (
            this.lifetime.signal.aborted ||
            !request.isCurrent() ||
            !nativeExportDefinitions.some((tool) => tool.name === request.tool) ||
            !this.deps.available() ||
            JSON.stringify(this.owner(request.binding, true)) !== key
          ) {
            return { success: false, text: 'easel_export_caller_denied' }
          }
          const fields = parseNativeExportRequest(request.tool, request.arguments)
          const selector = `path:${owner.root}`
          const context = await this.deps.resolveContext(selector)
          if (
            !context ||
            context.executionHostId !== 'local' ||
            canonicalDirectory(context.path) !== owner.root ||
            !request.isCurrent()
          ) {
            return { success: false, text: 'easel_export_execution_host_unavailable' }
          }
          const outcome = await this.deps.convert(fields, selector)
          if (!request.isCurrent()) {
            return { success: false, text: 'easel_export_turn_closed' }
          }
          return { success: outcome.ok, text: JSON.stringify(outcome.ok ? outcome.value : outcome) }
        } catch {
          return { success: false, text: 'easel_export_request_failed' }
        }
      }
    }
    this.tools.set(key, tools)
    return tools
  }

  dispose(): void {
    this.lifetime.abort()
    this.tools.clear()
  }

  private owner(
    binding: NativeSessionBinding,
    requireSession = false
  ): { agentId: string; root: string } | null {
    try {
      // Codex and Claude both carry Studio native tools; other providers have no tool channel here.
      if (
        (binding.agent !== 'codex' && binding.agent !== 'claude') ||
        !binding.managedAgentId ||
        !binding.cwd
      ) {
        return null
      }
      const agent = this.deps.getAgent(binding.managedAgentId)
      if (
        !agent ||
        agent.system !== binding.agent ||
        !agent.workspacePath ||
        agent.codexSandboxMode === 'read-only'
      ) {
        return null
      }
      if (requireSession && agent.providerSession?.id !== binding.sessionId) {
        return null
      }
      const root = canonicalDirectory(binding.cwd)
      return canonicalDirectory(agent.workspacePath) === root ? { agentId: agent.id, root } : null
    } catch {
      return null
    }
  }
}

let nativeExports: EaselNativeExportTools | null = null
export function bindEaselNativeExportTools(tools: EaselNativeExportTools | null): void {
  nativeExports?.dispose()
  nativeExports = tools
}
export function resolveEaselNativeExportTools(
  binding: NativeSessionBinding
): NativeSessionToolSet | undefined {
  return nativeExports?.resolve(binding)
}
