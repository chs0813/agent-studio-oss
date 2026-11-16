import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { migrationScenario, fingerprints } from './easel-migration-workflow-scenario.mjs'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const newsScenario = {
  name: 'news',
  async prepare(workspace) {
    await migrationScenario.prepare(workspace)
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    const result = await runProcess({
      program: 'python3',
      args: ['-X', 'utf8', bridge, '--workspace', workspace],
      input: JSON.stringify({
        operation: 'news.fetch',
        mode: 'briefing',
        briefingProfile: 'tech_digital'
      }),
      timeoutMs: 30_000,
      maxOutputBytes: 2 * 1024 * 1024
    })
    assert.equal(result.code, 0, result.stderr)
    let snapshot = JSON.parse(result.stdout)
    const ids = [
      ...new Set(
        snapshot.value.groups
          .filter((group) => group.enrich)
          .flatMap((group) => group.items.map((item) => item.id))
      )
    ]
    for (let offset = 0; offset < ids.length; offset += 20) {
      const body = await runProcess({
        program: 'python3',
        args: ['-X', 'utf8', bridge, '--workspace', workspace],
        input: JSON.stringify({ operation: 'news.enrich', ids: ids.slice(offset, offset + 20) }),
        timeoutMs: 30_000,
        maxOutputBytes: 2 * 1024 * 1024
      })
      assert.equal(body.code, 0, body.stderr)
      snapshot = JSON.parse(body.stdout)
    }
    const items = snapshot.value.groups.flatMap((group) => group.items)
    const item =
      items.find((entry) => entry.sourceKey === 'sspai' && entry.bodyStatus === 'live') ??
      items.find((entry) => entry.bodyStatus === 'live')
    assert(item?.data.content, 'Real selected source page text must be collected')
    const selection = {
      ...item,
      title: item.data.title,
      url: item.data.url,
      published: String(item.data.time ?? ''),
      outputPath: `outputs/资讯简报/news-briefing-${new Date().toISOString().slice(0, 10)}.md`
    }
    writeFileSync(join(workspace, 'news-source.json'), JSON.stringify(snapshot, null, 2))
    writeFileSync(join(workspace, 'news-selection.json'), JSON.stringify(selection, null, 2))
    writeFileSync(
      join(workspace, 'news-task.py'),
      `import hashlib,json,re,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
bridge=Path(${JSON.stringify(bridge)})
selection=json.loads((workspace/'news-selection.json').read_text(encoding='utf-8'))
def intact():
 expected=json.loads((workspace/'source-fingerprints.json').read_text(encoding='utf-8'))
 root=workspace/'legacy-source'
 actual={p.relative_to(root).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in root.rglob('*') if p.is_file()}
 if expected!=actual: raise ValueError('Original source changed')
def call(operation,**fields):
 result=subprocess.run([sys.executable,'-X','utf8',str(bridge),'--workspace',str(workspace)],input=json.dumps({'operation':operation,**fields}),text=True,capture_output=True)
 if result.returncode: raise RuntimeError(result.stderr)
 return json.loads(result.stdout)
def selected(operation): return call(operation,id=selection['id'])
if sys.argv[1]=='prepare':
 intact()
 plan=call('migrations.plan',sourcePath=str(workspace/'legacy-source'))
 call('migrations.apply',id=plan['value']['entry']['id'])
 call('profiles.select',name='migration-brand')
 idea=selected('news.saveIdea')
 reports=call('news.export')
 (workspace/'news-reports.json').write_text(json.dumps(reports,ensure_ascii=False),encoding='utf-8')
 prepared=selected('news.prepare')
 (workspace/'news-input.md').write_text(prepared['value']['prompt'],encoding='utf-8')
 print('Prepared original subscription source and time, profile and calendar context')
elif sys.argv[1]=='finish':
 intact()
 output=workspace/selection['outputPath'];text=output.read_text(encoding='utf-8')
 for value in [selection['title'],selection['sourceUrl'],str(selection['fetchedAt']),selection['published']]:
  if value not in text: raise ValueError('Actual brief must preserve original title, subscription URL and retrieval time')
 for heading in ['资讯情报简报','要闻速览','选题方向','摘要','洞察']:
  if heading not in text: raise ValueError('Original skill briefing headings must be present')
 topics=text.split('选题方向',1)[-1]
 if not 3<=len(re.findall(r'^\\s*\\d+[.、]\\s',topics,re.M))<=5: raise ValueError('Original skill requires 3–5 actionable topic directions')
 if selection['url'] and selection['url'] not in text: raise ValueError('Actual brief must preserve original story URL')
 idea=selected('news.saveIdea')['value']['entry']
 completed=call('ideas.update',id=idea['id'],title=idea['title'],note=idea['note'],source=idea['source'],status='done')
 date=call('schedule.context')['value']['summary']['today']
 draft=call('schedule.create',title=idea['title'],date=date,status='draft',source='chat',note='idea:'+idea['id']+'\\n'+idea['note'])
 intact()
 metadata={'reports':json.loads((workspace/'news-reports.json').read_text(encoding='utf-8')),'selection':selection,'research':json.loads((workspace/'news-source.json').read_text(encoding='utf-8')),'idea':completed,'draft':draft,'sourceIntact':True,'sha256':hashlib.sha256(output.read_bytes()).hexdigest()}
 (workspace/'module-result.json').write_text(json.dumps(metadata,ensure_ascii=False),encoding='utf-8')
 print('Completed original Chinese news briefing, shared idea and draft calendar; no external publishing')
else: raise ValueError('Use prepare or finish')
`
    )
  },
  prompt(workspace) {
    const selection = JSON.parse(readFileSync(join(workspace, 'news-selection.json'), 'utf8'))
    return [
      '完成真实新闻研究简报→选题→规划文案→日历草稿链。使用当前工作区，不创建Agent、不安装依赖、不向外发布。',
      `先执行 python3 -X utf8 ${shellQuote(join(workspace, 'news-task.py'))} prepare。`,
      `读取 news-input.md 和 news-selection.json，按原新闻技能输出完整中文资讯情报简报，包含日期、赛道、信息源、要闻速览的来源/时间/摘要/洞察，以及3–5个含角度和建议平台/形式的选题方向，保存为 ${selection.outputPath}。明确这是来源页面文本，未经独立事实核验，不添加材料之外的具体事实。保留完整原标题、原发布时间（若有）、原文URL（若有）、原资讯来源URL和采集Unix时间。`,
      `然后执行 python3 -X utf8 ${shellQuote(join(workspace, 'news-task.py'))} finish。`,
      `最后引用 ${selection.outputPath} 和 module-result.json 两个真实文件。`
    ].join('\n')
  },
  verify(workspace) {
    assert.deepEqual(
      fingerprints(join(workspace, 'legacy-source')),
      JSON.parse(readFileSync(join(workspace, 'source-fingerprints.json'), 'utf8'))
    )
    const selection = JSON.parse(readFileSync(join(workspace, 'news-selection.json'), 'utf8'))
    const output = readFileSync(join(workspace, selection.outputPath))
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
        count: source.matchedItems,
        error: source.error
      }))
    }
  }
}
