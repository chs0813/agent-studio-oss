import { describe, expect, it } from 'vitest'
import { settleWithin } from './runtime-list-timeout'

describe('settleWithin', () => {
  it('returns a settled runtime result', async () => {
    await expect(settleWithin(Promise.resolve('ready'), 20)).resolves.toBe('ready')
  })

  it('returns null when a runtime adapter does not respond', async () => {
    await expect(settleWithin(new Promise(() => undefined), 5)).resolves.toBeNull()
  })
})
