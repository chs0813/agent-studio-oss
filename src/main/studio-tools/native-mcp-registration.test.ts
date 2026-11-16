import { lstatSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { GROK_ROOM_MCP_NAME_PREFIX } from '../native-session/grok-acp-mcp'
import {
  canAppendCodexMcpTable,
  mcpRevision,
  registerNativeMcpServer
} from './native-mcp-registration'

it('rejects an SDK namespace registration before it writes a native file', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-sdk-'))
  expect(() =>
    registerNativeMcpServer('claude', join(root, '.claude.json'), null, {
      sourceId: 'a'.repeat(64),
      expectedRevision: mcpRevision(null),
      name: `${GROK_ROOM_MCP_NAME_PREFIX}fixture`,
      server: { transport: 'stdio', command: 'fixture', args: [] }
    })
  ).toThrow('studio_mcp_reserved_server_name')
})

it('encodes a Codex server in the native file while retaining comments and unrelated settings', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-codex-'))
  const path = join(root, 'config.toml')
  const previous = '# retained\nmodel = "native"\n[mcp_servers.existing]\ncommand = "original"\n'
  writeFileSync(path, previous)
  registerNativeMcpServer('codex', path, previous, {
    sourceId: 'a'.repeat(64),
    expectedRevision: mcpRevision(previous),
    name: 'new.server',
    server: {
      transport: 'stdio',
      command: '/fixture/with space',
      args: ['line\nbreak', 'quoted"value'],
      env: { KEY: 'literal$value' }
    }
  })
  const next = readFileSync(path, 'utf8')
  expect(next.startsWith(previous.trimEnd())).toBe(true)
  expect(next).toContain('[mcp_servers."new.server"]')
  expect(next).toContain('args = ["line\\nbreak","quoted\\"value"]')
  expect(next).toContain('[mcp_servers."new.server".env]\n"KEY" = "literal$value"')
})

it('refuses a concurrent native writer instead of overwriting its change', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-cas-'))
  const path = join(root, '.claude.json')
  const previous = '{}'
  writeFileSync(path, '{"nativeChange":true}')
  expect(() =>
    registerNativeMcpServer('claude', path, previous, {
      sourceId: 'a'.repeat(64),
      expectedRevision: mcpRevision(previous),
      name: 'notes',
      server: {
        transport: 'http',
        url: 'https://fixture.invalid/mcp',
        headers: { Authorization: 'fixture' }
      }
    })
  ).toThrow('revision_conflict')
  expect(readFileSync(path, 'utf8')).toBe('{"nativeChange":true}')
})

it.skipIf(process.platform === 'win32')(
  'refuses registration on a native dotfiles symlink without replacing its link or target',
  () => {
    const root = mkdtempSync(join(tmpdir(), 'mcp-link-'))
    const target = join(root, 'dotfiles.json')
    const path = join(root, '.claude.json')
    const previous = '{"mcpServers":{}}'
    writeFileSync(target, previous)
    symlinkSync(target, path)
    let failure: unknown
    try {
      registerNativeMcpServer('claude', path, previous, {
        sourceId: 'a'.repeat(64),
        expectedRevision: mcpRevision(previous),
        name: 'notes',
        server: { transport: 'stdio', command: 'fixture', args: [] }
      })
    } catch (error) {
      failure = error
    }
    expect(lstatSync(path).isSymbolicLink()).toBe(true)
    expect(readFileSync(target, 'utf8')).toBe(previous)
    expect(failure).toMatchObject({ message: 'studio_mcp_native_registration_symlink_unsupported' })
  }
)

it('detects sealed root inline TOML tables but not lookalikes inside multiline strings', () => {
  expect(canAppendCodexMcpTable('mcp_servers = { old = { command = "native" } }')).toBe(false)
  expect(canAppendCodexMcpTable('"mcp_servers" = {}')).toBe(false)
  expect(
    canAppendCodexMcpTable(
      'instructions = """\nmcp_servers = {}\n"""\n[mcp_servers.old]\ncommand = "native"'
    )
  ).toBe(true)
})

it('refuses header injection, invalid schemes and an oversized resulting config before writing', () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-validation-'))
  const path = join(root, '.claude.json')
  for (const server of [
    { transport: 'http', url: 'https://fixture.invalid', headers: { Authorization: 'one\r\ntwo' } },
    { transport: 'http', url: 'file:///private/file' },
    {
      transport: 'stdio',
      command: 'fixture',
      args: Array.from({ length: 10 }, () => 'a'.repeat(65_000))
    }
  ]) {
    expect(() =>
      registerNativeMcpServer('claude', path, null, {
        sourceId: 'a'.repeat(64),
        expectedRevision: mcpRevision(null),
        name: 'notes',
        server
      })
    ).toThrow()
  }
})
