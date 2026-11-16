// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { projectHostSetupProjectionFromRepos } from '../../../../shared/project-host-setup-projection'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import type { Repo } from '../../../../shared/repo-types'
import { externalImport } from './external-task-ticket.fixture'
import { ExternalTaskTicketFields } from './ExternalTaskTicketFields'
const target: Repo = {
  id: 'target-repo',
  path: '/target',
  displayName: 'Target',
  badgeColor: 'blue',
  addedAt: 0,
  kind: 'git'
}
const projection = projectHostSetupProjectionFromRepos([target])
beforeEach(async () => {
  await i18n.changeLanguage('en')
  useAppStore.setState({
    repos: [target],
    projects: [...projection.projects],
    projectHostSetups: [...projection.setups]
  })
})
afterEach(cleanup)
it('selects the original registered execution Project/repo independently from the unmodified external source and original department/role', async () => {
  const submit = vi.fn()
  render(
    <ExternalTaskTicketFields
      selection={externalImport}
      directory={{
        ...emptyDirectoryGovernance(),
        projects: [],
        roles: [{ id: 'engineer', name: 'Engineer', responsibilities: '' }],
        organizationUnits: [{ id: 'dev', name: 'Development', kind: 'department', parentId: null }]
      }}
      onSubmit={submit}
    />
  )
  await userEvent.click(screen.getByRole('combobox', { name: 'Receiving department' }))
  await userEvent.click(screen.getByRole('option', { name: 'Development' }))
  await userEvent.click(screen.getByRole('combobox', { name: 'Responsible role' }))
  await userEvent.click(screen.getByRole('option', { name: 'Engineer' }))
  await userEvent.click(screen.getByRole('combobox', { name: 'Execution Project' }))
  await userEvent.click(screen.getByRole('option', { name: 'Target' }))
  await userEvent.click(screen.getByRole('combobox', { name: '' }))
  await userEvent.click(screen.getByRole('button', { name: /Target/ }))
  fireEvent.change(screen.getByLabelText('Goal (optional)'), {
    target: { value: 'Deliver fixed result' }
  })
  fireEvent.change(screen.getByLabelText('Acceptance criteria (optional)'), {
    target: { value: 'Review passed' }
  })
  await userEvent.click(screen.getByRole('button', { name: 'Convert to work order' }))
  await waitFor(() => expect(submit).toHaveBeenCalledTimes(1))
  expect(submit).toHaveBeenCalledWith({
    ...externalImport,
    department: 'Development',
    assignee: { kind: 'role', roleId: 'engineer' },
    projectRef: { projectId: projection.projects[0].id, repoId: 'target-repo' },
    goal: 'Deliver fixed result',
    acceptance: 'Review passed'
  })
})
