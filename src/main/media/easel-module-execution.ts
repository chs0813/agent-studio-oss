import { join } from 'node:path'
import type { ExecutionHostId } from '../../shared/execution-host'
import { parseExecutionHostId } from '../../shared/execution-host'
import { runProcess } from '../../shared/child-process/run-process'
import { easelProductionTimeoutMs } from '../../shared/media/easel-production-timeouts'
import { easelImageTimeoutMs } from '../../shared/media/easel-image-timeouts'
import {
  easelApprovedSfxEnvironment,
  type EaselApprovedDesign
} from './easel-approved-sfx-environment'

export type EaselExecutionContext = {
  path: string
  executionHostId: ExecutionHostId
  worktreeId?: string
}
export type EaselExecutionOptions = {
  bundleRoot: string
  resolveContext: (workspaceSelector?: string) => Promise<EaselExecutionContext | null>
  /** A fixed interpreter, or a resolver read at each call (the managed factory runtime). */
  python?: string | (() => string | undefined)
  /** Managed Remotion project root, read at each call like the managed interpreter. */
  remotionRoot?: () => string | undefined
  resolveEnvironment?: (request: unknown) => Promise<Record<string, string>>
  readApprovedVideoDesign?: (
    source: { workflowRunId: string; nodeId: string },
    context: EaselExecutionContext,
    selector?: string
  ) => Promise<EaselApprovedDesign>
}

export async function resolveEaselExecutionContext(
  input: EaselExecutionOptions,
  workspaceSelector?: string
): Promise<EaselExecutionContext> {
  const context =
    workspaceSelector === undefined
      ? await input.resolveContext()
      : await input.resolveContext(workspaceSelector)
  if (!context) {
    throw new Error('Select an execution workspace before using Easel')
  }
  const host = parseExecutionHostId(context.executionHostId)
  if (!host || host.kind !== 'local') {
    throw new Error('Easel is unavailable on this execution host; no local fallback was used')
  }
  return context
}

export async function executeEaselModule(
  input: EaselExecutionOptions,
  context: EaselExecutionContext,
  module: 'image_bridge.py' | 'content_bridge.py',
  request: unknown,
  workspaceSelector?: string
): Promise<unknown> {
  // SVG has two bounded 30s waits; GIF and report PNG conversion allow 45s.
  // Asset scans/organization also stream all candidate bytes; use the existing long-operation budget.
  // Keep the host deadline above those limits, including startup and cleanup.
  const isLongContentExport =
    module === 'content_bridge.py' &&
    request !== null &&
    typeof request === 'object' &&
    'operation' in request &&
    (request.operation === 'reframe.run' ||
      request.operation === 'introoutro.run' ||
      request.operation === 'chromakey.run' ||
      request.operation === 'slideshow.run' ||
      request.operation === 'beatsync.run' ||
      request.operation === 'infographic.render' ||
      request.operation === 'data-report.run' ||
      request.operation === 'charts.render' ||
      request.operation === 'cards.run' ||
      request.operation === 'assets.scan' ||
      request.operation === 'assets.organize')
  // Original Edge synthesis allows 300s; leave time for conversion and publication.
  const isSpeech =
    module === 'content_bridge.py' &&
    request !== null &&
    typeof request === 'object' &&
    'operation' in request &&
    request.operation === 'tts.run'
  const isMusic =
    module === 'content_bridge.py' &&
    request !== null &&
    typeof request === 'object' &&
    'operation' in request &&
    request.operation === 'music.run'
  const runtimeEnvironment = (await input.resolveEnvironment?.(request)) ?? {}
  const remotionRoot = input.remotionRoot?.()
  const approvedSfx = await easelApprovedSfxEnvironment(input, context, request, workspaceSelector)
  let result
  try {
    result = await runProcess({
      program:
        (typeof input.python === 'function' ? input.python() : input.python) ??
        (process.platform === 'win32' ? 'python' : 'python3'),
      args: [join(input.bundleRoot, 'modules', module), '--workspace', context.path],
      cwd: context.path,
      input: JSON.stringify(request),
      env: {
        ...process.env,
        ...runtimeEnvironment,
        ...(remotionRoot ? { ORCA_EASEL_REMOTION_ROOT: remotionRoot } : {}),
        ORCA_EASEL_APPROVED_SFX_POLICY: '',
        ...approvedSfx,
        PYTHONDONTWRITEBYTECODE: '1',
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8'
      },
      timeoutMs:
        (module === 'content_bridge.py'
          ? easelProductionTimeoutMs(request)
          : easelImageTimeoutMs(request)) ??
        (isSpeech ? 360_000 : isMusic ? 240_000 : isLongContentExport ? 90_000 : 30_000),
      maxOutputBytes: module === 'image_bridge.py' ? 64 * 1024 : 2 * 1024 * 1024,
      detached: process.platform !== 'win32',
      terminationBarrier: true
    })
  } catch (cause) {
    throw new Error(
      'Could not run Python on the execution host. Configure Python 3 (ORCA_MEDIA_PYTHON); image tools also require Pillow.',
      { cause }
    )
  }
  if (result.timedOut || result.code !== 0 || result.outputTruncated) {
    throw new Error(
      result.stderr.trim().replaceAll(context.path, '<workspace>') ||
        (result.timedOut ? 'Easel operation timed out' : 'Easel operation failed')
    )
  }
  return JSON.parse(result.stdout)
}
