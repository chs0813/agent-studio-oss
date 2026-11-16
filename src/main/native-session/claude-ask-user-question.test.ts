import { describe, expect, it, vi } from 'vitest'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { encodeInboxAnswer } from '../../shared/native-session-inbox-answer'
import { askClaudeUserQuestions } from './claude-ask-user-question'

const binding: NativeSessionBinding = { agent: 'claude', sessionId: 'session-a' }
const input = {
  questions: [
    {
      question: '晚餐吃什麼？',
      header: '晚餐',
      options: [{ label: '麵', description: '麵食' }, { label: '飯' }],
      multiSelect: false
    },
    { question: 'Spicy?', options: [{ label: 'Yes' }, { label: 'No' }] }
  ]
}

describe('askClaudeUserQuestions', () => {
  it('joins several picks and typed text the way the CLI picker does', async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce(encodeInboxAnswer({ choices: [0], text: '都可以' }))
      .mockResolvedValueOnce(encodeInboxAnswer({ choices: [0, 1] }))
    const multi = {
      questions: [input.questions[0], { ...input.questions[1], multiSelect: true }]
    }
    await expect(askClaudeUserQuestions({ request }, binding, multi)).resolves.toEqual({
      ...multi,
      answers: { '晚餐吃什麼？': '麵, 都可以', 'Spicy?': 'Yes, No' }
    })
    expect(request.mock.calls[1]?.[1].answerForm).toEqual({ multiSelect: true, freeText: true })
  })

  it('asks each question with its choices and returns the answers in the tool input', async () => {
    const request = vi.fn().mockResolvedValueOnce('answer:1').mockResolvedValueOnce('answer:0')
    await expect(askClaudeUserQuestions({ request }, binding, input)).resolves.toEqual({
      ...input,
      answers: { '晚餐吃什麼？': '飯', 'Spicy?': 'Yes' }
    })
    expect(request).toHaveBeenNthCalledWith(1, binding, {
      title: '晚餐 · 晚餐吃什麼？',
      detail: '麵: 麵食',
      options: [
        { id: 'answer:0', label: '麵' },
        { id: 'answer:1', label: '飯' },
        { id: 'skip', label: 'Skip' }
      ],
      answerForm: { freeText: true }
    })
  })

  it('stops at a skipped or dismissed question so the caller denies the tool', async () => {
    const skipped = vi.fn().mockResolvedValueOnce('skip')
    await expect(askClaudeUserQuestions({ request: skipped }, binding, input)).resolves.toBeNull()
    expect(skipped).toHaveBeenCalledTimes(1)
    const dismissed = vi.fn().mockResolvedValueOnce(null)
    await expect(askClaudeUserQuestions({ request: dismissed }, binding, input)).resolves.toBeNull()
  })

  it('does not ask when the input is not a question list', async () => {
    const request = vi.fn()
    await expect(askClaudeUserQuestions({ request }, binding, { foo: 1 })).resolves.toBeNull()
    expect(request).not.toHaveBeenCalled()
  })
})
