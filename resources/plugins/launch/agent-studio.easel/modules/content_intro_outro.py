"""Execute original card/attach commands with existing media publication ownership."""
import argparse,contextlib,io,runpy,tempfile
from pathlib import Path
from content_paths import digest
from video_runtime import tools
from content_export_files import publish
from intro_outro_request import prepare
from intro_outro_runtime import bind,probe

ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/intro_outro.py'
def execute(paths,request):
 fields=prepare(paths,request);original=runpy.run_path(str(ORIGINAL));selected=tools('VIDEO');commands=[];font,transition_info=bind(original,selected,commands);stdout,stderr=io.StringIO(),io.StringIO()
 result={'kind':'introoutro','mode':request['mode'],'status':'passed','sourceAuthority':'shared/scripts/intro_outro.py','runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
 def invoke(function,args):
  try:
   with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):function(args)
  except SystemExit as error:raise ValueError(stderr.getvalue() or 'Original intro/outro failed') from error
 if fields is None:invoke(original['cmd_selftest'],argparse.Namespace())
 else:
  sources,output,params,bg,size=fields;hashes={key:digest(p) for key,p in sources.items()};info={}
  for key,p in sources.items():
   if key=='fontPath':continue
   info[key]=probe(p,selected,commands)
   if not info[key]['width'] or not info[key]['height'] or (request['mode']=='attach' and info[key]['durationSeconds']<=0):raise ValueError('Intro/outro requires decodable video/image sources')
  output.parent.mkdir(parents=True,exist_ok=True)
  with tempfile.TemporaryDirectory(prefix='.intro-outro-',dir=output.parent) as directory:
   staged=Path(directory)/'result.mp4'
   if request['mode']=='card':
    args=argparse.Namespace(title=request.get('title'),subtitle=request.get('subtitle'),cta=request.get('cta'),logo=str(sources['logoPath']) if 'logoPath' in sources else None,logo_width=params.get('logoWidth'),size=size,duration=params.get('duration',2.5),gradient=bg['kind']=='gradient',bg_image=str(sources['backgroundPath']) if 'backgroundPath' in sources else None,color=bg.get('color','0x1a1a2e'),color2=bg.get('color2','0x16213e'),font=str(sources['fontPath']) if 'fontPath' in sources else None,preset=params.get('preset','intro'),title_size=params.get('titleSize'),title_color=params.get('titleColor','white'),subtitle_color=params.get('subtitleColor','0xFFD700'),cta_color=params.get('ctaColor','white'),output=str(staged))
   else:args=argparse.Namespace(main=str(sources['mainPath']),intro=str(sources['introPath']) if 'introPath' in sources else None,outro=str(sources['outroPath']) if 'outroPath' in sources else None,size=size,transition=params.get('transition','none'),trans_duration=params.get('transDuration',.5),output=str(staged))
   invoke(original['cmd_'+request['mode']],args);out_info=probe(staged,selected,commands)
   expected=tuple(int(x) for x in size.split('x')) if size else (info['mainPath']['width'],info['mainPath']['height'])
   if (out_info['width'],out_info['height'])!=expected or not out_info['hasAudio'] or out_info['durationSeconds']<=0:raise ValueError('Intro/outro output streams did not match the original contract')
   if any(digest(p)!=hashes[key] for key,p in sources.items()):raise ValueError('Intro/outro source changed during execution')
   publish([staged],[output])
  result.update(inputInfo=info,sources=[{'path':str(p),'sha256':hashes[key]} for key,p in sources.items()],outputInfo=out_info,parameters=params,artifacts=[{'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':'video/mp4'}])
 if font:result['fontInfo']=font
 if request['mode']=='attach':result.update(transition_info)
 result.update(originalReport=stdout.getvalue(),diagnostics=stderr.getvalue());return result
