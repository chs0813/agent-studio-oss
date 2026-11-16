import { describe, expect, it } from 'vitest'
import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import type { RoomV2Member } from '../../../../shared/room-v2-types'
import {
  filterRoomMentionOptions,
  roomMentionOptions,
  roomMentionPresent,
  roomMentionQuery,
  updateRoomMention
} from './room-mention-input'

const agent = (id: string, displayName: string): ManagedAgentInstance => ({
  id,
  displayName,
  system: 'codex',
  workspaceId: 'fixture',
  workspacePath: null,
  createdAt: '2026-10-03T00:00:00Z',
  lastOpenedAt: null,
  tabId: null
})
const member = (agentId: string, status: 'active' | 'left' = 'active'): RoomV2Member => ({
  schemaVersion: 2,
  roomId: 'room-fixture',
  agentId,
  status,
  role: 'member',
  joinedAt: '2026-10-03T00:00:00Z'
})
const selected = { agentId: 'agent-1', start: 0, text: '@知夏' }

describe('Room explicit member mention binding', () => {
  it('offers only named active registered members, deduplicating membership', () => {
    const agents = new Map([
      ['a', agent('a', '知夏')],
      ['b', agent('b', '林舟')],
      ['c', agent('c', ' ')]
    ])
    expect(
      roomMentionOptions(
        [member('a'), member('a'), member('b', 'left'), member('c'), member('missing')],
        agents
      )
    ).toEqual([{ agentId: 'a', name: '知夏', system: 'codex' }])
  })

  it('excludes legacy normalized-name collisions rather than guessing an identity', () => {
    const agents = new Map([
      ['a', agent('a', 'Ｃodex')],
      ['b', agent('b', ' codex ')]
    ])
    expect(roomMentionOptions([member('a')], agents)).toEqual([])
  })

  it('excludes names that can inject mention or markdown boundaries', () => {
    for (const name of ['@someone', 'line\nbreak', '`code`', '<quoted>', 'escape\\name']) {
      expect(roomMentionOptions([member('a')], new Map([['a', agent('a', name)]]))).toEqual([])
    }
  })

  it('supports Chinese and normalized filtering without replacing stable IDs', () => {
    expect(roomMentionQuery('请 @知', 4)).toEqual({ atIndex: 2, query: '知' })
    expect(
      filterRoomMentionOptions([{ agentId: 'a', name: 'Ａlice', system: 'grok' }], 'alice')[0]
        ?.agentId
    ).toBe('a')
  })

  it.each([
    '> @知夏',
    '    @知夏',
    '\t@知夏',
    '`@知夏',
    '```\n@知夏',
    '~~~js\n@知夏',
    'email@知夏',
    '\\@知夏'
  ])('does not suggest or bind literal content: %s', (value) => {
    expect(roomMentionQuery(value, value.length)).toBeNull()
  })

  it('allows prose after properly closed code fences and inline code', () => {
    const value = '```js\n@quoted\n```\ntext `code` @知'
    expect(roomMentionQuery(value, value.length)?.query).toBe('知')
  })

  it('keeps the selected ID when editing outside its token', () => {
    expect(updateRoomMention('@知夏 ask', '@知夏 ask more', selected)).toEqual(selected)
    expect(updateRoomMention('@知夏 ask', 'hello @知夏 ask', selected)).toEqual({
      ...selected,
      start: 6
    })
    expect(updateRoomMention('hello @知夏 ask', '@知夏 ask', { ...selected, start: 6 })).toEqual(
      selected
    )
  })

  it('invalidates removal, token edits, concatenation and conversion to literal code or quote', () => {
    for (const value of ['ask', '@林舟 ask', '@知夏Other ask', '`@知夏 ask', '> @知夏 ask']) {
      expect(updateRoomMention('@知夏 ask', value, selected)).toBeNull()
    }
  })

  it('never infers a binding from copied or restored plain text', () => {
    expect(updateRoomMention('', '@知夏 ask', null)).toBeNull()
    expect(roomMentionPresent('@知夏 ask', selected)).toBe(true)
    expect(roomMentionPresent('> @知夏 ask', { ...selected, start: 2 })).toBe(false)
  })
})
