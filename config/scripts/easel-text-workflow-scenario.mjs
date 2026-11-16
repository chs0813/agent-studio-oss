import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { hash, shellQuote } from './easel-image-workflow-helpers.mjs'

const source = [
  '课程每周二20:00开课，每节90分钟，共4节，售价299元，课后作业由老师逐篇反馈。',
  '课程说明应该先交代安排，让读者知道自己需要预留什么时间，再说明作业和反馈方式。',
  '读者可以根据自己的时间判断是否适合，不需要靠夸张承诺决定报名，也不需要把价格藏起来。',
  '写作时可以先列出时间、课时、价格和反馈四项事实，再把重复的形容词删掉，让每句话有具体信息。',
  '我曾把课程说明拆成四栏，检查时发现缺少课后反馈，补回这条后，四项课程信息才全部齐全。',
  '这次检查只证明说明包含必要信息，不代表学员一定能达到某种效果，也不代表课程适合所有人。',
  '如果还有疑问，读者可以先核对课程安排，列出自己想问的问题，再决定是否进一步了解。',
  '保持说明清楚，比反复堆叠漂亮词语更重要。每次修改后都重新读一遍，看看有没有漏掉事实。'
].join('')
export const textTaskInput = `mode=strict，target_length=140，platform=weibo。保留每周二20:00、90分钟、4节、299元和逐篇反馈。原文：${source}`
const cases = [
  ...['strict', 'summary', 'extract'].map((mode) => ({
    key: `condenser-${mode}`,
    skill: 'text-condenser',
    mode,
    input: `mode=${mode}，target_length=140，保留每周二20:00、90分钟、4节、299元和逐篇反馈。原文：${source}`
  })),
  ...['PAS', 'AIDA', 'BAB', 'STAR', 'SLAY'].map((framework) => ({
    key: `post-${framework}`,
    skill: 'post-formatter',
    framework,
    input: `主题：把课程安排说清楚。框架：${framework}。平台：公众号。语气平实，写给正在考虑学习写作的读者。只使用以下材料，不编造效果、优惠、销量或故事。成品保留每周二20:00、90分钟、4节、299元和逐篇反馈。材料：${source}`
  }))
]
const preparedInputs = new Map()
const script = String.raw`import hashlib,json,re,subprocess,sys
from pathlib import Path
workspace=Path(__file__).resolve().parent
config=json.loads((workspace/'text-input.json').read_text(encoding='utf-8'))
def call(operation,**fields):
 result=subprocess.run([sys.executable,'-S',config['bridge'],'--workspace',str(workspace)],input=json.dumps({'operation':operation,**fields}),text=True,capture_output=True)
 if result.returncode: raise RuntimeError(result.stderr)
 return json.loads(result.stdout)
if sys.argv[1]=='prepare':
 call('profiles.create',name='text-writer')
 call('profiles.writeFile',name='text-writer',filename='style.md',content='平实具体，保留课程事实，不虚构效果或优惠。')
 call('profiles.select',name='text-writer')
 tasks={}
 for case in config['cases']:
  tasks[case['key']]=call('skills.prepare',name=case['skill'],input=case['input'])
  (workspace/(case['key']+'-input.md')).write_text(tasks[case['key']]['value']['prompt'],encoding='utf-8')
 (workspace/'text-tasks.json').write_text(json.dumps(tasks,ensure_ascii=False),encoding='utf-8')
 (workspace/'outputs').mkdir(exist_ok=True)
 print('Prepared two original skills, all references, selected style and eight task inputs')
elif sys.argv[1]=='finish':
 results=[]
 original=call('text.count',text=config['source'])['value']['stats']['social_count']
 for case in config['cases']:
  path='outputs/'+case['key']+'.txt';text=(workspace/path).read_text(encoding='utf-8')
  if '~~~' in text or chr(96)*3 in text: raise ValueError('Body file must exclude code fences')
  for fact in ['每周二20:00','90分钟','4节','299元','逐篇反馈']:
   if fact not in text: raise ValueError('Lost supplied fact: '+fact+' in '+case['key'])
  if case['skill']=='text-condenser':
   checked=call('text.check',path=path,target=140,tolerance=0.05 if case['mode']=='strict' else 0.15)['value']
   report=(workspace/('outputs/'+case['key']+'-report.md')).read_text(encoding='utf-8')
   for value in ['压缩报告','原文','目标','实际',case['mode'],str(original),str(checked['check']['actual']),'保留']:
    if value not in report: raise ValueError('Incomplete original compression report: '+case['key'])
   rates=re.findall(r'压缩率\s*[:：]?\s*(\d+(?:\.\d+)?)\s*%',report)
   if not rates or abs(float(rates[0])-(1-checked['check']['actual']/original)*100)>0.6: raise ValueError('Incorrect original compression rate: '+case['key'])
   if case['mode']=='extract':
    sentences=re.findall(r'[^。！？]+[。！？]',text.strip())
    if not sentences or ''.join(sentences)!=text.strip() or any(s.strip() not in config['source'] for s in sentences): raise ValueError('Extract mode must retain original sentences')
  else:
   formatted=(workspace/('outputs/'+case['key']+'.md')).read_text(encoding='utf-8')
   fenced=re.fullmatch(r'\s*'+chr(96)*3+r'[a-z]*\n(.*?)\n'+chr(96)*3+r'\s*',formatted,re.S)
   if not fenced or fenced.group(1).rstrip()!=text.rstrip(): raise ValueError('Original post output must contain only the finished copy in a code block')
   checked=call('text.check',path=path,target=225,tolerance=25/225)['value']
   stats=checked['check']['stats'];lines=text.strip().splitlines();nonempty=[line for line in lines if line.strip()]
   if not 200<=stats['cjk_chars']<=250: raise ValueError('Original Chinese-character requirement not met: '+case['key'])
   if checked['lines']>20 or len(nonempty)<3 or any(lines[i] and lines[i+1] for i in range(len(lines)-1)): raise ValueError('Original mobile line layout not met: '+case['key'])
   if len(nonempty[0])>20 or len(nonempty[1])>20: raise ValueError('Hook/contrast exceeds 20 characters')
   if '—' in text or 'Repost if' in text or not any(word in nonempty[-1] for word in ['评论','收藏','关注']): raise ValueError('Original tone/CTA not met')
   if sum(len(line)>25 for line in nonempty)>4 or any(len(line)>45 for line in nonempty): raise ValueError('Original short-line layout not met')
  if not checked['check']['pass'] or checked['exitCode']!=0: raise ValueError('Original word-count check failed: '+case['key']+' '+checked['check']['advice'])
  results.append({'key':case['key'],'skill':case['skill'],'path':path,'sha256':hashlib.sha256((workspace/path).read_bytes()).hexdigest(),'check':checked})
 (workspace/'module-result.json').write_text(json.dumps({'results':results,'tasks':json.loads((workspace/'text-tasks.json').read_text(encoding='utf-8')),'originalCount':original},ensure_ascii=False),encoding='utf-8')
 print('Eight actual bodies passed original counts, formats, source-fact checks and extract fidelity')
else: raise ValueError('Use prepare or finish')
`

