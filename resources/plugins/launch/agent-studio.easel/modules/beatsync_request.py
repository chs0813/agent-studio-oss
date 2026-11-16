"""Workspace inputs for original beat detection and explicit-aspect rendering."""
import math
from pathlib import Path
from content_paths import component,inside

def prepare(paths,request):
 if set(request)-{'operation','mode','musicPath','inputPaths','imagesDir','parameters','outputPath','topic'}:raise ValueError('Unknown beat-sync field')
 mode=request.get('mode')
 if mode not in ('beats','build','selftest'):raise ValueError('Unknown beat-sync mode')
 params=request.get('parameters',{})
 if not isinstance(params,dict):raise ValueError('Beat-sync parameters must be an object')
 allowed={'fallbackInterval'} if mode=='beats' else {'size','every','effect','maxDuration','fallbackInterval'} if mode=='build' else set()
 if set(params)-allowed:raise ValueError('Unknown beat-sync parameter')
 if mode=='selftest':
  if set(request)-{'operation','mode'}:raise ValueError('Selftest has no input or output overrides')
  return None
 def source(value):
  if not isinstance(value,str) or not value:raise ValueError('Beat-sync requires a workspace file path')
  p=inside(paths.workspace,paths.workspace/value,existing=True)
  if not p.is_file():raise ValueError('Beat-sync input must be a file')
  return p
 music=source(request.get('musicPath'))
 for name in ('fallbackInterval','maxDuration'):
  if name in params and (isinstance(params[name],bool) or not isinstance(params[name],(float,int)) or not math.isfinite(params[name]) or params[name]<=0):raise ValueError('Beat-sync '+name+' must be positive and finite')
 if mode=='beats':
  if set(request)-{'operation','mode','musicPath','parameters'}:raise ValueError('Beat inspection has no render inputs')
  return music,[],None,params
 size=params.get('size')
 if not isinstance(size,str):raise ValueError('Confirm an explicit size before building beat-sync video')
 try:w,h=(int(x) for x in size.split('x'))
 except ValueError as error:raise ValueError('Beat-sync size must be WxH') from error
 if w<=0 or h<=0 or w%2 or h%2:raise ValueError('Beat-sync requires positive even dimensions')
 every=params.get('every',2)
 if isinstance(every,bool) or not isinstance(every,int) or every<1:raise ValueError('Beat-sync every must be a positive integer')
 if params.get('effect','zoom') not in ('none','zoom','flash'):raise ValueError('Unknown beat-sync effect')
 if request.get('imagesDir') is not None:
  if not isinstance(request['imagesDir'],str) or not request['imagesDir']:raise ValueError('Invalid beat-sync directory')
  directory=inside(paths.workspace,paths.workspace/request['imagesDir'],existing=True)
  if not directory.is_dir():raise ValueError('Beat-sync directory must be a directory')
  items=sorted(p for p in directory.iterdir() if p.suffix.lower() in {'.jpg','.jpeg','.png','.webp','.bmp','.gif','.tiff','.mp4','.mov','.mkv','.webm','.avi'})
  items=[source(str(p.relative_to(paths.workspace))) for p in items]
 else:
  inputs=request.get('inputPaths')
  if not isinstance(inputs,list) or not inputs:raise ValueError('Beat-sync requires inputPaths or imagesDir')
  items=[source(p) for p in inputs]
 if not items:raise ValueError('Beat-sync has no supported source material')
 topic=component(request.get('topic','beat-sync'));value=request.get('outputPath','outputs/'+topic+'/show.mp4')
 if not isinstance(value,str) or not value:raise ValueError('Invalid beat-sync output path')
 output=inside(paths.workspace,paths.workspace/value)
 if not output.is_relative_to(paths.workspace/'outputs') or output.suffix.lower()!='.mp4':raise ValueError('Beat-sync output must be an outputs MP4')
 if (paths.workspace/value).is_symlink() or output.exists():raise ValueError('Beat-sync output already exists')
 return music,items,output,params
