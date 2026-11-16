"""Workspace inputs for the preserved intro/outro card and composition commands."""
import math,re
from pathlib import Path
from content_paths import component,inside

COLORS=r'(?:0x[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?|[A-Za-z][A-Za-z0-9]*)(?:@(?:0(?:\.\d+)?|1(?:\.0+)?))?'
def prepare(paths,request):
 mode=request.get('mode')
 allowed={'operation','mode'} if mode=='selftest' else {'operation','mode','outputPath','topic','parameters'}|({'title','subtitle','cta','logoPath','fontPath','background'} if mode=='card' else {'mainPath','introPath','outroPath'})
 if mode not in ('card','attach','selftest') or set(request)-allowed:raise ValueError('Unknown intro/outro request field or mode')
 if mode=='selftest':return None
 params=request.get('parameters',{});keys={'size','duration','preset','logoWidth','titleSize','titleColor','subtitleColor','ctaColor'} if mode=='card' else {'size','transition','transDuration'}
 if not isinstance(params,dict) or set(params)-keys:raise ValueError('Unknown intro/outro parameter')
 size=params.get('size','1080x1920' if mode=='card' else None)
 if size is not None and (not isinstance(size,str) or not re.fullmatch(r'\d+x\d+',size) or any(int(x)<=0 or int(x)%2 for x in size.split('x'))):raise ValueError('Intro/outro size must have positive even dimensions')
 for key in ['duration','transDuration','logoWidth','titleSize']:
  if key in params and (isinstance(params[key],bool) or not isinstance(params[key],(int,float)) or not math.isfinite(params[key]) or params[key]<=0 or (key in ('logoWidth','titleSize') and not isinstance(params[key],int))):raise ValueError('Invalid intro/outro '+key)
 def color(value):
  if not isinstance(value,str) or not re.fullmatch(COLORS,value):raise ValueError('Invalid intro/outro color')
  return value
 for key in ('titleColor','subtitleColor','ctaColor'):
  if key in params:color(params[key])
 if params.get('preset','intro') not in ('intro','outro') or params.get('transition','none') not in ('none','fade','fadeblack','fadewhite','wipeleft','slideup','circleopen'):raise ValueError('Invalid intro/outro preset or transition')
 def source(value):
  if not isinstance(value,str) or not value:raise ValueError('Intro/outro requires a workspace input path')
  p=inside(paths.workspace,paths.workspace/value,existing=True)
  if not p.is_file():raise ValueError('Intro/outro source must be a file')
  return p
 sources={}
 if mode=='card':
  for key in ['title','subtitle','cta']:
   if key in request and (not isinstance(request[key],str) or '\0' in request[key]):raise ValueError('Invalid intro/outro text')
  for key in ['logoPath','fontPath']:
   if key in request:sources[key]=source(request[key])
  bg=request.get('background',{'kind':'color','color':'0x1a1a2e'});kind=bg.get('kind') if isinstance(bg,dict) else None
  fields={'image':{'kind','path'},'color':{'kind','color'},'gradient':{'kind','color','color2'}}
  if kind not in fields or set(bg)!=fields[kind]:raise ValueError('Intro/outro requires one unambiguous background')
  if kind=='image':sources['backgroundPath']=source(bg['path'])
  else:
   color(bg['color'])
   if kind=='gradient':color(bg['color2'])
 else:
  if 'introPath' not in request and 'outroPath' not in request:raise ValueError('Attach requires intro or outro')
  for key in ['mainPath','introPath','outroPath']:
   if key=='mainPath' or key in request:sources[key]=source(request.get(key))
  bg=None
 topic=component(request.get('topic','intro-outro'));output=request.get('outputPath',f'outputs/{topic}/{mode}.mp4')
 if not isinstance(output,str):raise ValueError('Invalid intro/outro output path')
 out=inside(paths.workspace,paths.workspace/output)
 if not out.is_relative_to(paths.workspace/'outputs') or out.suffix.lower()!='.mp4' or out.exists() or out.is_symlink():raise ValueError('Intro/outro output must be a new MP4 under outputs')
 return sources,out,params,bg,size
