"""Original skill's SRT/ASS FFmpeg recipe under the existing replaceable ASR owner."""
import json,shutil,subprocess,tempfile
from pathlib import Path
from audio_operation_request import VIDEO
from content_paths import digest,inside
from content_export_files import publish
from video_runtime import tools

def execute(paths,request):
 if set(request)-{'operation','mode','inputPath','subtitlePath','outputPath'}:raise ValueError('Unknown subtitle burn field')
 sources=[]
 for field,extensions in [('inputPath',VIDEO),('subtitlePath',{'.srt','.ass'})]:
  value=request.get(field)
  if not isinstance(value,str) or not value:raise ValueError('Subtitle burn requires '+field)
  file=inside(paths.workspace,paths.workspace/value,existing=True)
  if not file.is_file() or file.suffix.lower() not in extensions:raise ValueError('Use an existing subtitle burn source')
  sources.append(file)
 name=request.get('outputPath','outputs/asr/subtitled.mp4')
 if not isinstance(name,str) or Path(name).is_absolute() or Path(name).parts[:1]!=('outputs',):raise ValueError('Publish subtitles under outputs')
 output=inside(paths.workspace,paths.workspace/name)
 if output.suffix.lower()!='.mp4' or output.exists() or (paths.workspace/name).is_symlink():raise ValueError('Use a new subtitle MP4 output')
 selected=tools('VIDEO');commands=[];before=[digest(f) for f in sources]
 def run(args,**options):
  actual=[selected[args[0]]['path'],*args[1:]];commands.append(actual.copy())
  result=subprocess.run(actual,capture_output=True,**options)
  if result.returncode:raise ValueError('Subtitle FFmpeg failed: '+str(result.stderr)[-5000:])
  return result
 def info(file):
  raw=json.loads(run(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(file)],text=True).stdout)
  video=next((s for s in raw['streams'] if s['codec_type']=='video'),None)
  if video is None:raise ValueError('Subtitle burn requires a video stream')
  return {'width':video['width'],'height':video['height'],'durationSeconds':float(raw['format']['duration']),'hasAudio':any(s['codec_type']=='audio' for s in raw['streams'])}
 capability=run(['ffmpeg','-hide_banner','-filters'],text=True).stdout
 required='ass' if sources[1].suffix.lower()=='.ass' else 'subtitles'
 if not any(required==line.split()[1] for line in capability.splitlines() if len(line.split())>=3):raise ValueError('Subtitle burn requires FFmpeg '+required+' filter (libass); selected runtime does not provide it')
 input_info=info(sources[0]);output.parent.mkdir(parents=True,exist_ok=True)
 with tempfile.TemporaryDirectory(prefix='.asr-burn-',dir=output.parent) as directory:
  stage=Path(directory);subtitle=stage/('subtitle'+sources[1].suffix.lower());shutil.copyfile(sources[1],subtitle);staged=stage/'subtitled.mp4'
  filter='ass=subtitle.ass' if subtitle.suffix=='.ass' else "subtitles=subtitle.srt:force_style='FontName=Noto Sans CJK SC,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BorderStyle=1,Outline=2'"
  receipt=run(['ffmpeg','-v','info','-i',str(sources[0]),'-vf',filter,'-c:a','copy',str(staged)],cwd=stage,text=True)
  output_info=info(staged)
  if before!=[digest(f) for f in sources]:raise ValueError('Subtitle source changed during burn')
  publish([staged],[output])
 return {'kind':'asr','mode':'burn','status':'passed','sourceAuthority':'skills/auto-subtitle/SKILL.md','runtimeTools':selected,'executedCommands':commands,'originalReport':'Original skill FFmpeg subtitle recipe completed','diagnostics':receipt.stderr,'sources':[{'path':str(f),'sha256':sha} for f,sha in zip(sources,before)],'inputInfo':input_info,'outputInfo':output_info,'artifacts':[{'path':output.relative_to(paths.workspace).as_posix(),'sha256':'sha256:'+digest(output),'bytes':output.stat().st_size,'mediaType':'video/mp4'}]}
