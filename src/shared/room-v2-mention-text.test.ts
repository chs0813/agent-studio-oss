import { describe, expect, it } from 'vitest'
import { resolveRoomMentions } from './room-v2-mention-text'

const members = [
  { agentId: 'claude', name: '測試·Claude' },
  { agentId: 'ann', name: 'Ann' },
  { agentId: 'anna', name: 'Anna' }
]

describe('resolveRoomMentions', () => {
  it('finds members named with @, in order, once each', () => {
    expect(resolveRoomMentions('@Anna 看一下，再问 @測試·Claude 和 @Anna', members)).toEqual([
      'anna',
      'claude'
    ])
  })

  it('ends a name at Chinese text or punctuation but not inside a Latin word', () => {
    expect(resolveRoomMentions('@測試·Claude请回答', members)).toEqual(['claude'])
    expect(resolveRoomMentions('@Ann，你好', members)).toEqual(['ann'])
    expect(resolveRoomMentions('@Annette hi', members)).toEqual([])
  })

  it('ignores @ inside words and code', () => {
    expect(resolveRoomMentions('mail me@Ann or `@Ann` or ```\n@Ann\n```', members)).toEqual([])
  })

  it('addresses nobody by an ambiguous name', () => {
    expect(resolveRoomMentions('@Ann', [...members, { agentId: 'ann-2', name: 'ann' }])).toEqual([])
  })

  it('addresses a member by one part of a title · system name when that part is unique', () => {
    const team = [
      { agentId: 'lead', name: '开发经理 · Claude' },
      { agentId: 'dev', name: '工程执行 · Codex' },
      { agentId: 'review', name: '代码审查 · Codex' }
    ]
    expect(resolveRoomMentions('@工程执行 请实现第一步', team)).toEqual(['dev'])
    expect(resolveRoomMentions('@工程执行 · Codex 请实现', team)).toEqual(['dev'])
    expect(resolveRoomMentions('@Claude 看一下', team)).toEqual(['lead'])
    expect(resolveRoomMentions('@Codex 看一下', team)).toEqual([])
  })
})
