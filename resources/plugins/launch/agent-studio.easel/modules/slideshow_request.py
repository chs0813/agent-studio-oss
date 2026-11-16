"""Explicit-aspect, workspace-contained inputs for the pristine slideshow renderer."""
import math
from content_paths import component,inside

def prepare(paths,request):
 if set(request)-{'operation','mode','inputPaths','imagesDir','bgmPath','captionsFile','fontPath','parameters','outputPath','topic'}:raise ValueError('Unknown slideshow field')
 if request.get('mode') not in ('build','selftest'):raise ValueError('Unknown slideshow mode')
 if request['mode']=='selftest':
  if set(request)-{'operation','mode'}:raise ValueError('Selftest has no input or output overrides')
  return None
 params=request.get('parameters',{})
 if not isinstance(params,dict) or set(params)-{'size','per','transition','transDuration','bgmVolume','captions','noKenburns','fit'}:raise ValueError('Unknown slideshow parameter')
 size=params.get('size')
 if not isinstance(size,str):raise ValueError('Confirm an explicit size before building slideshow video')
 try:w,h=(int(x) for x in size.split('x'))
 except ValueError as error:raise ValueError('Slideshow size must be WxH') from error
 if w<=0 or h<=0 or w%2 or h%2:raise ValueError('Slideshow requires positive even dimensions')
 for n in ('per','transDuration','bgmVolume'):
  if n in params and (isinstance(params[n],bool) or not isinstance(params[n],(int,float)) or not math.isfinite(params[n]) or params[n]<0 or (n!='bgmVolume' and params[n]==0)):raise ValueError('Invalid slideshow '+n)
 if params.get('transition','fade') not in ('none','fade','fadeblack','fadewhite','wipeleft','wiperight','slideup','slidedown','circleopen','dissolve'):raise ValueError('Unknown slideshow transition')
 if params.get('fit','pad') not in ('pad','crop'):raise ValueError('Unknown slideshow fit')
 if 'noKenburns' in params and not isinstance(params['noKenburns'],bool):raise ValueError('Slideshow noKenburns must be boolean')
 if 'captions' in params and not isinstance(params['captions'],str):raise ValueError('Slideshow captions must be text')
 def source(value):
  if not isinstance(value,str) or not value:raise ValueError('Slideshow requires a workspace file path')
  p=inside(paths.workspace,paths.workspace/value,existing=True)
  if not p.is_file():raise ValueError('Slideshow input must be a file')
  return p
 extensions={'.jpg','.jpeg','.png','.webp','.bmp','.gif','.tiff'}
 if request.get('imagesDir') is not None:
  value=request['imagesDir']
  if not isinstance(value,str) or not value:raise ValueError('Invalid slideshow directory')
  d=inside(paths.workspace,paths.workspace/value,existing=True)
  if not d.is_dir():raise ValueError('Slideshow imagesDir must be a directory')
  items=[source(str(p.relative_to(paths.workspace))) for p in sorted(d.iterdir()) if p.suffix.lower() in extensions]
 else:
  values=request.get('inputPaths')
  if not isinstance(values,list) or not values:raise ValueError('Slideshow requires inputPaths or imagesDir')
  items=[source(p) for p in values]
 if not items or any(p.suffix.lower() not in extensions for p in items):raise ValueError('Slideshow requires supported images')
 files={n:source(request[n]) if request.get(n) is not None else None for n in ('bgmPath','captionsFile','fontPath')}
 topic=component(request.get('topic','slideshow'));value=request.get('outputPath','outputs/'+topic+'/show.mp4')
 if not isinstance(value,str) or not value:raise ValueError('Invalid slideshow output')
 output=inside(paths.workspace,paths.workspace/value)
 if not output.is_relative_to(paths.workspace/'outputs') or output.suffix.lower()!='.mp4':raise ValueError('Slideshow output must be an outputs MP4')
 if (paths.workspace/value).is_symlink() or output.exists():raise ValueError('Slideshow output already exists')
 return items,files,output,params
