import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionRequestOrigin } from '../../shared/native-session-request-origin'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'
import { parseHermesConfig } from '../hermes/hermes-config-yaml'
import { hermesReceiptDatabasePath } from './hermes-durable-receipt'
import { RoomMcpHttpEndpoint, type RoomMcpHttpServerSpec } from './room-mcp-http-endpoint'

export const HERMES_ROOM_MCP_SERVER = 'studio_room'

const sharedEndpoint = new RoomMcpHttpEndpoint()

type Request = (method: string, params: Record<string, unknown>) => Promise<unknown>

const createdSnapshot = z
  .object({ revision: z.number().int(), execution_generation: z.number().int().optional() })
  .passthrough()

/**
 * The profile's own CLI tool selection. Hermes accepts a session's MCP servers only on an
 * editor (ACP) launch, whose default tools are a coding subset; naming the CLI selection keeps
 * a Room Hermes on the tools its owner configured. Absent or unreadable, the full CLI set.
 */
export function hermesCliToolsets(home: string, profile: string | null): string[] {
  try {
    const path = join(dirname(hermesReceiptDatabasePath(home, profile)), 'config.yaml')
    const parsed = parseHermesConfig(readFileSync(path, 'utf8'))
    const platforms = parsed.ok ? parsed.config.platform_toolsets : undefined
    const cli = z.object({ cli: z.array(z.string()).min(1) }).safeParse(platforms)
    return cli.success ? cli.data.cli : ['hermes-cli']
  } catch {
    return ['hermes-cli']
  }
}

/**
 * Room tools for Hermes conversations, served from Studio's loopback MCP endpoint.
 *
 * Why an editor launch: the Hermes gateway takes per-session MCP servers only from an ACP
 * session, and must be handed them again on every resume. Such sessions ask before each file
 * edit unless their edit policy says otherwise, so a Room session is set to approve edits
 * inside its workspace (sensitive paths still ask), as a Desktop session would.
 */
export class HermesRoomTools {
  private readonly registered = new Map<string, Promise<RoomMcpHttpServerSpec>>()
  /** Conversations Hermes refused the Room server for (created without one). */
  private readonly declined = new Set<string>()

  constructor(
    private readonly deps: {
      request: Request
      currentTurnId: (sessionId: string) => string | null
      currentRequestOrigin?: (sessionId: string) => NativeSessionRequestOrigin | undefined
      toolsets: () => string[]
      endpoint?: RoomMcpHttpEndpoint
    }
  ) {}

  /** session.create fields for a Room conversation; `adopt` names the session once created. */
  async createParams(
    binding: NativeSessionBinding,
    tools: NativeSessionToolSet | undefined
  ): Promise<{
    params: Record<string, unknown>
    adopt: (sessionId: string, runtimeSessionId: string, created: unknown) => Promise<void>
  } | null> {
    if (!tools || tools.signal?.aborted) {
      return null
    }
    const holder = { sessionId: '' }
    const spec = this.register(tools, () => ({ ...binding, sessionId: holder.sessionId }), holder)
    const resolved = await spec
    return {
      params: {
        source: 'acp',
        toolsets: this.deps.toolsets(),
        editor: { mcp_servers: [resolved] }
      },
      adopt: async (sessionId, runtimeSessionId, created) => {
        holder.sessionId = sessionId
        this.registered.set(sessionId, spec)
        await this.allowWorkspaceEdits(runtimeSessionId, created)
      }
    }
  }

  /**
   * Binds a resumed Room conversation's server. A newly bound one must reach the gateway, so
   * the adapter's cached resume is dropped and the next resume re-supplies it.
   */
  async beforeResume(
    binding: NativeSessionBinding,
    tools: NativeSessionToolSet | undefined,
    historyCache: Map<string, unknown>
  ): Promise<void> {
    if (
      !tools ||
      tools.signal?.aborted ||
      this.registered.has(binding.sessionId) ||
      this.declined.has(binding.sessionId)
    ) {
      return
    }
    const spec = this.register(tools, () => binding, { sessionId: binding.sessionId })
    this.registered.set(binding.sessionId, spec)
    historyCache.delete(binding.sessionId)
    await spec
  }

  /** session.resume fields re-supplying the Room server; none for a session without one. */
  async resumeParams(binding: NativeSessionBinding): Promise<Record<string, unknown>> {
    const spec = this.registered.get(binding.sessionId)
    return spec ? { editor: { mcp_servers: [await spec] } } : {}
  }

  /**
   * Runs a session.resume with the Room server when the session has one. A conversation
   * created before Room tools reached Hermes is not an editor session and refuses it; that
   * one resumes as before, without the tools, and is not offered them again.
   */
  async resume<T>(
    binding: NativeSessionBinding,
    call: (room: Record<string, unknown>) => Promise<T>
  ): Promise<T> {
    const room = await this.resumeParams(binding)
    if (!('editor' in room)) {
      return call(room)
    }
    try {
      return await call(room)
    } catch {
      this.registered.delete(binding.sessionId)
      this.declined.add(binding.sessionId)
      return call({})
    }
  }

  private async allowWorkspaceEdits(runtimeSessionId: string, created: unknown) {
    const snapshot = createdSnapshot.safeParse(created)
    if (!snapshot.success) {
      return
    }
    await this.deps
      .request('session.mutate', {
        session_id: runtimeSessionId,
        operation: 'edit_policy',
        payload: { policy: 'workspace_session' },
        request_id: randomUUID(),
        expected_revision: snapshot.data.revision,
        ...(snapshot.data.execution_generation === undefined
          ? {}
          : { expected_generation: snapshot.data.execution_generation })
      })
      .catch(() => undefined)
  }

  private register(
    tools: NativeSessionToolSet,
    binding: () => NativeSessionBinding,
    holder: { sessionId: string }
  ): Promise<RoomMcpHttpServerSpec> {
    const endpoint = this.deps.endpoint ?? sharedEndpoint
    return endpoint
      .register({
        serverName: HERMES_ROOM_MCP_SERVER,
        tools,
        binding,
        currentTurnId: () => (holder.sessionId ? this.deps.currentTurnId(holder.sessionId) : null),
        currentRequestOrigin: () =>
          holder.sessionId ? this.deps.currentRequestOrigin?.(holder.sessionId) : undefined
      })
      .then(({ spec }) => {
        tools.signal?.addEventListener(
          'abort',
          () => {
            if (holder.sessionId) {
              this.registered.delete(holder.sessionId)
            }
          },
          { once: true }
        )
        return spec
      })
  }
}
