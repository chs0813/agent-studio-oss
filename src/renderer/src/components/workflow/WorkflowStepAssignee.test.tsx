// @vitest-environment happy-dom
import { useState } from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@/i18n/i18n'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import type { WorkflowNodeDefinitionV2 } from '../../../../shared/agent-studio/workflow-v2-types'
import { WorkflowStepAssignee } from './WorkflowStepAssignee'

const directory: Pick<ManagedAgentDirectorySnapshot, 'roles' | 'organizationUnits'> = {
  roles: [{ id: 'writer', name: 'Writer', responsibilities: '' }],
  organizationUnits: [{ id: 'dev', name: 'Development', kind: 'department', parentId: null }]
}
const node: WorkflowNodeDefinitionV2 = {
  id: 'task',
  type: 'agent_task',
  typeVersion: 1,
  title: 'Write',
  config: {
    target: { mode: 'role', roleId: 'writer' },
    promptTemplate: 'Keep original instructions'
  }
}
beforeEach(async () => {
  await i18n.changeLanguage('en')
})
afterEach(cleanup)

describe('workflow assignment uses original organization IDs', () => {
  it('changes a role step to a department without discarding its other native configuration', async () => {
    const changed = vi.fn()
    function Editor() {
      const [value, setValue] = useState(node)
      return (
        <WorkflowStepAssignee
          node={value}
          agents={[]}
          directory={directory}
          disabled={false}
          onChange={(config) => {
            changed(config)
            setValue({ ...value, config })
          }}
        />
      )
    }
    render(<Editor />)
    expect(changed).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('combobox', { name: 'Assign by' }))
    await userEvent.click(screen.getByRole('option', { name: 'Department' }))
    await userEvent.click(screen.getByRole('combobox', { name: 'Assigned to' }))
    await userEvent.click(screen.getByRole('option', { name: 'Development' }))
    expect(changed).toHaveBeenLastCalledWith({
      ...node.config,
      target: { mode: 'department', unitId: 'dev' }
    })
  })

  it('keeps an unavailable original assignee visible without replacing it or writing anything', () => {
    const changed = vi.fn()
    render(
      <WorkflowStepAssignee
        node={{ ...node, config: { target: { mode: 'role', roleId: 'old-post' } } }}
        directory={null}
        agents={[]}
        disabled
        onChange={changed}
      />
    )
    expect(screen.getByText('old-post')).toBeTruthy()
    expect(screen.getAllByRole('combobox').every((value) => value.hasAttribute('disabled'))).toBe(
      true
    )
    expect(changed).not.toHaveBeenCalled()
  })
})
