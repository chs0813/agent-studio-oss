"""Existing original child clone commands use the selected voice capability owner."""
import contextlib,io,json,subprocess
from pathlib import Path
from voice_configuration import load,redact

def execute(paths,args,commands,observations):
 import media_backends
 original,ns,values=load()
 try:
  with contextlib.redirect_stderr(io.StringIO()):parsed=ns['build_parser']().parse_args(args[2:])
 except SystemExit:return subprocess.CompletedProcess(args,2,'','Closed speech provider failed; check host provider and voice ID')
 if parsed.cmd!='clone':raise ValueError('Nested speech only delegates original clone synthesis')
 request={'operation':'voice.clone','mode':'clone','provider':parsed.provider,'text':parsed.text,'outputPath':Path(parsed.output).resolve().relative_to(paths.workspace).as_posix()}
 for key,original in [('voiceId','voice_id'),('emotion','emotion'),('samplePath','sample'),('sampleText','sample_text'),('speed','speed'),('model','model')]:
  val=getattr(parsed,original,None)
  if val is not None:request[key]=val
 selected=media_backends.selection(paths)[1].get('voice.clone',media_backends.DEFAULTS['voice.clone'])
 try:value=media_backends.execute(paths,request)
 except (ValueError,OSError) as error:
  if selected!=media_backends.DEFAULTS['voice.clone']:raise ValueError(redact(str(error),values)) from None
  return subprocess.CompletedProcess(args,2,'','Closed speech provider failed: '+redact(str(error),values))
 commands.extend(value.get('executedCommands',[]));observations.append({'backend':value['backend'],'data':value.get('data',{}),'executedRequests':value.get('executedRequests',[])})
 return subprocess.CompletedProcess(args,0,json.dumps({'backend':value['backend']}),'')
