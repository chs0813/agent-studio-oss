// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../../../shared/managed-agent-directory-types'
import { ManagedAgentUnplacedPanel } from './ManagedAgentUnplacedPanel'

const { placeInDepartment } = vi.hoisted(() => ({ placeInDepartment: vi.fn() }))
vi.mock('./managed-agent-department-placement', () => ({ placeInDepartment }))
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)

it.each([undefined, 4])(
  'appoints an unplaced Agent using its profile revision %s rather than the directory revision',
  async (profileRevision) => {
    const agentId = 'department-appointment-fixture'
    const snapshot: ManagedAgentDirectorySnapshot = {
      ...emptyDirectoryGovernance(),
      projects: [],
      revision: 17,
      organizationUnits: [
        { id: 'dev', name: 'Development', kind: 'department', parentId: null, roomId: 'room-dev' }
      ],
      profiles:
        profileRevision === undefined
          ? []
          : [
              {
                agentId,
                revision: profileRevision,
                assignments: [{ projectId: null, roleIds: [], responsibilities: '' }]
              }
            ]
    }
    placeInDepartment.mockResolvedValue({ postId: 'engineer', snapshot })
    const saveProfile = vi.fn(async (value) => {
      if (value.expectedRevision !== (profileRevision ?? 0)) {
        throw new Error('managed_agent_profile_revision_conflict')
      }
      return snapshot
    })
    Object.defineProperty(window, 'api', {
      configurable: true,
      value: { managedAgents: { saveProfile } }
    })
    const onPlaced = vi.fn(async () => {})
    render(
      <ManagedAgentUnplacedPanel
        snapshot={snapshot}
        agents={[
          {
            id: agentId,
            system: 'codex',
            displayName: 'Department appointment fixture',
            workspaceId: 'global-floating-terminal',
            workspacePath: null,
            createdAt: '',
            lastOpenedAt: null,
            tabId: null
          }
        ]}
        disabled={false}
        onPlaced={onPlaced}
      />
    )
    fireEvent.click(screen.getByRole('button'))
    await waitFor(() => expect(onPlaced).toHaveBeenCalledOnce())
    expect(saveProfile).toHaveBeenCalledWith(
      expect.objectContaining({ agentId, expectedRevision: profileRevision ?? 0 })
    )
  }
)
