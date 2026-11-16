"""Original subtitle modes with workspace-owned paths and no caller execution authority."""
import re
from pathlib import Path
from content_paths import component,inside
from audio_operation_request import VIDEO
SUBS={'.srt','.vtt','.ass','.ssa'}
COMMON={'operation','mode','outputPath','topic'}
FIELDS={'parse':{'inputPath'},'extract':{'inputPath'},'merge':{'inputPath','translationPath','format','order','transOnly','font'},'build':{'jsonPath','format','order','transOnly','font'},'convert':{'inputPath','format','font'},'burn':{'inputPath','subtitlePath','soft','language','forceStyle','fontDir'},'selftest':set()}
def prepare(paths,request):
 mode=request.get('mode')
 if mode not in FIELDS or set(request)-(FIELDS[mode]|(COMMON if mode!='selftest' else {'operation','mode'})):raise ValueError('Unknown subtitle mode or field')
 if request.get('format','srt') not in {'srt','vtt','ass'} or request.get('order','orig-top') not in {'orig-top','trans-top'}:raise ValueError('Invalid subtitle format or order')
 for name in ['soft','transOnly']:
  if name in request and not isinstance(request[name],bool):raise ValueError('Subtitle flags must be boolean')
 if 'font' in request and (not isinstance(request['font'],str) or not request['font'] or re.search(r'[,\r\n]',request['font'])):raise ValueError('Use an ASS font family without record delimiters')
 if 'language' in request and (not isinstance(request['language'],str) or not re.fullmatch('[a-z]{3}',request['language'])):raise ValueError('Use original three-letter subtitle language tag')
 if 'forceStyle' in request and (not isinstance(request['forceStyle'],str) or not re.fullmatch(r"[A-Za-z][A-Za-z0-9]*=[^,'\r\n:;]+(?:,[A-Za-z][A-Za-z0-9]*=[^,'\r\n:;]+)*",request['forceStyle'])):raise ValueError('Use original declarative subtitle forceStyle fields')
 sources={}
 def file(field,extensions):
  name=request.get(field)
  if not isinstance(name,str) or not name or (field=='jsonPath' and name=='-'):raise ValueError('Use a workspace '+field)
  p=inside(paths.workspace,paths.workspace/name,existing=True)
  if not p.is_file() or p.suffix.lower() not in extensions:raise ValueError('Use supported subtitle '+field)
  sources[field]=p
 if mode in {'parse','extract','merge','convert'}:file('inputPath',SUBS)
 if mode=='build':file('jsonPath',{'.json'})
 if mode=='merge':file('translationPath',{'.txt'})
 if mode=='burn':
  file('inputPath',VIDEO);file('subtitlePath',SUBS)
  if 'fontDir' in request:
   name=request['fontDir']
   if not isinstance(name,str) or not name:raise ValueError('Use a workspace font directory')
   directory=inside(paths.workspace,paths.workspace/name,existing=True)
   if not directory.is_dir():raise ValueError('Use an existing subtitle font directory')
   sources['fontDir']=directory
 if mode=='selftest' or (mode in {'parse','extract'} and 'outputPath' not in request):return sources,None,None
 extension={'parse':'.json','extract':'.txt','burn':'.mp4'}.get(mode)
 if extension is None:
  fmt=request.get('format',Path(request.get('outputPath','')).suffix.lower().lstrip('.') or 'srt')
  if fmt not in {'srt','vtt','ass'}:raise ValueError('Use a supported subtitle output format')
  extension='.'+fmt
 name=request.get('outputPath','outputs/'+component(request.get('topic','subtitles'))+'/'+mode+extension)
 if not isinstance(name,str) or Path(name).is_absolute() or Path(name).parts[:1]!=('outputs',):raise ValueError('Publish subtitle output under workspace outputs')
 output=inside(paths.workspace,paths.workspace/name);allowed=VIDEO if mode=='burn' else {extension}
 if output.suffix.lower() not in allowed or output.exists() or (paths.workspace/name).is_symlink():raise ValueError('Use a new subtitle output matching its format')
 return sources,output,extension.lstrip('.') if mode not in {'parse','extract','burn'} else None
