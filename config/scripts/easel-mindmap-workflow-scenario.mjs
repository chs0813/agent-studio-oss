import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

const outline =
  '# 内容策略\n## 选题\n- 热点\n- 痛点\n## 形式\n- 图文\n- 视频\n## 渠道\n- 小红书\n- 抖音\n'
export const mindmapTaskInput =
  '按原mindmap技能将outline.md大纲渲染为outputs/脑图验收/mindmap.html和同名PNG。保留全部层级和中文节点，HTML可展开/折叠/缩放。使用原markmap CDN与1600×1000 viewport/DPR2。'
const inputs = new Map()
const script = String.raw`import hashlib,json,os,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
config=json.loads((workspace/'mindmap-input.json').read_text(encoding='utf-8'))
def call(operation,**fields):
 result=subprocess.run([config['python'],'-B',config['bridge'],'--workspace',str(workspace)],input=json.dumps({'operation':operation,**fields}),text=True,capture_output=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
 if result.returncode: raise ValueError(result.stderr.strip())
 return json.loads(result.stdout)
if sys.argv[1]=='prepare':
 call('profiles.create',name='mindmap-editor')
 call('profiles.writeFile',name='mindmap-editor',filename='style.md',content='保留原大纲的中心主题、三条分支、六个要点及全部中文。层级清楚，先核对原文，不增加事实。')
 call('profiles.select',name='mindmap-editor')
 task=call('skills.prepare',name='mindmap',input=config['input'])
 (workspace/'mindmap-task.md').write_text(task['value']['prompt'],encoding='utf-8')
 print('Prepared full original mindmap skill and creator context')
elif sys.argv[1]=='finish':
 result=json.loads((workspace/'module-result.json').read_text(encoding='utf-8'));value=result['value']
 if value['kind']!='mindmap_export' or [f['mediaType'] for f in value['files']]!=['text/html','image/png']: raise ValueError('Both requested original outputs required')
 if value['inputSha256']!='sha256:'+hashlib.sha256((workspace/'outline.md').read_bytes()).hexdigest(): raise ValueError('Outline proof differs')
 for file in value['files']:
  data=(workspace/file['path']).read_bytes()
  if file['sha256']!='sha256:'+hashlib.sha256(data).hexdigest() or len(data)!=file['byteLength']: raise ValueError('Real bytes differ from metadata')
 if not value['requiresNetwork']: raise ValueError('Original HTML interactivity requires CDN')
 print('Verified both actual exports and unchanged outline')
else: raise ValueError('Use prepare or finish')
`

export const mindmapScenario = {
  name: 'mindmap',
  prepare(workspace) {
    writeFileSync(join(workspace, 'outline.md'), outline)
    writeFileSync(join(workspace, 'mindmap-task.py'), script)
    writeFileSync(
      join(workspace, 'mindmap-input.json'),
      JSON.stringify({
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        python: process.env.ORCA_MEDIA_PYTHON || 'python3',
        input: mindmapTaskInput
      })
    )
    inputs.set(workspace, hash(readFileSync(join(workspace, 'mindmap-input.json'))))
  },
  prompt(workspace) {
    const command = `python3 -B ${shellQuote(join(workspace, 'mindmap-task.py'))}`
    return [
      '实际执行原mindmap技能。使用现有宿主Python/Chromium/CDN，不安装依赖、不新建Agent、不向外发布，不改脚本、配置、outline.md或input.png。',
      `先执行 ${command} prepare，完整阅读mindmap-task.md和outline.md。`,
      mindmapTaskInput,
      '调用当前会话easel_mindmap_render宿主工具，inputPath="outline.md"，outputPath="outputs/脑图验收/mindmap.html"，png=true。不要传operation、工作区或Agent身份。',
      '将实际工具返回的完整JSON保存为module-result.json，不编造结果。若工具不存在或失败，准确报告，不换其他渲染实现。',
      `导出完成后执行 ${command} finish 核对实际字节、SHA和输入。`,
      '最后用Markdown链接引用两种实际成品和module-result.json，说明真实结果及HTML交互需联网。'
    ].join('\n')
  },
  verify(workspace) {
    assert.equal(readFileSync(join(workspace, 'outline.md'), 'utf8'), outline)
    assert.equal(readFileSync(join(workspace, 'mindmap-task.py'), 'utf8'), script)
    assert.equal(hash(readFileSync(join(workspace, 'mindmap-input.json'))), inputs.get(workspace))
    const result = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    assert.equal(result.value.kind, 'mindmap_export')
    assert.equal(
      result.value.inputSha256,
      `sha256:${hash(readFileSync(join(workspace, 'outline.md')))}`
    )
    assert.equal(result.value.requiresNetwork, true)
    assert.deepEqual(
      result.value.files.map((file) => file.mediaType),
      ['text/html', 'image/png']
    )
    const artifacts = result.value.files.map((file) => {
      const data = readFileSync(join(workspace, file.path))
      assert.equal(file.sha256, `sha256:${hash(data)}`)
      assert.equal(file.byteLength, data.length)
      assert(data.length > 500)
      return { path: file.path, sha256: hash(data), mediaType: file.mediaType }
    })
    artifacts.push({
      path: 'module-result.json',
      sha256: hash(readFileSync(join(workspace, 'module-result.json'))),
      mediaType: 'application/json'
    })
    const audit = readFileSync(
      join(dirname(workspace), 'user-data', 'plugins-data', 'audit.log'),
      'utf8'
    )
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
      .filter(
        (entry) =>
          entry.actor === 'plugin:agent-studio.easel' &&
          entry.method === 'content.write' &&
          entry.summary === 'operation=mindmap.render' &&
          entry.outcome === 'ok'
      )
    assert.equal(audit.length, 1, 'Mindmap must use the approved existing content facade')
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      hostMindmapCalls: audit,
      caseCount: 2
    }
  }
}
