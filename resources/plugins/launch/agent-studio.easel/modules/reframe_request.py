"""Contained original reframe input, explicit ratio and safe numeric filter parameters."""
import math,re
from content_paths import component,inside
RATIOS=('9:16','16:9','1:1','4:5','3:4','4:3','21:9')
def prepare(paths,request):
 if set(request)-{'operation','mode','inputPath','ratio','strategy','parameters','outputPath','topic'}:raise ValueError('Unknown reframe field')
 if request.get('mode') not in ('reframe','selftest'):raise ValueError('Unknown reframe mode')
 if request['mode']=='selftest':
  if set(request)-{'operation','mode'}:raise ValueError('Reframe selftest has no overrides')
  return None
 if request.get('ratio') not in RATIOS or request.get('strategy','blur') not in ('blur','crop','smart'):raise ValueError('Reframe requires an original ratio and strategy')
 params=request.get('parameters',{})
 if not isinstance(params,dict) or set(params)-{'size','focusX','focusY','blurSigma'}:raise ValueError('Unknown reframe parameter')
 if 'size' in params and (not isinstance(params['size'],str) or not re.fullmatch(r'[1-9][0-9]*[xX][1-9][0-9]*',params['size'])):raise ValueError('Reframe size must be positive WxH')
 for key,low,high in [('focusX',0,1),('focusY',0,1),('blurSigma',0,1024)]:
  if key in params and (isinstance(params[key],bool) or not isinstance(params[key],(int,float)) or not math.isfinite(params[key]) or not low<=params[key]<=high or (key=='blurSigma' and not isinstance(params[key],int))):raise ValueError('Invalid reframe '+key)
 value=request.get('inputPath')
 if not isinstance(value,str) or not value:raise ValueError('Reframe requires a workspace video')
 source=inside(paths.workspace,paths.workspace/value,existing=True)
 if not source.is_file():raise ValueError('Reframe input must be a file')
 value=request.get('outputPath','outputs/'+component(request.get('topic','reframe'))+'/reframed.mp4')
 if not isinstance(value,str) or not value:raise ValueError('Invalid reframe output path')
 output=inside(paths.workspace,paths.workspace/value)
 if not output.is_relative_to(paths.workspace/'outputs') or output.suffix.lower()!='.mp4':raise ValueError('Reframe output must be an outputs MP4')
 if (paths.workspace/value).is_symlink() or output.exists():raise ValueError('Reframe output already exists')
 return source,output,params
