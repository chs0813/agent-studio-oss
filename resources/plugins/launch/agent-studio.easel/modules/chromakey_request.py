"""Four explicit backgrounds and contained files for the pristine chromakey renderer."""
import math,re
from content_paths import component,inside

def color(value):
 if not isinstance(value,str) or not re.fullmatch(r'(?:0x[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|[A-Za-z][A-Za-z0-9]*)',value):raise ValueError('Invalid chromakey color syntax')
 return value

def prepare(paths,request):
 if set(request)-{'operation','mode','inputPath','background','parameters','outputPath','topic'}:raise ValueError('Unknown chromakey field')
 if request.get('mode') not in ('key','selftest'):raise ValueError('Unknown chromakey mode')
 if request['mode']=='selftest':
  if set(request)-{'operation','mode'}:raise ValueError('Chromakey selftest has no overrides')
  return None
 params=request.get('parameters',{})
 if not isinstance(params,dict) or set(params)-{'color','similarity','blend','blurSigma'}:raise ValueError('Unknown chromakey parameter')
 color(params.get('color','0x00ff00'))
 for n,low,high in [('similarity',.00001,1),('blend',0,1),('blurSigma',0,1024)]:
  if n in params and (isinstance(params[n],bool) or not isinstance(params[n],(int,float)) or not math.isfinite(params[n]) or not low<=params[n]<=high or (n=='blurSigma' and not isinstance(params[n],int))):raise ValueError('Invalid chromakey '+n)
 def source(value):
  if not isinstance(value,str) or not value:raise ValueError('Chromakey requires a workspace file path')
  p=inside(paths.workspace,paths.workspace/value,existing=True)
  if not p.is_file():raise ValueError('Chromakey input must be a file')
  return p
 foreground=source(request.get('inputPath'));background=request.get('background')
 if not isinstance(background,dict) or background.get('kind') not in ('image','video','color','blur'):raise ValueError('Chromakey requires one explicit background')
 kind=background['kind'];allowed={'kind','path'} if kind in ('image','video') else {'kind','color'} if kind=='color' else {'kind'}
 if set(background)!=allowed:raise ValueError('Chromakey background fields are ambiguous')
 bg=None
 if kind in ('image','video'):
  bg=source(background['path']);exts={'.jpg','.jpeg','.png','.webp','.bmp'} if kind=='image' else {'.mp4','.mov','.mkv','.webm','.avi'}
  if bg.suffix.lower() not in exts:raise ValueError('Chromakey background file kind does not match its declared format')
 elif kind=='color':color(background['color'])
 topic=component(request.get('topic','green-screen'));value=request.get('outputPath','outputs/'+topic+'/foreground-composited.mp4')
 if not isinstance(value,str) or not value:raise ValueError('Invalid chromakey output path')
 output=inside(paths.workspace,paths.workspace/value)
 if not output.is_relative_to(paths.workspace/'outputs') or output.suffix.lower()!='.mp4':raise ValueError('Chromakey output must be an outputs MP4')
 if (paths.workspace/value).is_symlink() or output.exists():raise ValueError('Chromakey output already exists')
 return foreground,bg,background,output,params
