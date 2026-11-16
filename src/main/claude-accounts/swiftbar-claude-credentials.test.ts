import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { newerSwiftBarClaudeCredentials } from './swiftbar-claude-credentials'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

const creds = (refreshToken: string, expiresAt: number) =>
  JSON.stringify({ claudeAiOauth: { accessToken: `a-${refreshToken}`, refreshToken, expiresAt } })

function setup(external: string | null) {
  const home = mkdtempSync(join(tmpdir(), 'swiftbar-creds-'))
  roots.push(home)
  const auth = join(home, 'auth')
  mkdirSync(auth)
  writeFileSync(join(auth, 'oauth-account.json'), JSON.stringify({ emailAddress: 'a@b.com' }))
  if (external) {
    writeFileSync(join(home, '.claude-keychain-a@b.com.json'), external)
  }
  return { home, auth }
}

describe.runIf(process.platform === 'darwin')('newerSwiftBarClaudeCredentials', () => {
  it('takes the switcher copy when it is newer for the same account', () => {
    const external = creds('new', 2_000)
    const { home, auth } = setup(external)
    expect(newerSwiftBarClaudeCredentials(auth, creds('old', 1_000), home)).toBe(external)
  })

  it('keeps Studio copy when the switcher copy is older, identical or missing', () => {
    const older = setup(creds('older', 500))
    expect(newerSwiftBarClaudeCredentials(older.auth, creds('mine', 1_000), older.home)).toBeNull()
    const same = setup(creds('mine', 5_000))
    expect(newerSwiftBarClaudeCredentials(same.auth, creds('mine', 1_000), same.home)).toBeNull()
    const none = setup(null)
    expect(newerSwiftBarClaudeCredentials(none.auth, creds('mine', 1_000), none.home)).toBeNull()
  })
})
