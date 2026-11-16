import { expect, it } from 'vitest'
import {
  STUDIO_TOOL_NAMES,
  StudioRolePermissionsSchema
} from '../../shared/studio-role-permissions'
import { registeredStudioTools, studioPermissionCatalog } from './studio-permission-catalog'

it('registers exactly one permission for every original Studio/Room tool and reuses its description', () => {
  expect(registeredStudioTools.map((tool) => tool.name).sort()).toEqual(
    Object.values(STUDIO_TOOL_NAMES).sort()
  )
  const catalog = studioPermissionCatalog([])
  for (const tool of registeredStudioTools) {
    const matches = catalog.filter((entry) => entry.toolNames.includes(tool.name))
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({
      id: tool.name,
      description: tool.description,
      defaultResolver: 'original_owner'
    })
  }
  expect(new Set(catalog.map((entry) => entry.id)).size).toBe(catalog.length)
})

it('keeps native controls, budgets and classified sensitive approvals with their original owners', () => {
  const adapters = ['claude', 'codex', 'grok', 'hermes', 'openclaw', 'opencode'].map(
    (id): [string, { supportsTools: boolean }] => [id, { supportsTools: id !== 'opencode' }]
  )
  const catalog = studioPermissionCatalog(adapters)
  for (const entry of catalog.filter((entry) =>
    ['execution', 'resources', 'sensitive'].includes(entry.group)
  )) {
    expect(entry.roleEditable).toBe(false)
    expect(entry.applicableSystems).toEqual([])
    expect(StudioRolePermissionsSchema.safeParse({ [entry.id]: 'allow' }).success).toBe(false)
  }
  expect(catalog.find((entry) => entry.id === 'room.invite')).toMatchObject({ roleEditable: true })
  expect(StudioRolePermissionsSchema.safeParse({ 'room.invite': 'approval' }).success).toBe(true)
})
