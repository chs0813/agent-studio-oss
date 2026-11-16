import { it } from 'vitest'
import { REVIEW_CANARY_BUSINESS_TIMEOUT_MS } from './native-workflow-review-canary-watchdog'

it.skipIf(process.env.ORCA_REAL_EASEL_REVIEW !== '1')(
  'delivers original Easel preflight through the product n8n owner after independent rework',
  async () => {
    await import('./easel-review-live-acceptance')
  },
  REVIEW_CANARY_BUSINESS_TIMEOUT_MS + 60000
)