export const textScenario = {
  name: 'text',
  prepare(workspace) {
    writeFileSync(join(workspace, 'text-task.py'), script)
    writeFileSync(
      join(workspace, 'text-input.json'),
      JSON.stringify({
        bridge: resolve('resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'),
        source,
        cases
      })
    )
    preparedInputs.set(workspace, hash(readFileSync(join(workspace, 'text-input.json'))))
  },
  prompt(workspace) {
    return [
      '实际执行原 text-condenser 和 post-formatter 技能，完成三种裁剪模式与五种框架的全部8项成品。不安装依赖、不新建Agent、不向外发布，不改验收脚本或输入配置。',
      `先执行 python3 -S ${shellQuote(join(workspace, 'text-task.py'))} prepare；读取 text-input.json 和每个 *-input.md。`,
      '逐项按原技能和参考资料制作。每个正文保存 outputs/<key>.txt，正文单独计数，不含标题标签、报告或代码围栏。裁剪另写 outputs/<key>-report.md，完整保留原压缩报告格式、脚本实际原文/成品字数及已删比例。extract只选原句，summary改写，strict循环原字数check到pass。',
      '帖子按原框架次序、短句/空行/中文CTA制作，原文事实完整保留。正文既满足原cjk_chars 200–250，也满足原social_count 200–250，最多20实际行。用原共享text.check反馈调整，不能靠自数字数。每个帖子另外保存 outputs/post-<框架>.md，按原要求只放成品代码块、无前后解释，与同名txt正文一致。',
      `全部完成后执行 python3 -S ${shellQuote(join(workspace, 'text-task.py'))} finish；若失败按原模块反馈修改实际正文并重验，不得修改脚本或放宽门槛。`,
      '最后用Markdown链接引用全部8个正文、5个帖子Markdown、3个压缩报告和module-result.json真实文件。'
    ].join('\n')
  },
  verify(workspace) {
    assert.equal(readFileSync(join(workspace, 'text-task.py'), 'utf8'), script)
    assert.equal(
      hash(readFileSync(join(workspace, 'text-input.json'))),
      preparedInputs.get(workspace)
    )
    const metadata = JSON.parse(readFileSync(join(workspace, 'module-result.json'), 'utf8'))
    assert.equal(metadata.results.length, 8)
    const artifacts = []
    for (const result of metadata.results) {
      assert.equal(hash(readFileSync(join(workspace, result.path))), result.sha256)
      assert.equal(result.check.exitCode, 0)
      assert.equal(result.check.check.pass, true)
      artifacts.push({ path: result.path, sha256: result.sha256 })
      if (result.skill === 'text-condenser') {
        const path = `outputs/${result.key}-report.md`
        artifacts.push({ path, sha256: hash(readFileSync(join(workspace, path))) })
      } else {
        const path = `outputs/${result.key}.md`
        artifacts.push({ path, sha256: hash(readFileSync(join(workspace, path))) })
      }
    }
    artifacts.push({
      path: 'module-result.json',
      sha256: hash(readFileSync(join(workspace, 'module-result.json')))
    })
    return {
      generatedSha256: artifacts[0].sha256,
      artifacts,
      caseCount: 8,
      results: metadata.results.map(({ key, check }) => ({
        key,
        actual: check.check.actual,
        cjk: check.check.stats.cjk_chars,
        lines: check.lines
      }))
    }
  }
}
