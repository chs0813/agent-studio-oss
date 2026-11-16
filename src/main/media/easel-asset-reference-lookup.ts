import { realpathSync, statSync } from 'node:fs'
import { resolve, relative, isAbsolute, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Store } from '../persistence'
import type { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { readNativeQueueArtifactUris } from '../native-chat/native-chat-queue-artifact-lookup'
import type { EaselExecutionContext } from './easel-module-execution'

/** Original registry/readers own references; no archive index or execution state is added. */
export function retainedEaselAssetPaths(
  context: EaselExecutionContext,
  paths: readonly string[],
  deps: {
    repository: Pick<CollaborationKernelRepository, 'getReferencedArtifactUris'>
    queueDatabasePath: string
    store: Pick<Store, 'getTaskBusRecords' | 'getWorkflowRuns'>
  }
): string[] {
  const root = realpathSync.native(context.path)
  const candidates = paths.map((path) => {
    const original = resolve(context.path, path)
    const absolute = realpathSync.native(original)
    const child = relative(root, absolute)
    if (!child || child.startsWith('..') || isAbsolute(child)) {
      throw new Error('Asset reference candidate is outside its execution workspace')
    }
    const uris = [
      pathToFileURL(absolute).href,
      pathToFileURL(original).href,
      absolute,
      original,
      path
    ]
    if (process.platform === 'darwin') {
      // macOS public /var and /tmp references can predate canonical /private workspace paths.
      const publicPath = absolute.replace(/^\/private\/(var|tmp)\//, '/$1/')
      if (publicPath !== absolute && realpathSync.native(publicPath) === absolute) {
        uris.push(pathToFileURL(publicPath).href, publicPath)
      }
    }
    // Directory prefixes include hidden and aliased descendants without a filesystem crawl.
    const prefixes = statSync(absolute).isDirectory()
      ? uris.map((uri) => uri + (uri.startsWith('file:') || !isAbsolute(uri) ? '/' : sep))
      : []
    return { path, uris, prefixes }
  })
  const wanted = new Set(candidates.flatMap((candidate) => candidate.uris))
  const prefixes = [...new Set(candidates.flatMap((candidate) => candidate.prefixes))]
  const retained = new Set([
    ...deps.repository.getReferencedArtifactUris([...wanted], prefixes),
    ...readNativeQueueArtifactUris(deps.queueDatabasePath, [...wanted], prefixes),
    ...deps.store
      .getTaskBusRecords()
      .flatMap((record) => record.artifactRefs ?? [])
      .map((ref) => ref.uri),
    ...deps.store
      .getWorkflowRuns()
      .flatMap((run) => run.nodes)
      .flatMap((node) => node.artifactRefs ?? [])
      .map((ref) => ref.uri)
  ])
  const retainedUris = [...retained]
  return candidates
    .filter(
      (candidate) =>
        candidate.uris.some((uri) => retained.has(uri)) ||
        candidate.prefixes.some((prefix) => retainedUris.some((uri) => uri.startsWith(prefix)))
    )
    .map((candidate) => candidate.path)
}
