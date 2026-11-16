import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { isClaudeWorkspaceAutoAllowed as allowed } from './claude-workspace-permission-policy'

let root = ''
let outside = ''

beforeAll(() => {
  const base = mkdtempSync(join(tmpdir(), 'claude-policy-'))
  root = join(base, 'Agent Workspace')
  outside = join(base, 'outside')
  mkdirSync(join(root, 'docs'), { recursive: true })
  mkdirSync(outside)
  writeFileSync(join(root, 'docs', 'a.md'), 'a')
  symlinkSync(outside, join(root, 'escape'))
})

describe('Claude workspace auto-approval tiers', () => {
  it('runs reads and edits inside the workspace without a prompt', () => {
    expect(allowed(root, 'Read', { file_path: join(root, 'docs/a.md') })).toBe(true)
    expect(allowed(root, 'Grep', { pattern: 'x' })).toBe(true)
    expect(allowed(root, 'Write', { file_path: join(root, 'new/report.md') })).toBe(true)
    expect(allowed(root, 'Edit', { file_path: 'docs/a.md' })).toBe(true)
  })

  it('asks for paths outside the workspace, including through a symlink', () => {
    expect(allowed(root, 'Read', { file_path: join(outside, 'secret') })).toBe(false)
    expect(allowed(root, 'Write', { file_path: join(root, 'escape/x.md') })).toBe(false)
    expect(allowed(root, 'Edit', { file_path: '../outside/x.md' })).toBe(false)
    expect(allowed(root, 'Write', {})).toBe(false)
  })

  it('runs a single read-only command, as rewritten by RTK or with escaped spaces', () => {
    expect(allowed(root, 'Bash', { command: 'ls -la' })).toBe(true)
    expect(allowed(root, 'Bash', { command: `rtk ls -la ${root.replaceAll(' ', '\\ ')}` })).toBe(
      true
    )
    expect(allowed(root, 'Bash', { command: `wc -l "${root}/docs/a.md"` })).toBe(true)
    expect(allowed(root, 'Bash', { command: 'find . -maxdepth 1 -type f' })).toBe(true)
  })

  it('asks for chained, substituted, writing or out-of-workspace commands', () => {
    for (const command of [
      'ls && rm -rf docs',
      'cat docs/a.md > copy.md',
      'find . -delete',
      'find . -exec rm {} +',
      'rg --pre ./run.sh x',
      'rm docs/a.md',
      'curl https://example.com',
      `cat ${outside}/secret`,
      'cat ~/.ssh/id_rsa',
      'ls ../',
      'ls escape/'
    ]) {
      expect(allowed(root, 'Bash', { command }), command).toBe(false)
    }
    expect(allowed(root, 'Bash', { command: 'ls', run_in_background: true })).toBe(false)
  })

  it('runs chained and substituted read-only commands Claude composes', () => {
    const quoted = `"${root}"`
    for (const command of [
      `cd ${quoted} && printf 'files=%s\\ndirs=%s\\n' "$(find . -maxdepth 1 -type f | wc -l)" "$(find . -mindepth 1 -maxdepth 1 -type d | wc -l)"`,
      'printf "%s" "$(find . -type f)"',
      'ls -la docs | wc -l',
      'cd docs; cat a.md 2>/dev/null || echo missing',
      'find . -name "*.md" | head -5'
    ]) {
      expect(allowed(root, 'Bash', { command }), command).toBe(true)
    }
  })

  it('asks when any part of a chain could write, run code or read outside', () => {
    for (const command of [
      'cat $(echo /etc/passwd)',
      'printf "$(rm -rf docs)"',
      'cd /etc && cat passwd',
      'cd docs && cat ../../outside/x',
      'find . | xargs rm',
      'ls > listing.txt',
      'ls & rm docs/a.md',
      'echo "$HOME"',
      'cd "$(pwd)" && ls',
      'ls &&'
    ]) {
      expect(allowed(root, 'Bash', { command }), command).toBe(false)
    }
  })

  it('never auto-approves other tools or an unknown workspace', () => {
    expect(allowed(root, 'WebFetch', { url: 'https://example.com' })).toBe(false)
    expect(allowed(root, 'mcp__x__send', {})).toBe(false)
    expect(allowed(null, 'Read', { file_path: '/tmp/a' })).toBe(false)
  })
})
