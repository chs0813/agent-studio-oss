import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { shellQuote } from './easel-image-workflow-helpers.mjs'

const modules = resolve('resources/plugins/launch/agent-studio.easel/modules')
const skill = join(modules, 'vendor/skills/novel-writer')
const wordcount = join(modules, 'vendor/wordcount.py')
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const book = '灯塔的第二封信'
const seeds = {
  'bible/world.md':
    '# 用户给定世界\n现实海滨小镇，旧灯塔已成为档案馆。没有魔法、穿越或超自然现象。主线发生在2026-10-11。\n',
  'bible/characters.md':
    '# 用户给定人物\n林舟：27岁女性，档案馆工作人员。林海：林舟的父亲，三年前去世。人物关系和身份不可改。\n',
  'bible/voice.md':
    '# 用户给定文风\n第三人称近距离视角，贴近林舟的感官与行动。以对话和细节推动事件，避免总结说教。\n',
  'bible/canon.md':
    '# 既定事实\n林舟是27岁女性；父亲林海三年前已去世。旧灯塔是现实档案馆。以下追加已发生事件，不改以上事实。\n'
}
const input =
  '为《灯塔的第二封信》建立三级大纲，写黄金前三章并逐章续写，每章目标2000字、容差15%。严格遵守已给世界/人物/文风和canon，每章定稿同步摘要、角色、剧情线、伏笔及进度。隔离QA数据，无平台发布。'
