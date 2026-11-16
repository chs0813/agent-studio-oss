import { expect, it } from 'vitest'
import {
  claudeAiConnectorGrantActive,
  grantClaudeAiConnectors
} from './claude-ai-connector-authorization'
const at = new Date('2026-11-08T00:00:00Z')
it('expires exactly two hours after approval without a ticket', () => {
  const grant = grantClaudeAiConnectors('a', 'manager', 'Needed for approved work', undefined, at)
  expect(claudeAiConnectorGrantActive(grant, 'a', null, at.getTime() + 7199999)).toBe(true)
  expect(claudeAiConnectorGrantActive(grant, 'a', null, at.getTime() + 7200000)).toBe(false)
})
it('does not confer authority on self-approved or mismatched Agent grants', () => {
  expect(() => grantClaudeAiConnectors('a', 'a', 'reason', undefined, at)).toThrow(
    'studio_approval_self_decision_forbidden'
  )
  expect(
    claudeAiConnectorGrantActive(
      grantClaudeAiConnectors('a', 'manager', 'reason', undefined, at),
      'other',
      null,
      at.getTime()
    )
  ).toBe(false)
})
it.each(['delivered', 'accepted', 'closed', 'cancelled', 'failed', null])(
  'does not retain a grant when its original ticket is %s',
  (status) => {
    const grant = grantClaudeAiConnectors('a', 'manager', 'reason', 'ticket', at)
    expect(claudeAiConnectorGrantActive(grant, 'a', status, at.getTime())).toBe(false)
  }
)
it('keeps a ticket grant until delivery or release and ignores a release of an older grant', () => {
  const grant = grantClaudeAiConnectors('a', 'manager', 'reason', 'ticket', at)
  expect(claudeAiConnectorGrantActive(grant, 'a', 'open', at.getTime() + 3 * 3600_000)).toBe(true)
  expect(claudeAiConnectorGrantActive(grant, 'a', 'open', at.getTime(), at.toISOString())).toBe(
    false
  )
  expect(
    claudeAiConnectorGrantActive(grant, 'a', 'open', at.getTime(), '2026-11-07T23:00:00Z')
  ).toBe(true)
})
