import { describe, expect, it } from 'vitest'
import { nativeCliArgs } from './native-cli-session-args'

describe('Room brief native launch boundary', () => {
  it('disables work tools, MCP, skills and inherited settings while retaining native OAuth', () => {
    const args = nativeCliArgs(
      'claude',
      'brief-session',
      'public fixture',
      true,
      'haiku',
      null,
      'stream-json',
      true
    )
    expect(args[args.indexOf('--tools') + 1]).toBe('')
    expect(args[args.indexOf('--mcp-config') + 1]).toBe('{"mcpServers":{}}')
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('')
    expect(args).toContain('--strict-mcp-config')
    expect(args).toContain('--disable-slash-commands')
    expect(args).not.toContain('--bare')
    expect(args).not.toContain('--fallback-model')
  })

  it('refuses another model before spawning', () => {
    expect(() =>
      nativeCliArgs('claude', 'brief-session', 'fixture', true, 'opus', null, 'text', true)
    ).toThrow('room_brief_model_unverified')
  })

  it('preserves normal native chat arguments', () => {
    const args = nativeCliArgs('claude', 'normal-session', 'fixture', true, 'opus')
    expect(args).not.toContain('--tools')
    expect(args).not.toContain('--strict-mcp-config')
    expect(args[args.indexOf('--setting-sources') + 1]).toBe('user,project,local')
  })
})
