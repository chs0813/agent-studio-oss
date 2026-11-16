import { describe, expect, it } from 'vitest'
import { decisionMemoProse, decisionMemoRequest, parseDecisionMemo } from './studio-decision-memo'

describe('decision memo', () => {
  const block = (value: unknown) =>
    `理由……\n\`\`\`studio-decision\n${JSON.stringify(value)}\n\`\`\``

  it('reads the memo block and fills omitted lists', () => {
    const body = block({ conclusion: '可做' })
    expect(parseDecisionMemo(body)).toEqual({
      conclusion: '可做',
      disagreements: [],
      items: [],
      departments: [],
      approval: { needsOperator: true, reason: '未说明' }
    })
    expect(decisionMemoProse(body)).toBe('理由……')
  })

  it('ignores replies without a valid block', () => {
    expect(parseDecisionMemo('只是一段话')).toBeNull()
    expect(parseDecisionMemo('```studio-decision\n{not json}\n```')).toBeNull()
    expect(parseDecisionMemo(block({ items: [] }))).toBeNull()
  })

  it('points the moderator at existing departments first', () => {
    expect(decisionMemoRequest(['开发部', '运维部'])).toContain('现有部门：开发部、运维部')
    expect(decisionMemoRequest([])).toContain('现在还没有任何部门')
  })
})
