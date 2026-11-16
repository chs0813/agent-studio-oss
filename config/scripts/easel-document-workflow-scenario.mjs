import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

const formats = process.env.ORCA_EASEL_DOCUMENT_FORMATS?.split(',') ?? ['html', 'pdf', 'png']
assert(
  formats.length > 0 &&
    new Set(formats).size === formats.length &&
    formats.every((format) => ['html', 'pdf', 'png'].includes(format)),
  'Use explicit original document formats'
)
export const documentTaskInput = `按原 doc-convert 技能，将 notes.md 导出到 ${formats.map((format) => `outputs/文稿验收/document.${format}`).join('、')}。保留中文、表格、代码、引用、列表和 input.png 图片。长图宽800 CSS px，HTML/PDF文稿宽760 CSS px，PDF为A4。`
const markdown = [
  '# 文稿导出验收',
  '',
  '这是一份隔离测试文稿，用于检查已有文稿能否完整导出。中文字体、表格和图片应当清楚可读。它不代表真实用户使用或业务收益。',
  '',
  '## 课程安排',
  '',
  '| 项目 | 安排 |',
  '| --- | --- |',
  '| 开课时间 | 每周二20:00 |',
  '| 课时 | 每节90分钟，共4节 |',
  '| 价格 | 299元 |',
  '| 反馈 | 作业由老师逐篇反馈 |',
  '',
  '> 请先核对时间、课时、价格和反馈，再决定是否适合自己。',
  '',
  '- 保留原文事实。',
  '- 使用工作区内已有图片。',
  '- 导出文件与原稿分别保存。',
  '',
  '## 示例代码',
  '',
  '```python',
  'print("文稿与图片保持完整")',
  '```',
  '',
  '## 工作区图片',
  '',
  '![原始工作区图片](input.png)',
  '',
  '## 核对说明',
  '',
  ...Array.from(
    { length: 6 },
    (_, index) =>
      `第${index + 1}项核对：标题、正文、列表和引用应当保持层次，表格不能丢失列名，代码保留缩进与原始字符。图片路径相对于原稿所在目录解析，导出完成后检查实际文件。再次导出使用新的文件名，不能覆盖已有成品。\n`
  )
].join('\n')
const inputs = new Map()
const script = String.raw`import hashlib,json,os,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
config=json.loads((workspace/'document-input.json').read_text(encoding='utf-8'))
def call(operation,**fields):
 result=subprocess.run([config['python'],'-B',config['bridge'],'--workspace',str(workspace)],input=json.dumps({'operation':operation,**fields}),text=True,capture_output=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'})
 if result.returncode: raise RuntimeError(result.stderr)
 return json.loads(result.stdout)
if sys.argv[1]=='prepare':
 call('profiles.create',name='document-editor')
 call('profiles.writeFile',name='document-editor',filename='style.md',content='保留原稿中的中文、课程事实、表格、列表、引用、代码和工作区图片。')
 call('profiles.select',name='document-editor')
 task=call('skills.prepare',name='doc-convert',input=config['input'])
 (workspace/'document-task.md').write_text(task['value']['prompt'],encoding='utf-8')
 print('Prepared full original doc-convert skill and selected creator profile')
elif sys.argv[1]=='convert':
 exports=[call('documents.convert',inputPath='notes.md',outputPath='outputs/文稿验收/document.'+kind,format=kind,width=800,pageWidth=760) for kind in config['formats']]
 (workspace/'module-result.json').write_text(json.dumps({'exports':exports},ensure_ascii=False),encoding='utf-8')
 print('Exported requested original formats via the shared renderer')
elif sys.argv[1]=='finish':
 metadata=json.loads((workspace/'module-result.json').read_text(encoding='utf-8'))
 if [result['value']['format'] for result in metadata['exports']]!=config['formats']: raise ValueError('Every requested original format required')
 for result in metadata['exports']:
  value=result['value'];data=(workspace/value['file']['path']).read_bytes()
  if value['file']['sha256']!='sha256:'+hashlib.sha256(data).hexdigest() or len(data)!=value['file']['byteLength']: raise ValueError('Export bytes differ from returned metadata')
  if value['inputSha256']!='sha256:'+hashlib.sha256((workspace/'notes.md').read_bytes()).hexdigest(): raise ValueError('Input proof differs')
  if value['embeddedImages']!=1: raise ValueError('Relative image missing')
 print('Verified requested real exports, input hashes and embedded source image')
else: raise ValueError('Use prepare, convert or finish')
`

