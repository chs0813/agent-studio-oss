import { describe, expect, it } from 'vitest'
import { emptyDirectoryGovernance } from '../../../../shared/managed-agent-directory-types'
import { layoutStructureTree } from './managed-agent-structure-tree-layout'

const snapshot = (
  units: { id: string; parentId: string | null }[],
  roles: { id: string; organizationUnitId?: string }[]
) => ({
  ...emptyDirectoryGovernance(),
  projects: [],
  organizationUnits: units.map((unit) => ({ ...unit, name: unit.id, kind: 'department' as const })),
  roles: roles.map((role) => ({ ...role, name: role.id, responsibilities: '' }))
})

describe('top-down structure layout', () => {
  it('centres a parent above its children, one level per depth', () => {
    const layout = layoutStructureTree(
      snapshot(
        [
          { id: 'group', parentId: null },
          { id: 'dept', parentId: 'group' }
        ],
        [
          { id: 'a', organizationUnitId: 'dept' },
          { id: 'b', organizationUnitId: 'dept' },
          { id: 'c', organizationUnitId: 'dept' }
        ]
      )
    )
    expect(layout.get('role:a')).toEqual({ x: 0, y: 340 })
    expect(layout.get('role:c')).toEqual({ x: 500, y: 340 })
    expect(layout.get('unit:dept')).toEqual({ x: 250, y: 170 })
    expect(layout.get('unit:group')).toEqual({ x: 250, y: 0 })
  })

  it('keeps positions without a unit on the canvas and survives a parent cycle', () => {
    const layout = layoutStructureTree(
      snapshot(
        [
          { id: 'group', parentId: null },
          { id: 'x', parentId: 'y' },
          { id: 'y', parentId: 'x' }
        ],
        [{ id: 'loose' }]
      )
    )
    expect(layout.get('role:loose')).toEqual({ x: 250, y: 170 })
    expect(layout.has('unit:x')).toBe(true)
    expect(layout.has('unit:y')).toBe(true)
  })
})
