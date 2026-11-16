import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeLocalFileArtifactRef } from './native-local-file-artifacts'

type FileChangeItem = {
  type: 'fileChange'
  id: string
  status: 'completed'
  changes: FileUpdateChange[]
}

type FileUpdateChange = {
  path: string
  kind: { type: 'add' } | { type: 'delete' } | { type: 'update'; move_path?: string | null }
}

function parseFileChangeItem(input: unknown): FileChangeItem | null {
  if (!input || typeof input !== 'object') {
    return null
  }
  const candidate = input as Record<string, unknown>
  if (
    candidate.type !== 'fileChange' ||
    typeof candidate.id !== 'string' ||
    candidate.status !== 'completed' ||
    !Array.isArray(candidate.changes)
  ) {
    return null
  }
  return candidate as FileChangeItem
}

function finalChangePath(change: FileUpdateChange): string | null {
  if (!change || typeof change !== 'object' || typeof change.path !== 'string') {
    return null
  }
  if (!change.kind || typeof change.kind !== 'object' || change.kind.type === 'delete') {
    return null
  }
  if (change.kind.type === 'update' && typeof change.kind.move_path === 'string') {
    return change.kind.move_path
  }
  return change.kind.type === 'add' || change.kind.type === 'update' ? change.path : null
}

export function codexFileChangeArtifactRefs(
  binding: NativeSessionBinding,
  input: unknown
): ArtifactRef[] {
  const item = parseFileChangeItem(input)
  if (binding.agent !== 'codex' || !binding.cwd || !item) {
    return []
  }
  const byUri = new Map<string, ArtifactRef>()
  for (const change of item.changes) {
    const rawPath = finalChangePath(change)
    if (!rawPath?.trim()) {
      continue
    }
    const reference = nativeLocalFileArtifactRef({
      binding,
      rawPath,
      sourceId: item.id,
      allowAbsolute: true
    })
    if (reference) {
      byUri.set(reference.uri, reference)
    }
  }
  return [...byUri.values()]
}
