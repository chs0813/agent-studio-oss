import { describe, expect, it } from 'vitest'
import { parseSlashDraft, routeNativeChatSlashDraft } from './native-chat-slash-dispatch'

describe('parseSlashDraft', () => {
  it('splits the command name from its argument', () => {
    expect(parseSlashDraft('  /Compact  focus on tests ')).toEqual({
      name: 'compact',
      argument: 'focus on tests'
    })
  })

  it('ignores paths and prose that merely start with a slash-like character', () => {
    expect(parseSlashDraft('/Users/dev/file')).toBeNull()
    expect(parseSlashDraft('hello /clear')).toBeNull()
    expect(parseSlashDraft('/')).toBeNull()
  })
})

describe('routeNativeChatSlashDraft', () => {
  it.each(['claude', 'codex', 'hermes', 'grok', 'antigravity', 'workbuddy', 'openclaw'] as const)(
    'replaces the session for /clear on %s instead of sending it to the model',
    (agent) => {
      expect(routeNativeChatSlashDraft(agent, '/clear')).toEqual({ kind: 'renew', name: 'clear' })
    }
  )

  it('treats /new as a session replacement only where the agent documents it', () => {
    expect(routeNativeChatSlashDraft('codex', '/new')).toEqual({ kind: 'renew', name: 'new' })
    expect(routeNativeChatSlashDraft('claude', '/new')).toEqual({ kind: 'text' })
  })

  it('runs Codex TUI commands through the host rather than as prose', () => {
    expect(routeNativeChatSlashDraft('codex', '/model gpt')).toEqual({
      kind: 'host',
      name: 'model',
      argument: 'gpt'
    })
    expect(routeNativeChatSlashDraft('codex', '/compact')).toEqual({
      kind: 'host',
      name: 'compact',
      argument: ''
    })
  })

  it('lets text-driven and harness-expanded commands through as messages', () => {
    expect(routeNativeChatSlashDraft('codex', '/goal ship it')).toEqual({ kind: 'text' })
    expect(routeNativeChatSlashDraft('claude', '/compact')).toEqual({ kind: 'text' })
    expect(routeNativeChatSlashDraft('claude', '/my-skill arg')).toEqual({ kind: 'text' })
  })

  it('sends skills and unknown commands to agents without a verified catalog', () => {
    expect(routeNativeChatSlashDraft('grok', '/deploy')).toEqual({ kind: 'text' })
    expect(routeNativeChatSlashDraft('codex', '/no-such-thing')).toEqual({ kind: 'text' })
  })

  it('leaves ordinary messages alone', () => {
    expect(routeNativeChatSlashDraft('claude', 'please /clear the cache')).toEqual({ kind: 'text' })
  })
})

describe('/add-dir', () => {
  it.each(['claude', 'codex', 'hermes', 'grok', 'antigravity', 'workbuddy', 'openclaw'] as const)(
    'is run by the host on %s instead of reaching the model as prose',
    (agent) => {
      expect(routeNativeChatSlashDraft(agent, '/add-dir ~/Documents/project')).toEqual({
        kind: 'host',
        name: 'add-dir',
        argument: '~/Documents/project'
      })
    }
  )
})
