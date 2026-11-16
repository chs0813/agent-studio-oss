import { expect, it } from 'vitest'
import {
  parseDiscussionAgenda,
  parseDiscussionReview,
  discussionPositions,
  withDiscussionSupplements
} from './studio-discussion'

const issues = [
  { id: '1', question: '实现路径', options: ['A', 'B'], recommendation: 'A' },
  { id: '2', question: '上线时间', options: ['今天', '明天'], recommendation: '明天' }
]
it('requires a bounded, unique agenda whose recommendation names an actual option', () => {
  expect(
    parseDiscussionAgenda(`\`\`\`studio-agenda\n${JSON.stringify({ issues })}\n\`\`\``)
  ).toEqual(issues)
  expect(
    parseDiscussionAgenda(
      `\`\`\`studio-agenda\n${JSON.stringify({ issues: [issues[0], issues[0]] })}\n\`\`\``
    )
  ).toBeNull()
  expect(
    parseDiscussionAgenda(
      `\`\`\`studio-agenda\n${JSON.stringify({ issues: [{ ...issues[0], recommendation: 'C' }] })}\n\`\`\``
    )
  ).toBeNull()
})
it('distinguishes ordinary objections, further discussion, pass and missing positions', () => {
  const result = discussionPositions(issues, [
    { agentId: 'a', body: '【事项1：异议】B 更合适。\n【事项2：需继续讨论】依赖方未确认。' },
    { agentId: 'b', body: '(pass)' },
    { agentId: 'c', body: '补充成本说明' }
  ])
  expect(result.filter((item) => item.position === 'continue').map((item) => item.issueId)).toEqual(
    ['2']
  )
  expect(result.find((item) => item.agentId === 'a' && item.issueId === '1')).toMatchObject({
    position: 'object',
    reason: 'B 更合适。'
  })
  expect(
    result.filter((item) => item.agentId === 'b').every((item) => item.position === 'agree')
  ).toBe(true)
  expect(
    result.filter((item) => item.agentId === 'c').every((item) => item.position === 'missing')
  ).toBe(true)
})
it('does not let a later agreement erase a request for more discussion', () => {
  expect(
    discussionPositions(issues, [
      { agentId: 'a', body: '【事项1：需继续讨论】缺依据\n【事项1：同意】' }
    ])[0].position
  ).toBe('continue')
})
it('requires host judgments for every requested issue and rejects unrelated issues', () => {
  const body =
    '```studio-discussion-review\n{"decisions":[{"issueId":"2","continue":true,"reason":"需要确认依赖"}]}\n```'
  expect(parseDiscussionReview(body, ['2'])).toEqual([
    { issueId: '2', continue: true, reason: '需要确认依赖' }
  ])
  expect(parseDiscussionReview(body, ['1'])).toBeNull()
  expect(parseDiscussionReview(body, ['1', '2'])).toBeNull()
})

it('keeps a newly proposed issue out of implied pass consent', () => {
  const all = withDiscussionSupplements(issues, [{ body: '【事项3：需继续讨论】新增依赖尚未确认' }])
  expect(all).toHaveLength(3)
  const stances = discussionPositions(all, [
    { agentId: 'a', body: '【事项3：需继续讨论】新增依赖尚未确认' },
    { agentId: 'b', body: '(pass)' }
  ])
  expect(stances.find((item) => item.agentId === 'a' && item.issueId === '3')?.position).toBe(
    'continue'
  )
  expect(stances.find((item) => item.agentId === 'b' && item.issueId === '3')?.position).toBe(
    'missing'
  )
})
