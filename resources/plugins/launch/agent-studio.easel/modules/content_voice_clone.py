"""Original voice lifecycle exports through the existing installed media owner."""
import contextlib,io,json,tempfile
from pathlib import Path
from content_paths import digest,inside
from content_export_files import publish
from speech_operation_request import AUDIO
from tts_runtime import tools,probe
from voice_configuration import load,configured,redact
from voice_request import prepare,PROVIDERS
from voice_runtime import bind,MINIMAX_BASE

def execute(paths,request):
 mode,provider,sample,output,source=prepare(paths,request);original,ns,values=load();commands=[];events=[];selected=tools() if mode in {'clone','enroll','enroll-plan'} else {};stdout,stderr=io.StringIO(),io.StringIO();data={};artifacts=[]
 value={'kind':'voice','mode':mode,'status':'passed','sourceAuthority':'shared/scripts/voice_clone.py','data':data,'runtimeTools':selected,'executedRequests':events,'executedCommands':commands,'artifacts':artifacts}
 if mode=='providers':data.update(providers=[configured(ns,p) for p in sorted(PROVIDERS)],accessVerified=False)
 elif mode=='check':
  data.update(configured(ns,provider))
  with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):ns['cmd_check'](ns['build_parser']().parse_args(['check','--provider',provider]))
 elif mode=='selftest':
  with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):
   code=ns['cmd_selftest'](None)
  if code:raise ValueError('Original voice offline selftest failed')
 else:
  if 'ffprobe' not in selected:raise ValueError('Voice verification requires installed ffprobe')
  if source:
   info=probe(sample,selected,commands);source.update(durationSec=info['duration_sec'],codec=info['codec'])
   if source['durationSec']<=0 or not source['bytes']:raise ValueError('Voice sample audio is empty')
   if mode in {'enroll','enroll-plan'} and provider=='minimax' and (not 10<=source['durationSec']<=300 or source['bytes']>20*1024*1024):raise ValueError('MiniMax authorized sample must be10to300seconds and at most20MiB')
  plan={'provider':provider,'configuration':configured(ns,provider),'sample':source,'sampleUrl':request.get('sampleUrl'),'requestedVoiceId':request.get('name'),'steps':['upload sample','register voice'] if provider=='minimax' else ['register public authorized sample URL'],'externalExecuted':False,'sampleRightsMustBeUserConfirmed':True,'apiAuthority':'https://platform.minimax.cn/docs/api-reference/voice-cloning-clone' if provider=='minimax' else 'Original Easel DashScope API','endpoint':MINIMAX_BASE[request.get('region','cn')]+'/v1/voice_clone' if provider=='minimax' else None}
  output.parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,output.parent,existing=True)
  with tempfile.TemporaryDirectory(prefix='.voice-',dir=output.parent) as temporary:
   staged=Path(temporary)/output.name
   if mode=='enroll-plan':data.update(plan);staged.write_text(json.dumps(plan,ensure_ascii=False,indent=2)+'\n')
   else:
    cfg=configured(ns,provider)
    if not cfg['configured']:raise ValueError('Voice provider references missing: '+','.join(cfg['missingFields']))
    bind(ns,request,events);args=['enroll' if mode=='enroll' else 'clone','--provider',provider]
    for key,flag in [('model','--model'),('name','--name'),('sampleUrl','--sample-url'),('text','--text'),('voiceId','--voice-id'),('sampleText','--sample-text'),('emotion','--emotion'),('speed','--speed')]:
     if key in request:args.extend([flag,str(request[key])])
    if sample:args.extend(['--sample',str(sample)])
    if mode=='clone':args.extend(['--output',str(staged)])
    with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):
     parsed=ns['build_parser']().parse_args(args)
     try:
      if mode=='enroll':
       voice_id=ns['enroll_minimax' if provider=='minimax' else 'enroll_dashscope'](parsed);data.update(provider=provider,voiceId=voice_id,sample=source,sampleUrl=request.get('sampleUrl'),externalExecuted=True,enrollmentConfirmed=True);staged.write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
      else:
       code=ns['cmd_clone'](parsed)
       if code:raise ValueError('Original voice synthesis did not complete')
     except SystemExit:raise ValueError('Closed voice provider did not complete; inspect host references, registered voice ID and account access') from None
    if mode=='clone':
     info=probe(staged,selected,commands)
     if info['duration_sec']<=0 or not info['size_bytes']:raise ValueError('Voice provider exported empty audio')
     expected={'.mp3':'mp3','.wav':'pcm_s16le','.m4a':'aac'}[staged.suffix.lower()]
     if info['codec']!=expected:raise ValueError('Voice codec does not match requested original format')
     voice_id=request.get('voiceId') or ((values.get('GEMINI_VOICE','').strip() or 'Kore') if provider=='gemini' else ('alloy' if provider=='openai-compatible' and values.get('VOICE_MODEL')!='auto' else None))
     data.update(provider=provider,voiceId=voice_id,requestedVoiceId=request.get('voiceId'),sample=source,emotion=request.get('emotion',''),speed=request.get('speed',1),outputInfo={**info,'path':str(output)},externalExecuted=True,sampleCloningVerified=False)
   if sample and digest(sample)!=source['sha256']:raise ValueError('Voice sample changed during execution')
   publish([staged],[output])
  artifacts.append({'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':'application/json' if output.suffix.lower()=='.json' else AUDIO[output.suffix.lower()]})
 value['originalReport']=redact(stdout.getvalue().strip(),values).replace(str(staged),str(output)) if output and mode!='enroll-plan' else redact(stdout.getvalue().strip(),values)
 value['diagnostics']=redact(stderr.getvalue().strip(),values)
 return value
