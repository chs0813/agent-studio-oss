"""Original multi-voice controls with contained JSON sources and staged cast versions."""
import json,math,os,re
from pathlib import Path
from content_paths import component,inside
CAST_FIELDS={'name','role','engine','voice','provider','voice_id','rate','pitch','volume','archetype','ref','note'}
PROVIDERS={'minimax','dashscope','fish-audio','openai-compatible','gemini'}
GROUPS={'groupOrder','actionDurations','clipDurations','gap','minShot','tail'}
SOURCES={'castPath','linesPath'}
FIELDS={'cast-init':{'title'},'cast-add':{'castPath','entry'},'cast-list':{'castPath'},'cast-check':{'castPath'},'validate':SOURCES|{'groupOrder'},'plan':SOURCES,'shot-durations':{'linesPath'}|GROUPS,'layout':SOURCES|GROUPS|{'lineDurations'},'dub':SOURCES|{'gap','allowEdge','withSpeaker'},'grouped':SOURCES|GROUPS|{'strict','allowEdge','allowEmpty','withSpeaker'},'selftest':set()}
EXPORTS={'cast-init','cast-add','dub','grouped'}
def finite(value):return type(value) in {int,float} and math.isfinite(value)
def entry(value):
 if not isinstance(value,dict) or set(value)-CAST_FIELDS or not isinstance(value.get('name'),str) or not value['name'].strip():raise ValueError('Use an original named cast entry without credentials or execution fields')
 if value.get('engine','clone') not in {'edge','clone'} or value.get('provider') not in PROVIDERS|{None}:raise ValueError('Use original edge/clone engine and known voice provider')
 for key in CAST_FIELDS-{'name'}:
  if key in value and value[key] is not None and not isinstance(value[key],str):raise ValueError('Original cast fields must be text')
 for key,unit in [('rate','%'),('volume','%'),('pitch','Hz')]:
  if value.get(key) is not None and not re.fullmatch(r'[+-]?\d+'+unit,value[key]):raise ValueError('Use original signed percent/Hz cast prosody')
 return value

def prepare(paths,request):
 mode=request.get('mode');allowed=FIELDS.get(mode)
 if allowed is None or set(request)-({'operation','mode'}|allowed|({'outputPath','topic'} if mode in EXPORTS else set())):raise ValueError('Unknown dubbing mode or field')
 for key in ['allowEdge','strict','allowEmpty','withSpeaker']:
  if key in request and type(request[key]) is not bool:raise ValueError('Original dubbing flags must be boolean')
 for key in ['gap','minShot','tail']:
  if key in request and (not finite(request[key]) or request[key]<0 or (key=='minShot' and request[key]==0)):raise ValueError('Use finite nonnegative original timeline controls')
 if 'title' in request and not isinstance(request['title'],str):raise ValueError('Use a cast title')
 if 'entry' in request:entry(request['entry'])
 if 'groupOrder' in allowed:
  order=request.get('groupOrder',[]) if mode=='validate' else request.get('groupOrder')
  if not isinstance(order,list) or (mode!='validate' and not order) or any(type(s) not in {int,str} or (type(s) is int and s<0) or (isinstance(s,str) and not s) for s in order) or len(set(order))!=len(order):raise ValueError('Use unique original shot IDs in playback order')
 for key in ['actionDurations','clipDurations','lineDurations']:
  if key in request and (not isinstance(request[key],dict) or any(not isinstance(k,str) or not k or not finite(v) or v<0 or (key!='lineDurations' and v==0) for k,v in request[key].items())):raise ValueError('Use actual positive shot durations or nonnegative line durations')
 if mode=='layout' and 'lineDurations' not in request:raise ValueError('Layout requires provided line durations')
 files={};data={}
 for key in SOURCES&allowed:
  name=request.get(key)
  if not isinstance(name,str) or not name:raise ValueError('Use a workspace dubbing '+key)
  p=inside(paths.workspace,paths.workspace/name,existing=True)
  if not p.is_file() or p.suffix.lower()!='.json':raise ValueError('Use original JSON cast/line sources')
  files[key]=p;data[key]=json.loads(p.read_text())
 if 'castPath' in data:
  cast=data['castPath']
  if not isinstance(cast,dict) or not isinstance(cast.get('cast'),list):raise ValueError('Use original cast JSON')
  for item in cast['cast']:entry(item)
 if 'linesPath' in data:
  lines=data['linesPath']
  if not isinstance(lines,dict) or not isinstance(lines.get('lines'),list):raise ValueError('Use original lines JSON')
  for row in lines['lines']:
   if not isinstance(row,dict) or set(row)-{'speaker','text','emotion','shot','at'} or any(k in row and not isinstance(row[k],str) for k in ['speaker','text','emotion']) or ('at' in row and row['at'] is not None and not finite(row['at'])) or ('shot' in row and row['shot'] is not None and type(row['shot']) not in {int,str}):raise ValueError('Use original speaker/text/emotion/shot/at line fields')
 destinations=[]
 if mode in EXPORTS:
  ext='.json' if mode.startswith('cast-') else '.mp3';default={'cast-init':'cast.json','cast-add':'cast-updated.json','dub':'voice.mp3','grouped':'grouped.mp3'}[mode];name=request.get('outputPath','outputs/'+component(request.get('topic','dubbing'))+'/'+default)
  if not isinstance(name,str) or Path(name).is_absolute() or Path(name).parts[:1]!=('outputs',):raise ValueError('Publish dubbing output under workspace outputs')
  primary=inside(paths.workspace,paths.workspace/name)
  if primary.suffix.lower()!=ext or (paths.workspace/name).is_symlink():raise ValueError('Use a matching new dubbing export format')
  destinations=[primary]+([primary.with_suffix('.srt')] if ext=='.mp3' else [])+([primary.with_suffix('.timing.json')] if mode=='grouped' else [])
  if any(p.exists() for p in destinations) and not (mode=='cast-init' and primary.is_file()):raise ValueError('Use new dubbing output paths; no overwrite')
 return files,data,destinations
