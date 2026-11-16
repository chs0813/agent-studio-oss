import { fileURLToPath } from 'node:url'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeLocalFileArtifactRef } from './native-local-file-artifacts'

const completedReply = z.object({
  id: z.string().min(1),
  text: z.string().max(100_000),
  phase: z.enum(['commentary', 'final_answer']).nullish()
})

/** A command-created output has no fileChange event. Register only files explicitly
 * linked by the completed provider reply, using the existing root/hash verifier. */
export function nativeMessageFileArtifactRefs(
  binding: NativeSessionBinding,
  input: unknown
): ArtifactRef[] {
  const parsed = completedReply.safeParse(input)
  if (!parsed.success || parsed.data.phase === 'commentary') {
    return []
  }
  const references = new Map<string, ArtifactRef>()
  const links = parsed.data.text.matchAll(/\[[^\]\n]*\]\((<[^>\n]+>|[^\s()]+)\)/g)
  let count = 0
  for (const link of links) {
    // A video operation batch delivers 42 media files and four JSON reports.
    if (++count > 64) {
      break
    }
    const target = link[1]?.replace(/^<|>$/g, '')
    if (!target) {
      continue
    }
    let path = target
    try {
      if (target.startsWith('file:')) {
        path = fileURLToPath(target)
      } else if (!isAbsolute(target) && /^[a-z][a-z0-9+.-]*:/i.test(target)) {
        continue
      }
    } catch {
      continue
    }
    const reference = nativeLocalFileArtifactRef({
      binding,
      rawPath: path,
      sourceId: parsed.data.id,
      allowAbsolute: true
    })
    if (reference) {
      references.set(reference.uri, reference)
    }
  }
  return [...references.values()]
}
