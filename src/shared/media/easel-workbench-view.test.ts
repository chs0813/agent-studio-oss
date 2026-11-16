import { expect, it } from 'vitest'
import { EaselWorkbenchViewSchema } from './easel-workbench-view'

it('allows existing content forms and rejects duplicated Studio surfaces and action payloads', () => {
  expect(
    EaselWorkbenchViewSchema.safeParse({
      type: 'studio-easel-view',
      section: 'skills',
      skillId: 'data-report'
    }).success
  ).toBe(true)
  for (const section of ['conversation', 'workflows', 'dashboard', 'accounts']) {
    expect(EaselWorkbenchViewSchema.safeParse({ type: 'studio-easel-view', section }).success).toBe(
      false
    )
  }
  expect(
    EaselWorkbenchViewSchema.safeParse({
      type: 'studio-easel-view',
      section: 'assets',
      action: 'publish'
    }).success
  ).toBe(false)
})
