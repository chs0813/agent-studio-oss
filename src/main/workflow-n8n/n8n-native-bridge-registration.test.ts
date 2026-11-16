import { describe, expect, it, vi } from 'vitest'
import { N8nEngineClient } from './n8n-engine-client'
import { n8nNativeBridgeCredentialId } from './n8n-native-bridge-credential'

const credential = {
  id: n8nNativeBridgeCredentialId('host-identity'),
  name: 'Studio',
  type: 'httpHeaderAuth' as const,
  data: { name: 'Authorization', value: 'native-bridge-token' }
}
const summary = { id: credential.id, name: 'Studio', type: 'httpHeaderAuth' }
describe('n8n public native bridge credential registration', () => {
  it('preserves a deterministic URL-safe public API credential ID and excludes the secret from its result', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(Response.json({ ...summary, data: credential.data }))
    const result = await new N8nEngineClient(
      'https://n8n.example',
      'api-key',
      request
    ).installNativeBridgeCredential(credential)
    expect(credential.id).toMatch(/^[a-zA-Z0-9_-]{16}$/)
    expect(n8nNativeBridgeCredentialId('other-host')).not.toBe(credential.id)
    expect(request.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(credential)
    })
    expect(result).toEqual(summary)
  })
  it('refreshes one existing bridge without renaming it or creating another credential', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...summary, name: 'Custom name' }))
      .mockResolvedValueOnce(Response.json({ ...summary, name: 'Custom name' }))
    const result = await new N8nEngineClient(
      'https://n8n.example',
      'api-key',
      request
    ).installNativeBridgeCredential(credential)
    expect(result.name).toBe('Custom name')
    expect(request.mock.calls[1][1]).toMatchObject({
      method: 'PATCH',
      body: JSON.stringify({ data: credential.data })
    })
    expect(request.mock.calls).toHaveLength(2)
  })
  it.each([401, 403])(
    'does not convert credential read %i into a new credential write',
    async (status) => {
      const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status }))
      await expect(
        new N8nEngineClient(
          'https://n8n.example',
          'api-key',
          request
        ).installNativeBridgeCredential(credential)
      ).rejects.toThrow(`http_${status}`)
      expect(request).toHaveBeenCalledTimes(1)
    }
  )
  it('preserves a differently typed existing credential instead of overwriting it', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValue(Response.json({ ...summary, type: 'githubApi' }))
    await expect(
      new N8nEngineClient('https://n8n.example', 'api-key', request).installNativeBridgeCredential(
        credential
      )
    ).rejects.toThrow()
    expect(request).toHaveBeenCalledTimes(1)
  })
  it('adopts an accepted create after a lost response by the same stable ID', async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockRejectedValueOnce(new Error('transport response lost'))
      .mockResolvedValueOnce(Response.json(summary))
      .mockResolvedValueOnce(Response.json(summary))
    const client = new N8nEngineClient('https://n8n.example', 'api-key', request)
    await expect(client.installNativeBridgeCredential(credential)).rejects.toThrow('unreachable')
    expect(await client.installNativeBridgeCredential(credential)).toEqual(summary)
    expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1)
  })
})
