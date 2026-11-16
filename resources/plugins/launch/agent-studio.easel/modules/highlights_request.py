"""Workspace-contained original highlight requests, without execution-owner overrides."""
import json,math
from content_paths import component,inside
from reframe_request import RATIOS
def number(value,name,low=None,positive=False,integer=False):
 if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value) or (low is not None and value<low) or (positive and value<=0) or (integer and not isinstance(value,int)):raise ValueError('Invalid highlights '+name)
 return value
def segments(value):
 rows=value.get('segments') if isinstance(value,dict) else value
 if not isinstance(rows,list) or not rows:raise ValueError('Highlights segments must be a nonempty list')
 for row in rows:
  if not isinstance(row,dict) or set(row)-{'start','end','label','score'} or 'start' not in row or 'end' not in row:raise ValueError('Invalid highlights segment')
  number(row['start'],'start');number(row['end'],'end')
  if 'score' in row:number(row['score'],'score')
  if 'label' in row and not isinstance(row['label'],str):raise ValueError('Highlights label must be text')
 return rows
def prepare(paths,request):
 mode=request.get('mode');common={'operation','mode','inputPath','topic'}
 if mode=='selftest':
  if set(request)-{'operation','mode'}:raise ValueError('Highlights selftest has no overrides')
  return None
 allowed={'top','clipLength','minGap','outputPath'} if mode=='energy' else {'segments','segmentsPath','pad','reframeRatio','reframeMode','outputDir'} if mode=='cut' else None
 if allowed is None or set(request)-common-allowed:raise ValueError('Unknown highlights mode or field')
 value=request.get('inputPath')
 if not isinstance(value,str) or not value:raise ValueError('Highlights requires a workspace video')
 source=inside(paths.workspace,paths.workspace/value,existing=True)
 if not source.is_file():raise ValueError('Highlights input must be a file')
 refs=[];rows=None;defaults='outputs/'+component(request.get('topic','highlights'))
 if mode=='energy':
  number(request.get('top',5),'top',positive=True,integer=True);number(request.get('clipLength',20),'clipLength',positive=True);number(request.get('minGap',10),'minGap',low=0)
  value=request.get('outputPath',defaults+'/candidates.json')
 else:
  number(request.get('pad',.3),'pad',low=0)
  if request.get('reframeRatio') is not None and request['reframeRatio'] not in RATIOS:raise ValueError('Unknown highlights reframe ratio')
  if request.get('reframeMode','blur') not in ('blur','crop','smart'):raise ValueError('Unknown highlights reframe mode')
  if ('segments' in request)==('segmentsPath' in request):raise ValueError('Highlights cut requires exactly one segment source')
  if 'segmentsPath' in request:
   name=request['segmentsPath']
   if not isinstance(name,str) or not name:raise ValueError('Invalid highlights segments path')
   path=inside(paths.workspace,paths.workspace/name,existing=True)
   if not path.is_file():raise ValueError('Highlights segments must be a file')
   rows=segments(json.loads(path.read_text()));refs.append(path)
  else:rows=segments(request['segments'])
  value=request.get('outputDir',defaults)
 if not isinstance(value,str) or not value:raise ValueError('Invalid highlights output path')
 output=inside(paths.workspace,paths.workspace/value)
 if not output.is_relative_to(paths.workspace/'outputs') or output==paths.workspace/'outputs' or (mode=='energy' and output.suffix.lower()!='.json'):raise ValueError('Highlights output must be under outputs; candidates require JSON')
 if (paths.workspace/value).is_symlink() or output.exists():raise ValueError('Highlights output already exists')
 return source,output,rows,refs
