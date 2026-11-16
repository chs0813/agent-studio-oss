import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { encodeInboxAnswer } from '../../shared/native-session-inbox-answer'
import { answerCodexUserInput } from './codex-request-user-input'

const binding: NativeSessionBinding = { agent: 'codex', sessionId: 'thread-a' }

const params = {
  threadId: 'thread-a',
  turnId: 'turn-1',
  itemId: 'item-1',
  isBlocking: true,
  autoResolutionMs: null,
  questions: [
    {
      id: 'q-plan',
      header: '方案',
      question: '先做哪個？',
      isOther: false,
      isSecret: false,
      options: [
        { label: 'A', description: '快' },
        { label: 'B', description: '' }
      ]
    },
    { id: 'q-name', header: '', question: 'Name?', isOther: true, isSecret: false, options: null },
    {
      id: 'q-skip',
      header: '',
      question: 'Skip me?',
      isOther: false,
      isSecret: false,
      options: [{ label: 'Yes', description: '' }]
    }
  ]
}

describe('answerCodexUserInput', () => {
  it('never routes a secret question through the inbox', async () => {
    const request = vi.fn()
    const secret = {
      questions: [{ ...params.questions[0], isSecret: true, isOther: true }]
    }
    await expect(answerCodexUserInput({ request }, binding, secret)).resolves.toEqual({
      answers: {}
    })
    expect(request).not.toHaveBeenCalled()
  })

  it('asks each question with choices and maps answers by question id', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce('answer:1')
      .mockResolvedValueOnce(encodeInboxAnswer({ choices: [], text: 'Cui' }))
      .mockResolvedValueOnce('skip')
    await expect(answerCodexUserInput({ request }, binding, params)).resolves.toEqual({
      answers: { 'q-plan': { answers: ['B'] }, 'q-name': { answers: ['Cui'] } }
    })
    expect(request).toHaveBeenCalledTimes(3)
    expect(request.mock.calls[1]?.[1].answerForm).toEqual({ freeText: true })
    expect(request).toHaveBeenNthCalledWith(1, binding, {
      title: '方案 · 先做哪個？',
      detail: 'A: 快',
      options: [
        { id: 'answer:0', label: 'A' },
        { id: 'answer:1', label: 'B' },
        { id: 'skip', label: 'Skip' }
      ]
    })
  })

  it('answers nothing for input that is not a question list', async () => {
    const request = vi.fn()
    await expect(answerCodexUserInput({ request }, binding, { questions: 'x' })).resolves.toEqual({
      answers: {}
    })
    expect(request).not.toHaveBeenCalled()
  })
})
