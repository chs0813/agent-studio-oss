import {
  N8nPublicationStatusSchema,
  type N8nPublicationStatus
} from '../../shared/n8n-publication-status'

/** Read through the existing editor session; do not manufacture or copy authentication. */
export async function readN8nPublicationStatus(
  baseUrl: string,
  workflowId: string,
  request: (url: string, init: RequestInit) => Promise<Pick<Response, 'status' | 'ok' | 'json'>>
): Promise<N8nPublicationStatus> {
  try {
    const url = new URL(baseUrl)
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    ) {
      return { status: 'unverifiable', reason: 'unavailable' }
    }
    url.pathname = `${url.pathname.replace(/\/$/, '')}/rest/workflows/${encodeURIComponent(workflowId)}/publication-status`
    const response = await request(url.href, {
      method: 'GET',
      credentials: 'include',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000)
    })
    if (response.status === 401 || response.status === 403) {
      return { status: 'unverifiable', reason: 'login_required' }
    }
    if (!response.ok) {
      return { status: 'unverifiable', reason: 'unavailable' }
    }
    const body: unknown = await response.json()
    if (!body || typeof body !== 'object' || !('data' in body)) {
      return { status: 'unverifiable', reason: 'unavailable' }
    }
    return N8nPublicationStatusSchema.parse(body.data)
  } catch {
    // An observation failure is not publication failure and never causes a retry or new execution.
    return { status: 'unverifiable', reason: 'unavailable' }
  }
}
