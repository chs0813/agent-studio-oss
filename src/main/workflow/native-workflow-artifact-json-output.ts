import { unwrapNativeWorkflowArtifactJsonReply } from './native-workflow-json-reply'
import { z } from 'zod'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { nativeLocalFileArtifactSnapshot } from '../native-session/native-local-file-artifacts'

const envelopeSchema = z
  .object({
    schemaVersion: z.union([z.literal(1), z.literal('1')]).transform(() => 1 as const),
    artifactPath: z.string().min(1),
    sha256: z.string().regex(/^sha256:[a-f0-9]{64}$/)
  })
  .strict()

export function parseNativeWorkflowArtifactJsonEnvelope(raw: string) {
  try {
    return envelopeSchema.parse(JSON.parse(unwrapNativeWorkflowArtifactJsonReply(raw)))
  } catch {
    throw new Error('workflow_artifact_json_envelope_invalid')
  }
}

/** The compact original final selects and hashes bytes; it never substitutes the report body. */
export function readNativeWorkflowArtifactJson(input: {
  raw: string
  binding?: NativeSessionBinding
  sourceId: string
}): { raw: string; artifactPath: string; reference: ArtifactRef } {
  if (!input.binding) {
    throw new Error('workflow_artifact_json_binding_missing')
  }
  const envelope = parseNativeWorkflowArtifactJsonEnvelope(input.raw)
  const snapshot = nativeLocalFileArtifactSnapshot({
    binding: input.binding,
    rawPath: envelope.artifactPath,
    sourceId: input.sourceId
  })
  if (!snapshot) {
    throw new Error('workflow_artifact_json_unavailable')
  }
  if (snapshot.reference.sha256 !== envelope.sha256) {
    throw new Error('workflow_artifact_json_hash_mismatch')
  }
  return {
    raw: snapshot.body.toString('utf8'),
    artifactPath: envelope.artifactPath,
    reference: snapshot.reference
  }
}
