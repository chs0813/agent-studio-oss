import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { ArtifactRef } from '../../shared/agent-studio/collaboration-kernel-types'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { N8nNativeOutputReceipt } from '../../shared/workflow-n8n-execution-outputs'
import { easelContentWriteSchema } from '../../shared/media/easel-content-requests'
import { nativeLocalFileArtifactSnapshot } from '../native-session/native-local-file-artifacts'
import type { EaselExecutionContext, EaselExecutionOptions } from './easel-module-execution'

export type EaselApprovedDesign = {
  approvalRef: string
  receipt: N8nNativeOutputReceipt
  binding: NativeSessionBinding
}

async function inside(root: string, path: string) {
  const file = await realpath(path)
  const suffix = relative(root, file)
  if (!suffix || suffix.startsWith('..') || isAbsolute(suffix)) {
    throw new Error('easel_design_asset_outside_workspace')
  }
  return file
}

async function digest(file: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) {
    hash.update(chunk)
  }
  return hash.digest('hex')
}

function approvedFile(design: EaselApprovedDesign, name: string) {
  const refs = design.receipt.artifactRefs.filter(
    (ref) => ref.kind === 'studio_file' && basename(fileURLToPath(ref.uri)) === name
  )
  const ref: ArtifactRef | undefined = refs.length === 1 ? refs[0] : undefined
  const snapshot =
    ref &&
    nativeLocalFileArtifactSnapshot({
      binding: design.binding,
      rawPath: fileURLToPath(ref.uri),
      sourceId: design.receipt.nativeTurnId,
      allowAbsolute: true
    })
  if (
    !ref ||
    !snapshot ||
    snapshot.reference.uri !== ref.uri ||
    snapshot.reference.sha256 !== ref.sha256 ||
    snapshot.reference.byteLength !== ref.byteLength
  ) {
    throw new Error('easel_approved_design_artifact_changed')
  }
  return { ref, content: snapshot.body.toString('utf8') }
}

/** This environment comes from the current desktop owner, never from model arguments. */
export async function easelApprovedSfxEnvironment(
  input: EaselExecutionOptions,
  context: EaselExecutionContext,
  request: unknown,
  selector?: string
): Promise<Record<string, string>> {
  const parsed = easelContentWriteSchema.safeParse(request)
  if (
    !parsed.success ||
    parsed.data.operation !== 'videogates.run' ||
    !parsed.data.designApproval
  ) {
    return {}
  }
  const value = parsed.data
  const approval = value.designApproval
  if (!approval || !value.manifestPath || !input.readApprovedVideoDesign) {
    throw new Error('easel_design_approval_owner_unavailable')
  }
  const design = await input.readApprovedVideoDesign(approval, context, selector)
  const document = approvedFile(design, 'design-table.md')
  const mapping = approvedFile(design, 'material-map.json')
  const source = z
    .object({ sourceSha256: z.string().regex(/^[a-f0-9]{64}$/) })
    .parse(JSON.parse(mapping.content))
  const root = await realpath(context.path)
  const manifest = await inside(root, join(root, value.manifestPath))
  if ((await stat(manifest)).size > 1024 * 1024) {
    throw new Error('easel_gate_manifest_too_large')
  }
  const metadata = z
    .object({ source: z.string().min(1) })
    .parse(JSON.parse(await readFile(manifest, 'utf8')))
  const project = value.projectPath ? join(root, value.projectPath) : dirname(manifest)
  if (isAbsolute(metadata.source)) {
    throw new Error('easel_design_asset_outside_workspace')
  }
  const asset = await inside(root, join(project, metadata.source))
  if ((await digest(asset)) !== source.sourceSha256) {
    throw new Error('easel_design_source_changed')
  }
  // shortcut: legacy approved designs state 无额外音效 in prose; add formats only when a real design needs one.
  const forbidden = /(?:^|[。；])(?:无音乐、)?无额外音效(?:[、。；]|$)/mu.test(document.content)
  return {
    ORCA_EASEL_APPROVED_SFX_POLICY: JSON.stringify({
      mode: forbidden ? 'forbidden' : 'required',
      approvalRef: design.approvalRef,
      designUri: document.ref.uri,
      designSha256: document.ref.sha256,
      manifestPath: value.manifestPath,
      manifestSha256: await digest(manifest),
      sourceSha256: source.sourceSha256
    })
  }
}
