import { describe, expect, it, vi } from 'vitest'
import { reviewTaskFixture } from './n8n-review-task.fixture'

describe('review task disabled Agent admission', () => {
  it.each(['coordinator', 'executor', 'reviewer'])(
    'refuses a disabled %s before creating an intent or native session',
    async (id) => {
      const f = reviewTaskFixture()
      const create = vi.spyOn(f.adapter, 'createSession')
      const agent = f.agents.find((entry) => entry.id === id)
      if (!agent) {
        throw new Error('missing fixture Agent')
      }
      Object.assign(agent, { disabled: true })
      expect(
        f.tasks
          .options()
          .rooms.flatMap((room) => room.members)
          .find((member) => member.id === id)
      ).toMatchObject({ available: false, coordinatorAvailable: false })
      await expect(f.tasks.create(f.taskRequest)).rejects.toThrow('managed_agent_disabled')
      expect(f.kernel.listWorkflowReviewIntents().filter((intent) => intent.n8nTask)).toHaveLength(
        0
      )
      expect(create).not.toHaveBeenCalled()
      expect(f.deliver).not.toHaveBeenCalled()
    }
  )
})
