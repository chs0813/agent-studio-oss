import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { expect, it, vi } from 'vitest'
import { NativeMcpSources } from './native-mcp-sources'
import type { ProcessResult, ProcessSpec } from '../../shared/child-process/process-spec'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'studio-mcp-'))
  const claudePath = join(root, '.claude.json')
  const codexPath = join(root, 'config.toml')
  const run = vi.fn(async () => {
    throw new Error('unexpected process')
  })
  return {
    root,
    claudePath,
    codexPath,
    run,
    sources: new NativeMcpSources({ claudePath, codexPath, run })
  }
}

it('keeps native values main-only and binds refs to their exact source version', async () => {
  const f = fixture()
  writeFileSync(
    f.claudePath,
    JSON.stringify({
      mcpServers: {
        notes: {
          command: 'fixture-server',
          args: ['--token', 'private-value'],
          env: { KEY: 'secret' }
        }
      }
    })
  )
  const inventory = await f.sources.inventory()
  expect(inventory.servers).toHaveLength(1)
  expect(JSON.stringify(inventory)).not.toContain('private-value')
  expect(JSON.stringify(inventory)).not.toContain('secret')
  const ref = inventory.servers[0]!.ref
  expect(await f.sources.resolve([ref], 'hermes')).toEqual([
    {
      name: 'notes',
      server: {
        transport: 'stdio',
        command: 'fixture-server',
        args: ['--token', 'private-value'],
        env: { KEY: 'secret' }
      }
    }
  ])
  writeFileSync(f.claudePath, JSON.stringify({ mcpServers: { notes: { command: 'changed' } } }))
  await expect(f.sources.resolve([ref], 'hermes')).rejects.toThrow('studio_mcp_source_changed')
  await expect(f.sources.resolve([{ ...ref, sourceId: '0'.repeat(64) }], 'hermes')).rejects.toThrow(
    'studio_mcp_source_missing'
  )
  expect(f.run).not.toHaveBeenCalled()
})

it('resolves only selected sources so an unrelated native CLI cannot delay another Agent', async () => {
  const f = fixture()
  writeFileSync(
    f.claudePath,
    JSON.stringify({ mcpServers: { notes: { command: 'fixture', args: [] } } })
  )
  const ref = (await f.sources.inventory()).servers[0]!.ref
  writeFileSync(f.codexPath, 'model = "native"\n')
  await expect(f.sources.resolve([ref], 'hermes')).resolves.toHaveLength(1)
  await expect(f.sources.resolve([ref], 'antigravity')).resolves.toHaveLength(1)
  await expect(f.sources.resolve([ref], 'openclaw')).rejects.toThrow(
    'studio_mcp_target_unsupported'
  )
  expect(f.run).not.toHaveBeenCalled()
})

it('pins the original Codex configuration rather than its read-only authentication status', async () => {
  const root = mkdtempSync(join(tmpdir(), 'mcp-codex-status-'))
  const codexPath = join(root, 'config.toml')
  writeFileSync(codexPath, '[mcp_servers.notes]\ncommand = "fixture"\n')
  let auth = 'unsupported'
  const run = vi.fn<(spec: ProcessSpec) => Promise<ProcessResult>>(async () => ({
    code: 0,
    signal: null,
    timedOut: false,
    stderr: '',
    stdout: JSON.stringify([
      {
        name: 'notes',
        enabled: true,
        transport: { type: 'stdio', command: 'fixture', args: [] },
        auth_status: auth
      }
    ])
  }))
  const sources = new NativeMcpSources({ claudePath: join(root, '.claude.json'), codexPath, run })
  const ref = (await sources.inventory()).servers[0]?.ref
  if (!ref) {
    throw new Error('missing_fixture_ref')
  }
  auth = 'authenticated'
  await expect(sources.resolve([ref], 'claude')).resolves.toHaveLength(1)
})

it.skipIf(process.platform === 'win32')(
  'keeps symlink sources readable while refusing registration on the link',
  async () => {
    const f = fixture()
    const target = join(f.root, 'dotfiles.json')
    writeFileSync(
      target,
      JSON.stringify({ mcpServers: { notes: { command: 'fixture', args: [] } } })
    )
    symlinkSync(target, f.claudePath)
    const inventory = await f.sources.inventory()
    expect(inventory.sources.find((source) => source.provider === 'claude')).toMatchObject({
      status: 'available',
      canRegister: false,
      issue: 'studio_mcp_native_registration_symlink_unsupported'
    })
    const refs = inventory.servers.map((entry) => entry.ref)
    await expect(f.sources.resolve(refs, 'hermes')).resolves.toHaveLength(1)
  }
)

it('registers on the native authority with atomic source CAS and preserves unrelated keys', async () => {
  const f = fixture()
  writeFileSync(f.claudePath, JSON.stringify({ preferences: { retained: true }, mcpServers: {} }))
  const source = (await f.sources.inventory()).sources.find((value) => value.provider === 'claude')!
  const input = {
    sourceId: source.id,
    expectedRevision: source.revision,
    name: 'added',
    server: { transport: 'stdio' as const, command: 'fixture', args: [] }
  }
  await f.sources.register(input)
  expect(JSON.parse(readFileSync(f.claudePath, 'utf8'))).toMatchObject({
    preferences: { retained: true },
    mcpServers: { added: { command: 'fixture', args: [] } }
  })
  await expect(f.sources.register({ ...input, name: 'other' })).rejects.toThrow(
    'studio_mcp_source_revision_conflict'
  )
  expect(f.run).not.toHaveBeenCalled()
})

it('refuses an unsupported source option rather than dropping a native restriction', async () => {
  const f = fixture()
  writeFileSync(
    f.claudePath,
    JSON.stringify({ mcpServers: { guarded: { command: 'fixture', allowedTools: ['read'] } } })
  )
  const entry = (await f.sources.inventory()).servers[0]!
  expect(entry.available).toBe(false)
  await expect(f.sources.resolve([entry.ref], 'codex')).rejects.toThrow(
    'studio_mcp_source_options_unsupported'
  )
})
