"""Execute pristine reframe functions under existing publication and backend ownership."""
import argparse,contextlib,io,runpy,tempfile
from pathlib import Path
from content_paths import digest
from content_export_files import publish
from video_runtime import tools
from reframe_request import prepare
from reframe_runtime import bind,probe
ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/reframe.py'
def execute(paths,request):
 fields=prepare(paths,request);original=runpy.run_path(str(ORIGINAL));selected=tools('VIDEO');commands=[];face=bind(original,selected,commands);stdout,stderr=io.StringIO(),io.StringIO()
 result={'kind':'reframe','mode':request['mode'],'status':'passed','sourceAuthority':'shared/scripts/reframe.py','runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
 def invoke(function,args):
  try:
   with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):function(args)
  except SystemExit as error:raise ValueError(stderr.getvalue() or 'Original reframe failed') from error
 if fields is None:invoke(original['cmd_selftest'],argparse.Namespace())
 else:
  source,output,params=fields;sha=digest(source);input_info=probe(source,selected,commands)
  if not input_info['width'] or not input_info['height'] or input_info['durationSeconds']<=0:raise ValueError('Reframe requires a decodable video')
  size=original['_out_size'](request['ratio'],input_info['width'],input_info['height'],params.get('size'))
  if min(size)<2:raise ValueError('Rounded reframe dimensions must be positive even pixels')
  output.parent.mkdir(parents=True,exist_ok=True)
  with tempfile.TemporaryDirectory(prefix='.reframe-',dir=output.parent) as directory:
   staged=Path(directory)/'result.mp4';args=argparse.Namespace(input=str(source),output=str(staged),ratio=request['ratio'],mode=request.get('strategy','blur'),size=params.get('size'),focus_x=params.get('focusX',.5),focus_y=params.get('focusY',.5),blur_sigma=params.get('blurSigma',25))
   invoke(original['cmd_reframe'],args);out=probe(staged,selected,commands)
   if (out['width'],out['height'])!=size or out['hasAudio']!=input_info['hasAudio'] or out['durationSeconds']<=0:raise ValueError('Reframe output streams differ from original contract')
   if digest(source)!=sha:raise ValueError('Reframe input changed during execution')
   publish([staged],[output])
  fx=(face['focusX'] if face['focusX'] is not None else .5) if args.mode=='smart' else args.focus_x
  result.update(ratio=request['ratio'],strategy=args.mode,parameters=params,inputInfo=input_info,outputInfo=out,sources=[{'path':str(source),'sha256':sha}],effectiveFocus={'x':fx,'y':args.focus_y},artifacts=[{'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':'video/mp4'}])
 if face:result['faceDetection']=face
 result.update(originalReport=stdout.getvalue(),diagnostics=stderr.getvalue());return result
