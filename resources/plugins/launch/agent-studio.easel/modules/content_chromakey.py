"""Pristine chromakey.py through the current replaceable media and export owner."""
import contextlib,io,runpy,tempfile
from pathlib import Path
from types import SimpleNamespace
from content_export_files import publish
from content_paths import digest,inside
from video_runtime import tools
from chromakey_request import prepare
from chromakey_runtime import bind,probe

ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/chromakey.py'
def execute(paths,request):
 fields=prepare(paths,request);original=runpy.run_path(str(ORIGINAL));selected=tools('VIDEO');commands=[];spill,clock=bind(original,selected,commands,fields[-1].get('color','0x00ff00') if fields else '0x00ff00',fields[0] if fields else None,fields[1] if fields else None)
 stdout,stderr=io.StringIO(),io.StringIO();result={'kind':'chromakey','mode':request['mode'],'status':'passed','sourceAuthority':'shared/scripts/chromakey.py','runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
 def invoke(function,args):
  try:
   with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):original[function](args)
  except SystemExit as error:raise ValueError('Original chromakey failed: '+stderr.getvalue().strip()) from error
 if fields is None:invoke('cmd_selftest',None)
 else:
  fg,bg,background,output,params=fields;sources=[fg,*([bg] if bg else [])];hashes=[digest(p) for p in sources];fg_info=probe(fg,selected,commands)
  if not fg_info['width'] or not fg_info['height'] or fg_info['durationSeconds']<=0:raise ValueError('Chromakey foreground has no nonempty video stream')
  if bg:
   info=probe(bg,selected,commands)
   if not info['width'] or not info['height'] or (background['kind']=='video' and info['durationSeconds']<=0):raise ValueError('Chromakey background has no decodable frames')
  output.parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,output.parent,existing=True)
  with tempfile.TemporaryDirectory(prefix='.chromakey-',dir=output.parent) as directory:
   staged=Path(directory)/output.name
   args=SimpleNamespace(input=str(fg),bg=str(bg) if bg else None,bg_color=background.get('color'),bg_blur=background['kind']=='blur',output=str(staged),color=params.get('color','0x00ff00'),similarity=params.get('similarity',.30),blend=params.get('blend',.10),blur_sigma=params.get('blurSigma',20))
   invoke('cmd_key',args);info=probe(staged,selected,commands)
   if (info['width'],info['height'])!=(fg_info['width'],fg_info['height']) or info['durationSeconds']<=0 or info['hasAudio']!=fg_info['hasAudio']:raise ValueError('Chromakey output did not preserve foreground resolution/audio presence')
   if any(digest(p)!=h for p,h in zip(sources,hashes)):raise ValueError('Chromakey source changed during render')
   publish([staged],[output])
  result.update(inputInfo={'foreground':fg_info,'sources':[{'path':str(p),'sha256':h} for p,h in zip(sources,hashes)]},outputInfo=info,background={**background,**({'path':str(bg)} if bg else {})},keyColor=args.color,similarity=args.similarity,blend=args.blend,blurSigma=args.blur_sigma,artifacts=[{'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':'video/mp4'}])
 if clock:result['backgroundFrameClock']=clock
 result.update(despillType=spill,originalReport=stdout.getvalue(),diagnostics=stderr.getvalue());return result
