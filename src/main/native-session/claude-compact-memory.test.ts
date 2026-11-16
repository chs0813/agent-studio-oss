import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import {
  claudeCompactMemoryHookCommand,
  installClaudeCompactMemory,
  resetClaudeCompactMemoryForTests
} from './claude-compact-memory'
import { nativeCliArgs } from './native-cli-session-args'

const dirs: string[] = []
afterEach(() => {
  resetClaudeCompactMemoryForTests()
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function line(entry: unknown): string {
  return JSON.stringify(entry)
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'compact-memory-'))
  dirs.push(dir)
  const settings = installClaudeCompactMemory(dir, process.execPath)
  const transcript = join(dir, 'session.jsonl')
  writeFileSync(
    transcript,
    [
      line({ type: 'user', message: { content: '很早以前的话，压缩前已经概括过' } }),
      line({ type: 'user', isCompactSummary: true, message: { content: 'summary' } }),
      line({ type: 'user', message: { content: '把 ticket-25c87280bc997f1d 合并后告诉我' } }),
      line({ type: 'user', message: { content: '<system-reminder>ignored</system-reminder>' } }),
      line({
        type: 'assistant',
        message: {
          content: [
            {
              type: 'text',
              text: '已提交 6e7295ec54，改了 src/main/room-v2/room-v2-wake-coalesce.ts'
            }
          ]
        }
      })
    ].join('\n')
  )
  const hooks = JSON.parse(readFileSync(settings, 'utf8')).hooks
  return { dir, settings, transcript, hooks }
}

function runHook(command: string, input: unknown) {
  return spawnSync('/bin/sh', ['-c', command.replace('ELECTRON_RUN_AS_NODE=1 ', '')], {
    input: JSON.stringify(input),
    encoding: 'utf8'
  })
}

it.skipIf(process.platform === 'win32')(
  'archives the user words and identifiers before compaction and asks the summary to keep them',
  () => {
    const f = setup()
    const pre = runHook(f.hooks.PreCompact[0].hooks[0].command, {
      session_id: 's-1',
      transcript_path: f.transcript,
      trigger: 'auto'
    })
    expect(pre.status).toBe(0)
    expect(pre.stdout).toContain('逐条保留下面列出的消息原文要点')
    expect(pre.stdout).toContain('ticket-25c87280bc997f1d')
    expect(pre.stdout).toContain('6e7295ec54')
    expect(pre.stdout).not.toContain('很早以前')
    expect(pre.stdout).not.toContain('system-reminder')
    expect(pre.stdout.length).toBeLessThan(10_000)
    const notes = join(f.dir, 'claude-compact-memory', 'notes')
    expect(readdirSync(notes)).toEqual(['s-1.md'])
    expect(readFileSync(join(notes, 's-1.md'), 'utf8')).toContain(
      'src/main/room-v2/room-v2-wake-coalesce.ts'
    )
    expect(f.hooks.SessionStart[0].matcher).toBe('compact')
    const post = runHook(f.hooks.SessionStart[0].hooks[0].command, { session_id: 's-1' })
    expect(post.stdout).toContain(join(notes, 's-1.md'))
  }
)

it('passes the settings to Studio Claude turns but never to Room brief turns', () => {
  const f = setup()
  expect(nativeCliArgs('claude', 'session', 'hi')).toEqual(
    expect.arrayContaining(['--settings', f.settings])
  )
  const brief = nativeCliArgs('claude', 'session', 'hi', false, 'haiku', null, 'text', true)
  expect(brief).not.toContain(f.settings)
})

it('uses the PowerShell launcher on Windows without Git Bash, and the POSIX form with it', () => {
  const posix = claudeCompactMemoryHookCommand(
    'C:/S/Studio.exe',
    'C:/S/hook.cjs',
    'pre',
    'C:/S/notes',
    'win32',
    () => true
  )
  expect(posix.startsWith('ELECTRON_RUN_AS_NODE=1 ')).toBe(true)
  const powershell = claudeCompactMemoryHookCommand(
    'C:/S/Studio.exe',
    'C:/S/hook.cjs',
    'pre',
    'C:/S/notes',
    'win32',
    () => false
  )
  expect(powershell).toContain('powershell.exe')
  expect(powershell).toContain('-EncodedCommand')
  expect(powershell).not.toContain('ELECTRON_RUN_AS_NODE=1 ')
})
