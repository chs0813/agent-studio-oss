// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import type { CustomRoleTemplateWrite } from '../../../../shared/role-library'
import type { WorkBuddyExpert } from '../../../../shared/workbuddy-expert'
import { WorkBuddyExpertField } from './WorkBuddyExpertField'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(() => cleanup())

const expert = (name: string): WorkBuddyExpert => ({
  key: `market/review/${name}`,
  team: 'Review',
  teamSize: 2,
  name,
  description: `${name} checks code`,
  summary: '',
  path: `/experts/${name}.md`
})

describe('picking a WorkBuddy expert team for a new Agent', () => {
  it('saves the whole team as one role and selects it', async () => {
    window.api = {
      ...window.api,
      managedAgents: {
        ...window.api?.managedAgents,
        workbuddyExperts: vi.fn(async () => [expert('Linter'), expert('Tester')])
      }
    }
    const snapshot = { ...emptyDirectoryGovernance(), projects: [] }
    const onSave = vi.fn(async (write: CustomRoleTemplateWrite) => ({
      ...snapshot,
      revision: 1,
      roleTemplates: [
        {
          id: 'custom.review',
          name: write.name,
          versions: [
            { version: '1', content: write.content, contentHash: 'c'.repeat(64), createdAt: 1 }
          ]
        }
      ]
    }))
    const onSelect = vi.fn()
    render(
      <WorkBuddyExpertField
        snapshot={snapshot}
        disabled={false}
        onSave={onSave}
        onSelect={onSelect}
      />
    )
    const select = await screen.findByLabelText('WorkBuddy expert')
    await waitFor(() => expect(screen.getByText(/Whole team: Review/)).toBeTruthy())
    fireEvent.change(select, { target: { value: 'team:Review' } })
    await waitFor(() => expect(onSelect).toHaveBeenCalled())
    const write = onSave.mock.calls[0]![0]
    expect(write.name).toBe('WorkBuddy · Review')
    expect(write.content).toContain('/experts/Linter.md')
    expect(write.content).toContain('/experts/Tester.md')
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ name: 'WorkBuddy · Review' })
  })
})
