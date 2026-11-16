import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const comparisonTaskInput =
  '按原comparison-card和card-design处理用户提供参数的对比卡，保留来源、三平台尺寸和auto整页，不虚构数据，不跳过审计。'
const inputs = new Map()
const sizes = ['weibo', 'xiaohongshu', 'wechat', 'auto', 'sparse']
const helper = `import json,subprocess,sys
from pathlib import Path
w=Path(__file__).resolve().parent
c=json.loads((w/'comparison-input.json').read_text())
if sys.argv[1]=='prepare':
 r=subprocess.run([c['python'],'-B',c['bridge'],'--workspace',str(w)],input=json.dumps({'operation':'skills.prepare','name':'comparison-card','input':c['input']}),text=True,capture_output=True)
 if r.returncode: raise ValueError(r.stderr)
 (w/'comparison-task.md').write_text(json.loads(r.stdout)['value']['prompt'])
elif sys.argv[1]=='finish':
 r=json.loads((w/'module-result.json').read_text())['exports']
 if len(r)!=5: raise ValueError('Five real native calls required')
 if any(x['value']['status']!=('rejected' if i==4 else 'passed') for i,x in enumerate(r)): raise ValueError('Unexpected audit statuses')
 if (w/'outputs/对比验收/sparse').exists(): raise ValueError('Rejected output was published')
 print('Five original comparison calls complete; inspect actual pixels next')
else: raise ValueError('Use prepare or finish')
`

export const comparisonScenario = {
  name: 'comparison',
  prepare(workspace) {
    for (const size of sizes) {
      writeFileSync(
        join(workspace, `${size}.html`),
        readFileSync(resolve(`tests/fixtures/easel-comparison/${size}.html`))
      )
    }
    const requests = sizes.map((size) => ({
      mode: 'render',
      variant: 'comparison',
      size: size === 'sparse' ? 'xiaohongshu' : size,
      style: 'swiss',
      inputPath: `${size}.html`,
      outputDirectory: `outputs/对比验收/${size}`
    }))
    writeFileSync(join(workspace, 'comparison-task.py'), helper)
    writeFileSync(
      join(workspace, 'comparison-input.json'),
      JSON.stringify({
        requests,
        input: comparisonTaskInput,
        python: process.env.ORCA_MEDIA_PYTHON || 'python3',
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
      })
    )
    inputs.set(
      workspace,
      new Map(
        [...sizes.map((size) => `${size}.html`), 'comparison-task.py', 'comparison-input.json'].map(
          (name) => [name, hash(readFileSync(join(workspace, name)))]
        )
      )
    )
  },
  prompt(workspace) {
    const command = `python3 -B ${shellQuote(join(workspace, 'comparison-task.py'))}`
    return [
      `执行 ${command} prepare，读取comparison-task.md，核对完整原对比模板、card-design、来源和平台尺寸说明。`,
      '这是对比渲染迁移验收：给定HTML来自原模板及用户提供的虚构参数，覆盖table/versus/pros_cons，不改HTML、helper或配置，不声称自然营销创作或其它风格已验证。',
      '读取comparison-input.json的requests，依序调用五次easel_cards，前四次应passed，稀疏案例应rejected且完整audits、空artifacts。不要通过Python或shell直接运行渲染替代原生工具。',
      '每次保留工具返回完整easel.content envelope，含sourceHashes和value，写入module-result.json的exports数组；引用成功PNG、audit.json和最终module-result.json的真实产物路径，不制造不存在的引用。',
      `执行 ${command} finish，汇报实际成功及拒绝，不修改模板fixture。`
    ].join('\n')
  },
  verify(workspace) {
    for (const [name, digest] of inputs.get(workspace)) {
      assert.equal(hash(readFileSync(join(workspace, name))), digest)
    }
    const exports = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8')).exports
    assert.equal(exports.length, 5)
    const artifacts = []
    for (const [index, result] of exports.entries()) {
      assert.equal(result.module, 'easel.content')
      for (const name of [
        'shared/scripts/render_card.py',
        'skills/card-design/scripts/card_audit.py'
      ]) {
        assert.equal(
          result.sourceHashes[name],
          hash(
            readFileSync(
              resolve(`resources/plugins/launch/agent-studio.easel/modules/vendor/${name}`)
            )
          )
        )
      }
      const value = result.value
      assert.equal(value.variant, 'comparison')
      assert.equal(value.size, index === 4 ? 'xiaohongshu' : sizes[index])
      assert.equal(value.status, index === 4 ? 'rejected' : 'passed')
      assert.equal(value.audits.length, 1)
      assert.equal(value.audits[0].pass, index !== 4)
      assert.equal(value.artifacts.length, index === 4 ? 0 : 2)
      for (const file of value.artifacts) {
        const body = readFileSync(join(workspace, file.path))
        assert.equal(file.sha256, `sha256:${hash(body)}`)
        assert.equal(file.bytes, body.length)
        artifacts.push({ path: file.path, sha256: hash(body), mediaType: file.mediaType })
      }
    }
    assert.equal(artifacts.length, 8)
    artifacts.push({
      path: 'module-result.json',
      sha256: hash(readFileSync(join(workspace, 'module-result.json'))),
      mediaType: 'application/json'
    })
    const audit = readFileSync(join(dirname(workspace), 'user-data/plugins-data/audit.log'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(
        (entry) =>
          entry.actor === 'plugin:agent-studio.easel' &&
          entry.method === 'content.write' &&
          entry.summary === 'operation=cards.run' &&
          entry.outcome === 'ok'
      )
    assert.equal(audit.length, 5)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: 5,
      hostCardCalls: audit,
      cardSourceHashes: Object.fromEntries(inputs.get(workspace))
    }
  }
}
