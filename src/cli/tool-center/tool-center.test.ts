import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findToolEntries, loadToolCenterCatalog } from './tool-center-catalog'
import type { ToolEntry } from './tool-center-catalog-types'
import { refreshToolCache } from './tool-center-runtime'
import { handleToolCenterMessage } from './tool-center-server'
import { runToolCenterTool } from './tool-center-tools'

const FAKE_SERVER = `
const rl = require('node:readline').createInterface({ input: process.stdin })
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n')
rl.on('line', (line) => {
  const m = JSON.parse(line)
  if (m.id === undefined) return
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: {} } })
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools: [
    { name: 'echo', description: 'Echo text back for web search tests', inputSchema: { type: 'object' } },
    { name: 'spend', description: 'Spends money' } ] } })
  else if (m.method === 'tools/call') send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'echo:' + m.params.arguments.text + ':' + (process.env.FAKE_KEY || '') }] } })
})
`

function makeCenter(): string {
  const root = mkdtempSync(join(tmpdir(), 'tool-center-'))
  const skill = join(root, 'skills', 'pdf-tools')
  mkdirSync(join(skill, 'scripts'), { recursive: true })
  writeFileSync(
    join(skill, 'SKILL.md'),
    '---\nname: pdf-tools\ndescription: Read and merge PDF files，处理文档\n---\nBody'
  )
  writeFileSync(join(skill, 'scripts', 'merge.py'), 'print(1)')
  writeFileSync(join(root, 'outside.txt'), 'secret')
  const script = join(root, 'fake-server.cjs')
  writeFileSync(script, FAKE_SERVER)
  writeFileSync(
    join(root, 'servers.json'),
    JSON.stringify({
      mcpServers: {
        fake: {
          command: process.execPath,
          args: [script],
          env: { FAKE_KEY: '${TOOL_CENTER_TEST_KEY}' }
        }
      }
    })
  )
  writeFileSync(
    join(root, 'policy.json'),
    JSON.stringify({ callableServers: ['fake'], blockedTools: ['fake.spend'] })
  )
  return root
}

