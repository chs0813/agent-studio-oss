import { isAbsolute, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { validateStudioWorktreeLocation } from './studio-worktree-location'

it('validates host-local roots and stable ownership without changing repository defaults', () => {
  const location = {
    workspaceRoot: resolve('studio-member'),
    owner: { kind: 'agent', id: 'existing-agent' }
  } as const
  const validated = validateStudioWorktreeLocation(location)
  expect(isAbsolute(validated.workspaceRoot)).toBe(true)
  expect(validated.owner).toEqual(location.owner)
  expect(() => validateStudioWorktreeLocation({ ...location, workspaceRoot: 'relative' })).toThrow(
    'studio_worktree_root_invalid'
  )
  expect(() =>
    validateStudioWorktreeLocation({ ...location, owner: { kind: 'agent', id: '' } })
  ).toThrow()
})
