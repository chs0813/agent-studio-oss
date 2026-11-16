"""Contained original ASR requests; host owns model references and execution identity."""
import re
from content_paths import component,inside
FORMATS=('srt','ass','txt','json')
COMPUTE=('default','auto','int8','int8_float32','int8_float16','int8_bfloat16','int16','float16','bfloat16','float32')
def prepare(paths,request):
 mode=request.get('mode')
 if mode in ('info','selftest'):
  if set(request)-{'operation','mode'}:raise ValueError('ASR '+mode+' has no overrides')
  return None
 if mode!='transcribe' or set(request)-{'operation','mode','inputPath','format','model','language','device','computeType','maxLineChars','beamSize','resolution','outputPath','topic','wordTimestamps'}:raise ValueError('Unknown ASR mode or field')
 if 'wordTimestamps' in request and type(request['wordTimestamps']) is not bool:raise ValueError('wordTimestamps must be boolean')
 if request.get('wordTimestamps') and request.get('format')!='json':raise ValueError('Actual word timestamps require explicit JSON output')
 if request.get('format','srt') not in FORMATS or request.get('device','cpu') not in ('cpu','cuda','auto') or request.get('computeType','int8') not in COMPUTE:raise ValueError('Invalid ASR format or execution option')
 for name in ['maxLineChars','beamSize']:
  value=request.get(name,18 if name=='maxLineChars' else 5)
  if isinstance(value,bool) or not isinstance(value,int) or value<=0:raise ValueError('ASR '+name+' must be a positive integer')
 for name,default,pattern in [('model','base',r'[a-z][a-z0-9.-]*'),('language','auto',r'auto|[a-z]{2,3}'),('resolution',None,r'[1-9][0-9]*[xX][1-9][0-9]*')]:
  value=request.get(name,default)
  if value is not None and (not isinstance(value,str) or not re.fullmatch(pattern,value)):raise ValueError('Invalid ASR '+name)
 value=request.get('inputPath')
 if not isinstance(value,str) or not value:raise ValueError('ASR requires a workspace audio or video')
 source=inside(paths.workspace,paths.workspace/value,existing=True)
 if not source.is_file():raise ValueError('ASR input must be a file')
 fmt=request.get('format','srt');value=request.get('outputPath','outputs/'+component(request.get('topic','asr'))+'/transcript.'+fmt)
 if not isinstance(value,str) or not value:raise ValueError('Invalid ASR output path')
 output=inside(paths.workspace,paths.workspace/value)
 if not output.is_relative_to(paths.workspace/'outputs') or output.suffix.lower()!='.'+fmt:raise ValueError('ASR output must match format under outputs')
 if (paths.workspace/value).is_symlink() or output.exists():raise ValueError('ASR output already exists')
 return source,output
