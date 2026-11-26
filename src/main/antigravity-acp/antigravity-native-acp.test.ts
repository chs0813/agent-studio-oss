import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  antigravityNativeAcp,
  moveServerConversationsToNativeCli,
  supportsNativeAcp
} from './antigravity-native-acp'

describe('antigravity native ACP', () => {
  it('needs an agy new enough to speak ACP', () => {
    expect(supportsNativeAcp('1.5.10')).toBe(true)
    expect(supportsNativeAcp('agy 2.0.0')).toBe(true)
    expect(supportsNativeAcp('1.4.99')).toBe(false)
    expect(supportsNativeAcp('unknown')).toBe(false)
  })

  it("runs `agy acp` against the CLI's own store, or nothing when agy is missing", () => {
    const env = { HOME: '/home/a' }
    expect(
      antigravityNativeAcp(
        env,
        () => '/bin/agy',
        () => true
      )
    ).toEqual({ program: '/bin/agy', args: ['acp'], home: '/home/a/.gemini/antigravity-cli' })
    expect(
      antigravityNativeAcp(
        env,
        () => null,
        () => true
      )
    ).toBeNull()
    expect(
      antigravityNativeAcp(
        env,
        () => '/bin/agy',
        () => false
      )
    ).toBeNull()
  })

  it('copies server conversations the CLI lacks and leaves both existing ones alone', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agy-move-'))
    const server = join(root, 'server')
    const cli = join(root, 'cli')
    mkdirSync(join(server, 'conversations'), { recursive: true })
    mkdirSync(join(cli, 'conversations'), { recursive: true })
    writeFileSync(join(server, 'conversations', 'a.db'), 'server-a')
    writeFileSync(join(server, 'conversations', 'a.meta'), '{"cwd":"/p"}')
    writeFileSync(join(server, 'conversations', 'b.db'), 'server-b')
    writeFileSync(join(cli, 'conversations', 'b.db'), 'cli-b')
    expect(await moveServerConversationsToNativeCli(server, cli)).toBe(1)
    expect(readFileSync(join(cli, 'conversations', 'a.db'), 'utf8')).toBe('server-a')
    expect(readFileSync(join(cli, 'conversations', 'a.meta'), 'utf8')).toBe('{"cwd":"/p"}')
    expect(readFileSync(join(cli, 'conversations', 'b.db'), 'utf8')).toBe('cli-b')
    expect(existsSync(join(server, 'conversations', 'a.db'))).toBe(true)
    expect(await moveServerConversationsToNativeCli(server, cli)).toBe(0)
  })
})
