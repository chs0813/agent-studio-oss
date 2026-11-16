import { createRoot } from 'react-dom/client'
import { N8nReviewTaskPanel } from '../../src/renderer/src/components/workflow-n8n/N8nReviewTaskPanel'
import type {
  N8nReviewTaskApi,
  N8nReviewTaskCreate
} from '../../src/shared/workflow-n8n-review-task'

const element = document.getElementById('review-root')
if (!element) {
  throw new Error('review_root_required')
}
const root = createRoot(element)
let attempts = 0
const api: N8nReviewTaskApi = {
  list: async () => [],
  options: async () => ({
    projects: [{ id: 'ui-only-project', name: 'Isolated UI project' }],
    rooms: [
      {
        id: 'ui-only-room',
        title: 'Isolated UI Room',
        members: [
          {
            id: 'installed-codex-ui-seed',
            name: 'Retained executor',
            system: 'codex',
            available: true,
            coordinatorAvailable: true
          },
          {
            id: 'installed-grok-ui-seed',
            name: 'Retained reviewer',
            system: 'grok',
            available: true,
            coordinatorAvailable: false
          },
          {
            id: 'ui-only-coordinator',
            name: 'UI fixture coordinator',
            system: 'codex',
            available: true,
            coordinatorAvailable: true
          }
        ]
      }
    ]
  }),
  create: async () => {
    attempts++
    throw new Error('ui_fixture_must_never_dispatch')
  },
  resume: async () => {
    throw new Error('ui_fixture_must_never_resume')
  }
}
Object.assign(window, {
  reviewUiProof: {
    mount: (
      draft: Pick<N8nReviewTaskCreate, 'title' | 'prompt' | 'reviewCriteria' | 'executorAgentId'>
    ) =>
      root.render(
        <N8nReviewTaskPanel
          initialTask={draft}
          api={api}
          openExecution={() => {
            throw new Error('ui_fixture_must_never_open_execution')
          }}
        />
      ),
    attempts: () => attempts
  }
})
