import { dirname, join } from 'node:path'
import { z } from 'zod'
import {
  StudioMcpRefsSchema,
  StudioMcpRefSchema,
  StudioMcpRegisterSchema,
  type StudioMcpInventory,
  type StudioMcpResolvedServer,
  type StudioMcpRef
} from '../../shared/studio-mcp'
import {
  MCP_CONFIG_INSPECTION_MAX_BYTES,
  MCP_CONFIG_INSPECTION_MAX_SERVERS
} from '../../shared/mcp-config-inspection-limits'
import {
  runProcess,
  type ProcessSpec,
  type ProcessResult
} from '../../shared/child-process/run-process'
import { resolveCodexCommand } from '../../shared/node-cli-command-resolution'
import { ClaudeRuntimePathResolver } from '../claude-accounts/runtime-paths'
import { nativeSessionHome } from '../native-session/native-session-owner'
import { getBrowserClientHostId } from '../browser/browser-client-host-id'
import { assertPublicMcpServerName, normalizeNativeMcpServer } from './native-mcp-server'
import {
  canAppendCodexMcpTable,
  mcpRevision,
  registerNativeMcpServer
} from './native-mcp-registration'
import { isNativeMcpConfigSymlink, readNativeMcpFile } from './native-mcp-file'

type Provider = 'claude' | 'codex'
type Entry = {
  ref: StudioMcpRef
  provider: Provider
  resolved?: StudioMcpResolvedServer
  issue?: string
}
type Source = {
  view: StudioMcpInventory['sources'][number]
  path: string
  raw: string | null
  entries: Entry[]
}
type Options = {
  claudePath?: string
  codexPath?: string
  env?: NodeJS.ProcessEnv
  run?: (spec: ProcessSpec) => Promise<ProcessResult>
  hostIdentity?: () => string
}

/** Original native files are the only server-config authority; this owner keeps no registry. */
export class NativeMcpSources {
  constructor(private readonly options: Options = {}) {}

  async inventory(): Promise<StudioMcpInventory> {
    const sources = await this.read()
    return {
      distribution: 'additional-session-tools',
      inherited: 'native-user-and-project',
      sources: sources.map((source) => source.view),
      servers: sources.flatMap((source) =>
        source.entries.map((entry) => ({
          ref: entry.ref,
          provider: entry.provider,
          transport: entry.resolved?.server.transport ?? 'unknown',
          available: Boolean(entry.resolved),
          ...(entry.issue ? { issue: entry.issue } : {})
        }))
      )
    }
  }

  async resolve(input: unknown, target: string): Promise<StudioMcpResolvedServer[]> {
    const refs = StudioMcpRefsSchema.parse(input)
    if (!refs.length) {
      return []
    }
    if (!['claude', 'codex', 'grok', 'hermes', 'antigravity', 'opencode'].includes(target)) {
      throw new Error('studio_mcp_target_unsupported')
    }
    const sources = await this.read(new Set(refs.map((ref) => ref.sourceId)))
    return refs.map((ref) => {
      const source = sources.find((value) => value.view.id === ref.sourceId)
      if (!source || source.view.status !== 'available') {
        throw new Error('studio_mcp_source_missing')
      }
      const entry = source.entries.find((value) => value.ref.name === ref.name)
      if (!entry) {
        throw new Error('studio_mcp_source_missing')
      }
      if (entry.ref.revision !== ref.revision) {
        throw new Error('studio_mcp_source_changed')
      }
      if (!entry.resolved) {
        throw new Error(entry.issue ?? 'studio_mcp_source_invalid')
      }
      if (
        (target === 'codex' || target === 'opencode') &&
        entry.resolved.server.transport === 'sse'
      ) {
        throw new Error('studio_mcp_transport_unsupported')
      }
      return entry.resolved
    })
  }

  async register(input: unknown): Promise<StudioMcpInventory> {
    const value = StudioMcpRegisterSchema.parse(input)
    const expectedSourceRevision = value.expectedRevision
    assertPublicMcpServerName(value.name)
    const source = (await this.read(new Set([value.sourceId]))).find(
      (entry) => entry.view.id === value.sourceId
    )
    if (!source || !source.view.canRegister) {
      throw new Error('studio_mcp_source_unavailable')
    }
    if (source.view.revision !== expectedSourceRevision) {
      throw new Error('studio_mcp_source_revision_conflict')
    }
    if (source.entries.some((entry) => entry.ref.name === value.name)) {
      throw new Error('studio_mcp_server_exists')
    }
    if (source.entries.length >= MCP_CONFIG_INSPECTION_MAX_SERVERS) {
      throw new Error('studio_mcp_source_too_large')
    }
    registerNativeMcpServer(source.view.provider, source.path, source.raw, value)
    return this.inventory()
  }

