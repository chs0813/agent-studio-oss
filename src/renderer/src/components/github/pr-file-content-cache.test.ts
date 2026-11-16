import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GitHubPRFileContents } from '../../../../shared/github/pull-request-types'
import type * as PRFileContentSize from './pr-file-content-size'
import { normalizeTaskSourceContext } from '../../../../shared/task-source-context'
import { createPRFileContentCache, getPRFileContentCacheKey } from './pr-file-content-cache'
import {
  loadPRFileContents as loadPage,
  evictPRFileContentRequest
} from '@/components/pull-request-page/cache/file-content'
import { loadPRFileContents as loadDialog } from '@/components/github-item-dialog/load-item-details/pr-file-content-cache'

vi.mock('@/components/github/pr-file-content-size', async (importOriginal) => {
  const actual = await importOriginal<typeof PRFileContentSize>()
  return { ...actual, PR_FILE_CONTENT_CACHE_MAX_BYTES: 16 }
})

const args = {
  repoPath: '/repo',
  repoId: 'repo',
  prNumber: 1,
  file: { path: 'file', status: 'modified' as const, additions: 1, deletions: 1, isBinary: false },
  headSha: 'head',
  baseSha: 'base'
}
const contents: GitHubPRFileContents = {
  original: 'a',
  modified: 'b',
  originalIsBinary: false,
  modifiedIsBinary: false
}
const fetch = vi.fn()

beforeEach(() => {
  fetch.mockReset().mockResolvedValue(contents)
  vi.stubGlobal('window', { api: { gh: { prFileContents: fetch } } })
})
afterEach(() => vi.unstubAllGlobals())

describe('PR file cache boundaries', () => {
  it('isolates the page and dialog when the page evicts an in-flight request', async () => {
    const page = loadPage(args)
    const dialog = loadDialog(args)
    expect(fetch).toHaveBeenCalledTimes(2)
    evictPRFileContentRequest(args, page)
    expect(loadDialog(args)).toBe(dialog)
    const retry = loadPage(args)
    expect(fetch).toHaveBeenCalledTimes(3)
    await Promise.all([page, dialog, retry])
  })

  it('isolates host, provider repository, source project, and revision keys', () => {
    const source = normalizeTaskSourceContext({
      provider: 'github',
      projectId: 'p',
      hostId: 'ssh:first'
    })
    const variants = [
      args,
      { ...args, headSha: 'other' },
      { ...args, baseSha: 'other' },
      { ...args, repoId: 'other' },
      { ...args, prRepo: { owner: 'org', repo: 'repo', host: 'first.example' } },
      { ...args, prRepo: { owner: 'org', repo: 'repo', host: 'second.example' } },
      { ...args, sourceContext: source },
      {
        ...args,
        sourceContext: normalizeTaskSourceContext({
          provider: 'github',
          projectId: 'p',
          hostId: 'ssh:second'
        })
      },
      {
        ...args,
        sourceContext: normalizeTaskSourceContext({
          provider: 'github',
          projectId: 'other',
          hostId: 'ssh:first'
        })
      }
    ]
    expect(new Set(variants.map(getPRFileContentCacheKey)).size).toBe(variants.length)
  })

  it('bounds pending entries to 64 and rejects a late failure without evicting its replacement', async () => {
    let reject!: (error: Error) => void
    const finish: ((value: GitHubPRFileContents) => void)[] = []
    fetch.mockImplementation(
      () => new Promise<GitHubPRFileContents>((resolve) => finish.push(resolve))
    )
    fetch.mockReturnValueOnce(new Promise<GitHubPRFileContents>((_, fail) => (reject = fail)))
    const cache = createPRFileContentCache()
    const old = cache.loadPRFileContents(args)
    const rejected = expect(old).rejects.toThrow('old failure')
    const pending = Array.from({ length: 64 }, (_, index) =>
      cache.loadPRFileContents({ ...args, headSha: `revision-${index}` })
    )
    const replacement = cache.loadPRFileContents(args)
    expect(fetch).toHaveBeenCalledTimes(66)
    reject(new Error('old failure'))
    await rejected
    expect(cache.loadPRFileContents(args)).toBe(replacement)
    finish.forEach((resolve) => resolve(contents))
    await Promise.all([...pending, replacement])
  })

  it('evicts by UTF-8 bytes and retries a failed request', async () => {
    const cache = createPRFileContentCache()
    fetch.mockRejectedValueOnce(new Error('read failed'))
    await expect(cache.loadPRFileContents(args)).rejects.toThrow('read failed')
    fetch.mockResolvedValue({ ...contents, original: '😀😀', modified: 'éé' })
    await cache.loadPRFileContents(args)
    await cache.loadPRFileContents({ ...args, headSha: 'next' })
    await cache.loadPRFileContents(args)
    expect(fetch).toHaveBeenCalledTimes(4)
  })
})
