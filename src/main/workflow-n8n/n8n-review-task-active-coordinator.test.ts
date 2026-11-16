import { expect, it } from 'vitest'
import { reviewTaskFixture } from './n8n-review-task.fixture'

it('defers coordinator notification during its current Room turn and delivers once when idle', async () => {
  let active = true
  const f = reviewTaskFixture({ hasActiveDelivery: () => active })
  const task = await f.tasks.create(f.taskRequest)
  expect(task).toMatchObject({ intentStatus: 'pending', error: null })
  expect(f.deliver).not.toHaveBeenCalled()
  expect(f.tasks.hasPendingFeedback()).toBe(true)
  await f.tasks.reconcileFeedback()
  expect(f.deliver).not.toHaveBeenCalled()
  active = false
  await f.tasks.reconcileFeedback()
  expect(f.deliver).toHaveBeenCalledOnce()
  expect(f.tasks.hasPendingFeedback()).toBe(false)
  await f.tasks.reconcileFeedback()
  expect(f.deliver).toHaveBeenCalledTimes(2)
  expect(f.deliver.mock.calls[1]?.[0].id).toBe(f.deliver.mock.calls[0]?.[0].id)
})
