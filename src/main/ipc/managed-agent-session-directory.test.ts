import { describe, expect, it } from 'vitest'
import { sessionDirectoryKept } from './managed-agent-session-directory'

describe('sessionDirectoryKept', () => {
  it('says nothing when the session runs in the workspace', () => {
    expect(sessionDirectoryKept('/work/a', '/work/a')).toBeUndefined()
    expect(sessionDirectoryKept('/work/a/', '/work/a')).toBeUndefined()
  })

  it('returns the old directory when the workspace has moved', () => {
    expect(sessionDirectoryKept('/old/place', '/work/a')).toBe('/old/place')
  })

  it('says nothing when either side is unknown', () => {
    expect(sessionDirectoryKept(undefined, '/work/a')).toBeUndefined()
    expect(sessionDirectoryKept('/old/place', null)).toBeUndefined()
  })
})
