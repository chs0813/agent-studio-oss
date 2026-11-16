import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

const inputs = new Map()
export const cardsTaskInput =
  '采用原瑞士极简设计规范，渲染横版金句卡、竖版知识卡及1080×1920营销海报；必须通过原密度审计，失败返回实际问题且不交付。保留源HTML，检查真实尺寸、字节与哈希。'
const script = `import hashlib,json,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
config=json.loads((workspace/'cards-input.json').read_text())
if sys.argv[1]=='prepare':
 for name in ['card-quote','card-xiaohongshu','poster-hero']:
  response=subprocess.run([config['python'],'-B',config['bridge'],'--workspace',str(workspace)],input=json.dumps({'operation':'skills.prepare','name':name,'input':config['input']}),text=True,capture_output=True)
  if response.returncode: raise ValueError(response.stderr)
  (workspace/(name+'-task.md')).write_text(json.loads(response.stdout)['value']['prompt'])
 print('Prepared complete original quote/Xiaohongshu/poster skills and shared design references')
elif sys.argv[1]=='finish':
 exports=json.loads((workspace/'module-result.json').read_text())['exports']
 if len(exports)!=6: raise ValueError('Six actual native card calls required')
 for index,export in enumerate(exports):
  value=export['value']
  if value['status']!=('rejected' if index in [3,5] else 'passed'): raise ValueError('Unexpected original audit status')
  for artifact in value['artifacts']:
   body=(workspace/artifact['path']).read_bytes()
   if artifact['bytes']!=len(body) or artifact['sha256']!='sha256:'+hashlib.sha256(body).hexdigest(): raise ValueError('Actual card bytes mismatch')
 if any((workspace/p).exists() for p in ['outputs/卡片验收/rejected','outputs/海报验收/rejected']): raise ValueError('Rejected cards must not be published')
 print('Verified original card exports and real audit rejection')
else: raise ValueError('Use prepare or finish')
`

export const cardsScenario = {
  name: 'cards',
  prepare(workspace) {
    for (const name of ['quote', 'cards', 'sparse', 'poster', 'poster-sparse']) {
      writeFileSync(
        join(workspace, `${name}.html`),
        readFileSync(resolve(`tests/fixtures/easel-cards/${name}.html`))
      )
    }
    const requests = [
      {
        mode: 'render',
        variant: 'quote',
        inputPath: 'quote.html',
        outputDirectory: 'outputs/卡片验收/quote',
        style: 'swiss'
      },
      {
        mode: 'render',
        variant: 'xiaohongshu',
        inputPath: 'cards.html',
        outputDirectory: 'outputs/卡片验收/series',
        style: 'swiss'
      },
      {
        mode: 'audit',
        inputPaths: [
          'outputs/卡片验收/quote/quote.png',
          ...[1, 2, 3].map((i) => `outputs/卡片验收/series/card_${i}.png`)
        ]
      },
      {
        mode: 'render',
        variant: 'xiaohongshu',
        inputPath: 'sparse.html',
        outputDirectory: 'outputs/卡片验收/rejected',
        style: 'swiss'
      },
      {
        mode: 'render',
        variant: 'poster',
        inputPath: 'poster.html',
        outputDirectory: 'outputs/海报验收/passed',
        style: 'swiss'
      },
      {
        mode: 'render',
        variant: 'poster',
        inputPath: 'poster-sparse.html',
        outputDirectory: 'outputs/海报验收/rejected',
        style: 'swiss'
      }
    ]
    writeFileSync(join(workspace, 'cards-task.py'), script)
    writeFileSync(
      join(workspace, 'cards-input.json'),
      JSON.stringify({
        requests,
        input: cardsTaskInput,
        python: process.env.ORCA_MEDIA_PYTHON || 'python3',
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
      })
    )
    inputs.set(
      workspace,
      new Map(
        [
          'quote.html',
          'cards.html',
          'sparse.html',
          'poster.html',
          'poster-sparse.html',
          'cards-task.py',
          'cards-input.json'
        ].map((name) => [name, hash(readFileSync(join(workspace, name)))])
      )
    )
  },
  prompt(workspace) {
    const command = `python3 -B ${shellQuote(join(workspace, 'cards-task.py'))}`
    return [
      `执行 ${command} prepare，再读card-quote-task.md、card-xiaohongshu-task.md和poster-hero-task.md，核对完整原设计系统、选定Swiss规范、渲染与审计门禁。`,
      '这是原卡片迁移验收：使用给定的内容HTML，不改fixture或输入配置，视觉是否符合规范与像素一致性由后续实际检查决定；不要声称全部九种风格已验证。',
      '从cards-input.json读requests，依序执行六次easel_cards；禁止shell或直接CLI绕过宿主渲染/审计，不传operation、Agent或工作区身份。第四次应真实被原审计拒绝且无发布。',
      '把四个完整工具JSON对象按序写入module-result.json，格式{"exports":[完整返回,...]}。每个返回是module=easel.content，结果在value中；不保存JSON字符串，不丢掉sourceHashes。',
      `执行 ${command} finish，用Markdown链接引用全部四张成功PNG、两个audit.json和module-result.json。准确指出最后一组被拒绝未交付，且图片实际像素为原默认DPR2。`
    ].join('\n')
  },
  verify(workspace) {
    for (const [name, digest] of inputs.get(workspace)) {
      assert.equal(hash(readFileSync(join(workspace, name))), digest)
    }
    const exports = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8')).exports
    assert.equal(exports.length, 6)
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
      assert.equal(value.status, [3, 5].includes(index) ? 'rejected' : 'passed')
      assert.equal(value.audits.length, [1, 3, 4, 3, 1, 1][index])
      assert(value.audits.every((a) => a.pass === ![3, 5].includes(index)))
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
    assert.equal(audit.length, 6)
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: 6,
      hostCardCalls: audit,
      cardSourceHashes: Object.fromEntries(inputs.get(workspace))
    }
  }
}
