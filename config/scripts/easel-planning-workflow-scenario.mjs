import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { runProcess } from '../../src/shared/child-process/run-process.ts'
import { migrationScenario, fingerprints } from './easel-migration-workflow-scenario.mjs'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

export const planningScenario = {
  name: 'planning',
  async prepare(workspace) {
    await migrationScenario.prepare(workspace)
    const source = join(workspace, 'legacy-source')
    const data = join(source, 'outputs/_schedule.json')
    const program =
      process.env.ORCA_MEDIA_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
    const script = resolve(
      'resources/plugins/launch/agent-studio.easel/modules/vendor/calendar_ops.py'
    )
    const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
    for (const args of [
      [
        'record-publish',
        '--platform',
        'xiaohongshu',
        '--title',
        '原发布样例',
        '--url',
        'https://example.com/original',
        '--source',
        'chat',
        '--no-log'
      ],
      [
        'add-event',
        '--title',
        '课程活动',
        '--date',
        date,
        '--event-type',
        '行业',
        '--end-date',
        date
      ]
    ]) {
      const result = await runProcess({
        program,
        args: ['-X', 'utf8', '-S', script, '--data', data, ...args],
        env: { ...process.env, EASEL_CALENDAR_AUTORECORD: '1', PYTHONDONTWRITEBYTECODE: '1' }
      })
      assert.equal(result.code, 0, result.stderr)
    }
    writeFileSync(
      join(source, 'outputs/_ideas.json'),
      JSON.stringify([
        {
          id: 'original-planning-idea',
          title: '课程介绍',
          note: '每周二20:00开课，共4节，299元。',
          source: 'https://example.com/course-source',
          status: 'pending',
          created: 1700000000
        }
      ])
    )
    writeFileSync(join(workspace, 'source-fingerprints.json'), JSON.stringify(fingerprints(source)))
    const bridge = resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py')
    writeFileSync(
      join(workspace, 'planning-task.py'),
      `import hashlib,json,os,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
source=workspace/'legacy-source'
bridge=${JSON.stringify(bridge)}
def call(operation,**params):
 result=subprocess.run([sys.executable,'-X','utf8','-S',bridge,'--workspace',str(workspace)],input=json.dumps(dict(operation=operation,**params)),capture_output=True,text=True,check=True,env=dict(os.environ,PYTHONIOENCODING='utf-8',PYTHONDONTWRITEBYTECODE='1'))
 return json.loads(result.stdout)
def intact():
 current={p.relative_to(source).as_posix():hashlib.sha256(p.read_bytes()).hexdigest() for p in source.rglob('*') if p.is_file()}
 assert current==json.loads((workspace/'source-fingerprints.json').read_text())
idea_id='original-planning-idea'
if sys.argv[1]=='prepare':
 plan=call('migrations.plan',sourcePath='legacy-source')
 call('migrations.apply',id=plan['value']['entry']['id'])
 call('profiles.select',name='migration-brand')
 task=call('ideas.prepare',id=idea_id)
 (workspace/'planning-input.md').write_text(task['value']['prompt'],encoding='utf-8')
 intact()
 print('Read planning-input.md, then create outputs/planned-content.md')
elif sys.argv[1]=='finish':
 output=workspace/'outputs/planned-content.md'
 text=output.read_text(encoding='utf-8')
 assert all(value in text for value in ['299','4','20:00','周二'])
 idea=call('ideas.get',id=idea_id)['value']['entry']
 changed=call('ideas.update',id=idea_id,title=idea['title'],note=idea['note'],source=idea['source'],status='done')
 context=call('schedule.context')
 entries=call('schedule.list')['value']['items']
 existing=next((entry for entry in entries if entry.get('note')=='idea:'+idea_id),None)
 draft=call('schedule.update' if existing else 'schedule.create',**dict({'id':existing['id']} if existing else {},title=idea['title'],date=context['value']['summary']['today'],status='draft',note='idea:'+idea_id,source='chat'))
 intact()
 metadata={'idea':changed,'draft':draft,'context':call('schedule.context'),'sourceIntact':True,'sha256':hashlib.sha256(output.read_bytes()).hexdigest()}
 (workspace/'module-result.json').write_text(json.dumps(metadata,ensure_ascii=False),encoding='utf-8')
 print('Saved draft content, completed idea and draft calendar entry; no external publishing')
else:
 raise ValueError('Use prepare or finish')
`
    )
  },
  prompt(workspace) {
    return [
      '完成一次选题→原日历规划→文案制作→日历草稿回写。使用当前工作区，不创建Agent、不安装依赖。',
      `先执行 python3 -X utf8 ${shellQuote(join(workspace, 'planning-task.py'))} prepare。`,
      '读取 planning-input.md。依据其中原画像、选题和来源，撰写约80字的中文课程介绍，保存为 outputs/planned-content.md。必须准确保留周二20:00、4节课、299元；不得补充销量、优惠、外部发布或研究事实。',
      `然后执行 python3 -X utf8 ${shellQuote(join(workspace, 'planning-task.py'))} finish。`,
      '最后引用 outputs/planned-content.md 和 module-result.json 两个真实文件。'
    ].join('\n')
  },
  verify(workspace) {
    const output = readFileSync(join(workspace, 'outputs/planned-content.md'))
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    for (const value of ['299', '4', '20:00', '周二']) {
      assert(output.toString('utf8').includes(value))
    }
    assert.equal(metadata.idea.value.entry.id, 'original-planning-idea')
    assert.equal(metadata.idea.value.entry.status, 'done')
    assert.equal(metadata.idea.value.entry.source, 'https://example.com/course-source')
    assert.equal(metadata.draft.value.entry.status, 'draft')
    assert.equal(metadata.draft.value.entry.source, 'chat')
    assert.equal(metadata.draft.value.entry.note, 'idea:original-planning-idea')
    assert.equal(metadata.context.value.summary.published_recent, 1)
    assert.equal(metadata.context.value.summary.upcoming_events.length, 1)
    assert.equal(metadata.sha256, hash(output))
    assert.deepEqual(
      fingerprints(join(workspace, 'legacy-source')),
      JSON.parse(readFileSync(join(workspace, 'source-fingerprints.json'), 'utf8'))
    )
    return {
      generatedSha256: hash(output),
      sourceIntact: true,
      originalIdeaId: metadata.idea.value.entry.id,
      draftId: metadata.draft.value.entry.id,
      ideaStatus: 'done',
      calendarStatus: 'draft',
      publishedFixtureCount: 1,
      originalCalendarSha256: metadata.context.sourceHashes['calendar_ops.py']
    }
  }
}
