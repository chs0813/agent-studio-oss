import { expect, it, vi } from 'vitest'
import { agenda, setupDiscussionStages as setup } from './room-v2-discussion-stage.fixture'

it('runs an independent first round, sends original suggestions with the agenda, and reports ordinary dissent after round 2', async () => {
  const f = await setup()
  f.reply('a', '我的原始建议 A')
  expect(JSON.stringify(f.turns().at(-1))).not.toContain('我的原始建议 A')
  f.reply('b', '我的原始建议 B')
  await f.waitStage('discussion_agenda')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(4))
  expect(JSON.stringify(f.turns().at(-1))).toContain('我的原始建议 B')
  f.reply('a', agenda)
  await vi.waitFor(() => expect(f.turns()).toHaveLength(6))
  expect(
    f
      .turns()
      .slice(-2)
      .every((turn) => JSON.stringify(turn).includes('我的原始建议 A'))
  ).toBe(true)
  f.reply('a', '【事项1：异议】B 更合适\n【事项2：同意】')
  f.reply('b', '(pass)')
  const summary = await f.waitStage('discussion_summary')
  expect(summary.body).toContain('a · 事项1：异议；B 更合适')
  expect(f.events().filter((event) => event.sourceRef?.kind === 'discussion_round')).toHaveLength(1)
  expect(f.events().some((event) => event.sourceRef?.kind === 'discussion_review')).toBe(false)
})

it('has the host validate requests and limits round 3 to accepted issues', async () => {
  const f = await setup()
  f.reply('a', 'A')
  f.reply('b', 'B')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(4))
  f.reply('a', agenda)
  await vi.waitFor(() => expect(f.turns()).toHaveLength(6))
  f.reply('a', '【事项1：异议】路径可以再优化\n【事项2：需继续讨论】依赖方未确认')
  f.reply('b', '【事项1：同意】')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(7))
  f.reply(
    'a',
    '```studio-discussion-review\n{"decisions":[{"issueId":"2","continue":true,"reason":"需要确认依赖"}]}\n```'
  )
  await vi.waitFor(() => expect(f.turns()).toHaveLength(9))
  const third = f.events().findLast((event) => event.sourceRef?.kind === 'discussion_round')!
  expect(third.body).toContain('事项2：时间')
  expect(third.body).not.toContain('事项1')
  expect(JSON.stringify(f.turns().at(-1))).not.toContain('路径可以再优化')
  f.reply('a', '依赖确认，明天上线')
  f.reply('b', '(pass)')
  const summary = await f.waitStage('discussion_summary')
  expect(summary.body).toContain('未表态')
})

it('holds invalid host output for human handling without repeated model turns', async () => {
  const f = await setup()
  f.reply('a', 'A')
  f.reply('b', 'B')
  await vi.waitFor(() => expect(f.turns()).toHaveLength(4))
  f.reply('a', '没有机器可读事项清单')
  await vi.waitFor(() =>
    expect(
      f.runtime.repository
        .listAttentionItems('room-a')
        .some((item) => item.category === 'human_required')
    ).toBe(true)
  )
  expect(f.turns()).toHaveLength(4)
  expect(f.events().some((event) => event.sourceRef?.kind === 'discussion_round')).toBe(false)
})
