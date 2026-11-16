// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyDirectoryGovernance,
  type ManagedAgentStructureWrite
} from '../../../../shared/managed-agent-directory-types'
import type { OrganizationUnit } from '../../../../shared/managed-agent-structure-types'
import { DepartmentRoutines } from './DepartmentRoutines'
import type * as I18n from '@/i18n/i18n'

vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof I18n>()),
  i18n: { language: 'en' },
  translate: (_key: string, fallback: string) => fallback
}))
afterEach(cleanup)

const unit: OrganizationUnit = {
  id: 'bd',
  name: 'BD',
  kind: 'department',
  parentId: null,
  function: 'business_development'
}

describe('department routines panel', () => {
  it('adds the suggested weekly scouting with automatic review, then switches it to manual', async () => {
    const save = vi.fn(async (_write: ManagedAgentStructureWrite) => undefined)
    const snapshot = { ...emptyDirectoryGovernance(), projects: [], organizationUnits: [unit] }
    const rendered = render(
      <DepartmentRoutines snapshot={snapshot} unit={unit} disabled={false} onSave={save} />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add suggested routines' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const added = save.mock.calls[0]![0].organizationUnits[0]!.routines!
    expect(added).toEqual([
      expect.objectContaining({ schedule: '0 9 * * 1', review: 'auto', enabled: true })
    ])
    rendered.unmount()
    const saved = { ...unit, routines: added }
    render(
      <DepartmentRoutines
        snapshot={{ ...snapshot, organizationUnits: [saved] }}
        unit={saved}
        disabled={false}
        onSave={save}
      />
    )
    expect(screen.queryByRole('button', { name: 'Add suggested routines' })).toBeNull()
    fireEvent.change(screen.getByLabelText('Review'), { target: { value: 'manual' } })
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(save.mock.calls[1]![0].organizationUnits[0]!.routines![0]!.review).toBe('manual')
  })
})
