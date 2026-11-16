import type { N8nEngineClient } from './n8n-engine-client'

const markerName = 'Agent Studio engine'
type TagClient = Pick<N8nEngineClient, 'listTags' | 'createTag'>

export async function readN8nEngineNamespace(client: TagClient): Promise<string | undefined> {
  let cursor: string | undefined
  let marker: string | undefined
  const seen = new Set<string>()
  for (let page = 0; page < 20; page++) {
    const result = await client.listTags(cursor)
    for (const tag of result.data) {
      if (tag.name === markerName) {
        if (marker) {
          throw new Error('n8n_engine_namespace_ambiguous')
        }
        marker = `n8n-tag:${tag.id}`
      }
    }
    if (!result.nextCursor) {
      return marker
    }
    if (seen.has(result.nextCursor)) {
      throw new Error('n8n_engine_namespace_pagination_invalid')
    }
    seen.add(result.nextCursor)
    cursor = result.nextCursor
  }
  throw new Error('n8n_engine_namespace_pagination_limit')
}

/** The original database owns this inert tag; no workflow or execution is installed. */
export async function ensureN8nEngineNamespace(client: TagClient): Promise<string> {
  const existing = await readN8nEngineNamespace(client)
  if (existing) {
    return existing
  }
  try {
    const created = await client.createTag(markerName)
    if (created.name !== markerName) {
      throw new Error('n8n_engine_namespace_marker_invalid')
    }
    return `n8n-tag:${created.id}`
  } catch (error) {
    if (!(error instanceof Error) || error.message !== 'n8n_engine_http_409') {
      throw error
    }
    const winner = await readN8nEngineNamespace(client)
    if (!winner) {
      throw new Error('n8n_engine_namespace_marker_missing')
    }
    return winner
  }
}
