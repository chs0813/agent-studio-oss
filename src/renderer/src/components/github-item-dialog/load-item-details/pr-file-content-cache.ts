import { createPRFileContentCache } from '@/components/github/pr-file-content-cache'

export { getPRFileContentCacheKey } from '@/components/github/pr-file-content-cache'

// Why: dialog content retains its own cache lifetime and does not share page invalidations.
export const { loadPRFileContents } = createPRFileContentCache()
