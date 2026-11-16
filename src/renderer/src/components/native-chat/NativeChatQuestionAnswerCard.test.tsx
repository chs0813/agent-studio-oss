// @vitest-environment happy-dom
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { decodeInboxAnswer } from '../../../../shared/native-session-inbox-answer'
import { NativeChatQuestionAnswerCard } from './NativeChatQuestionAnswerCard'

const approval = {
  id: 'q',
  title: 'Toppings?',
  options: [
    { id: 'answer:0', label: 'Cheese' },
    { id: 'answer:1', label: 'Ham' },
    { id: 'skip', label: 'Skip' }
  ],
  answerForm: { multiSelect: true, freeText: true }
}

it('sends several picks and typed text as one composed answer', () => {
  const onChoose = vi.fn()
  render(<NativeChatQuestionAnswerCard approval={approval} onChoose={onChoose} />)
  const send = screen.getByRole('button', { name: 'Send answer' })
  expect(send).toHaveProperty('disabled', true)
  fireEvent.click(screen.getByText('Cheese'))
  fireEvent.click(screen.getByText('Ham'))
  fireEvent.change(screen.getByPlaceholderText('Or type your own answer'), {
    target: { value: 'olives' }
  })
  fireEvent.click(send)
  expect(
    decodeInboxAnswer(onChoose.mock.calls[0]?.[0], approval.answerForm, approval.options)
  ).toEqual({ choices: [0, 1], text: 'olives' })
  fireEvent.click(screen.getByRole('button', { name: 'Skip' }))
  expect(onChoose).toHaveBeenLastCalledWith('skip')
})
