import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export function verifyCurrentArtifactRefs(workspace, refs) {
  assert(Array.isArray(refs) && refs.length > 0, 'Workflow artifact references are required')
  const root = realpathSync(workspace)
  const currentFiles = new Set()
  for (const ref of refs) {
    const file = realpathSync(fileURLToPath(ref.uri))
    const local = relative(root, file)
    assert(
      local !== '..' && !local.startsWith(`..${sep}`) && !isAbsolute(local),
      'Artifact reference leaves workspace'
    )
    const info = statSync(file)
    const digest = `sha256:${createHash('sha256').update(readFileSync(file)).digest('hex')}`
    assert(
      info.isFile() && info.size > 0 && info.size === ref.byteLength && digest === ref.sha256,
      'Workflow artifact reference is stale'
    )
    currentFiles.add(file)
  }
  return {
    refs: refs.length,
    uniqueCurrentFiles: currentFiles.size,
    duplicates: refs.length - currentFiles.size,
    stale: 0
  }
}
