import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { listAntigravityRuntimeSessions } from './session-runtime-antigravity'
import {
  adoptAntigravityCliConversation,
  isAntigravityCliOnlySession,
  listAntigravityCliSessions,
  readAntigravityCliHistory
} from './antigravity-cli-sessions'

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'agy-cli-'))
  const cliHome = join(root, 'antigravity')
  const acpHome = join(root, 'antigravity-acp')
  mkdirSync(join(acpHome, 'conversations'), { recursive: true })
  const addCli = (id: string, steps: object[]): void => {
    const dir = join(cliHome, 'brain', id, '.system_generated', 'logs')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'transcript.jsonl'), steps.map((s) => JSON.stringify(s)).join('\n'))
  }
  return { cliHome, acpHome, addCli }
}

const STEPS = [
  {
    type: 'USER_INPUT',
    created_at: '2026-10-25T02:55:22Z',
    content:
      '<USER_REQUEST>\n查一下端口\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>'
  },
  { type: 'PLANNER_RESPONSE', created_at: '2026-10-25T02:55:30Z', content: '好的，先看日志。' },
  { type: 'GENERIC', content: 'tool noise' }
]

describe('Antigravity CLI conversations', () => {
  it('reads a native conversation as read-only user/assistant history', async () => {
    const { cliHome, acpHome, addCli } = fixture()
    addCli('cli-1', STEPS)
    const messages = await readAntigravityCliHistory('cli-1', { cliHome, acpHome })
    expect(messages?.map((m) => [m.role, m.blocks[0]])).toEqual([
      ['user', { type: 'text', text: '查一下端口' }],
      ['assistant', { type: 'text', text: '好的，先看日志。' }]
    ])
  })

  it('leaves a conversation the ACP server owns to the server, and refuses unsafe ids', async () => {
    const { cliHome, acpHome, addCli } = fixture()
    addCli('shared-1', STEPS)
    writeFileSync(join(acpHome, 'conversations', 'shared-1.db'), '')
    expect(await readAntigravityCliHistory('shared-1', { cliHome, acpHome })).toBeNull()
    expect(await readAntigravityCliHistory('../escape', { cliHome, acpHome })).toBeNull()
    expect(await readAntigravityCliHistory('missing', { cliHome, acpHome })).toBeNull()
  })

  it('marks only native-store conversations as unable to take a turn', async () => {
    const { cliHome, acpHome, addCli } = fixture()
    addCli('cli-1', STEPS)
    addCli('shared-1', STEPS)
    writeFileSync(join(acpHome, 'conversations', 'shared-1.db'), '')
    expect(await isAntigravityCliOnlySession('cli-1', { cliHome, acpHome })).toBe(true)
    expect(await isAntigravityCliOnlySession('shared-1', { cliHome, acpHome })).toBe(false)
    expect(await isAntigravityCliOnlySession('brand-new', { cliHome, acpHome })).toBe(false)
  })

  it('lists native conversations once, titled from the first request', async () => {
    const { cliHome, acpHome, addCli } = fixture()
    addCli('cli-1', STEPS)
    addCli('shared-1', STEPS)
    writeFileSync(join(acpHome, 'conversations', 'shared-1.db'), '')
    const rows = await listAntigravityCliSessions({}, { cliHome, acpHome })
    expect(rows.map((r) => [r.session_id, r.title, r.transport, r.status])).toEqual([
      ['cli-1', '查一下端口', 'cli', 'history_only']
    ])
  })

  it('merges native conversations into the runtime list next to the server ones', async () => {
    const { cliHome, acpHome, addCli } = fixture()
    addCli('cli-1', STEPS)
    writeFileSync(join(acpHome, 'conversations', 'acp-1.meta'), JSON.stringify({ cwd: '/w' }))
    writeFileSync(join(acpHome, 'conversations', 'acp-1.db'), '')
    const sessions = await listAntigravityRuntimeSessions({}, acpHome, cliHome)
    expect(sessions.map((s) => s.session_id).sort()).toEqual(['acp-1', 'cli-1'])
  })

  it('adopts a native conversation by copying its database into the ACP store', async () => {
    const { cliHome, acpHome, addCli } = fixture()
    addCli('cli-1', STEPS)
    mkdirSync(join(cliHome, 'conversations'), { recursive: true })
    writeFileSync(join(cliHome, 'conversations', 'cli-1.db'), 'native-bytes')
    expect(await adoptAntigravityCliConversation('cli-1', { cliHome, acpHome })).toBe(true)
    expect(readFileSync(join(acpHome, 'conversations', 'cli-1.db'), 'utf8')).toBe('native-bytes')
    expect(readFileSync(join(cliHome, 'conversations', 'cli-1.db'), 'utf8')).toBe('native-bytes')
    expect(existsSync(join(acpHome, 'conversations', 'cli-1.db.studio-adopt'))).toBe(false)
    expect(await isAntigravityCliOnlySession('cli-1', { cliHome, acpHome })).toBe(false)
  })

  it('keeps an ACP-owned copy untouched and refuses what it cannot copy', async () => {
    const { cliHome, acpHome, addCli } = fixture()
    addCli('shared-1', STEPS)
    writeFileSync(join(acpHome, 'conversations', 'shared-1.db'), 'acp-bytes')
    expect(await adoptAntigravityCliConversation('shared-1', { cliHome, acpHome })).toBe(true)
    expect(readFileSync(join(acpHome, 'conversations', 'shared-1.db'), 'utf8')).toBe('acp-bytes')
    addCli('no-db', STEPS)
    expect(await adoptAntigravityCliConversation('no-db', { cliHome, acpHome })).toBe(false)
    expect(await adoptAntigravityCliConversation('../escape', { cliHome, acpHome })).toBe(false)
  })
})
