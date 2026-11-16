import assert from 'node:assert/strict'
import { poll } from './easel-image-workflow-helpers.mjs'

/** Configure a separate business profile through the real workshop, not Agent settings. */
export async function prepareCreatorProfile(frame, profile) {
  const done = () =>
    poll(async () => (await frame.locator('#profile-status').innerText()).includes('Done'), 30_000)
  await frame.locator('[data-tab="profiles"]').click()
  await done()
  await frame.locator('#profile-name').fill(profile.name)
  await frame.locator('#profile-create').click()
  await done()
  await frame.locator('#profile-list').selectOption(profile.name)
  await done()
  for (const [filename, content] of Object.entries(profile.files)) {
    await frame.locator('#profile-file').selectOption(filename)
    await done()
    await frame.locator('#profile-content').fill(content)
    await frame.locator('#profile-save').click()
    await done()
    assert.equal(await frame.locator('#profile-content').inputValue(), content)
  }
  await frame.locator('#profile-select').click()
  await done()
  assert((await frame.locator('#profile-selection').innerText()).includes(profile.name))
}
