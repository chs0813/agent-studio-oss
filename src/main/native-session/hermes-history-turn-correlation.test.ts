import { expect, it } from 'vitest'
import { historyMessages } from './hermes-history-messages'

it('correlates durable replies to the actual native receipt marker while retaining row identity', () => {
  const messages = historyMessages({ agent: 'hermes', sessionId: 'session' }, [
    {
      id: 1,
      role: 'user',
      content:
        '[Studio message reference: hermes-receipt:exact-nonce; metadata only, do not echo.]\n\nMake a cover'
    },
    { id: 2, role: 'assistant', content: '{"ok":true}' },
    { id: 3, role: 'user', content: 'Ordinary next request' },
    { id: 4, role: 'assistant', content: 'Ordinary reply' }
  ])
  expect(messages[1]).toMatchObject({ id: '2', turnId: 'hermes-receipt:exact-nonce' })
  expect(messages[3]).toMatchObject({ id: '4', turnId: '4' })
})

it('does not treat quoted metadata as an exact native receipt', () => {
  const messages = historyMessages({ agent: 'hermes', sessionId: 'session' }, [
    {
      id: 1,
      role: 'user',
      content:
        'Quoted: [Studio message reference: hermes-receipt:other; metadata only, do not echo.]'
    },
    { id: 2, role: 'assistant', content: 'Reply' }
  ])
  expect(messages[1]?.turnId).toBe('2')
})
