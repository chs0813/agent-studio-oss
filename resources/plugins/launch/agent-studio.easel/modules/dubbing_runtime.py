"""Original orchestration delegates Edge lines to the selected speech owner and observes real voices."""
import json,os,runpy,shutil,subprocess,tempfile
from pathlib import Path
from types import SimpleNamespace
from content_paths import digest
from tts_runtime import redact
ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/multivoice.py'
def load(paths,selected,commands,with_speaker=False):
 original=runpy.run_path(str(ORIGINAL));ns=original['dub'].__globals__;reports=[];layouts=[];speech_calls=[];voice_calls=[];tts=runpy.run_path(str(ORIGINAL.with_name('tts.py')))
 def run(args,**options):
  if len(args)>1 and Path(str(args[1])).name=='voice_clone.py':
   from voice_child_owner import execute
   return execute(paths,args,commands,voice_calls)
  if len(args)>1 and Path(str(args[1])).name=='tts.py':
   import media_backends
   parsed=tts['build_parser']().parse_args(args[2:]);output=Path(parsed.output).resolve().relative_to(paths.workspace).as_posix()
   request={'operation':'tts.run','mode':'speak','text':parsed.text,'outputPath':str(output),'parameters':{'engine':'edge','voice':parsed.voice,'rate':parsed.rate,'pitch':parsed.pitch,'volume':parsed.volume}}
   if parsed.proxy:request['parameters']['proxy']=parsed.proxy
   try:value=media_backends.execute(paths,request)
   except (ValueError,OSError) as e:return subprocess.CompletedProcess(args,2,'',redact(str(e)))
   commands.extend(value.get('executedCommands',[]));speech_calls.append({'backend':value['backend'],'commands':value.get('executedCommands',[])})
   return subprocess.CompletedProcess(args,0,json.dumps({'backend':value['backend']}),'')
  actual=list(args)
  if actual[0] in selected:actual[0]=selected[actual[0]]['path']
  commands.append([redact(x) for x in actual]);options['env']={**options.get('env',os.environ),'PYTHONDONTWRITEBYTECODE':'1'};result=subprocess.run(actual,**options)
  if len(actual)>1 and Path(str(actual[1])).name=='voice_clone.py' and result.returncode:return subprocess.CompletedProcess(actual,result.returncode,'','Closed speech provider failed; check host configuration and voice ID')
  return result
 def temporary(*args,**options):
  options.setdefault('dir',str(paths.workspace/'outputs'));return tempfile.TemporaryDirectory(*args,**options)
 ns['subprocess']=SimpleNamespace(run=run,DEVNULL=subprocess.DEVNULL,PIPE=subprocess.PIPE);ns['shutil']=SimpleNamespace(which=lambda name:selected[name]['path'] if name in selected else shutil.which(name));ns['tempfile']=SimpleNamespace(TemporaryDirectory=temporary)
 legacy=ns['_synth_line']
 def synth(p,out,proxy,strict_closed=False):
  if p['engine']=='clone' and not p.get('voice'):p={**p,'voice':ns['DEFAULT_NARRATOR_VOICE']}
  previous=len(speech_calls);previous_voice=len(voice_calls);ok,note=legacy(p,out,proxy,strict_closed)
  if ok:
   engine='clone' if note=='clone' else 'edge';voice=p.get('voice_id') if engine=='clone' else p.get('voice');speech=speech_calls[-1] if len(speech_calls)>previous else None
   if speech:
    found=[]
    for actual in speech['commands']:
     if 'edge-tts' in selected and actual and actual[0]==selected['edge-tts']['path']:
      for i,arg in enumerate(actual):
       if arg=='--voice' and i+1<len(actual):found.append(actual[i+1])
       if arg.startswith('--voice='):found.append(arg.split('=',1)[1])
    if found:engine='edge';voice=found[-1]
    else:engine='backend';voice=speech['backend']['id']
   report={'idx':p['idx'],'speaker':p['speaker'],'text':p['text'],'emotion':p.get('emotion',''),'requestedEngine':p['engine'],'resolvedEngine':engine,'voice':voice,'provider':p.get('provider') if engine=='clone' else None,'rate':p['rate'],'pitch':p['pitch'],'volume':p['volume'],'durationSec':ns['_probe_dur'](out),'sha256':digest(out),'note':redact(note)}
   if speech:report['speechBackend']=speech['backend']
   if len(voice_calls)>previous_voice:report['voiceBackend']=voice_calls[-1]
   reports.append(report)
  return ok,note
 ns['_synth_line']=synth
 if with_speaker:
  srt=ns['build_srt'];ns['build_srt']=lambda plan,durations,gap,**options:srt(plan,durations,gap,with_speaker=True)
 layout=ns['shot_layout']
 def observed(*args,**options):
  value=layout(*args,**options)
  if with_speaker:value['srt']=[(start,end,(str(row['speaker'])+'：' if row['speaker']!=ns['NARRATOR'] else '')+label) for (start,end,label),row in zip(value['srt'],value['timing'])]
  layouts.append(value);return value
 ns['shot_layout']=observed;original['shot_layout']=observed
 return original,reports,layouts
