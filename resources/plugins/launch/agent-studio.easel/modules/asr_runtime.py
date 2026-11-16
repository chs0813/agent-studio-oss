"""Scoped original imports load only host-owned local model data; no automatic downloads."""
import builtins,importlib.metadata,os,runpy,shutil,subprocess,tempfile
from pathlib import Path
from types import SimpleNamespace
from content_paths import digest
ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/asr.py'
def model_reference(name):
 variable='ORCA_EASEL_ASR_MODEL_'+name.upper().replace('-','_').replace('.','_');configured=os.environ.get(variable)
 path=Path(configured).expanduser() if configured else Path.home()/'.cache/easel-models'/('faster-whisper-'+name)
 if not path.is_dir() or any(not (path/n).is_file() for n in ['config.json','model.bin','tokenizer.json']):raise ValueError('ASR local model is not ready; configure '+variable+' with an existing complete model directory')
 path=path.resolve(strict=True);files={p.name:{'sha256':digest(p),'bytes':p.stat().st_size} for p in path.iterdir() if p.is_file() and p.name in ['config.json','model.bin','tokenizer.json','vocabulary.txt','vocabulary.json']}
 return {'requestedModel':name,'path':str(path),'localFilesOnly':True,'files':files,'libraryVersions':{n:importlib.metadata.version(n) for n in ['faster-whisper','ctranslate2']}}
def availability(names):
 result={}
 for name in names:
  try:model=model_reference(name);result[name]={'ready':True,'path':model['path']}
  except (ValueError,importlib.metadata.PackageNotFoundError):result[name]={'ready':False}
 return result
def load(selected,commands,stage,source=None,word_timestamps=False):
 state={}
 def constructor(model,*args,**kwargs):
  from faster_whisper import WhisperModel
  reference=model_reference(state['requestedModel']);state['runtimeModel']=reference
  model=WhisperModel(reference['path'],*args,**kwargs,local_files_only=True,use_auth_token=False)
  if word_timestamps:
   from asr_word_timestamps import observe
   return observe(model,state)
  return model
 def imported(name,globals=None,locals=None,fromlist=(),level=0):
  if name=='faster_whisper':return SimpleNamespace(WhisperModel=constructor)
  return builtins.__import__(name,globals,locals,fromlist,level)
 original=runpy.run_path(str(ORIGINAL),init_globals={'__builtins__':{**vars(builtins),'__import__':imported}});ns=original['cmd_transcribe'].__globals__
 def run(args,**options):
  actual=[selected[args[0]]['path'] if args[0] in selected else args[0],*args[1:]];commands.append(actual.copy());return subprocess.run(actual,**options)
 ns['subprocess']=SimpleNamespace(run=run,PIPE=subprocess.PIPE)
 ns['shutil']=SimpleNamespace(which=lambda n:selected[n]['path'] if n in selected else shutil.which(n),rmtree=shutil.rmtree)
 ns['tempfile']=SimpleNamespace(mkdtemp=lambda prefix='asr_',**options:tempfile.mkdtemp(prefix=prefix,dir=stage),TemporaryDirectory=tempfile.TemporaryDirectory)
 ns['_ensure_proxy']=lambda:None
 transcribe=ns['_transcribe_audio']
 def observed(audio,args):
  state['requestedModel']=args.model;cues,meta=transcribe(audio,args)
  if source:meta={**meta,'source':str(source)}
  state.update(cues=[{'start':s,'end':e,'text':text} for s,e,text in cues],transcription=meta)
  return cues,meta
 ns['_transcribe_audio']=observed
 if word_timestamps:
  from asr_word_timestamps import render
  original_json=ns['_render_json']
  ns['_render_json']=lambda cues,meta:render(original_json,state,cues,meta)
 return original,state
