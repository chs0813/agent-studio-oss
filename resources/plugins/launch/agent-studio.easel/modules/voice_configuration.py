"""Scoped host references; never mutate global environment or return credential values."""
import os,runpy,shlex,sys
from pathlib import Path
from types import SimpleNamespace
ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/voice_clone.py'
def load():
 if str(ORIGINAL.parent) not in sys.path:sys.path.insert(0,str(ORIGINAL.parent))
 original=runpy.run_path(str(ORIGINAL));ns=original['cmd_clone'].__globals__;names={name for fields in ns['REQUIRED_ENV'].values() for name in fields}|{'MINIMAX_CN_API_KEY','MINIMAX_TTS_MODEL','MINIMAX_BASE_URL','MINIMAX_MODEL','DASHSCOPE_BASE_URL','DASHSCOPE_TTS_MODEL','FISH_BASE_URL','VOICE_PROVIDER','VOICE_MODEL','VOICE_BASE_URL','VOICE_INSTRUCT_MODE','GEMINI_TTS_MODEL','GEMINI_BASE_URL','GEMINI_VOICE'}
 for name in list(names):names.update(ns['ENV_ALIASES'].get(name,()))
 values={n:os.environ[n] for n in names if os.environ.get(n,'').strip()}
 for variable,default in [('ORCA_EASEL_VOICE_ENV_FILE',None),('ORCA_EASEL_VOICE_PROVIDER_VAULT',Path.home()/'.config/agent-secrets/providers.env')]:
  file=Path(os.environ[variable]) if os.environ.get(variable) else default
  if file and file.is_file():
   for line in file.read_text().splitlines():
    if '=' not in line or line.lstrip().startswith('#'):continue
    name,raw=line.split('=',1);name=name.strip().removeprefix('export ')
    if name not in names or name in values:continue
    try:tokens=shlex.split(raw,comments=True)
    except ValueError:continue
    if len(tokens)==1 and tokens[0]:values[name]=tokens[0]
 if not values.get('MINIMAX_API_KEY') and values.get('MINIMAX_CN_API_KEY'):values['MINIMAX_API_KEY']=values['MINIMAX_CN_API_KEY']
 ns['os']=SimpleNamespace(environ=values);ns['REQUIRED_ENV']={**ns['REQUIRED_ENV'],'minimax':('MINIMAX_API_KEY',)}
 return original,ns,values

def configured(ns,provider):
 required=ns['REQUIRED_ENV'][provider];missing=[n for n in required if not ns['env_lookup'](n)]
 result={'provider':provider,'configured':not missing,'requiredFields':list(required),'missingFields':missing,'accessVerified':False,'supportsEnrollment':provider in {'minimax','dashscope'},'supportsSampleReference':provider=='fish-audio','presetOnly':provider in {'openai-compatible','gemini'}}
 if provider=='minimax':
  from voice_runtime import speech_model
  try:model,origin=speech_model(None,ns['os'].environ);result.update(defaultSpeechModel=model,modelReferenceSource=origin)
  except ValueError as error:result.update(modelValid=False,modelError=str(error))
 return result

def redact(text,values):
 result=str(text)
 for name,value in values.items():
  if value and name.upper().endswith(('KEY','TOKEN','PASSWORD','SECRET')):result=result.replace(value,'[redacted]')
 return result
