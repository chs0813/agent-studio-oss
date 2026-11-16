import { expect, test } from './helpers/orca-app'

test.describe('Studio mode cutover @studio', () => {
  test('enables state-preserving Studio mode in the Electron main process', async ({
    electronApp
  }) => {
    const studioMode = await electronApp.evaluate(() => process.env.ORCA_STUDIO_MODE)

    expect(studioMode).toBe('1')
  })
})
