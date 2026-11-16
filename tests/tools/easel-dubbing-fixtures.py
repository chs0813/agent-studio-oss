"""Only public validation signals and a silent video; role Agent must author and synthesize dialogue."""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def prepare(root):
 folder=root/'inputs/dubbing';folder.mkdir(parents=True);ff=HOST['speech_ffmpeg']();commands=[]
 def run(args):
  actual=[ff,'-v','error',*args];commands.append(actual);subprocess.run(actual,check=True,timeout=30)
 run(['-f','lavfi','-i','sine=frequency=880:duration=3:sample_rate=44100','-af','volume=0.1',str(folder/'test-bgm.wav')])
 durations={}
 for index,seconds in [(1,10),(2,15),(3,3)]:
  clip=folder/f'shot-{index}.mp4';run(['-f','lavfi','-i',f'color=c=blue:s=320x180:r=10:d={seconds}','-c:v','libx264','-preset','ultrafast','-an',str(clip)]);durations[str(index)]=float(subprocess.check_output([HOST['speech_ffprobe'](),'-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',str(clip)]))
 playlist=folder/'shots.ffconcat';playlist.write_text(''.join(f"file '{folder/f'shot-{i}.mp4'}'\n" for i in [1,2,3]));run(['-f','concat','-safe','0','-i',str(playlist),'-c','copy',str(folder/'silent.mp4')]);(folder/'empty-lines.json').write_text('{"lines":[]}')
 source={'syntheticDialogueFixture':True,'naturalQualityVerified':False,'lipSyncVerified':False,'testBgmIsSyntheticSignal':True,'groupOrder':[1,2,3],'clipDurations':durations,'actionDurations':{'3':3},'gap':.25,'fixtures':[{'path':p.relative_to(root).as_posix(),'sha256':sha(p)} for p in sorted(folder.iterdir())],'constructionCommands':commands};(root/'dubbing-source.json').write_text(json.dumps(source,ensure_ascii=False,indent=2));return source
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);prepare(p.parse_args().workspace);print('Created real silent video and a labeled synthetic BGM test signal')
