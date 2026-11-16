import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { nativeLocalFileArtifactRef } from '../native-session/native-local-file-artifacts'
import {
  easelApprovedSfxEnvironment,
  type EaselApprovedDesign
} from './easel-approved-sfx-environment'

const roots: string[] = []
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })))

function fixture(text = '本片。无音乐、无额外音效、无3D。') {
  const root = mkdtempSync(join(tmpdir(), 'easel-approved-sfx-'))
  roots.push(root)
  mkdirSync(join(root, 'outputs/design'), { recursive: true })
  writeFileSync(join(root, 'source.mp4'), 'original video fixture')
  const sourceSha256 = createHash('sha256')
    .update(readFileSync(join(root, 'source.mp4')))
    .digest('hex')
  writeFileSync(join(root, 'outputs/design/design-table.md'), text)
  writeFileSync(join(root, 'outputs/design/material-map.json'), JSON.stringify({ sourceSha256 }))
  writeFileSync(join(root, 'project.json'), JSON.stringify({ source: 'source.mp4', sfx: [] }))
  const binding = { agent: 'hermes', managedAgentId: 'existing', sessionId: 'session', cwd: root }
  const artifactRefs = ['design-table.md', 'material-map.json'].map((name) => {
    const ref = nativeLocalFileArtifactRef({
      binding,
      rawPath: `outputs/design/${name}`,
      sourceId: 'turn'
    })
    if (!ref) {
      throw new Error('artifact fixture missing')
    }
    return ref
  })
  const design: EaselApprovedDesign = {
    approvalRef: `sha256:${'a'.repeat(64)}`,
    binding,
    receipt: {
      executionId: '14',
      nodeId: 'design-table',
      queueItemId: 'queue',
      nativeTurnId: 'turn',
      resultRef: {
        schemaVersion: 1,
        refId: 'message',
        scope: { kind: 'task', id: 'queue' },
        kind: 'provider_message',
        provider: 'hermes',
        ownerAgentId: 'existing',
        sessionId: 'session',
        messageId: '1'
      },
      valueRefs: [],
      artifactRefs
    }
  }
  const input = {
    bundleRoot: '',
    resolveContext: async () => null,
    readApprovedVideoDesign: vi.fn(async () => design)
  }
  const request = {
    operation: 'videogates.run',
    manifestPath: 'project.json',
    designApproval: { workflowRunId: 'run', nodeId: 'verify' },
    outputPath: 'outputs/check.json'
  }
  return {
    root,
    design,
    input,
    request,
    context: { path: root, executionHostId: 'local' as const }
  }
}

it('derives forbidden SFX only from unchanged owner-approved design and matching original video', async () => {
  const f = fixture()
  const env = await easelApprovedSfxEnvironment(f.input, f.context, f.request, 'existing')
  expect(JSON.parse(env.ORCA_EASEL_APPROVED_SFX_POLICY)).toMatchObject({
    mode: 'forbidden',
    approvalRef: f.design.approvalRef,
    manifestPath: 'project.json'
  })
  expect(f.input.readApprovedVideoDesign).toHaveBeenCalledWith(
    f.request.designApproval,
    f.context,
    'existing'
  )
  writeFileSync(join(f.root, 'source.mp4'), 'a different video')
  await expect(
    easelApprovedSfxEnvironment(f.input, f.context, f.request, 'existing')
  ).rejects.toThrow('source_changed')
})

it('keeps the strict default and cannot turn a model-written reason into approval', async () => {
  const f = fixture('工具失败，因此无额外音效。')
  const env = await easelApprovedSfxEnvironment(f.input, f.context, f.request, 'existing')
  expect(JSON.parse(env.ORCA_EASEL_APPROVED_SFX_POLICY).mode).toBe('required')
  const { designApproval: _approval, ...request } = f.request
  expect(await easelApprovedSfxEnvironment(f.input, f.context, request)).toEqual({})
  await expect(
    easelApprovedSfxEnvironment(
      { ...f.input, readApprovedVideoDesign: undefined },
      f.context,
      f.request
    )
  ).rejects.toThrow('owner_unavailable')
})

it('rejects modified design and source map bytes instead of accepting a supplied hash', async () => {
  for (const file of ['design-table.md', 'material-map.json']) {
    const f = fixture()
    writeFileSync(join(f.root, 'outputs/design', file), 'changed after approval')
    await expect(
      easelApprovedSfxEnvironment(f.input, f.context, f.request, 'existing')
    ).rejects.toThrow('artifact_changed')
  }
})
