import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const modules = 'resources/plugins/launch/agent-studio.easel/modules'
const profile = 'image-preparation'
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const steps = [
  { request: { operation: 'info', inputPath: 'input.png' }, dimensions: [48, 24] },
  {
    request: {
      operation: 'pad',
      inputPath: 'input.png',
      outputPath: 'outputs/padded.png',
      ratio: '3:4'
    },
    dimensions: [48, 64]
  },
  {
    request: {
      operation: 'resize',
      inputPath: 'outputs/padded.png',
      outputPath: 'outputs/platform.png',
      width: 1080,
      height: 1440,
      keepRatio: false
    },
    dimensions: [1080, 1440]
  },
  {
    request: {
      operation: 'crop',
      inputPath: 'outputs/platform.png',
      outputPath: 'outputs/cropped.png',
      box: [0, 0, 400, 600]
    },
    dimensions: [400, 600]
  },
  {
    request: {
      operation: 'convert',
      inputPath: 'outputs/platform.png',
      outputPath: 'outputs/converted.jpg',
      format: 'jpg'
    },
    dimensions: [1080, 1440]
  },
  {
    request: {
      operation: 'compress',
      inputPath: 'outputs/converted.jpg',
      outputPath: 'outputs/compressed.jpg',
      maxKb: 50
    },
    dimensions: [1080, 1440]
  },
  {
    request: {
      operation: 'watermark',
      inputPath: 'outputs/platform.png',
      outputPath: 'outputs/watermarked.png',
      text: 'StudioImageQA',
      size: 28,
      margin: 36
    },
    dimensions: [1080, 1440]
  },
  {
    request: {
      operation: 'watermark',
      inputPath: 'outputs/watermarked.png',
      outputPath: 'outputs/image-watermark.png',
      imagePath: 'input.png',
      position: 'top-left',
      scale: 0.25
    },
    dimensions: [1080, 1440]
  },
  {
    request: {
      operation: 'round',
      inputPath: 'outputs/image-watermark.png',
      outputPath: 'outputs/rounded.png',
      radiusPercent: 5
    },
    dimensions: [1080, 1440]
  },
  {
    request: {
      operation: 'collage',
      inputPaths: ['outputs/cropped.png', 'outputs/rounded.png'],
      outputPath: 'outputs/collage.png',
      grid: '2x1',
      cellWidth: 540,
      cellHeight: 720,
      gap: 8
    },
    dimensions: [1104, 736]
  },
  {
    request: {
      operation: 'thumbnail',
      inputPath: 'outputs/collage.png',
      outputPath: 'outputs/thumbnail.png',
      size: 240
    },
    dimensions: [240, 160]
  }
]

function request(workspace, bridge, fields) {
  const run = spawnSync(
    process.env.ORCA_MEDIA_PYTHON ?? 'python3',
    [resolve(modules, bridge), '--workspace', workspace],
    { input: JSON.stringify(fields), encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 }
  )
  assert.equal(run.status, 0, run.stderr)
  return JSON.parse(run.stdout)
}

