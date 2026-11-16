"""Actually synthesize three public instructional topics through the existing TTS owner."""
import argparse,hashlib,json,os,subprocess,sys
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
BRIDGE=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'
TOPICS=[
 ('录音降噪',0,'今天演示录音处理。先保留原始录音，再检查采样率和音量。环境噪声会影响听感，我们先做降噪处理。处理完成后要对比原始声音，确认人声没有被损坏。最后把清晰的录音保存为独立文件，方便后面的制作。'),
 ('配乐混音',64,'接下来讲解配乐混音。把人声与背景音乐分开保存。说话的时候降低配乐音量，避免音乐盖住对白。人声结束后恢复配乐音量。混音完成后实际听一遍，检查是否有削波和突变。输出的音轨还可以放进视频里。'),
 ('字幕核验',133,'最后演示字幕核验。使用语音识别获取真实字幕时间轴。识别结果可能有错字，不要把测试稿当成识别结果。逐条检查字幕开始和结束时间。翻译时保持原文和译文一一对应。导出字幕以后，还要检查文件和视频中的字幕轨。')]
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def prepare(root):
 folder=root/'inputs/chapters';folder.mkdir(parents=True);logs=root/'outputs/chapters-fixture-logs';logs.mkdir(parents=True);producers=[]
 for index,(topic,start,text) in enumerate(TOPICS):
  script=folder/f'topic-{index}.txt';script.write_text(text)
  request={'operation':'tts.run','mode':'speak','textPath':script.relative_to(root).as_posix(),'outputPath':f'outputs/chapter-fixture-speech/{index}.mp3','parameters':{'engine':'edge','voice':'zh-CN-XiaoxiaoNeural'}}
  p=subprocess.run([sys.executable,str(BRIDGE),'--workspace',str(root)],input=json.dumps(request),capture_output=True,text=True,env={**os.environ,'PYTHONDONTWRITEBYTECODE':'1'},timeout=120)
  if p.returncode:raise ValueError(p.stderr[-500:])
  envelope=json.loads(p.stdout);(logs/f'tts-{index}.stdout').write_text(p.stdout);producers.append({'topic':topic,'placedStart':start,'knownSyntheticText':text,'request':request,'envelope':envelope})
 ff=HOST['ffmpeg']();video=folder/'tutorial.mp4';args=[ff,'-v','error','-f','lavfi','-i','color=c=blue:s=320x180:r=1:d=191']
 for index in range(3):args.extend(['-i',str(root/f'outputs/chapter-fixture-speech/{index}.mp3')])
 filters=';'.join(f'[{i+1}:a]adelay={start*1000}:all=1[a{i}]' for i,(_,start,_) in enumerate(TOPICS))+';[a0][a1][a2]amix=inputs=3:normalize=0,apad,atrim=duration=191[a]'
 args.extend(['-filter_complex',filters,'-map','0:v','-map','[a]','-c:v','libx264','-preset','ultrafast','-c:a','aac','-t','191',str(video)]);subprocess.run(args,check=True,timeout=90)
 source={'syntheticInstructionalFixture':True,'naturalQualityVerified':False,'videoPath':video.relative_to(root).as_posix(),'videoSha256':sha(video),'durationSec':191,'ttsProducers':producers,'constructionCommand':args,'platforms':['youtube','bilibili','general']};(root/'chapters-source.json').write_text(json.dumps(source,ensure_ascii=False,indent=2));return source
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);r=prepare(p.parse_args().workspace);print(json.dumps({'durationSec':r['durationSec'],'topics':3,'actualTtsProducers':len(r['ttsProducers'])}))
