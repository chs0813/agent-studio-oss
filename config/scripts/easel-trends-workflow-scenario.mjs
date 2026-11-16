import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { migrationScenario, fingerprints } from './easel-migration-workflow-scenario.mjs'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const trendsScenario = {
  name: 'trends',
  async prepare(workspace) {
    await migrationScenario.prepare(workspace)
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    const result = await runProcess({
      program: 'python3',
      args: ['-X', 'utf8', '-S', bridge, '--workspace', workspace],
      input: JSON.stringify({
        operation: 'trends.list',
        platforms: 'weibo,douyin,zhihu,bilibili,baidu,toutiao',
        limit: 15
      }),
      timeoutMs: 30_000,
      maxOutputBytes: 2 * 1024 * 1024
    })
    assert.equal(result.code, 0, result.stderr)
    const snapshot = JSON.parse(result.stdout)
    const group = snapshot.value.trends.find(
      (entry) => entry.items.length > 0 && entry.availability === 'live'
    )
    assert(group, 'At least one original public provider must return real hot-list data')
    const selection = {
      platform: group.platform,
      title: group.items[0].title,
      url: group.items[0].url,
      sourceUrl: group.sourceUrl,
      fetchedAt: group.fetchedAt
    }
    writeFileSync(join(workspace, 'trends-source.json'), JSON.stringify(snapshot, null, 2))
    writeFileSync(join(workspace, 'trends-selection.json'), JSON.stringify(selection, null, 2))
    writeFileSync(
      join(workspace, 'trends-task.py'),
      `import hashlib,json,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
bridge=Path(${JSON.stringify(bridge)})
selection=json.loads((workspace/'trends-selection.json').read_text(encoding='utf-8'))
def intact():
 expected=json.loads((workspace/'source-fingerprints.json').read_text(encoding='utf-8'))
 root=workspace/'legacy-source'
 actual={p.relative_to(root).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in root.rglob('*') if p.is_file()}
 if expected!=actual: raise ValueError('Original source changed')
def call(operation,**fields):
 result=subprocess.run([sys.executable,'-X','utf8','-S',str(bridge),'--workspace',str(workspace)],input=json.dumps({'operation':operation,**fields}),text=True,capture_output=True)
 if result.returncode: raise RuntimeError(result.stderr)
 return json.loads(result.stdout)
def selected(operation): return call(operation,platform=selection['platform'],title=selection['title'])
if sys.argv[1]=='prepare':
 intact()
 plan=call('migrations.plan',sourcePath=str(workspace/'legacy-source'))
 call('migrations.apply',id=plan['value']['entry']['id'])
 call('profiles.select',name='migration-brand')
 idea=selected('trends.saveIdea')
 prepared=selected('trends.prepare')
 (workspace/'trends-input.md').write_text(prepared['value']['prompt'],encoding='utf-8')
 print('Prepared original hot-list source and time, profile and calendar context')
elif sys.argv[1]=='finish':
 intact()
 output=workspace/'outputs/trend-brief.md';text=output.read_text(encoding='utf-8')
 for value in [selection['title'],selection['sourceUrl'],str(selection['fetchedAt'])]:
  if value not in text: raise ValueError('Actual brief must preserve original title, hot-list URL and retrieval time')
 if selection['url'] and selection['url'] not in text: raise ValueError('Actual brief must preserve original story URL')
 idea=selected('trends.saveIdea')['value']['entry']
 completed=call('ideas.update',id=idea['id'],title=idea['title'],note=idea['note'],source=idea['source'],status='done')
 date=call('schedule.context')['value']['summary']['today']
 draft=call('schedule.create',title=idea['title'],date=date,status='draft',source='chat',note='idea:'+idea['id']+'\\n'+idea['note'])
 intact()
 metadata={'selection':selection,'research':json.loads((workspace/'trends-source.json').read_text(encoding='utf-8')),'idea':completed,'draft':draft,'sourceIntact':True,'sha256':hashlib.sha256(output.read_bytes()).hexdigest()}
 (workspace/'module-result.json').write_text(json.dumps(metadata,ensure_ascii=False),encoding='utf-8')
 print('Completed source-backed idea and draft calendar entry; no external publishing')
else: raise ValueError('Use prepare or finish')
`
    )
  },
  prompt(workspace) {
    return [
      '完成真实公开热榜→选题→规划文案→日历草稿链。使用当前工作区，不创建Agent、不安装依赖、不向外发布。',
      `先执行 python3 -X utf8 ${shellQuote(join(workspace, 'trends-task.py'))} prepare。`,
      '读取 trends-input.md 和 trends-selection.json，基于真实热榜标题写约100字的中文选题备忘，保存为 outputs/trend-brief.md。明确这是热榜记录，未核实新闻正文，不添加标题之外的具体事实。保留完整原标题、原文URL（若有）、热榜来源URL和采集Unix时间。',
      `然后执行 python3 -X utf8 ${shellQuote(join(workspace, 'trends-task.py'))} finish。`,
      '最后引用 outputs/trend-brief.md 和 module-result.json 两个真实文件。'
    ].join('\n')
  },
  verify(workspace) {
    assert.deepEqual(
      fingerprints(join(workspace, 'legacy-source')),
      JSON.parse(readFileSync(join(workspace, 'source-fingerprints.json'), 'utf8'))
    )
    const output = readFileSync(join(workspace, 'outputs/trend-brief.md'))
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
      originalSourcePlatforms: metadata.research.value.trends.map((group) => ({
        platform: group.platform,
        availability: group.availability,
        items: group.items.length
      }))
    }
  }
}
