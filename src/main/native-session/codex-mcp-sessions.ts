import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { StudioMcpResolvedServer, StudioMcpResolver } from '../../shared/studio-mcp'
import { codexThreadBrowserEnvConfig } from './codex-thread-browser-env'
import { codexAdditionalMcpConfig } from './native-mcp-session-config'
import { readCodexMcpProjectScope, type CodexMcpRequest } from './codex-mcp-project-scope'

/** Additional overrides belong to a thread; source files and native inherited settings stay native. */
export class CodexMcpSessions {
  private readonly applied = new Map<
    string,
    { values: StudioMcpResolvedServer[]; additionalNames: string[] }
  >()
  constructor(private readonly resolve?: StudioMcpResolver) {}

  async prepareStart(binding: NativeSessionBinding, request: CodexMcpRequest) {
    const values = (await this.resolve?.(binding)) ?? []
    const scope = values.length ? await readCodexMcpProjectScope(binding, request) : null
    const additional = values.filter((value) => !scope?.projectNames.has(value.name))
    return {
      values,
      additionalNames: additional.map((value) => value.name),
      config: additional.length ? { mcp_servers: codexAdditionalMcpConfig(additional) } : undefined
    }
  }

  remember(
    sessionId: string,
    values: StudioMcpResolvedServer[],
    additionalNames = values.map((value) => value.name)
  ): void {
    this.applied.set(sessionId, { values, additionalNames })
  }

  forget(sessionId: string): void {
    this.applied.delete(sessionId)
  }

  async beforeSend(
    binding: NativeSessionBinding,
    request: CodexMcpRequest,
    busy: () => boolean,
    beforeMutation?: () => void,
    sandbox?: 'read-only'
  ): Promise<void> {
    const values = (await this.resolve?.(binding)) ?? []
    const previous = this.applied.get(binding.sessionId) ?? { values: [], additionalNames: [] }
    if (JSON.stringify(values) === JSON.stringify(previous.values)) {
      return
    }
    if (busy()) {
      throw new Error('native_session_busy')
    }
    const scope = await readCodexMcpProjectScope(binding, request)
    const additional = values.filter((value) => !scope.projectNames.has(value.name))
    const overrides = codexAdditionalMcpConfig(additional)
    for (const name of previous.additionalNames) {
      if (scope.projectNames.has(name) || additional.some((value) => value.name === name)) {
        continue
      }
      overrides[name] = scope.inherited[name] ?? { enabled: false }
    }
    if (!Object.keys(overrides).length && !previous.additionalNames.length) {
      this.remember(binding.sessionId, values, [])
      return
    }
    beforeMutation?.()
    if (busy()) {
      throw new Error('native_session_busy')
    }
    await request('thread/resume', {
      threadId: binding.sessionId,
      excludeTurns: true,
      ...(binding.cwd ? { cwd: binding.cwd } : {}),
      ...(sandbox ? { sandbox, approvalPolicy: 'on-request' } : {}),
      config: { ...codexThreadBrowserEnvConfig(binding), mcp_servers: overrides }
    })
    this.remember(
      binding.sessionId,
      values,
      additional.map((value) => value.name)
    )
  }
}
