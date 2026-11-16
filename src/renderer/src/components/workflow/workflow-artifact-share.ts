import type { ArtifactWriteRequest } from '../../../../shared/artifacts'
import { ARTIFACT_MAX_CONTENT_BYTES } from '../../../../shared/artifacts'
import type { ArtifactRef } from '../../../../shared/agent-studio/collaboration-kernel-types'
import { getRuntimePathBasename } from '../../../../shared/cross-platform-path'
import { ArtifactPublishPreparationError } from '@/components/artifacts/artifact-publish-flow'

const SHAREABLE_MEDIA_TYPES = new Set<ArtifactWriteRequest['contentType']>([
  'text/html',
  'text/markdown'
])

export function canShareWorkflowArtifact(reference: ArtifactRef): boolean {
  return (
    reference.kind === 'studio_file' &&
    SHAREABLE_MEDIA_TYPES.has(reference.mediaType as ArtifactWriteRequest['contentType'])
  )
}

export async function createWorkflowArtifactRequest(
  reference: ArtifactRef,
  localPath: string
): Promise<ArtifactWriteRequest> {
  if (!canShareWorkflowArtifact(reference)) {
    throw new ArtifactPublishPreparationError('unsupported')
  }
  try {
    const stat = await window.api.fs.stat({ filePath: localPath })
    if (stat.isDirectory) {
      throw new ArtifactPublishPreparationError('unsupported')
    }
    if (stat.size > ARTIFACT_MAX_CONTENT_BYTES) {
      throw new ArtifactPublishPreparationError('too-large')
    }
    const result = await window.api.fs.readFile({ filePath: localPath })
    if (result.isBinary) {
      throw new ArtifactPublishPreparationError('binary')
    }
    return {
      sourceKey: reference.refId,
      content: result.content,
      contentType: reference.mediaType as ArtifactWriteRequest['contentType'],
      fileName: getRuntimePathBasename(localPath) || 'workflow-artifact'
    }
  } catch (error) {
    if (error instanceof ArtifactPublishPreparationError) {
      throw error
    }
    throw new ArtifactPublishPreparationError('unreadable')
  }
}