export const documentScenario = {
  name: 'documents',
  prepare(workspace) {
    writeFileSync(join(workspace, 'notes.md'), markdown)
    writeFileSync(join(workspace, 'document-task.py'), script)
    writeFileSync(
      join(workspace, 'document-input.json'),
      JSON.stringify({
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        python: process.env.ORCA_MEDIA_PYTHON || 'python3',
        input: documentTaskInput,
        formats
      })
    )
    inputs.set(workspace, hash(readFileSync(join(workspace, 'document-input.json'))))
  },
  prompt(workspace) {
    const command = `python3 -B ${shellQuote(join(workspace, 'document-task.py'))}`
    return [
      '实际执行原 doc-convert 技能。复用已有执行宿主Python与Chromium；不安装依赖、不新建Agent、不向外发布，不改验收脚本、输入配置、notes.md或input.png。',
      `先执行 ${command} prepare，完整阅读 document-task.md 和 notes.md。`,
      documentTaskInput,
      `逐个调用当前会话的 easel_documents_convert 宿主工具，参数 inputPath="notes.md"，outputPath="outputs/文稿验收/document.<format>"，format按 ${formats.join(',')} 顺序，width=800、pageWidth=760。不要传operation或工作区身份。`,
      '将每次工具实际返回的完整JSON依序保存为 module-result.json 的exports数组，形如 {"exports":[实际返回对象]}；不得编造结果。若工具不存在或失败，准确报告，不能改用其他渲染实现。',
      `所有真实导出完成后执行 ${command} finish 校验返回路径、字节、哈希和图片。`,
      '最后用Markdown链接引用所有请求的实际成品和 module-result.json，说明实际导出结果。'
    ].join('\n')
  },
  verify(workspace) {
    assert.equal(readFileSync(join(workspace, 'document-task.py'), 'utf8'), script)
    assert.equal(readFileSync(join(workspace, 'notes.md'), 'utf8'), markdown)
    assert.equal(hash(readFileSync(join(workspace, 'document-input.json'))), inputs.get(workspace))
    const results = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8')).exports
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
          entry.summary === 'operation=documents.convert' &&
          entry.outcome === 'ok'
      )
    assert.equal(
      audit.length,
      formats.length,
      'Every requested export must run through the approved host facade'
    )
    assert.deepEqual(
      results.map(({ value }) => value.format),
      formats
    )
    const artifacts = results.map(({ value }) => {
      const data = readFileSync(join(workspace, value.file.path))
      assert.equal(`sha256:${hash(data)}`, value.file.sha256)
      assert.equal(data.length, value.file.byteLength)
      assert(data.length > 1000)
      assert.equal(value.inputSha256, `sha256:${hash(readFileSync(join(workspace, 'notes.md')))}`)
      assert.equal(value.embeddedImages, 1)
      return { path: value.file.path, sha256: hash(data), mediaType: value.file.mediaType }
    })
    artifacts.push({
      path: 'module-result.json',
      sha256: hash(readFileSync(join(workspace, 'module-result.json')))
    })
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: formats.length,
      hostDocumentCalls: audit,
      formats: results.map(({ value }) => ({
        format: value.format,
        byteLength: value.file.byteLength,
        embeddedImages: value.embeddedImages
      }))
    }
  }
}
