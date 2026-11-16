/** Reuse previously accepted business files through the original native+n8n asset consumer. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
const sha = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')
const sources = [
  ['style.md', 'outputs/xhs-note-20261011.md'],
  ['reused.md', 'outputs/weibo-script-20261011.md']
]
function call(workspace, request) {
  const result = spawnSync(
    process.env.ORCA_MEDIA_PYTHON ?? 'python3',
    ['-S', bridge, '--workspace', workspace],
    { input: JSON.stringify(request), encoding: 'utf8' }
  )
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout).value
}

export const assetsScenario = {
  name: 'assets',
  prepare(workspace) {
    const source = process.env.ORCA_N8N_EASEL_ASSETS_SOURCE
    assert(source, 'Supply a verified prior business output directory')
    mkdirSync(join(workspace, 'outputs'), { recursive: true })
    const copied = sources.map(([name, path]) => {
      const input = join(source, name)
      writeFileSync(join(workspace, path), readFileSync(input), { flag: 'wx' })
      return { path, sha256: sha(input) }
    })
    writeFileSync(join(workspace, 'source-before.json'), JSON.stringify(copied))
  },
  prompt(workspace) {
    return [
      '执行本地共享素材管理，不创作新媒体，不移动或删除文件，不发布/通知。',
      `工作区：${workspace}。outputs两份既有业务文案必须保留原始字节。`,
      `使用已配置Python ${process.env.ORCA_MEDIA_PYTHON ?? 'python3'} -S ${bridge} --workspace ${workspace} --request 'JSON对象'，直接argv传JSON。`,
      '该环境的here-document不能创建临时文件；不要使用heredoc、临时脚本或请求沙箱外执行。使用现有--request参数直接调用，保存回执可用Python -c并把文件写在本工作区。',
      '先调用assets.scan，保存完整value为scanResult。对扫描出的两个id调用assets.tag，add=["摄影","待选"]，保存两次value到tagResults数组。',
      '对两个相同id分别再调用assets.tag，add=["可复用"]，remove=["待选"]；把这两次value保存到finalTagResults数组。',
      '调用assets.search，query="三脚架"，platform="xiaohongshu"，assetType="note"，date="2026-10"，tags=["摄影","可复用"]；完整value保存outputs/search.json。',
      '调用assets.report，完整value保存outputs/report.json。不得手写索引、标签或模块统计结果。',
      '保存outputs/module-result.json，字段scanResult/tagResults/finalTagResults/searchResult/reportResult；后两项与相应JSON文件完全一致。',
      '根据真实返回自行写outputs/catalogue.md：列两份文案路径/类型/平台/日期/标签，解释为何只命中一份，展示实际数量/字节/分布。说明物理文件归档仍未迁入，不能表示已经移动或已发布。包含原材料摄影、三脚架与素材复用说明。',
      '结束前核对真实文件与字节；最终返回四份输出文件的绝对Markdown链接。不更换模型、创建Agent或安装依赖。'
    ].join('\n')
  },
  verify(workspace) {
    const before = JSON.parse(readFileSync(join(workspace, 'source-before.json'), 'utf8'))
    for (const item of before) {
      assert.equal(sha(join(workspace, item.path)), item.sha256)
    }
    const result = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    assert.equal(result.scanResult.total, 2)
    assert.equal(result.tagResults.length, 2)
    assert.equal(result.finalTagResults.length, 2)
    const indexed = call(workspace, { operation: 'assets.search' })
    assert.equal(indexed.total, 2)
    for (const entry of indexed.items) {
      assert.deepEqual(entry.tags, ['可复用', '摄影'])
      assert.equal(entry.sha256, `sha256:${sha(join(workspace, entry.path))}`)
    }
    const selected = call(workspace, {
      operation: 'assets.search',
      query: '三脚架',
      platform: 'xiaohongshu',
      assetType: 'note',
      date: '2026-10',
      tags: ['摄影', '可复用']
    })
    assert.equal(selected.total, 1)
    assert.deepEqual(result.searchResult, selected)
    assert.deepEqual(
      JSON.parse(readFileSync(join(workspace, 'outputs/search.json'), 'utf8')),
      selected
    )
    const report = call(workspace, { operation: 'assets.report' })
    assert.equal(report.total, 2)
    assert.deepEqual(report.types, { script: 1, note: 1 })
    assert.deepEqual(result.reportResult, report)
    assert.deepEqual(
      JSON.parse(readFileSync(join(workspace, 'outputs/report.json'), 'utf8')),
      report
    )
    const document = readFileSync(join(workspace, 'outputs/catalogue.md'), 'utf8')
    assert(document.length > 200 && document.includes('三脚架') && document.includes('摄影'))
    assert(
      document.includes('归档') && document.includes('xiaohongshu') && document.includes('weibo')
    )
    return {
      generatedSha256: sha(join(workspace, 'outputs/catalogue.md')),
      recipe: 'assets',
      artifacts: ['outputs/catalogue.md', 'outputs/search.json', 'outputs/report.json'].map(
        (path) => ({ path, sha256: sha(join(workspace, path)) })
      ),
      metadataPath: 'outputs/module-result.json',
      originalInputs: before,
      assetsWriter: 'existing .easel-studio/assets.json/content.lock',
      physicalArchiveImplemented: false,
      externalPublished: false
    }
  }
}
