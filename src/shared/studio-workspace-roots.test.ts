import { expect, it } from 'vitest'
import { StudioWorkspaceRootsSchema } from './studio-workspace-roots'

it('accepts host-qualified absolute roots and rejects local expansion or ambiguous hosts', () => {
  expect(
    StudioWorkspaceRootsSchema.parse({
      local: '/home/user/Studio',
      'ssh:server': 'C:\\Users\\worker\\Studio'
    })
  ).toHaveProperty('ssh:server')
  for (const roots of [
    { local: '~/Studio' },
    { local: 'relative/Studio' },
    { 'runtime:env': '/studio' },
    { unknown: '/studio' },
    { local: '/studio\0' }
  ]) {
    expect(StudioWorkspaceRootsSchema.safeParse(roots).success).toBe(false)
  }
  expect(StudioWorkspaceRootsSchema.parse({})).toEqual({})
})
