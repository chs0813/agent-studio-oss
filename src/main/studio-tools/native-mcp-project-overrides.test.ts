import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { StudioMcpResolvedServer } from '../../shared/studio-mcp'
vi.mock('../git/repo-detection', () => ({ getGitRepoRoot: (cwd: string) => cwd }))
import { preserveNativeMcpProjectOverrides } from './native-mcp-project-overrides'

const selected: StudioMcpResolvedServer[] = [
  { name: 'notes', server: { transport: 'stdio', command: 'library', args: [] } }
]
it('lets the native Claude project owner override a name without forwarding or changing its value', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-project-'))
  const path = join(cwd, '.mcp.json')
  const raw = JSON.stringify({ mcpServers: { notes: { command: 'private-project-value' } } })
  writeFileSync(path, raw)
  expect(
    preserveNativeMcpProjectOverrides({ agent: 'claude', sessionId: 'original', cwd }, selected, {
      CLAUDE_CONFIG_DIR: cwd
    })
  ).toEqual([])
  expect(readFileSync(path, 'utf8')).toBe(raw)
})

it('uses the actual native launch config directory for a Claude local project declaration', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'mcp-local-project-'))
  writeFileSync(
    join(cwd, '.claude.json'),
    JSON.stringify({
      projects: { [resolve(cwd)]: { mcpServers: { notes: { command: 'private-local-value' } } } }
    })
  )
  expect(
    preserveNativeMcpProjectOverrides({ agent: 'claude', sessionId: 'original', cwd }, selected, {
      CLAUDE_CONFIG_DIR: cwd
    })
  ).toEqual([])
})

it.each(['grok', 'hermes'])(
  'blocks only a declared same-name %s conflict while its native precedence is unverified',
  (agent) => {
    const cwd = mkdtempSync(join(tmpdir(), 'mcp-unknown-project-'))
    const path = join(cwd, '.mcp.json')
    writeFileSync(path, JSON.stringify({ mcpServers: { other: { command: 'project' } } }))
    expect(
      preserveNativeMcpProjectOverrides({ agent, sessionId: 'original', cwd }, selected)
    ).toEqual(selected)
    writeFileSync(path, JSON.stringify({ mcpServers: { notes: { command: 'project' } } }))
    expect(() =>
      preserveNativeMcpProjectOverrides({ agent, sessionId: 'original', cwd }, selected)
    ).toThrow('studio_mcp_project_scope_unverified')
    expect(preserveNativeMcpProjectOverrides({ agent, sessionId: 'original', cwd }, [])).toEqual([])
  }
)
