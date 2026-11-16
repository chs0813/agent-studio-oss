import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { migrationScenario, fingerprints } from './easel-migration-workflow-scenario.mjs'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const rssScenario = {
  name: 'rss',
  async prepare(workspace) {
    await migrationScenario.prepare(workspace)
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    const result = await runProcess({
      program: 'python3',
      args: ['-X', 'utf8', '-S', bridge, '--workspace', workspace],
      input: JSON.stringify({
        operation: 'rss.fetch',
        urls: ['https://news.ycombinator.com/rss', 'https://www.ruanyifeng.com/blog/atom.xml'],
        limit: 10
      }),
      timeoutMs: 30_000,
      maxOutputBytes: 2 * 1024 * 1024
    })
    assert.equal(result.code, 0, result.stderr)
    const snapshot = JSON.parse(result.stdout)
    const item = snapshot.value.items.find((entry) => entry.link && entry.title)
    assert(item, 'At least one real selected subscription must return a usable item')
    const selection = { ...item, url: item.link }
    writeFileSync(join(workspace, 'rss-source.json'), JSON.stringify(snapshot, null, 2))
    writeFileSync(join(workspace, 'rss-selection.json'), JSON.stringify(selection, null, 2))
    writeFileSync(
      join(workspace, 'rss-task.py'),
      `import hashlib,json,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
bridge=Path(${JSON.stringify(bridge)})
selection=json.loads((workspace/'rss-selection.json').read_text(encoding='utf-8'))
def intact():
 expected=json.loads((workspace/'source-fingerprints.json').read_text(encoding='utf-8'))
 root=workspace/'legacy-source'
 actual={p.relative_to(root).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in root.rglob('*') if p.is_file()}
 if expected!=actual: raise ValueError('Original source changed')
def call(operation,**fields):
 result=subprocess.run([sys.executable,'-X','utf8','-S',str(bridge),'--workspace',str(workspace)],input=json.dumps({'operation':operation,**fields}),text=True,capture_output=True)
 if result.returncode: raise RuntimeError(result.stderr)
 return json.loads(result.stdout)
def selected(operation): return call(operation,id=selection['id'])
if sys.argv[1]=='prepare':
 intact()
 plan=call('migrations.plan',sourcePath=str(workspace/'legacy-source'))
 call('migrations.apply',id=plan['value']['entry']['id'])
 call('profiles.select',name='migration-brand')
 idea=selected('rss.saveIdea')
 prepared=selected('rss.prepare')
 (workspace/'rss-input.md').write_text(prepared['value']['prompt'],encoding='utf-8')
 print('Prepared original subscription source and time, profile and calendar context')
elif sys.argv[1]=='finish':
 intact()
 output=workspace/'outputs/rss-brief.md';text=output.read_text(encoding='utf-8')
 for value in [selection['title'],selection['sourceUrl'],str(selection['fetchedAt']),selection['published']]:
  if value not in text: raise ValueError('Actual brief must preserve original title, subscription URL and retrieval time')
 if selection['url'] and selection['url'] not in text: raise ValueError('Actual brief must preserve original story URL')
 idea=selected('rss.saveIdea')['value']['entry']
 completed=call('ideas.update',id=idea['id'],title=idea['title'],note=idea['note'],source=idea['source'],status='done')
 date=call('schedule.context')['value']['summary']['today']
 draft=call('schedule.create',title=idea['title'],date=date,status='draft',source='chat',note='idea:'+idea['id']+'\\n'+idea['note'])
 intact()
 metadata={'selection':selection,'research':json.loads((workspace/'rss-source.json').read_text(encoding='utf-8')),'idea':completed,'draft':draft,'sourceIntact':True,'sha256':hashlib.sha256(output.read_bytes()).hexdigest()}
 (workspace/'module-result.json').write_text(json.dumps(metadata,ensure_ascii=False),encoding='utf-8')
 print('Completed source-backed idea and draft calendar entry; no external publishing')
else: raise ValueError('Use prepare or finish')
`
    )
  },
  prompt(workspace) {
    return [
      '完成真实订阅资讯→选题→规划文案→日历草稿链。使用当前工作区，不创建Agent、不安装依赖、不向外发布。',
      `先执行 python3 -X utf8 ${shellQuote(join(workspace, 'rss-task.py'))} prepare。`,
      '读取 rss-input.md 和 rss-selection.json，基于真实RSS标题与摘要写约100字的中文选题备忘，保存为 outputs/rss-brief.md。明确这是订阅摘要，未核实新闻全文，不添加来源摘要之外的具体事实。保留完整原标题、原发布时间（若有）、原文URL（若有）、RSS订阅来源URL和采集Unix时间。',
      `然后执行 python3 -X utf8 ${shellQuote(join(workspace, 'rss-task.py'))} finish。`,
      '最后引用 outputs/rss-brief.md 和 module-result.json 两个真实文件。'
    ].join('\n')
  },
  verify(workspace) {
    assert.deepEqual(
      fingerprints(join(workspace, 'legacy-source')),
      JSON.parse(readFileSync(join(workspace, 'source-fingerprints.json'), 'utf8'))
    )
    const output = readFileSync(join(workspace, 'outputs/rss-brief.md'))
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    for (const value of [
      metadata.selection.title,
      metadata.selection.sourceUrl,
      String(metadata.selection.fetchedAt)
    ]) {
      assert(output.toString('utf8').includes(value))
    }
    assert.equal(metadata.idea.value.entry.status, 'done')
    assert.equal(
      metadata.idea.value.entry.source,
      metadata.selection.url || metadata.selection.sourceUrl
    )
    assert.equal(metadata.draft.value.entry.status, 'draft')
    assert.equal(metadata.draft.value.entry.url, '')
    assert(metadata.draft.value.entry.note.includes(`idea:${metadata.idea.value.entry.id}`))
    assert.equal(metadata.sha256, hash(output))
    return {
      sourceIntact: true,
      generatedSha256: hash(output),
      title: metadata.selection.title,
      sourceUrl: metadata.selection.sourceUrl,
      fetchedAt: metadata.selection.fetchedAt,
      ideaId: metadata.idea.value.entry.id,
      ideaStatus: 'done',
      calendarStatus: 'draft',
      originalSources: metadata.research.value.sources.map((source) => ({
        url: source.url,
        count: source.count,
        error: source.error
      }))
    }
  }
}
