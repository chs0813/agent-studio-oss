import { describe, expect, it } from 'vitest'
import {
  STUDIO_CLAUDE_AUTO_COMPACT_WINDOW,
  withStudioClaudeCompactWindow
} from './claude-auto-compact-window'

const noSettings = () => {
  throw new Error('ENOENT')
}

describe('Studio Claude compact window', () => {
  it('bounds a Studio Claude session when the user chose nothing', () => {
    expect(
      withStudioClaudeCompactWindow({ CLAUDE_CONFIG_DIR: '/cfg' }, noSettings)
        .CLAUDE_CODE_AUTO_COMPACT_WINDOW
    ).toBe(String(STUDIO_CLAUDE_AUTO_COMPACT_WINDOW))
  })

  it('keeps the user environment value', () => {
    const env = { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '600000' }
    expect(withStudioClaudeCompactWindow(env, noSettings)).toBe(env)
  })

  it('keeps the autoCompactWindow chosen in the user settings', () => {
    const read = (path: string) => {
      expect(path.replaceAll('\\', '/')).toBe('/cfg/settings.json')
      return JSON.stringify({ autoCompactWindow: 400000 })
    }
    expect(
      withStudioClaudeCompactWindow({ CLAUDE_CONFIG_DIR: '/cfg' }, read)
        .CLAUDE_CODE_AUTO_COMPACT_WINDOW
    ).toBeUndefined()
  })

  it('ignores unreadable settings', () => {
    expect(
      withStudioClaudeCompactWindow({ CLAUDE_CONFIG_DIR: '/cfg' }, () => '{not json')
        .CLAUDE_CODE_AUTO_COMPACT_WINDOW
    ).toBe(String(STUDIO_CLAUDE_AUTO_COMPACT_WINDOW))
  })
})
