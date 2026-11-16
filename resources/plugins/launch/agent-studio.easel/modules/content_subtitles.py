"""Preserve original subtitle parse/render/merge and actual soft/hard mux command behavior."""
import argparse,contextlib,io,json,math,tempfile
from pathlib import Path
from content_paths import digest
from content_export_files import publish
from subtitles_request import prepare
from video_runtime import tools
from subtitles_runtime import load
MIME={'srt':'application/x-subrip','vtt':'text/vtt','ass':'text/x-ssa','txt':'text/plain','json':'application/json','mp4':'video/mp4','mkv':'video/x-matroska','mov':'video/quicktime','avi':'video/x-msvideo','webm':'video/webm'}
def execute(paths,request):
 sources,output,fmt=prepare(paths,request);mode=request['mode'];commands=[];selected=tools('VIDEO') if mode=='burn' else {};stdout,stderr=io.StringIO(),io.StringIO();original,state=load(selected,commands)
 actual_files=[p for p in sources.values() if p.is_file()]
 if 'fontDir' in sources:actual_files.extend(paths.workspace_file(str(p)) for p in sources['fontDir'].rglob('*') if p.is_file())
 before=[digest(p) for p in actual_files];value={'kind':'subtitles','mode':mode,'status':'passed','sourceAuthority':'shared/scripts/subtitle_ops.py','runtimeTools':selected,'executedCommands':commands,'sources':[{'path':str(p),'sha256':h} for p,h in zip(actual_files,before)],'artifacts':[]}
 def invoke(function,args):
  try:
   with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):code=function(args)
  except SystemExit as error:raise ValueError(stderr.getvalue() or 'Original subtitle processing failed') from error
  if code:raise ValueError('Original subtitles did not complete')
 def parsed(file):
  try:
   with contextlib.redirect_stderr(stderr):return original['parse_file'](file)
  except SystemExit as error:raise ValueError(stderr.getvalue() or 'Original subtitle parsing failed') from error
 parent=output.parent if output else paths.workspace;parent.mkdir(parents=True,exist_ok=True)
 with tempfile.TemporaryDirectory(prefix='.subtitles-',dir=parent) as directory:
  staged=Path(directory)/output.name if output else None
  args=argparse.Namespace(input=str(sources.get('inputPath','')),output=str(staged) if staged else None,trans=str(sources.get('translationPath','')),json=str(sources.get('jsonPath','')),format=fmt,order=request.get('order','orig-top'),trans_only=request.get('transOnly',False),font=request.get('font','Noto Sans CJK SC'),sub=str(sources.get('subtitlePath','')),soft=request.get('soft',False),lang=request.get('language','chi'),force_style=request.get('forceStyle'),font_dir=str(sources['fontDir']) if 'fontDir' in sources else None)
  if mode in {'parse','extract','merge','convert'}:value['inputCueCount']=len(parsed(sources['inputPath']))
  if mode=='build':
   data=json.loads(sources['jsonPath'].read_text());cues=data.get('cues') if isinstance(data,dict) else data
   if not isinstance(cues,list) or not cues:raise ValueError('Subtitle JSON requires cues')
   for cue in cues:
    if not isinstance(cue,dict) or not isinstance(cue.get('text'),str) or any(type(cue.get(n)) not in {int,float} or not math.isfinite(cue[n]) for n in ['start','end']) or not 0<=cue['start']<=cue['end'] or ('trans' in cue and not isinstance(cue['trans'],str)):raise ValueError('Use valid subtitle cue text and finite ordered timestamps')
   value['inputCueCount']=len(cues)
  if mode=='burn':
   value.update(soft=args.soft,language=args.lang)
   if not args.soft:
    required='ass' if sources['subtitlePath'].suffix.lower() in {'.ass','.ssa'} else 'subtitles';actual=[selected['ffmpeg']['path'],'-hide_banner','-filters'];commands.append(actual);
    import subprocess
    filters=subprocess.run(actual,capture_output=True,text=True)
    if filters.returncode or not any(required==line.split()[1] for line in filters.stdout.splitlines() if len(line.split())>=3):raise ValueError('Original subtitle hard burn requires FFmpeg '+required+' filter (libass); selected runtime does not provide it')
  invoke(original['cmd_'+mode],args)
  if any(digest(p)!=h for p,h in zip(actual_files,before)):raise ValueError('Subtitle source changed during processing')
  if mode=='parse':value['cues']=json.loads(staged.read_text() if staged else stdout.getvalue())['cues']
  if mode=='extract':value['lines']=(staged.read_text() if staged else stdout.getvalue()).splitlines()
  if mode in {'merge','build','convert'}:value.update(cues=parsed(staged),format=fmt,font=args.font)
  if mode in {'merge','build'}:value.update(order=args.order,transOnly=args.trans_only)
  if 'cues' in value:value['outputCueCount']=len(value['cues'])
  if staged:
   if not staged.is_file() or not staged.stat().st_size:raise ValueError('Original subtitle output is absent or empty')
   publish([staged],[output]);value['artifacts']=[{'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':MIME[output.suffix.lower().lstrip('.')]}]
 value.update(state);value.update(originalReport=stdout.getvalue(),diagnostics=stderr.getvalue());return value
