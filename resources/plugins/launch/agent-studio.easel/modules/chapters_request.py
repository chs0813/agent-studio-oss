"""Workspace source binding and original chapter rules; semantic choices remain with the Agent."""
import json,math
from pathlib import Path
from content_paths import component,inside
from audio_operation_request import VIDEO

def finite(value):return type(value) in {int,float} and math.isfinite(value)
def prepare(paths,request):
 if set(request)-{'operation','inputPath','transcriptPath','chapters','platform','topic'}:raise ValueError('Unknown chapter field')
 files=[]
 for field,extensions in [('inputPath',VIDEO),('transcriptPath',{'.json'})]:
  name=request.get(field)
  if not isinstance(name,str) or not name:raise ValueError('Use workspace chapter '+field)
  p=inside(paths.workspace,paths.workspace/name,existing=True)
  if not p.is_file() or p.suffix.lower() not in extensions:raise ValueError('Use supported chapter '+field)
  files.append(p)
 video,transcript=files;data=json.loads(transcript.read_text());platform=request.get('platform','general')
 if platform not in {'youtube','bilibili','general'}:raise ValueError('Use a supported chapter platform')
 if not isinstance(data,dict) or not isinstance(data.get('source'),str) or Path(data['source']).resolve()!=video:raise ValueError('Timed transcript source must match the actual video')
 duration=data.get('duration_sec');segments=data.get('segments')
 if not finite(duration) or duration<=0 or not isinstance(segments,list) or not segments:raise ValueError('Use nonempty actual timed ASR segments and duration')
 previous=0
 for row in segments:
  if not isinstance(row,dict) or not isinstance(row.get('text'),str) or not row['text'].strip() or not finite(row.get('start')) or not finite(row.get('end')) or not 0<=row['start']<=row['end']<=duration+.25 or row['start']<previous:raise ValueError('Use ordered finite transcript timing and actual text')
  previous=row['start']
 chapters=request.get('chapters')
 if not isinstance(chapters,list) or not chapters or (platform=='youtube' and len(chapters)<3):raise ValueError('YouTube requires at least three chapters; provide topic boundaries')
 previous=-10
 for index,row in enumerate(chapters):
  if not isinstance(row,dict) or set(row)!={'start','title'} or not finite(row['start']) or not isinstance(row['title'],str) or not 6<=len(row['title'])<=16 or any(c in row['title'] for c in '\r\n') or not row['title'].strip():raise ValueError('Use chapter start seconds and a single 6-16 character informative title')
  if row['start']-previous<10 or (index==0 and row['start']!=0) or duration-row['start']<10:raise ValueError('First chapter must start at zero; every chapter must last at least ten seconds')
  previous=row['start']
 folder=inside(paths.workspace,paths.workspace/'outputs'/component(request.get('topic',video.stem)))
 destinations=[folder/name for name in ['chapters.txt','chapters.json','transcript.txt']]
 if any(p.exists() or p.is_symlink() for p in destinations):raise ValueError('Use new chapter outputs; existing files cannot be replaced')
 return video,transcript,data,chapters,platform,destinations