  private read(sourceIds?: ReadonlySet<string>): Promise<Source[]> {
    const locations: { provider: Provider; path: string }[] = [
      {
        provider: 'claude',
        path:
          this.options.claudePath ?? new ClaudeRuntimePathResolver().getRuntimePaths().configPath
      },
      {
        provider: 'codex',
        path: this.options.codexPath ?? join(nativeSessionHome('codex'), 'config.toml')
      }
    ]
    return Promise.all(
      locations
        .filter(
          (source) => !sourceIds || sourceIds.has(this.sourceId(source.provider, source.path))
        )
        .map((source) => this.readSource(source.provider, source.path))
    )
  }

  private sourceId(provider: Provider, path: string): string {
    return mcpRevision(
      `${(this.options.hostIdentity ?? getBrowserClientHostId)()}\0${provider}\0${path}`
    )
  }

  private async readSource(provider: Provider, path: string): Promise<Source> {
    const id = this.sourceId(provider, path)
    const source: Source = {
      view: {
        id,
        provider,
        label: `${provider} user configuration`,
        revision: mcpRevision(null),
        status: 'available',
        canRegister: true
      },
      path,
      raw: null,
      entries: []
    }
    try {
      if (isNativeMcpConfigSymlink(path)) {
        source.view.canRegister = false
        source.view.issue = 'studio_mcp_native_registration_symlink_unsupported'
      }
      source.raw = readNativeMcpFile(path)
      source.view.revision = mcpRevision(source.raw)
      if (source.raw === null) {
        return source
      }
      let entries: [string, unknown][]
      if (provider === 'claude') {
        const root = z.record(z.string(), z.unknown()).parse(JSON.parse(source.raw))
        entries = Object.entries(z.record(z.string(), z.unknown()).parse(root.mcpServers ?? {}))
      } else {
        if (!canAppendCodexMcpTable(source.raw)) {
          source.view.canRegister = false
          source.view.issue = 'studio_mcp_native_registration_format_unsupported'
        }
        const result = await (this.options.run ?? runProcess)({
          program: resolveCodexCommand(),
          args: ['mcp', 'list', '--json'],
          cwd: dirname(path),
          env: { ...(this.options.env ?? process.env), CODEX_HOME: dirname(path) },
          timeoutMs: 10_000,
          maxOutputBytes: MCP_CONFIG_INSPECTION_MAX_BYTES
        })
        if (result.code !== 0 || result.timedOut || result.outputTruncated) {
          throw new Error('studio_mcp_source_unavailable')
        }
        const rows = z
          .array(z.looseObject({ name: z.string() }))
          .max(MCP_CONFIG_INSPECTION_MAX_SERVERS)
          .parse(JSON.parse(result.stdout))
        if (readNativeMcpFile(path) !== source.raw) {
          throw new Error('studio_mcp_source_changed')
        }
        entries = rows.map((row) => [row.name, row])
      }
      if (entries.length > MCP_CONFIG_INSPECTION_MAX_SERVERS) {
        throw new Error('studio_mcp_source_too_large')
      }
      source.entries = entries.map(([name, raw]) => {
        const configuration =
          provider === 'codex'
            ? Object.fromEntries(
                Object.entries(z.record(z.string(), z.unknown()).parse(raw)).filter(
                  ([key]) => key !== 'auth_status'
                )
              )
            : raw
        const ref = {
          sourceId: id,
          name,
          revision: mcpRevision(JSON.stringify(configuration) ?? '\0invalid')
        }
        const parsedRef = StudioMcpRefSchema.safeParse(ref)
        if (!parsedRef.success || parsedRef.data.name !== name) {
          return { ref, provider, issue: 'studio_mcp_name_unsupported' }
        }
        try {
          assertPublicMcpServerName(name)
          return {
            ref,
            provider,
            resolved: {
              name,
              server: normalizeNativeMcpServer(provider, raw, this.options.env ?? process.env)
            }
          }
        } catch (error) {
          return { ref, provider, issue: mcpIssue(error) }
        }
      })
    } catch (error) {
      source.view.status = 'unavailable'
      source.view.canRegister = false
      source.view.issue = mcpIssue(error)
      source.entries = []
    }
    return source
  }
}

function mcpIssue(error: unknown): string {
  return error instanceof Error && /^studio_mcp_[a-z_]+$/.test(error.message)
    ? error.message
    : 'studio_mcp_source_invalid'
}
