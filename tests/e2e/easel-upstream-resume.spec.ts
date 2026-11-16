import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test('hidden bundled Easel resumes real checkpoints with an invalid external Easel root', async ({
  testRepoPath
}, info) => {
  test.skip(
    process.platform === 'win32',
    'The fault-injection fixture uses a POSIX executable shim'
  )
  test.setTimeout(180_000)
  await mkdir(info.outputDir, { recursive: true })
  const ffmpeg = execFileSync('which', ['ffmpeg'], { encoding: 'utf8' }).trim()
  const wrapper = join(info.outputDir, 'ffmpeg-test-shim')
  const marker = join(info.outputDir, 'interrupted')
  await writeFile(
    wrapper,
    `#!/usr/bin/env python3
import os,sys
from pathlib import Path
marker=Path(${JSON.stringify(marker)})
if '-loop' in sys.argv and any(arg.endswith('/blue.png') for arg in sys.argv) and not marker.exists():
    marker.write_text('interrupted second real shot')
    print('intentional interruption after first verified shot',file=sys.stderr)
    sys.exit(7)
os.execv(${JSON.stringify(ffmpeg)},[${JSON.stringify(ffmpeg)},*sys.argv[1:]])
`
  )
  await chmod(wrapper, 0o700)
  const session = createRestartSession(info, {
    ORCA_BACKGROUND_LAUNCH: '1',
    ORCA_EASEL_VIDEO_FFMPEG: wrapper,
    EASEL_ROOT: '/missing-deleted-easel-installation',
    ...(process.env.ORCA_MEDIA_PYTHON ? { ORCA_MEDIA_PYTHON: process.env.ORCA_MEDIA_PYTHON } : {})
  })
  const repo = await cloneEaselTestWorkspace(testRepoPath, join(session.userDataDir, 'workspace'))
  const current = await session.launch()
  try {
    const workspace = await openEaselWorkshop(current.page, repo)
    for (const color of ['red', 'blue']) {
      execFileSync(ffmpeg, [
        '-y',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        `color=c=${color}:s=64x64`,
        '-frames:v',
        '1',
        join(workspace, `${color}.png`)
      ])
    }
    const frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="services"]').click()
    await expect(frame.locator('#easel-upstream-version')).toContainText('5a597e5f')
    await expect(frame.locator('#easel-upstream-version')).toContainText('2026-10-25')
    await current.page.screenshot({ path: info.outputPath('bundled-version.png') })
    await frame.locator('[data-tab="skills"]').click()
    await frame.locator('#skill-query').fill('record-card')
    await frame.locator('#skill-refresh').click()
    await expect(frame.locator('#skill-status')).toContainText('Done')
    await frame.locator('#skill-list').selectOption('skill-record-card')
    await expect(frame.locator('#skill-task')).toBeVisible()
    await expect(frame.locator('#skill-api-status')).toContainText('No required API configuration')
    await expect(frame.locator('#skill-content')).toContainText('card.py')
    await current.page.screenshot({ path: info.outputPath('bundled-record-card.png') })
    await frame.locator('[data-tab="production"]').click()
    await frame.locator('#sv-size').fill('64x64')
    await frame.locator('#sv-shots').fill(
      JSON.stringify(
        ['red', 'blue'].map((color) => ({
          imagePath: `${color}.png`,
          duration: 0.4,
          motion: 'static'
        }))
      )
    )
    await frame.locator('#sv-output').fill('outputs/upstream-resume/final.mp4')
    await frame.locator('#sv-resume').check()
    await frame.locator('#sv-submit').click()
    await expect(frame.locator('#sv-message')).toContainText('intentional interruption', {
      timeout: 60_000
    })
    expect(await readFile(marker, 'utf8')).toContain('interrupted')
    await current.page.screenshot({ path: info.outputPath('interrupted-real-video.png') })
    await frame.locator('#sv-submit').click()
    await expect(frame.locator('#production-details')).toContainText('已核验并复用分镜 1/2', {
      timeout: 60_000
    })
    const output = join(workspace, 'outputs/upstream-resume/final.mp4')
    const bytes = await readFile(output)
    expect(bytes.length).toBeGreaterThan(0)
    execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-i', output, '-f', 'null', '-'])
    await writeFile(info.outputPath('resumed.mp4'), bytes)
    await writeFile(
      info.outputPath('resumed-output-check.json'),
      `${JSON.stringify(
        {
          bytes: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'),
          decoded: true,
          reusedVerifiedFirstShot: true,
          externalEaselRoot: '/missing-deleted-easel-installation'
        },
        null,
        2
      )}\n`
    )
    await current.page.screenshot({ path: info.outputPath('resumed-real-video.png') })
    expect(
      await current.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().every((window) => !window.isVisible())
      )
    ).toBe(true)
  } finally {
    await session.close(current.app)
    await session.dispose()
  }
})
