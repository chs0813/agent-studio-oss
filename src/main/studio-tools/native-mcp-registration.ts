import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { z } from 'zod'
import { StudioMcpRegisterSchema, type StudioMcpServer } from '../../shared/studio-mcp'
import { writeFileAtomicallyIfUnchanged } from '../codex-accounts/fs-utils'
import { assertPublicMcpServerName, claudeMcpServer, codexMcpServer } from './native-mcp-server'
import { isMcpConfigInspectionTextWithinLimit } from '../../shared/mcp-config-inspection-limits'
import { parseTomlKeyPath } from '../codex/config-toml-key-path'
import {
  createTomlLineScanState,
  getTomlTableHeader,
  isTomlStructuralLine,
  updateTomlLineScanState
} from '../codex/config-toml-line-scan'
import { isNativeMcpConfigSymlink } from './native-mcp-file'

export const mcpRevision = (raw: string | null): string =>
  createHash('sha256')
    .update(raw ?? '\0missing')
    .digest('hex')

export function registerNativeMcpServer(
  provider: 'claude' | 'codex',
  path: string,
  previous: string | null,
  input: unknown
): void {
  const value = StudioMcpRegisterSchema.parse(input)
  const expectedSourceRevision = value.expectedRevision
  assertPublicMcpServerName(value.name)
  if (expectedSourceRevision !== mcpRevision(previous)) {
    throw new Error('studio_mcp_source_revision_conflict')
  }
  let next: string
  if (provider === 'claude') {
    const root = z
      .record(z.string(), z.unknown())
      .parse(previous === null ? {} : JSON.parse(previous))
    const servers = z.record(z.string(), z.unknown()).parse(root.mcpServers ?? {})
    if (Object.hasOwn(servers, value.name)) {
      throw new Error('studio_mcp_server_exists')
    }
    next = `${JSON.stringify({ ...root, mcpServers: { ...servers, [value.name]: claudeMcpServer(value.server) } }, null, 2)}\n`
  } else {
    if (!canAppendCodexMcpTable(previous)) {
      throw new Error('studio_mcp_native_registration_format_unsupported')
    }
    next = `${previous?.trimEnd() ?? ''}\n\n${codexMcpTable(value.name, value.server)}\n`
  }
  if (!isMcpConfigInspectionTextWithinLimit(next)) {
    throw new Error('studio_mcp_source_too_large')
  }
  mkdirSync(dirname(path), { recursive: true })
  if (isNativeMcpConfigSymlink(path)) {
    throw new Error('studio_mcp_native_registration_symlink_unsupported')
  }
  if (!writeFileAtomicallyIfUnchanged(path, previous, next, { mode: 0o600 })) {
    throw new Error('studio_mcp_source_revision_conflict')
  }
}

export function canAppendCodexMcpTable(raw: string | null): boolean {
  let state = createTomlLineScanState()
  for (const line of (raw ?? '').split('\n')) {
    if (isTomlStructuralLine(state)) {
      if (getTomlTableHeader(line)) {
        break
      }
      const key = parseTomlKeyPath(line)
      // TOML inline tables are sealed: appending a child would invalidate the original file.
      if (
        key?.segments.length === 1 &&
        key.segments[0] === 'mcp_servers' &&
        line.slice(key.end).trimStart().startsWith('=')
      ) {
        return false
      }
    }
    state = updateTomlLineScanState(state, line)
  }
  return true
}

function codexMcpTable(name: string, server: StudioMcpServer): string {
  const fields = codexMcpServer(server)
  const header = `mcp_servers.${JSON.stringify(name)}`
  const lines = [`[${header}]`]
  for (const [key, value] of Object.entries(fields)) {
    if (key !== 'env' && key !== 'http_headers') {
      lines.push(`${key} = ${JSON.stringify(value)}`)
    }
  }
  const environment = server.transport === 'stdio' ? server.env : server.headers
  if (environment && Object.keys(environment).length) {
    lines.push(`[${header}.${server.transport === 'stdio' ? 'env' : 'http_headers'}]`)
    for (const [key, value] of Object.entries(environment)) {
      lines.push(`${JSON.stringify(key)} = ${JSON.stringify(value)}`)
    }
  }
  return lines.join('\n')
}
