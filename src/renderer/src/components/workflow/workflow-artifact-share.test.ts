// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ArtifactRef } from '../../../../shared/agent-studio/collaboration-kernel-types'
import { canShareWorkflowArtifact, createWorkflowArtifactRequest } from './workflow-artifact-share'

const reference: ArtifactRef = {
  schemaVersion: 1,
  refId: 'artifact-markdown',
  scope: { kind: 'task', id: 'task-1:run-1' },
  kind: 'studio_file',
  uri: 'file:///workspace/report.md',
  mediaType: 'text/markdown',
  sha256: `sha256:${'a'.repeat(64)}`
}

describe('workflow artifact sharing', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: {
        fs: {
          stat: vi.fn().mockResolvedValue({ size: 12, isDirectory: false, mtime: 1 }),
          readFile: vi.fn().mockResolvedValue({ content: '# report', isBinary: false })
        }
      }
    })
  })

  it('only exposes Orca sharing for text artifacts', () => {
    expect(canShareWorkflowArtifact(reference)).toBe(true)
    expect(canShareWorkflowArtifact({ ...reference, mediaType: 'text/plain' })).toBe(false)
    expect(canShareWorkflowArtifact({ ...reference, kind: 'provider_artifact' })).toBe(false)
  })

  it('reads content only after the user invokes the publish flow', async () => {
    await expect(createWorkflowArtifactRequest(reference, '/workspace/report.md')).resolves.toEqual(
      {
        sourceKey: 'artifact-markdown',
        content: '# report',
        contentType: 'text/markdown',
        fileName: 'report.md'
      }
    )
    expect(window.api.fs.stat).toHaveBeenCalledWith({ filePath: '/workspace/report.md' })
    expect(window.api.fs.readFile).toHaveBeenCalledWith({ filePath: '/workspace/report.md' })
  })
})
