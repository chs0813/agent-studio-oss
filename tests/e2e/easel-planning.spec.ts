import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from './helpers/orca-app'
import { createRestartSession } from './helpers/orca-restart'
import { createEaselLegacyFixture, easelSourceFingerprints } from './helpers/easel-legacy-fixture'
import { openEaselWorkshop } from './helpers/easel-workshop-open'
import { cloneEaselTestWorkspace } from './helpers/easel-workspace-fixture'

test('imports original calendar and ideas, edits through the hidden panel, restarts and preserves later edits on rollback', async ({
  testRepoPath
}, testInfo) => {
  const session = createRestartSession(testInfo, {
    ORCA_BACKGROUND_LAUNCH: '1',
    PYTHONUTF8: '0',
    PYTHONIOENCODING: 'ascii'
  })
  const repoPath = await cloneEaselTestWorkspace(
    testRepoPath,
    join(session.userDataDir, 'workspace')
  )
  let current = await session.launch()
  const source = join(session.userDataDir, 'legacy-source')
  try {
    await createEaselLegacyFixture(source)
    const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    const schedule = [
      {
        id: 'old-published',
        title: '旧发布',
        date,
        platform: '小红书',
        status: 'published',
        source: 'publish-page',
        url: 'https://example.com/post',
        note: '原文',
        original_ref: 'post-reference'
      },
      {
        id: 'old-event',
        title: '课程活动',
        date,
        kind: 'event',
        status: 'idea',
        event_type: '行业',
        end_date: date,
        source: 'manual',
        note: '299元'
      }
    ]
    const ideas = [
      {
        id: 'old-idea',
        title: '旧课程选题',
        note: '每周二20:00，共4节，299元。',
        source: 'https://example.com/research',
        status: 'pending',
        created: 1700000000
      }
    ]
    await writeFile(join(source, 'outputs/_schedule.json'), JSON.stringify(schedule))
    await writeFile(join(source, 'outputs/_ideas.json'), JSON.stringify(ideas))
    const before = await easelSourceFingerprints(source)
    const workspace = await openEaselWorkshop(current.page, repoPath)
    await current.app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, source)
    let frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="migrations"]').click()
    await expect(frame.locator('#migration-status')).toHaveText('已完成 · Done')
    await frame.locator('#migration-choose').click()
    await expect(frame.locator('#migration-detail')).toContainText('新增 New 7')
    await frame.locator('#migration-apply').click()
    await expect(frame.locator('#migration-detail')).toContainText('applied')
    await frame.locator('[data-tab="planning"]').click()
    await expect(frame.locator('#planning-status')).toHaveText('已完成 · Done')
    let idea = frame.locator('.planning-row').filter({ hasText: '旧课程选题' })
    await expect(idea).toContainText('https://example.com/research')
    await idea.getByRole('button', { name: '发布前检查 · Check', exact: true }).click()
    await expect(frame.locator('#planning-checks')).toContainText('旧课程选题 · 通过 · OK')
    const checks = JSON.parse(
      await readFile(join(workspace, 'outputs/_publish_checks.json'), 'utf8')
    )
    expect(checks).toEqual([
      expect.objectContaining({ category: 'ideas', title: '旧课程选题', verdict: 'ok' })
    ])
    await idea.getByRole('button', { name: '推进状态 · Advance', exact: true }).click()
    await expect(frame.locator('#planning-items')).toContainText('进行中 · Doing')
    await expect
      .poll(
        async () =>
          JSON.parse(await readFile(join(workspace, 'outputs/_ideas.json'), 'utf8'))[0].status
      )
      .toBe('doing')
    idea = frame.locator('.planning-row').filter({ hasText: '旧课程选题' })
    await idea.getByRole('button', { name: '加入日历 · Schedule', exact: true }).click()
    await expect(frame.locator('#planning-status')).toHaveText('已完成 · Done')
    await frame.locator('#planning-mode').selectOption('schedule')
    await expect(frame.locator('#planning-count')).toHaveText('3 / 3')
    await expect(frame.locator('#planning-calendar')).toContainText('课程活动')
    await frame.locator('#planning-kind').selectOption('event')
    await expect(frame.locator('#planning-count')).toHaveText('1 / 1')
    await frame
      .locator('.planning-row')
      .getByRole('button', { name: '编辑 · Edit', exact: true })
      .click()
    await expect(frame.locator('#planning-event-type')).toHaveValue('行业')
    await expect(frame.locator('#planning-end-date')).toHaveValue(date)
    await frame.locator('#planning-title').fill('已编辑活动')
    await frame.locator('#planning-save').click()
    await expect(frame.locator('#planning-items')).toContainText('已编辑活动')
    await frame.locator('#planning-kind').selectOption('')
    await expect(frame.locator('#planning-count')).toHaveText('3 / 3')
    await frame.locator('#planning-platform-filter').fill('xiaohongshu')
    await frame.locator('#planning-platform-filter').dispatchEvent('change')
    await expect(frame.locator('#planning-count')).toHaveText('1 / 1')
    await expect(frame.locator('#planning-items')).toContainText('https://example.com/post')
    await frame.locator('#planning-platform-filter').fill('')
    await frame.locator('#planning-platform-filter').dispatchEvent('change')
    await expect(frame.locator('#planning-count')).toHaveText('3 / 3')
    await frame.locator('#planning-month-next').click()
    await expect(frame.locator('#planning-count')).toHaveText('0 / 0')
    await frame.locator('#planning-month-prev').click()
    await expect(frame.locator('#planning-count')).toHaveText('3 / 3')
    await frame.locator('#planning-context').click()
    await expect(frame.locator('#planning-status')).toHaveText('已完成 · Done')
    await expect(frame.locator('#planning-context-output')).toContainText('已编辑活动')
    await expect(frame.locator('#planning-context-output')).toContainText(
      '近期已发布 Recent published: 1'
    )
    await current.page.screenshot({ path: testInfo.outputPath('easel-calendar.png') })
    await session.close(current.app)
    current = await session.launch()
    await openEaselWorkshop(current.page, repoPath)
    frame = current.page.frameLocator('iframe[title="Easel"]')
    await frame.locator('[data-tab="planning"]').click()
    await expect(frame.locator('#planning-items')).toContainText('旧课程选题')
    await frame.locator('#planning-mode').selectOption('schedule')
    await expect(frame.locator('#planning-calendar')).toContainText('已编辑活动')
    await expect(frame.locator('#planning-checks')).toContainText('旧课程选题 · 通过 · OK')
    const stored = JSON.parse(await readFile(join(workspace, 'outputs/_schedule.json'), 'utf8'))
    expect(stored.find((item: { id: string }) => item.id === 'old-published')).toEqual(schedule[0])
    await frame.locator('[data-tab="migrations"]').click()
    await expect(frame.locator('#migration-detail')).toContainText('applied')
    await frame.locator('#migration-rollback').click()
    await expect(frame.locator('#migration-status')).toContainText('later changes')
    await expect(frame.locator('#migration-detail')).toContainText('applied')
    expect(await easelSourceFingerprints(source)).toEqual(before)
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
