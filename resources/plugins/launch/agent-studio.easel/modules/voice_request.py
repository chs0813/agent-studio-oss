"""Original voice command inputs; workspace-owned sources and staged output destinations."""
import math,re
from urllib.parse import urlparse
from pathlib import Path
from content_paths import digest,inside,component
from speech_operation_request import AUDIO,destination
MODES={'providers':set(),'selftest':set(),'check':{'provider','model','region'},'enroll-plan':{'provider','model','region','samplePath','sampleUrl','name','outputPath'},'enroll':{'provider','model','region','samplePath','sampleUrl','name','outputPath'},'clone':{'provider','model','region','text','voiceId','emotion','speed','samplePath','sampleText','outputPath','topic'}}
PROVIDERS={'minimax','dashscope','fish-audio','openai-compatible','gemini'}
def prepare(paths,request):
 mode=request.get('mode')
 if mode not in MODES or set(request)-({'operation','mode'}|MODES[mode]):raise ValueError('Unsupported voice command fields')
 provider=request.get('provider')
 if mode not in {'providers','selftest'} and provider not in PROVIDERS:raise ValueError('Explicit supported voice provider required')
 for key in ['model','text','voiceId','sampleText','emotion','name','topic','samplePath','sampleUrl','outputPath']:
  if key in request and (not isinstance(request[key],str) or (key not in {'sampleText','emotion'} and not request[key].strip())):raise ValueError('Voice text fields must be strings: '+key)
 if request.get('region','cn') not in {'cn','global'} or ('region' in request and provider!='minimax'):raise ValueError('Voice region is only supported for MiniMax')
 speed=request.get('speed',1)
 if isinstance(speed,bool) or not isinstance(speed,(int,float)) or not math.isfinite(speed) or not .5<=speed<=2:raise ValueError('Voice speed must be finite from0.5to2')
 sample=inside(paths.workspace,paths.workspace/request['samplePath'],existing=True) if request.get('samplePath') else None
 if sample and (not sample.is_file() or sample.suffix.lower() not in {'.mp3','.wav','.m4a'}):raise ValueError('Original audio sample file required')
 if mode in {'enroll','enroll-plan'}:
  if provider not in {'minimax','dashscope'}:raise ValueError('Provider does not support original sample enrollment')
  if provider=='minimax':
   if not sample:raise ValueError('MiniMax enrollment requires a user-authorized local sample')
   if request.get('name') and not re.fullmatch(r'[A-Za-z][A-Za-z0-9_-]{7,255}',request['name']):raise ValueError('MiniMax voice ID requires8to256 letters/digits/hyphen/underscore and first letter')
  if provider=='dashscope':
   u=urlparse(request.get('sampleUrl',''))
   if u.scheme!='https' or not u.hostname or u.username or u.password:raise ValueError('DashScope enrollment requires public HTTPS sample URL')
  output=destination(paths,request.get('outputPath'),{'.json'})
 elif mode=='clone':
  if not request.get('text') or len(request['text'])>10000:raise ValueError('Nonempty voice text up to10000characters required')
  if not request.get('voiceId') and provider not in {'gemini','openai-compatible'} and not (provider=='fish-audio' and sample):raise ValueError('Registered voice ID, reference model ID or preset voice required')
  output=destination(paths,request.get('outputPath') or 'outputs/'+component(request.get('topic','voice-clone'))+'/voice'+('.wav' if provider=='gemini' else '.mp3'),set(AUDIO))
 else:output=None
 if output and output.exists():raise ValueError('Voice export would overwrite an existing file')
 return mode,provider,sample,output,({'path':str(sample),'sha256':digest(sample),'bytes':sample.stat().st_size} if sample else None)