describe('studio tool center', () => {
  it('finds skills by English and Chinese words', () => {
    const catalog = loadToolCenterCatalog(makeCenter())
    expect(findToolEntries(catalog.entries, 'pdf', 5).map((entry) => entry.id)).toEqual([
      'skill:pdf-tools'
    ])
    expect(findToolEntries(catalog.entries, '文档', 5)[0]?.id).toBe('skill:pdf-tools')
    expect(findToolEntries(catalog.entries, '合并PDF表格', 5)[0]?.id).toBe('skill:pdf-tools')
  })

  it('points the built-in browser and computer use at Studio skills ahead of generic browser tools', () => {
    const skill = (name: string, description: string): ToolEntry => ({
      id: `skill:${name}`,
      kind: 'skill',
      name,
      description,
      callable: false
    })
    const entries: ToolEntry[] = [
      {
        id: 'mcp:playwright.browser_click',
        kind: 'mcp',
        name: 'browser_click',
        description: 'Perform click on a web page',
        server: 'playwright',
        callable: true
      },
      skill('browser-use', 'Direct browser control via CDP'),
      skill('orca-cli', "Operate Orca worktrees and Orca's embedded browser"),
      skill('computer-use', 'Operate local desktop app windows')
    ]
    expect(findToolEntries(entries, '内置浏览器', 3)[0]?.id).toBe('skill:orca-cli')
    expect(findToolEntries(entries, 'Built-in browser', 3)[0]?.id).toBe('skill:orca-cli')
    expect(findToolEntries(entries, '电脑操控', 3)[0]?.id).toBe('skill:computer-use')
  })

  it('provides bundled orca-cli browser guide and references even when missing or stubbed on disk', async () => {
    const emptyCenter = loadToolCenterCatalog(makeCenter())
    expect(findToolEntries(emptyCenter.entries, '内置浏览器', 3)[0]?.id).toBe('skill:orca-cli')
    const bundledDescribe = await runToolCenterTool(emptyCenter, 'codex', 'describe_tool', {
      id: 'skill:orca-cli'
    })
    expect(bundledDescribe.content[0]?.text).toContain('## Built-In Browser')
    expect(bundledDescribe.content[0]?.text).toContain('references/browser.md')
    const browserRef = await runToolCenterTool(emptyCenter, 'openclaw', 'read_skill_file', {
      id: 'skill:orca-cli',
      path: 'references/browser.md'
    })
    expect(browserRef.content[0]?.text).toContain('ORCA tab create')
    expect(browserRef.content[0]?.text).toContain('ORCA snapshot --json')
    const traversal = await runToolCenterTool(emptyCenter, 'openclaw', 'read_skill_file', {
      id: 'skill:orca-cli',
      path: '../../outside.txt'
    })
    expect(traversal.isError).toBe(true)

    const stubRoot = makeCenter()
    mkdirSync(join(stubRoot, 'skills', 'orca-cli'), { recursive: true })
    writeFileSync(
      join(stubRoot, 'skills', 'orca-cli', 'SKILL.md'),
      '---\nname: orca-cli\ndescription: Stub\n---\n\nRun `ORCA skills get orca-cli`.'
    )
    const stubDescribe = await runToolCenterTool(
      loadToolCenterCatalog(stubRoot),
      'codex',
      'describe_tool',
      { id: 'skill:orca-cli' }
    )
    expect(stubDescribe.content[0]?.text).toContain('ORCA skills get orca-cli')
    expect(stubDescribe.content[0]?.text).toContain('## Built-In Browser')
    expect(stubDescribe.content[0]?.text).toContain('references/browser.md')
  })

  it('lists downstream tools, honours the block list and calls with expanded env', async () => {
    process.env.TOOL_CENTER_TEST_KEY = 'k1'
    const root = makeCenter()
    await refreshToolCache(loadToolCenterCatalog(root))
    const catalog = loadToolCenterCatalog(root)
    const echo = catalog.entries.find((entry) => entry.id === 'mcp:fake.echo')
    const spend = catalog.entries.find((entry) => entry.id === 'mcp:fake.spend')
    expect(echo?.callable).toBe(true)
    expect(spend?.callable).toBe(false)
    const result = await runToolCenterTool(catalog, 'test', 'call_tool', {
      id: 'mcp:fake.echo',
      arguments: { text: 'hi' }
    })
    expect(result.content[0]?.text).toBe('echo:hi:k1')
    const blocked = await runToolCenterTool(catalog, 'test', 'call_tool', { id: 'mcp:fake.spend' })
    expect(blocked.isError).toBe(true)
  }, 20_000)

  it('reads skill files but refuses paths outside the skill', async () => {
    const catalog = loadToolCenterCatalog(makeCenter())
    const described = await runToolCenterTool(catalog, 't', 'describe_tool', {
      id: 'skill:pdf-tools'
    })
    expect(described.content[0]?.text).toContain('scripts/merge.py')
    const file = await runToolCenterTool(catalog, 't', 'read_skill_file', {
      id: 'skill:pdf-tools',
      path: 'scripts/merge.py'
    })
    expect(file.content[0]?.text).toBe('print(1)')
    const escape = await runToolCenterTool(catalog, 't', 'read_skill_file', {
      id: 'skill:pdf-tools',
      path: '../../outside.txt'
    })
    expect(escape.isError).toBe(true)
  })

  it('answers initialize with the short hint and lists four tools', async () => {
    const state = { catalog: loadToolCenterCatalog(makeCenter()), caller: 'c', version: '1' }
    const init = await handleToolCenterMessage(state, {
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' }
    })
    expect(JSON.stringify(init)).toContain('find_tools')
    expect(JSON.stringify(init)).toContain('2025-03-26')
    const list = await handleToolCenterMessage(state, { id: 2, method: 'tools/list' })
    expect(JSON.stringify(list).match(/"name":/g)?.length).toBe(4)
    expect(await handleToolCenterMessage(state, { method: 'notifications/initialized' })).toBeNull()
  })
})
