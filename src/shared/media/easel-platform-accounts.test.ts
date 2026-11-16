import { expect, it } from 'vitest'
import { easelAccountRequestSchema, easelAccountObservationSchema } from './easel-platform-accounts'

it('accepts explicit fresh-profile selection but rejects caller-controlled browser targets and secrets', () => {
  expect(
    easelAccountRequestSchema.safeParse({
      operation: 'accounts.browser.bind',
      platform: 'zhihu',
      profileId: null
    }).success
  ).toBe(true)
  for (const extra of [
    { url: 'https://example.com' },
    { expression: 'document.cookie' },
    { phone: 'fixture' },
    { cookies: [] }
  ]) {
    expect(
      easelAccountRequestSchema.safeParse({
        operation: 'accounts.browser.open',
        platform: 'zhihu',
        ...extra
      }).success
    ).toBe(false)
  }
  expect(
    easelAccountRequestSchema.safeParse({
      operation: 'accounts.browser.open',
      platform: 'xiaohongshu'
    }).success
  ).toBe(false)
  expect(
    easelAccountRequestSchema.safeParse({
      operation: 'accounts.auth.prepare',
      platform: 'zhihu',
      intent: 'login'
    }).success
  ).toBe(false)
})

it('accepts empty or secure avatar URLs and rejects executable and insecure image sources', () => {
  for (const avatar of ['', 'https://example.com/avatar.png']) {
    expect(
      easelAccountObservationSchema.safeParse({ status: 'logged_in', name: 'Fixture', avatar })
        .success
    ).toBe(true)
  }
  for (const avatar of [
    'javascript:alert(1)',
    'data:text/html,fixture',
    'http://example.com/avatar.png',
    'not a URL'
  ]) {
    expect(
      easelAccountObservationSchema.safeParse({ status: 'logged_in', name: 'Fixture', avatar })
        .success
    ).toBe(false)
  }
})
