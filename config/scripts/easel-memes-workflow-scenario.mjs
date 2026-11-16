/** Real native requests; synthetic source image, original layout semantics, read-only cold checks. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { imageMemeRequestSchema } from '../../src/shared/media/image-memes.ts'

const modules = resolve('resources/plugins/launch/agent-studio.easel/modules')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
function python(args, input) {
  const result = spawnSync(process.env.ORCA_MEDIA_PYTHON ?? 'python3', ['-B', ...args], {
    input: input === undefined ? undefined : JSON.stringify(input),
    encoding: 'utf8',
    timeout: 60_000
  })
  assert.equal(result.status, 0, result.stderr)
  return result.stdout
}
function request(workspace, module, fields) {
  return JSON.parse(python([join(modules, module), '--workspace', workspace], fields))
}
function plan(workspace) {
  const value = JSON.parse(readFileSync(join(workspace, 'meme-plan.json'), 'utf8'))
  assert.equal(sha(readFileSync(join(workspace, 'input.png'))), value.inputSha256)
  assert.equal(sha(readFileSync(join(workspace, 'meme-task.md'))), value.taskSha256)
  assert.equal(
    sha(readFileSync(join(modules, 'vendor/skills/meme-generator/SKILL.md'))),
    value.skillSha256
  )
  assert.equal(
    sha(readFileSync(join(modules, 'vendor/shared/scripts/meme_ops.py'))),
    value.moduleHash
  )
  return value
}
const inspectLayouts = `
import json,sys
from pathlib import Path
from PIL import Image,ImageChops
root=Path(sys.argv[1]); requests=json.loads(sys.stdin.read())
with Image.open(root/'input.png') as source: base=source.convert('RGB')
for request in requests:
 with Image.open(root/request['outputPath']) as image:
  assert image.mode=='RGB' and image.width==base.width
  if request['layout']=='overlay':
   assert image.size==base.size and ImageChops.difference(image,base).getbbox()
  else:
   assert image.height>base.height
   y=image.height-base.height if request['layout']=='top-bar' else 0
   assert ImageChops.difference(image.crop((0,y,image.width,y+base.height)),base).getbbox() is None
   bar=image.crop((0,0,image.width,y)) if y else image.crop((0,base.height,image.width,image.height))
   assert ImageChops.difference(bar,Image.new('RGB',bar.size,'white')).getbbox()
print('original layout and real text pixels verified')
`

export const memesScenario = {
  prepare(workspace) {
    python([
      '-c',
      "from PIL import Image; import sys; p=sys.argv[1]; im=Image.open(p).convert('RGB'); im.resize((720,450)).save(p)",
      join(workspace, 'input.png')
    ])
    const requests = ['overlay', 'top-bar', 'bottom-bar'].map((layout) =>
      imageMemeRequestSchema.parse({
        operation: 'meme',
        inputPath: 'input.png',
        outputPath: `outputs/${layout}.png`,
        layout,
        ...(layout === 'overlay'
          ? { top: '当素材准备终于完成', bottom: '先检查，再进入发布前准备' }
          : { caption: 'Easel · 当你复用同一工作流' })
      })
    )
    const task = request(workspace, 'content_bridge.py', {
      operation: 'skills.prepare',
      name: 'meme-generator',
      input:
        '按原技能制作 overlay/top-bar/bottom-bar 三种中文表情包，仅发布前素材准备，不对外发布。'
    })
    assert(task.value.prompt.includes('按需下载官方Noto'))
    writeFileSync(join(workspace, 'meme-task.md'), task.value.prompt)
    writeFileSync(
      join(workspace, 'meme-plan.json'),
      JSON.stringify({
        requests,
        inputSha256: sha(readFileSync(join(workspace, 'input.png'))),
        taskSha256: sha(readFileSync(join(workspace, 'meme-task.md'))),
        skillSha256: sha(readFileSync(join(modules, 'vendor/skills/meme-generator/SKILL.md'))),
        moduleHash: sha(readFileSync(join(modules, 'vendor/shared/scripts/meme_ops.py')))
      })
    )
  },
  prompt(workspace) {
    return [
      `在 ${workspace} 完整阅读 meme-task.md、meme-plan.json，按 requests 顺序完成原三种布局的实际中文表情包。`,
      '只用本会话原生 easel_image_edit，参数与 plan.requests 完全一致。工具返回本身即完整 image 结果，不是 content 的 value 信封。不要用 shell/Pillow 另画、直接运行原脚本、复制图、改输入/task/plan 或虚构哈希和工具成功。',
      '逐次将实际完整返回保存 outputs/module-result.json，格式 {"results":[完整返回,...]}。outputs/meme-preparation.md 说明 overlay/top-bar/bottom-bar 的用途、返回的真实路径/尺寸/字节数，原 RGB 输出不保留透明背景，明确未对外发布。',
      '任一步失败如实停止。复用既有 Agent，不安装包或新解释器，不启动 Easel 服务，不修改全局配置；下载字体仅由共享模块在缺失时按需执行。',
      '回复完成前必须检查五个文件实际存在：三张 PNG、outputs/module-result.json、outputs/meme-preparation.md。准备说明写成简短 Markdown 即可，列三布局用途与实测尺寸/字节数，明确 RGB、不保留透明、未对外发布；不能只口头说明而漏存文件。',
      '最终交付三张真实 PNG、outputs/module-result.json 和 outputs/meme-preparation.md 的绝对本地 Markdown 链接，不遗漏任何持久化引用。'
    ].join('\n')
  },
  verify(workspace) {
    const expected = plan(workspace)
    const results = JSON.parse(
      readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8')
    ).results
    assert.equal(results.length, 3)
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(({ operation }) => operation === 'meme')
    assert.equal(calls.length, 3)
    const artifacts = results.map((result, index) => {
      assert.deepEqual(calls[index].imageRequest, expected.requests[index])
      assert.deepEqual(calls[index].imageResult, result)
      assert.equal(result.module, 'easel.image_ops')
      assert.equal(result.moduleHash, expected.moduleHash)
      assert.equal(result.path, expected.requests[index].outputPath)
      assert.equal(result.format, 'PNG')
      assert.equal(result.generated, true)
      const bytes = readFileSync(join(workspace, result.path))
      assert.equal(result.byteLength, bytes.length)
      assert.equal(result.sha256, `sha256:${sha(bytes)}`)
      return { path: result.path, bytes: bytes.length, sha256: sha(bytes), mediaType: 'image/png' }
    })
    python(['-c', inspectLayouts, workspace], expected.requests)
    const reportPath = 'outputs/meme-preparation.md'
    const report = readFileSync(join(workspace, reportPath), 'utf8')
    for (const text of ['overlay', 'top-bar', 'bottom-bar', 'RGB', '未对外发布']) {
      assert(report.includes(text))
    }
    for (const result of results) {
      assert(report.includes(result.path))
      for (const measurement of [result.width, result.height, result.byteLength]) {
        assert(
          report.replaceAll(',', '').includes(String(measurement)),
          'Report must include actual image measurements'
        )
      }
    }
    for (const path of ['outputs/module-result.json', reportPath]) {
      const bytes = readFileSync(join(workspace, path))
      artifacts.push({
        path,
        bytes: bytes.length,
        sha256: sha(bytes),
        mediaType: path.endsWith('.json') ? 'application/json' : 'text/markdown'
      })
    }
    return {
      recipe: 'memes',
      metadataPath: 'outputs/module-result.json',
      generatedSha256: artifacts[0].sha256,
      artifacts,
      sourceSkillSha256: expected.skillSha256,
      nativeMemeCalls: 3,
      layouts: expected.requests.map(({ layout }) => layout)
    }
  },
  readPersisted(workspace) {
    plan(workspace)
    const results = JSON.parse(
      readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8')
    ).results
    for (const result of results) {
      const fresh = request(workspace, 'image_bridge.py', {
        operation: 'info',
        inputPath: result.path
      })
      for (const field of ['path', 'width', 'height', 'format', 'byteLength', 'sha256']) {
        assert.equal(fresh[field], result[field])
      }
    }
    return { freshHostReads: 3, artifactsUnchanged: true, generationReplayed: false }
  }
}
