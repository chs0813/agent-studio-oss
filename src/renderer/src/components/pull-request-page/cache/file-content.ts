import { createPRFileContentCache } from '@/components/github/pr-file-content-cache'

export { getPRFileContentCacheKey } from '@/components/github/pr-file-content-cache'

// Why: the page evicts pending requests independently of the work-item dialog.
export const { loadPRFileContents, evictPRFileContentRequest } = createPRFileContentCache()
