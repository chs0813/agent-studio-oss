"""Original cast, plan and measured multi-voice audio through one installed media owner."""
import contextlib,io,json,os,shutil,tempfile
from pathlib import Path
from content_paths import digest,inside
from content_export_files import publish
from dubbing_request import prepare
from dubbing_runtime import load
from tts_runtime import redact,tools

def execute(paths,request):
 files,inputs,destinations=prepare(paths,request);mode=request['mode'];selected=tools() if mode in {'dub','grouped','selftest'} else {};commands=[];original,reports,layouts=load(paths,selected,commands,request.get('withSpeaker',mode=='dub'));stdout,stderr=io.StringIO(),io.StringIO();before={key:digest(p) for key,p in files.items()};data={}
 if mode in {'dub','grouped'} and not all(n in selected for n in ['ffmpeg','ffprobe']):raise ValueError('Original dubbing needs installed host-selected ffmpeg/ffprobe')
 def call(fn,*args,**options):
  try:
   with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):return original[fn](*args,**options)
  except SystemExit as e:raise ValueError('Original dubbing failed: '+redact(stderr.getvalue())) from e
 def shots(key):return {s:request[key][str(s)] for s in request.get('groupOrder',[]) if str(s) in request.get(key,{})}
 cast=inputs.get('castPath');lines=inputs.get('linesPath',{}).get('lines',[]);parameters={n:request[n] for n in ['gap','minShot','tail'] if n in request};options={'gap':parameters.get('gap',original['DEFAULT_GAP']),'min_shot':parameters.get('minShot',original['DEFAULT_MIN_SHOT']),'tail':parameters.get('tail',original['DEFAULT_TAIL'])}
 if mode=='cast-list':data={'cast':cast}
 if mode=='cast-check':
  problems=call('cast_check',cast,closed_source_configured=original['_closed_source_configured']())
  if problems:raise ValueError('Original cast check failed: '+'; '.join(problems))
  data={'valid':True,'advisories':call('cast_advisories',cast)}
 if mode=='validate':
  problems=call('validate_lines',cast,lines,set(request['groupOrder']) if 'groupOrder' in request else None)
  if problems:raise ValueError('Original line validation failed: '+'; '.join(problems))
  data={'valid':True}
 if mode=='plan':
  plan,warnings=call('build_plan',cast,lines);data={'plan':plan,'warnings':warnings}
 if mode=='shot-durations':data=call('plan_shot_durations',lines,request['groupOrder'],shots('actionDurations'),**options)
 if mode=='layout':
  plan,warnings=call('build_plan',cast,lines);provided={int(k):v for k,v in request['lineDurations'].items()}
  if set(provided)!={p['idx'] for p in plan}:raise ValueError('Provide one actual duration for each planned line')
  data=call('shot_layout',plan,request['groupOrder'],shots('actionDurations'),provided,clip_durs=shots('clipDurations'),**options);data['planWarnings']=warnings
 if mode=='selftest':
  if call('_selftest'):raise ValueError('Original multi-voice selftest failed')
 artifacts=[];empty=None
 if destinations:
  parent=destinations[0].parent;parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,parent,existing=True)
  if mode=='cast-init' and destinations[0].exists():data=call('cast_init',destinations[0],request.get('title',''),narrator_provider=os.environ.get('VOICE_PROVIDER'))
  else:
   with tempfile.TemporaryDirectory(prefix='.dubbing-',dir=parent) as temporary:
    staged=[Path(temporary)/p.name for p in destinations]
    if mode=='cast-init':data=call('cast_init',staged[0],request.get('title',''),narrator_provider=os.environ.get('VOICE_PROVIDER'))
    if mode=='cast-add':
     shutil.copyfile(files['castPath'],staged[0]);item={**request['entry'],'engine':request['entry'].get('engine','clone')}
     if item['engine']=='clone' and not item.get('provider'):item['provider']=os.environ.get('VOICE_PROVIDER') or None
     data={'entry':call('cast_add',staged[0],item),'cast':json.loads(staged[0].read_text())}
    if mode=='dub':data=call('dub',files['castPath'],files['linesPath'],staged[0],staged[1],gap=options['gap'],allow_edge=request.get('allowEdge',False))
    if mode=='grouped':data=call('dub_grouped',files['castPath'],lines,request['groupOrder'],shots('actionDurations'),staged[0],srt_out=staged[1],timing_out=staged[2],clip_durs=shots('clipDurations'),strict=request.get('strict',True),allow_edge=request.get('allowEdge',False),allow_empty=request.get('allowEmpty',False),**options)
    if any(digest(p)!=before[key] for key,p in files.items()):raise ValueError('Dubbing source changed during processing')
    if any(r['durationSec']<=0 for r in reports):raise ValueError('Original line duration was not actually measured')
    if any(not p.is_file() or (not p.stat().st_size and not (mode=='grouped' and p.suffix=='.srt' and not reports and request.get('allowEmpty',False))) for p in staged):raise ValueError('Original dubbing output absent or empty')
    publish(staged,destinations)
    for src,target in zip(staged,destinations):
     metadata={'path':target.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(target),'bytes':target.stat().st_size,'mediaType':{'.mp3':'audio/mpeg','.srt':'application/x-subrip','.json':'application/json'}[target.suffix.lower()]}
     if metadata['bytes']:artifacts.append(metadata)
     else:empty=metadata
    for key,value in list(data.items()):
     if isinstance(value,str):
      for src,target in zip(staged,destinations):
       if value==str(src):data[key]=str(target)
 if mode in {'dub','grouped'}:
  data['requestedVoices']=data.get('voices',[])
  data['voices']=sorted({str(r['voice']) if r['resolvedEngine']=='edge' else r['resolvedEngine']+':'+str(r['provider'])+':'+str(r['voice']) for r in reports})
 if mode=='grouped' and layouts:data['layout']=layouts[-1]
 value={'kind':'dubbing','mode':mode,'status':'passed','sourceAuthority':'shared/scripts/multivoice.py','data':data,'runtimeTools':selected,'executedCommands':commands,'sources':[{'path':str(p),'sha256':before[key]} for key,p in files.items()],'resolvedVoices':sorted({(r['resolvedEngine']+':'+str(r['provider'])+':' if r['resolvedEngine']=='clone' else r['resolvedEngine']+':')+str(r['voice']) for r in reports}),'lineReports':reports,'originalReport':redact(stdout.getvalue()),'diagnostics':redact(stderr.getvalue()),'artifacts':artifacts}
 if mode in {'dub','grouped'}:value['durationAuthority']='measured'
 if mode=='shot-durations':value['durationAuthority']='estimated'
 if mode=='layout':value['durationAuthority']='provided'
 if empty:value['emptySubtitle']=empty
 return value
