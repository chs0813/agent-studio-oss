"""Original video-chapters IO from actual timed ASR; no fabricated transcription or semantic split."""
import json,subprocess,tempfile
from pathlib import Path
from chapters_request import finite,prepare
from content_paths import digest,inside
from content_export_files import publish
from video_runtime import tools

def execute(paths,request):
 video,transcript,data,chapters,platform,destinations=prepare(paths,request);sources=[video,transcript];before=[digest(p) for p in sources];selected=tools('VIDEO')
 command=[selected['ffprobe']['path'],'-v','error','-show_format','-show_streams','-of','json',str(video)]
 result=subprocess.run(command,capture_output=True,text=True,timeout=30)
 if result.returncode:raise ValueError('Actual chapter video could not be probed')
 info=json.loads(result.stdout);duration=float(info.get('format',{}).get('duration',0))
 if not finite(duration) or duration<=0 or not any(s.get('codec_type')=='video' for s in info.get('streams',[])):raise ValueError('Chapter input must be a real nonempty video')
 if abs(duration-data['duration_sec'])>1 or any(row['end']>duration+.25 for row in data['segments']) or duration-chapters[-1]['start']<10:raise ValueError('Transcript and chapters must match the actual video duration')
 if any(digest(p)!=h for p,h in zip(sources,before)):raise ValueError('Chapter source changed during validation')
 def timestamp(seconds):
  total=int(seconds);return f'{total//60:02d}:{total%60:02d}'
 texts=[''.join(timestamp(c['start'])+' '+c['title']+'\n' for c in chapters),json.dumps(chapters,ensure_ascii=False,indent=2)+'\n','\n'.join(c['text'] for c in data['segments'])+'\n']
 parent=destinations[0].parent;parent.mkdir(parents=True,exist_ok=True);inside(paths.workspace,parent,existing=True)
 with tempfile.TemporaryDirectory(prefix='.chapters-',dir=parent) as temporary:
  staged=[]
  for target,text in zip(destinations,texts):
   p=Path(temporary)/target.name;p.write_text(text);staged.append(p)
  publish(staged,destinations)
 return {'kind':'chapters','status':'passed','sourceAuthority':'skills/video-chapters/SKILL.md','boundaryAuthority':'role_agent','platform':platform,'durationSec':duration,'chapters':chapters,'transcriptSegments':len(data['segments']),'runtimeTools':selected,'executedCommands':[command],'sources':[{'path':str(p),'sha256':h} for p,h in zip(sources,before)],'diagnostics':'Short videos under three minutes usually do not need chapters.' if duration<180 else '', 'artifacts':[{'path':p.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(p),'bytes':p.stat().st_size,'mediaType':'application/json' if p.suffix=='.json' else 'text/plain'} for p in destinations]}
