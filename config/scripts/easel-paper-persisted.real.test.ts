/** A fresh process reads original durable owners; it cannot create/resume/send a native session. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'vitest'
import { CollaborationKernelRepository } from '../../src/main/collaboration-kernel/collaboration-kernel-repository'
import { NativeChatMessageQueue } from '../../src/main/native-chat/native-chat-message-queue'

it.skipIf(!process.env.ORCA_EASEL_PAPER_COLD_DIRECTORY)(
  'reads the same completedpaper dual-production task and all frozen files without repeating production',
  () => {
    const directory = process.env.ORCA_EASEL_PAPER_COLD_DIRECTORY
    assert(directory)
    const result = JSON.parse(readFileSync(join(directory, 'result.json'), 'utf8'))
    const receipts = JSON.parse(readFileSync(join(directory, 'outputs.json'), 'utf8'))
    const binding = JSON.parse(readFileSync(join(directory, 'bindings.json'), 'utf8'))[0]
    assert.equal(result.status, 'passed')
    assert.equal(receipts.length, 1)
    const kernel = new CollaborationKernelRepository(join(directory, 'kernel.sqlite'))
    const queue = new NativeChatMessageQueue({
      databasePath: join(directory, 'queue.sqlite'),
      adapters: new Map()
    })
    try {
      const items = queue.list({ hostKey: 'local', binding }).items
      assert.equal(items.length, 1)
      assert.equal(items[0]?.status, 'completed')
      assert.equal(items[0]?.turnId, result.turnId)
      const receipt = receipts[0]
      assert.equal(receipt.executionId, result.executionId)
      assert(kernel.getWorkflowResultMaterialization(receipt.resultRef.refId))
      assert.equal(receipt.artifactRefs.length, result.artifactReferences)
      for (const artifact of receipt.artifactRefs) {
        const metadata = kernel.getArtifactMetadata(artifact.refId)
        assert(metadata)
        const bytes = readFileSync(fileURLToPath(metadata.uri))
        assert.equal(createHash('sha256').update(bytes).digest('hex'), metadata.sha256)
        assert.equal(bytes.length, metadata.byteLength)
      }
      for (const [name, hash] of Object.entries(result.hashes)) {
        assert.equal(
          createHash('sha256')
            .update(readFileSync(join(directory, name)))
            .digest('hex'),
          hash
        )
      }
      writeFileSync(
        join(directory, 'cold-result.json'),
        JSON.stringify(
          {
            status: 'passed',
            turnId: result.turnId,
            nativeTasks: 1,
            artifactReferences: result.artifactReferences,
            files: Object.keys(result.hashes),
            additionalModelTurns: 0,
            additionalEngineExecutions: 0,
            applicationRestart: false
          },
          null,
          2
        ),
        { mode: 0o600 }
      )
    } finally {
      queue.close()
      kernel.close()
    }
  }
)
