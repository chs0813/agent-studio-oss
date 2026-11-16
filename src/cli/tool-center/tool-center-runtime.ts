import { appendFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readAgentSecretsFile } from '../../shared/agent-secrets-file'
import {
  callDownstreamTool,
  listDownstreamTools,
  openDownstream,
  type DownstreamTool
} from './mcp-downstream-client'
import type { ToolCenterCatalog } from './tool-center-catalog'
import type { ToolCenterServer } from './tool-center-catalog-types'

/** A server's tool list is listed again after a day, or at once when the last listing failed. */
export const TOOL_CACHE_TTL_MS = 24 * 60 * 60_000
const FAILED_LISTING_RETRY_MS = 10 * 60_000
const LIST_TIMEOUT_MS = 30_000

function expand(value: string, env: NodeJS.ProcessEnv): string {
  return value.replace(/\$\{([A-Z0-9_]+)\}|\$([A-Z0-9_]+)/g, (_, a, b) => env[a ?? b] ?? '')
}

/** The caller's environment plus the shared key file, then the server's own `${VAR}` entries. */
export function serverEnvironment(
  server: ToolCenterServer,
  base: NodeJS.ProcessEnv = process.env
): { env: NodeJS.ProcessEnv; server: ToolCenterServer } {
  const env: NodeJS.ProcessEnv = { ...base }
  for (const [name, value] of readAgentSecretsFile()) {
    env[name] ??= value
  }
  const expandRecord = (record?: Record<string, string>): Record<string, string> | undefined =>
    record &&
    Object.fromEntries(Object.entries(record).map(([key, value]) => [key, expand(value, env)]))
  const resolved: ToolCenterServer = {
    ...server,
    args: server.args?.map((arg) => expand(arg, env)),
    env: expandRecord(server.env),
    headers: expandRecord(server.headers),
    url: server.url && expand(server.url, env)
  }
  return { env: { ...env, ...resolved.env }, server: resolved }
}

function writeCache(catalog: ToolCenterCatalog): void {
  const path = join(catalog.root, 'tools-cache.json')
  const temp = `${path}.${process.pid}.tmp`
  mkdirSync(catalog.root, { recursive: true })
  writeFileSync(temp, JSON.stringify(catalog.cache, null, 2), { mode: 0o600 })
  renameSync(temp, path)
}

function isStale(catalog: ToolCenterCatalog, name: string, now: number): boolean {
  const entry = catalog.cache.servers[name]
  if (!entry) {
    return true
  }
  return now - entry.listedAt > (entry.error ? FAILED_LISTING_RETRY_MS : TOOL_CACHE_TTL_MS)
}

async function listServer(server: ToolCenterServer): Promise<DownstreamTool[]> {
  const resolved = serverEnvironment(server)
  const connection = await openDownstream(resolved.server, resolved.env, LIST_TIMEOUT_MS)
  try {
    return await listDownstreamTools(connection, LIST_TIMEOUT_MS)
  } finally {
    connection.close()
  }
}

/** Lists every server whose cached tool list is stale, in parallel, and saves the cache. */
export async function refreshToolCache(
  catalog: ToolCenterCatalog,
  options: { force?: boolean; only?: string[] } = {}
): Promise<string[]> {
  const now = Date.now()
  const names = Object.keys(catalog.servers).filter(
    (name) =>
      (!options.only || options.only.includes(name)) &&
      (options.force || isStale(catalog, name, now))
  )
  await Promise.all(
    names.map(async (name) => {
      try {
        const tools = await listServer(catalog.servers[name])
        catalog.cache.servers[name] = { listedAt: Date.now(), tools }
      } catch (error) {
        const previous = catalog.cache.servers[name]?.tools ?? []
        catalog.cache.servers[name] = {
          listedAt: Date.now(),
          tools: previous,
          error: error instanceof Error ? error.message.slice(0, 200) : 'listing_failed'
        }
      }
    })
  )
  if (names.length > 0) {
    writeCache(catalog)
  }
  return names
}

export async function runServerTool(
  catalog: ToolCenterCatalog,
  serverName: string,
  tool: string,
  args: Record<string, unknown>
): Promise<unknown> {
  const resolved = serverEnvironment(catalog.servers[serverName])
  const timeout = catalog.policy.timeoutMs
  const connection = await openDownstream(resolved.server, resolved.env, timeout)
  try {
    return await callDownstreamTool(connection, tool, args, timeout)
  } finally {
    connection.close()
  }
}

/** Usage record: who used which entry and whether it worked; never arguments or results. */
export function recordToolUsage(
  catalog: ToolCenterCatalog,
  record: { caller: string; op: string; id?: string; ok: boolean; error?: string }
): void {
  try {
    mkdirSync(catalog.root, { recursive: true })
    appendFileSync(
      join(catalog.root, 'usage.jsonl'),
      `${JSON.stringify({ ts: new Date().toISOString(), ...record })}\n`,
      { mode: 0o600 }
    )
  } catch {
    // Usage is advisory; a read-only home must not fail the call.
  }
}
