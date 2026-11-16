import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { ClaudeNativeControls } from './claude-native-controls'
import { ClaudePermissionModeStore } from './claude-permission-mode-store'

const directories: string[] = []
afterEach(() => {
  directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }))
})

function file(): string {
  const directory = mkdtempSync(join(tmpdir(), 'claude-modes-'))
  directories.push(directory)
  return join(directory, 'claude-permission-modes.json')
}

it('launches the next turn with the mode chosen before an app restart', () => {
  const path = file()
  const binding = { agent: 'claude', sessionId: 'session-a' } as const
  const before = new ClaudeNativeControls(() => undefined)
  before.persistModesTo(() => path)
  before.set(binding, 'permissionMode', 'plan')

  const after = new ClaudeNativeControls(() => undefined)
  after.persistModesTo(() => path)
  expect(after.args(binding, [])).toContain('plan')
  // Nothing chosen: Studio skips approvals by default.
  expect(after.args({ ...binding, sessionId: 'other' }, [])).toContain('bypassPermissions')
})

it("applies one Agent's mode and model to all of its sessions", () => {
  const path = file()
  const controls = new ClaudeNativeControls(() => undefined)
  controls.persistModesTo(() => path)
  const privateChat = { agent: 'claude', sessionId: 'private', managedAgentId: 'agent-a' } as const
  const room = { ...privateChat, sessionId: 'room' }
  controls.set(privateChat, 'permissionMode', 'acceptEdits')
  expect(controls.args(room, [])).toContain('acceptEdits')
  expect(controls.args({ agent: 'claude', sessionId: 'room' }, [])).toContain('bypassPermissions')

  const restarted = new ClaudeNativeControls(() => undefined)
  restarted.persistModesTo(() => path)
  expect(restarted.args({ ...room, sessionId: 'ticket' }, [])).toContain('acceptEdits')
})

it('treats an unreadable file as no remembered choices', () => {
  const path = file()
  writeFileSync(path, '{not json')
  expect(new ClaudePermissionModeStore(() => path).get('session-a')).toBeUndefined()
})
