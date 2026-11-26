import { expect, it } from 'vitest'
import {
  MANAGED_AGENT_RETIRED_SESSION_LIMIT,
  isRetiredProviderSession,
  retireProviderSession
} from './managed-agent-retired-sessions'

const session = (id: string) => ({ key: 'session_id' as const, id })

it('remembers the session an Agent renews away from, and forgets one it returns to', () => {
  const once = retireProviderSession(undefined, session('a'), session('b'))
  expect(once).toEqual(['a'])
  expect(retireProviderSession(once, session('b'), session('a'))).toEqual(['b'])
  expect(retireProviderSession(once, session('b'), session('b'))).toEqual(['a'])
  expect(retireProviderSession(undefined, undefined, session('a'))).toBeUndefined()
})

it('keeps only the most recent retired sessions', () => {
  let retired: string[] | undefined
  for (let index = 0; index <= MANAGED_AGENT_RETIRED_SESSION_LIMIT + 2; index += 1) {
    retired = retireProviderSession(retired, session(`s${index}`), session(`s${index + 1}`))
  }
  expect(retired).toHaveLength(MANAGED_AGENT_RETIRED_SESSION_LIMIT)
  expect(retired?.at(-1)).toBe(`s${MANAGED_AGENT_RETIRED_SESSION_LIMIT + 2}`)
})

it('never treats the current session as retired', () => {
  const agent = { providerSession: { id: 'a' }, retiredProviderSessionIds: ['a', 'b'] }
  expect(isRetiredProviderSession(agent, 'a')).toBe(false)
  expect(isRetiredProviderSession(agent, 'b')).toBe(true)
  expect(isRetiredProviderSession(agent, 'c')).toBe(false)
})
