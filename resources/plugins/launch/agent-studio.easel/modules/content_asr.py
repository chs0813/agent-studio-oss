"""Actual original timed speech recognition and staged subtitle publication."""
import argparse,contextlib,io,tempfile
from pathlib import Path
from content_paths import digest
from content_export_files import publish
from asr_request import prepare
from asr_runtime import availability,load
from video_runtime import tools
def execute(paths,request):
 if request.get('mode')=='burn':
  from asr_burn import execute as burn
  return burn(paths,request)
 fields=prepare(paths,request);mode=request['mode'];commands=[];stdout,stderr=io.StringIO(),io.StringIO();source=fields[0] if fields else None
 value={'kind':'asr','mode':mode,'status':'passed','sourceAuthority':'shared/scripts/asr.py','executedCommands':commands,'artifacts':[]}
 selected=tools('VIDEO') if mode!='info' else {};value['runtimeTools']=selected
 if mode=='selftest':
  from media_tool_selection import executable
  edge=Path(executable('edge-tts') or 'edge-tts')
  if edge.is_file():selected['edge-tts']={'path':str(edge.resolve()),'sha256':digest(edge)}
 parent=fields[1].parent if fields else paths.workspace
 parent.mkdir(parents=True,exist_ok=True)
 with tempfile.TemporaryDirectory(prefix='.asr-',dir=parent) as directory:
  original,state=load(selected,commands,Path(directory),source,request.get('wordTimestamps',False))
  def invoke(function,args=None):
   try:
    with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):code=function(args) if args is not None else function()
   except SystemExit as error:raise ValueError(stderr.getvalue() or 'Original ASR failed') from error
   if code:raise ValueError('Original ASR did not complete: '+stderr.getvalue())
  if mode=='info':
   invoke(original['cmd_info'],argparse.Namespace());value.update(originalModels=original['_MODELS'],modelAvailability=availability(original['_MODELS']))
  elif mode=='selftest':invoke(original['_selftest'])
  else:
   source,output=fields;before=digest(source);staged=Path(directory)/output.name
   args=argparse.Namespace(input=str(source),output=str(staged),format=request.get('format','srt'),model=request.get('model','base'),language=request.get('language','auto'),device=request.get('device','cpu'),compute_type=request.get('computeType','int8'),max_line_chars=request.get('maxLineChars',18),beam_size=request.get('beamSize',5),res=request.get('resolution'))
   invoke(original['cmd_transcribe'],args)
   if digest(source)!=before:raise ValueError('ASR source changed during transcription')
   if not staged.is_file():raise ValueError('Original ASR output is absent')
   speech=bool(state.get('cues'));value.update(format=args.format,speechDetected=speech,sources=[{'path':str(source),'sha256':before}],parameters={'language':args.language,'model':args.model,'device':args.device,'computeType':args.compute_type,'maxLineChars':args.max_line_chars,'beamSize':args.beam_size,**({'resolution':args.res} if args.res else {})})
   if 'wordTimestamps' in request:value['parameters']['wordTimestamps']=request['wordTimestamps']
   if request.get('wordTimestamps'):
    value['wordCount']=sum(len(segment['words']) for segment in state.pop('wordSegments',[]))
    if speech and not value['wordCount']:raise ValueError('Recognized speech has no actual word timestamps')
   if speech:
    if not staged.stat().st_size:raise ValueError('Recognized speech has an empty subtitle output')
    publish([staged],[output]);value['artifacts']=[{'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':{'srt':'application/x-subrip','ass':'text/x-ssa','txt':'text/plain','json':'application/json'}[args.format]}]
   else:value['status']='no_speech'
  value.update(state)
 value.pop('requestedModel',None);value.update(originalReport=stdout.getvalue(),diagnostics=stderr.getvalue());return value
