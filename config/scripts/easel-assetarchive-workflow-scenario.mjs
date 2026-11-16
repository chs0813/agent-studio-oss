import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const sources = [
  ['style.md', 'outputs/drafts/xhs-note-20261011.md'],
  ['reused.md', 'outputs/drafts/weibo-script-20261011.md']
]
export const assetarchiveScenario = {
  name: 'assetarchive',
  prepare(workspace) {
    const source = process.env.ORCA_N8N_EASEL_ASSETS_SOURCE
    assert(source, 'Use the verified prior business output directory')
    mkdirSync(join(workspace, 'outputs/drafts'), { recursive: true })
    const before = sources.map(([name, path]) => {
      writeFileSync(join(workspace, path), readFileSync(join(source, name)), { flag: 'wx' })
      return { path, sha256: sha(join(workspace, path)) }
    })
    symlinkSync('drafts/xhs-note-20261011.md', join(workspace, 'outputs/xhs-alias.md'))
    writeFileSync(join(workspace, 'source-before.json'), JSON.stringify(before))
  },
  prompt(workspace) {
    return [
      `在工作区 ${workspace} 整理两份既有业务文案，已授权移动未被引用的 drafts 素材；不发布、通知、安装或改 Agent 配置。`,
      '必须使用原生 easel_assets 工具，不运行 Python 归档、不手写索引、不设置私有字段。',
      '先 action=scan；随后给两个素材 id 加标签 ["摄影","可复用"]。',
      'action=archive,path="drafts",apply=false 取得真实预览。xhs 文件已有别名，应 protected；weibo 应 move。',
      '仅使用当前预览 expectedPlanHash，action=archive,path="drafts",apply=true。核对 moved=1、failures 为空。',
      '再 action=list 查询归档后的原素材 id、标签和路径；action=archive,path="drafts" 再预览，确认没有剩余可移动文件。',
      '把真实 value 依次保存 outputs/module-result.json，字段 scanResult、previewResult、applyResult、listResult、afterResult。工具返回 value 若有外层 content 包装，请提取完整 Easel 结果的 value，不伪造统计。',
      '用 Python -c 或已有写文件能力将回执保存在工作区；不要使用 heredoc 或请求沙箱外执行。',
      '写 outputs/archive.md（至少200字），引用摄影/三脚架内容，列原/新路径、实际 id/标签和 SHA，说明别名保护、预览授权、同名不覆盖，不能称全部历史/在途迁移已完成。',
      '最终只链接 outputs/archive.md、outputs/module-result.json；不把原素材链接当作新交付，避免改变原引用契约。'
    ].join('\n')
  },
  verify(workspace) {
    const before = JSON.parse(readFileSync(join(workspace, 'source-before.json'), 'utf8'))
    const result = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    assert.equal(result.scanResult.total, 2)
    assert.equal(result.previewResult.referenceCheck, 'verified')
    assert.equal(result.previewResult.plannedMoves, 1)
    assert.equal(result.applyResult.moved, 1)
    assert.deepEqual(result.applyResult.failures, [])
    const indexed = JSON.parse(readFileSync(join(workspace, '.easel-studio/assets.json'), 'utf8'))
    for (const item of before) {
      const original = result.scanResult.items.find((entry) => entry.path === item.path)
      assert(original)
      const current = indexed.assets.find((entry) => entry.id === original.id)
      assert(current)
      assert.deepEqual(current.tags, ['可复用', '摄影'])
      assert.equal(sha(join(workspace, current.path)), item.sha256)
      if (item.path.includes('weibo')) {
        assert.equal(current.path, 'outputs/2026-10-11/weibo/script/weibo-script-20261011.md')
        assert.equal(existsSync(join(workspace, item.path)), false)
      } else {
        assert.equal(current.path, item.path)
        assert.equal(sha(join(workspace, 'outputs/xhs-alias.md')), item.sha256)
      }
      assert(
        result.listResult.items.some(
          (entry) => entry.id === current.id && entry.path === current.path
        )
      )
    }
    assert.equal(result.afterResult.plannedMoves, 0)
    const report = readFileSync(join(workspace, 'outputs/archive.md'), 'utf8')
    assert(report.length >= 200 && report.includes('三脚架') && report.includes('摄影'))
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert(calls.filter((call) => call.operation === 'assets.organize').length >= 3)
    return {
      generatedSha256: sha(join(workspace, 'outputs/archive.md')),
      recipe: 'assetarchive',
      artifacts: [
        { path: 'outputs/archive.md', sha256: sha(join(workspace, 'outputs/archive.md')) }
      ],
      metadataPath: 'outputs/module-result.json',
      originalInputs: before,
      physicalArchiveImplemented: true,
      preservedAlias: true,
      moved: 1,
      externalPublished: false
    }
  }
}
