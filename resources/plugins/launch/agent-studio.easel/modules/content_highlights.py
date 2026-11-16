"""Publish original energy candidates and ordered clips through the existing media owner."""
import argparse,contextlib,io,json,runpy,tempfile
from pathlib import Path
from content_paths import digest
from content_export_files import publish
from highlights_request import prepare
from highlights_runtime import bind
from reframe_runtime import probe
from video_runtime import tools
ORIGINAL=Path(__file__).with_name('vendor')/'shared/scripts/highlight_cut.py'
def execute(paths,request):
 fields=prepare(paths,request);original=runpy.run_path(str(ORIGINAL));selected=tools('VIDEO');commands=[];reframes=bind(original,selected,commands);stdout,stderr=io.StringIO(),io.StringIO()
 result={'kind':'highlights','mode':request['mode'],'status':'passed','sourceAuthority':'shared/scripts/highlight_cut.py','runtimeTools':selected,'executedCommands':commands,'artifacts':[]}
 def invoke(function,args):
  try:
   with contextlib.redirect_stdout(stdout),contextlib.redirect_stderr(stderr):function(args)
  except SystemExit as error:raise ValueError(stderr.getvalue() or 'Original highlights failed') from error
 if fields is None:invoke(original['cmd_selftest'],argparse.Namespace())
 else:
  source,output,rows,refs=fields;sources=[{'path':str(p),'sha256':digest(p)} for p in [source,*refs]];info=probe(source,selected,commands)
  if not info['width'] or not info['height'] or info['durationSeconds']<=0:raise ValueError('Highlights requires a decodable video')
  output.parent.mkdir(parents=True,exist_ok=True)
  with tempfile.TemporaryDirectory(prefix='.highlights-',dir=output.parent) as directory:
   stage=Path(directory)
   if request['mode']=='energy':
    staged=stage/'candidates.json';args=argparse.Namespace(input=str(source),top=request.get('top',5),clip_len=request.get('clipLength',20),min_gap=request.get('minGap',10),output=str(staged))
    invoke(original['cmd_energy'],args);data=json.loads(staged.read_text());result['candidates']=data['segments'];inputs=[staged];outputs=[output]
   else:
    segment_file=stage/'segments.json';segment_file.write_text(json.dumps({'segments':rows},ensure_ascii=False));outdir=stage/'clips'
    args=argparse.Namespace(input=str(source),segments=str(segment_file),output=str(outdir),pad=request.get('pad',.3),reframe=request.get('reframeRatio'),reframe_mode=request.get('reframeMode','blur'))
    invoke(original['cmd_cut'],args);manifest=outdir/'highlights.json';data=json.loads(manifest.read_text());inputs=[];outputs=[];stream_info=[]
    for clip in data['clips']:
     staged=Path(clip['file']);out=probe(staged,selected,commands)
     if not out['width'] or not out['height'] or out['durationSeconds']<=0 or out['hasAudio']!=info['hasAudio']:raise ValueError('Highlights output streams differ from source contract')
     target=output/staged.name;clip['file']=str(target);inputs.append(staged);outputs.append(target);stream_info.append({'file':str(target),**out})
    manifest.write_text(json.dumps(data,ensure_ascii=False,indent=2));inputs.append(manifest);outputs.append(output/'highlights.json');result.update(clips=data['clips'],outputInfo=stream_info,pad=args.pad)
   if any(digest(Path(item['path']))!=item['sha256'] for item in sources):raise ValueError('Highlights input changed during execution')
   if request['mode']=='cut':output.mkdir()
   try:publish(inputs,outputs)
   except Exception:
    if request['mode']=='cut' and not any(output.iterdir()):output.rmdir()
    raise
  result.update(inputInfo=info,sources=sources,artifacts=[{'path':p.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(p),'bytes':p.stat().st_size,'mediaType':'application/json' if p.suffix=='.json' else 'video/mp4'} for p in outputs])
 result.update(reframes=reframes,originalReport=stdout.getvalue(),diagnostics=stderr.getvalue());return result