export const imageeditingScenario = {
  prepare(workspace) {
    const content = (fields) => request(workspace, 'content_bridge.py', fields).value
    content({ operation: 'profiles.create', name: profile })
    content({
      operation: 'profiles.writeFile',
      name: profile,
      filename: 'identity.md',
      content:
        '# Fixture identity\nAccount handle: StudioImageQA\nThis is isolated QA data, not an authorized platform account.'
    })
    content({
      operation: 'profiles.writeFile',
      name: profile,
      filename: 'platforms.md',
      content: '# Primary platform\n小红书；竖版图文1080×1440 (3:4)；不对外发布。'
    })
    content({ operation: 'profiles.select', name: profile })
    const task = content({
      operation: 'skills.prepare',
      name: 'image-editing',
      input:
        '以现有图片按Profile默认主平台比例/水印账号名处理，然后执行原十项图像操作；只做发布前素材准备，不发布。'
    })
    assert.equal(task.kind, 'skill_task')
    assert.equal(task.references.length, 3)
    writeFileSync(join(workspace, 'image-editing-task.md'), task.prompt)
    writeFileSync(
      join(workspace, 'profile-context.md'),
      content({ operation: 'profiles.context', name: profile }).content
    )
    writeFileSync(
      join(workspace, 'image-editing-plan.json'),
      JSON.stringify({ steps, skillSha256: task.skillSha256, references: task.references })
    )
  },
  prompt(workspace) {
    return [
      `在${workspace}读取image-editing-task.md、profile-context.md和image-editing-plan.json全文，执行原图像技能的实际发布前准备。Profile是隔离业务数据，不是ManagedAgent；不能创建Agent。`,
      '依据原平台参考/业务Profile确认小红书1080×1440与账号水印StudioImageQA；按plan.steps顺序只使用本会话原生easel_image_edit，参数为各request（工具返回本身即image结果，不是content的value信封）。不要重新实现算法或用shell直接调用图像脚本。',
      '每个实际返回JSON解析并原样保存，results每项为{operation:实际operation,result:完整实际返回}。outputs/module-result.json保存{skillSha256:plan.skillSha256,results}；不得手写图片、输出字段、哈希或补虚构成功。若任一步失败如实停止并报告。',
      'outputs/image-preparation.md说明原图尺寸、平台比例/Profile账号水印来源、各输出路径/实际尺寸/字节数、压缩目标与实际结果、源图未改动、无平台授权且未对外发布。压缩是best-effort，如未达目标必须明确说明。',
      '不安装包、不联网发布、不启动Easel服务、不改全局配置；保存文件用已有文件工具或Python -c，不用heredoc。最终只用绝对本地Markdown链接交付全部十个真实图片、module-result.json和image-preparation.md，不能遗漏持久化文件引用。'
    ].join('\n')
  },
  verify(workspace) {
    const plan = JSON.parse(readFileSync(join(workspace, 'image-editing-plan.json'), 'utf8'))
    assert.deepEqual(plan.steps, steps)
    const raw = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    const expectedSkill = `sha256:${sha(readFileSync(resolve(modules, 'vendor/skills/image-editing/SKILL.md')))}`
    assert.equal(plan.skillSha256, expectedSkill)
    assert.equal(raw.skillSha256, expectedSkill)
    assert.equal(raw.results.length, steps.length)
    const calls = readFileSync(join(workspace, 'easel-host-tools.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter((call) => call.kind === 'image')
    assert.equal(calls.length, steps.length)
    const artifacts = []
    const moduleHash = sha(readFileSync(resolve(modules, 'image_ops.py')))
    for (const [index, step] of steps.entries()) {
      const { operation, result } = raw.results[index]
      assert.equal(operation, step.request.operation)
      assert.equal(calls[index].operation, operation)
      assert.equal(result.module, 'easel.image_ops')
      assert.equal(result.moduleHash, moduleHash)
      assert.equal(result.path, step.request.outputPath ?? step.request.inputPath)
      assert.equal(calls[index].path, result.path)
      assert.deepEqual([result.width, result.height], step.dimensions)
      assert.equal(result.generated, index !== 0)
      const bytes = readFileSync(join(workspace, result.path))
      assert.equal(result.byteLength, bytes.length)
      assert.equal(result.sha256, `sha256:${sha(bytes)}`)
      if (index !== 0) {
        artifacts.push({ path: result.path, bytes: bytes.length, sha256: sha(bytes) })
      }
    }
    const reportPath = 'outputs/image-preparation.md'
    const report = readFileSync(join(workspace, reportPath))
    for (const text of ['StudioImageQA', '小红书', '1080', '1440', '未对外发布']) {
      assert(report.toString().includes(text))
    }
    assert(!existsSync(join(workspace, 'outputs/_analytics/publish-log.json')))
    artifacts.push({ path: reportPath, bytes: report.length, sha256: sha(report) })
    return {
      recipe: 'image-editing',
      metadataPath: 'outputs/module-result.json',
      generatedSha256: artifacts.at(-2).sha256,
      artifacts,
      sourceSkillSha256: expectedSkill,
      moduleSha256: moduleHash,
      originalOperations: 10,
      nativeImageCalls: calls.length
    }
  },
  readPersisted(workspace) {
    const raw = JSON.parse(readFileSync(join(workspace, 'outputs/module-result.json'), 'utf8'))
    for (const { result } of raw.results.filter(({ result }) => result.generated)) {
      const fresh = request(workspace, 'image_bridge.py', {
        operation: 'info',
        inputPath: result.path
      })
      for (const field of [
        'path',
        'width',
        'height',
        'format',
        'byteLength',
        'sha256',
        'moduleHash'
      ]) {
        assert.equal(fresh[field], result[field])
      }
    }
    const context = request(workspace, 'content_bridge.py', {
      operation: 'profiles.context',
      name: profile
    }).value
    assert(context.content.includes('StudioImageQA') && context.content.includes('小红书'))
    return { freshHostReads: 11, profileRetained: true, artifactsUnchanged: true }
  }
}