const helper = String.raw`import hashlib,json,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
plan=json.loads((workspace/'novel-plan.json').read_text())
book=workspace/plan['bookPath']
def sha(path): return hashlib.sha256(path.read_bytes()).hexdigest()
for file,digest in plan['immutable'].items():
 if sha(workspace/file)!=digest: raise ValueError('Immutable novel input changed: '+file)
for source in plan['sources']:
 if sha(Path(source['path']))!=source['sha256']: raise ValueError('Original source changed')
def run(script,args):
 result=subprocess.run([sys.executable,'-B',script,*args],cwd=workspace,text=True,capture_output=True,timeout=20)
 with (workspace/'novel-calls.jsonl').open('a') as stream: stream.write(json.dumps({'script':script,'arguments':args,'exitCode':result.returncode,'stdout':result.stdout,'stderr':result.stderr},ensure_ascii=False)+'\n')
 if result.returncode: raise ValueError(result.stderr or result.stdout)
 return result.stdout
def checks(number):
 path=book/'chapters'/f'{number:03d}.md'
 count=json.loads(run(plan['wordcount'],['count','-f',str(path),'--json']))
 check=json.loads(run(plan['wordcount'],['check','-f',str(path),'--target',str(plan['target']),'--tolerance','0.15','--json']))
 if not check['pass']: raise ValueError('Chapter wordcount failed')
 slop=json.loads(run(plan['novelOps'],['slopcheck','-f',str(path),'--json']))
 return {'chapter':number,'path':str(path.relative_to(workspace)),'sha256':sha(path),'stats':count,'check':check,'slop':slop}
checkpoint=workspace/'novel-checkpoints.json'
snapshots=json.loads(checkpoint.read_text()) if checkpoint.exists() else []
for snapshot in snapshots:
 if sha(workspace/snapshot['path'])!=snapshot['sha256']: raise ValueError('Completed chapter changed during continuation')
if sys.argv[1]=='record':
 number=int(sys.argv[2])
 if number!=len(snapshots)+1 or number>3: raise ValueError('Record each completed chapter in order')
 item=checks(number)
 for file in ['state/summary.md','state/character-state.md','state/plot-arcs.md']:
  text=(book/file).read_text()
  if len(text)<80 or '\u6797\u821F' not in text: raise ValueError('Actual continuation state required: '+file)
 canon=(book/'bible/canon.md').read_text()
 if not canon.startswith(plan['canonPrefix']) or len(canon)<len(plan['canonPrefix'])+80*number: raise ValueError('Canon events must be appended')
 run(plan['novelOps'],['record','--root',str(workspace/'outputs'),'--book',plan['book'],'--chapter',str(number),'--title',f'\u7B2C{number}\u7AE0','--words',str(item['stats']['social_count']),'--status','done','--when',plan['when']])
 item['stateHashes']={file:sha(book/file) for file in ['bible/canon.md','state/summary.md','state/character-state.md','state/plot-arcs.md']}
 snapshots.append(item)
 checkpoint.write_text(json.dumps(snapshots,ensure_ascii=False,indent=2))
 print('Recorded actual chapter '+str(number))
elif sys.argv[1]=='finish':
 if len(snapshots)!=3: raise ValueError('Three original completed chapters required')
 for file in ['outline/overview.md','outline/volumes.md','outline/chapters.md']:
  if len((book/file).read_text())<120: raise ValueError('Complete three-level outline required')
 before={str(p):sha(p) for p in book.rglob('*') if p.is_file()}
 run(plan['novelOps'],['scaffold','--root',str(workspace/'outputs'),'--book',plan['book']])
 if before!={str(p):sha(p) for p in book.rglob('*') if p.is_file()}: raise ValueError('Scaffold replaced existing book files')
 last=snapshots[-1]
 run(plan['novelOps'],['record','--root',str(workspace/'outputs'),'--book',plan['book'],'--chapter','3','--title','\u7B2C3\u7AE0','--words',str(last['stats']['social_count']),'--status','done','--when',plan['when']])
 progress=json.loads((book/'state/progress.json').read_text())
 if [x['chapter'] for x in progress['chapters']]!=[1,2,3]: raise ValueError('Original upsert must keep exactly three chapters')
 output={'chapters':[checks(i) for i in [1,2,3]],'progress':progress,'scaffoldPreserved':True,'sourceHashes':plan['sources'],'creativeQualityGuaranteed':False}
 (workspace/'novel-result.json').write_text(json.dumps(output,ensure_ascii=False,indent=2))
 print('Verified original operations and three saved chapters; slop checks are advisory')
else: raise ValueError('Use record N or finish')
`
function originalSources() {
  const resources = JSON.parse(
    readFileSync(join(modules, 'vendor/skills/task-resources.json'), 'utf8')
  )['novel-writer']
  return [
    join(skill, 'SKILL.md'),
    ...resources.map(({ filename }) =>
      filename.startsWith('vendor/') ? join(modules, filename) : join(skill, filename)
    )
  ].map((path) => ({ path, sha256: sha(readFileSync(path)) }))
}
function expectedPlan() {
  const bookPath = `outputs/${book}`
  return {
    book,
    bookPath,
    target: 2000,
    when: '2026-10-11',
    wordcount,
    novelOps: join(skill, 'scripts/novel_ops.py'),
    sources: originalSources(),
    immutable: Object.fromEntries([
      ...Object.entries(seeds)
        .filter(([file]) => file !== 'bible/canon.md')
        .map(([file, text]) => [`${bookPath}/${file}`, sha(Buffer.from(text))]),
      ['novel-case.py', sha(Buffer.from(helper))]
    ]),
    canonPrefix: seeds['bible/canon.md']
  }
}
function original(workspace, script, args, request) {
  const result = spawnSync(process.env.ORCA_MEDIA_PYTHON || 'python3', ['-B', script, ...args], {
    cwd: workspace,
    input: request && JSON.stringify(request),
    encoding: 'utf8',
    timeout: 30000,
    maxBuffer: 2 * 1024 * 1024
  })
  assert.equal(result.status, 0, result.stderr || result.error?.message)
  return result.stdout
}
function validatePlan(workspace) {
  const plan = JSON.parse(readFileSync(join(workspace, 'novel-plan.json'), 'utf8'))
  assert.deepEqual(plan, expectedPlan())
  for (const [file, hash] of Object.entries(plan.immutable)) {
    assert.equal(sha(readFileSync(join(workspace, file))), hash)
  }
  const task = readFileSync(join(workspace, 'novel-task.md'), 'utf8')
  for (const source of plan.sources) {
    assert(
      task.includes(readFileSync(source.path, 'utf8')),
      'Full original resources must remain in the role task'
    )
  }
  return plan
}
export const novelsScenario = {
  name: 'novels',
  prepare(workspace) {
    const plan = expectedPlan()
    original(workspace, plan.novelOps, [
      'scaffold',
      '--root',
      join(workspace, 'outputs'),
      '--book',
      book
    ])
    for (const [file, text] of Object.entries(seeds)) {
      writeFileSync(join(workspace, plan.bookPath, file), text)
    }
    const task = JSON.parse(
      original(workspace, join(modules, 'content_bridge.py'), ['--workspace', workspace], {
        operation: 'skills.prepare',
        name: 'novel-writer',
        input
      })
    ).value
    writeFileSync(join(workspace, 'novel-task.md'), task.prompt)
    writeFileSync(join(workspace, 'novel-case.py'), helper)
    writeFileSync(join(workspace, 'novel-plan.json'), JSON.stringify(plan, null, 2))
  },
  prompt(workspace) {
    const command = `python3 -B ${shellQuote(join(workspace, 'novel-case.py'))}`
    return [
      `在 ${workspace} 完整阅读 novel-task.md、novel-plan.json 和本书 bible/，实际执行原小说技能。`,
      input,
      '先写完整三级大纲，再依次写001.md/002.md/003.md，章末留有效悬念。设定world/characters/voice是用户给定，不修改；canon保留原前缀并逐章追加已发生事实。',
      '每章写前重新加载相关大纲、canon和state；每章定稿后同步summary/character-state/plot-arcs和canon。三个state文件要具体写出林舟当前状态、事件和未回收伏笔，不能只抄模板。',
      `每完成一章执行 ${command} record N，以原脚本的实际字数门禁、slop和进度写入为准；完成前章后不能为了续写回头改它。字数不达标先调整该章再record，slop命中是advisory需如实说明。`,
      `最后执行 ${command} finish；它再次运行原scaffold/upsert和检查，不可编辑helper/plan/task/原资源或伪造返回。`,
      '不安装依赖、不新建Agent、不改全局配置、不发布。不用省略号或占位正文；实际三章都要达到字数门禁。',
      '最终用Markdown链接引用本书每个bible/outline/state/chapters文件，以及novel-result.json、novel-checkpoints.json、novel-calls.jsonl；说明检查局限，不声称机械检查保证文学质量。'
    ].join('\n')
  },
  verify(workspace) {
    const plan = validatePlan(workspace)
    const results = JSON.parse(readFileSync(join(workspace, 'novel-result.json'), 'utf8'))
    const snapshots = JSON.parse(readFileSync(join(workspace, 'novel-checkpoints.json'), 'utf8'))
    assert.equal(snapshots.length, 3)
    assert.equal(results.creativeQualityGuaranteed, false)
    assert.equal(results.scaffoldPreserved, true)
    assert.deepEqual(results.sourceHashes, plan.sources)
    assert.equal(results.chapters.length, 3)
    const calls = readFileSync(join(workspace, 'novel-calls.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.equal(calls.filter(({ arguments: args }) => args[0] === 'record').length, 4)
    assert.equal(calls.filter(({ arguments: args }) => args[0] === 'scaffold').length, 1)
    results.chapters.forEach((item, index) => {
      assert.equal(item.chapter, index + 1)
      assert.equal(item.path, `${plan.bookPath}/chapters/${String(index + 1).padStart(3, '0')}.md`)
      assert.equal(sha(readFileSync(join(workspace, item.path))), item.sha256)
      assert.equal(snapshots[index].sha256, item.sha256)
      const actual = JSON.parse(
        original(workspace, wordcount, [
          'check',
          '-f',
          join(workspace, item.path),
          '--target',
          '2000',
          '--tolerance',
          '0.15',
          '--json'
        ])
      )
      assert.deepEqual(item.check, actual)
      assert.equal(actual.pass, true)
      assert.equal(results.progress.chapters[index].words, actual.actual)
    })
    assert.deepEqual(
      results.progress,
      JSON.parse(readFileSync(join(workspace, plan.bookPath, 'state/progress.json'), 'utf8'))
    )
    assert.deepEqual(
      results.progress.chapters.map(({ chapter, status, updated }) => ({
        chapter,
        status,
        updated
      })),
      [1, 2, 3].map((chapter) => ({ chapter, status: 'done', updated: plan.when }))
    )
    const last = snapshots.at(-1)
    for (const [file, hash] of Object.entries(last.stateHashes)) {
      assert.equal(sha(readFileSync(join(workspace, plan.bookPath, file))), hash)
    }
    const paths = [
      'bible/world.md',
      'bible/characters.md',
      'bible/voice.md',
      'bible/canon.md',
      'outline/overview.md',
      'outline/volumes.md',
      'outline/chapters.md',
      'state/summary.md',
      'state/character-state.md',
      'state/plot-arcs.md',
      'state/progress.json',
      'state/progress.md',
      'chapters/001.md',
      'chapters/002.md',
      'chapters/003.md'
    ].map((file) => `${plan.bookPath}/${file}`)
    paths.push('novel-result.json', 'novel-checkpoints.json', 'novel-calls.jsonl')
    const artifacts = paths.map((path) => {
      const bytes = readFileSync(join(workspace, path))
      return { path, bytes: bytes.length, sha256: sha(bytes) }
    })
    return {
      recipe: 'novels',
      metadataPath: 'novel-result.json',
      generatedSha256: results.chapters[0].sha256,
      artifacts,
      originalChapterCount: 3,
      completedChapterBytesPreserved: true,
      originalRecordCalls: 4,
      originalSkillSha256: plan.sources[0].sha256
    }
  },
  readPersisted(workspace) {
    const plan = validatePlan(workspace)
    const saved = JSON.parse(readFileSync(join(workspace, 'novel-result.json'), 'utf8'))
    const progress = original(workspace, plan.novelOps, [
      'show',
      '--root',
      join(workspace, 'outputs'),
      '--book',
      book
    ])
    assert.equal(
      progress.trim(),
      readFileSync(join(workspace, plan.bookPath, 'state/progress.md'), 'utf8').trim()
    )
    for (const item of saved.chapters) {
      const fresh = JSON.parse(
        original(workspace, wordcount, ['count', '-f', join(workspace, item.path), '--json'])
      )
      assert.deepEqual(fresh, item.stats)
    }
    return { freshOriginalReads: 4, artifactsUnchanged: true, creativeGenerationReplayed: false }
  }
}
