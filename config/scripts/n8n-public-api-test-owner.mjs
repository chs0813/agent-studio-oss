import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'

/** A disposable local test service only; never creates an account on a user's n8n service. */
export async function createIsolatedN8nApiKey(
  baseUrl,
  { nativeBridgeCredentials = false, workflowPublication = false } = {}
) {
  const ownerLogin = {
    email: 'acceptance@studio.invalid',
    password: `${randomBytes(24).toString('hex')}Aa1!`
  }
  assert.equal(new URL(baseUrl).hostname, '127.0.0.1')
  const owner = await fetch(`${baseUrl}/rest/owner/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: ownerLogin.email,
      firstName: 'Studio',
      lastName: 'Acceptance',
      password: ownerLogin.password
    })
  })
  assert(owner.ok, `Isolated owner setup HTTP ${owner.status}`)
  const cookie = owner.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')
  assert(cookie, 'Use the real n8n authenticated owner session')
  const created = await fetch(`${baseUrl}/rest/api-keys`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({
      label: 'Studio isolated public API acceptance',
      expiresAt: Math.floor(Date.now() / 1000) + 3600,
      scopes: [
        'workflow:list',
        'workflow:read',
        'workflow:create',
        ...(workflowPublication ? ['workflow:activate', 'workflow:update'] : []),
        'tag:list',
        'tag:create',
        'execution:list',
        'execution:read',
        'execution:retry',
        'execution:stop',
        ...(nativeBridgeCredentials
          ? ['credential:read', 'credential:list', 'credential:create', 'credential:update']
          : [])
      ]
    })
  })
  assert(created.ok, `Isolated API key creation HTTP ${created.status}`)
  const key = (await created.json()).data
  assert(typeof key.rawApiKey === 'string' && typeof key.id === 'string')
  return {
    ownerLogin,
    apiKey: key.rawApiKey,
    // Original editor status, read under this isolated service's legitimate owner session.
    async publicationStatus(workflowId) {
      const response = await fetch(
        `${baseUrl}/rest/workflows/${encodeURIComponent(workflowId)}/publication-status`,
        { headers: { cookie }, redirect: 'error' }
      )
      assert(response.ok, `Isolated publication status HTTP ${response.status}`)
      return (await response.json()).data
    },
    async revoke() {
      const response = await fetch(`${baseUrl}/rest/api-keys/${encodeURIComponent(key.id)}`, {
        method: 'DELETE',
        headers: { cookie }
      })
      assert(response.ok, `Isolated API key revocation HTTP ${response.status}`)
    }
  }
}
