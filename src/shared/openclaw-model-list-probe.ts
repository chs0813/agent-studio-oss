import type { CommitMessageModel } from './commit-message-agent-spec'
import { labelFromModelId } from './model-id-label'

export const OPENCLAW_MODEL_LIST_ARGS = ['models', 'list', '--all', '--json']

/** Parse OpenClaw's supported JSON catalog without treating its system default as
 * the current session model. A durable session override has higher precedence and
 * this host-scoped probe has no session identity with which to rule one out. */
export function parseOpenClawModelList(stdout: string): CommitMessageModel[] {
  let value: unknown
  try {
    value = JSON.parse(stdout)
  } catch {
    return []
  }
  if (!value || typeof value !== 'object' || !('models' in value) || !Array.isArray(value.models)) {
    return []
  }
  const models = new Map<string, CommitMessageModel>()
  for (const entry of value.models) {
    if (!entry || typeof entry !== 'object') {
      continue
    }
    const id = 'key' in entry && typeof entry.key === 'string' ? entry.key.trim() : ''
    const available = !('available' in entry) || entry.available === true
    if (!id || !available || models.has(id)) {
      continue
    }
    const name = 'name' in entry && typeof entry.name === 'string' ? entry.name.trim() : ''
    models.set(id, { id, label: name || labelFromModelId(id) })
  }
  return [...models.values()]
}
