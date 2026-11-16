"""Explicit dimensions and source audio/images; no prepared visualization output."""
import argparse,hashlib,json,math,shutil,struct,wave
from pathlib import Path
from PIL import Image


def fixtures(workspace):
 inputs=workspace/'inputs';inputs.mkdir(exist_ok=True)
 rate=48000;values=[]
 for i in range(6*rate):
  t=i/rate;active=not 1<t<2;f=440 if t<3 else 880 if t<4 else 330+220*(t-4)
  values.extend([int(active*10000*math.sin(2*math.pi*f*t)),int(active*6000*math.sin(2*math.pi*660*t))])
 with wave.open(str(inputs/'clip.wav'),'wb') as f:f.setparams((2,2,rate,0,'NONE','not compressed'));f.writeframes(struct.pack('<'+'h'*len(values),*values))
 image=Image.new('RGB',(640,360));image.putdata([(25+x//4,100+y//4,40) for y in range(360) for x in range(640)]);image.save(inputs/'background.png')
 Image.new('RGB',(240,120),(240,120,20)).save(inputs/'cover.png')
 font=Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/vendor/skills/video-production/vendor/video-pipeline-sdk/assets/fonts/MaShanZheng-Regular.ttf';shutil.copyfile(font,inputs/'font.ttf')
 prior=Path('/var/folders/wv/mrg486q143q2w13bcn04npkh0000gn/T/agent-studio-W51fng/workspace/outputs/speech-reuse/mix.wav');shutil.copyfile(prior,inputs/'speech-mix.wav')
 cases=[]
 def add(key,mode='cqt',size='640x360',**extra):
  request={'operation':'audio.visualize','mode':'render','inputPath':'inputs/clip.wav','size':size,'visualization':mode,'outputPath':'outputs/visualizer/'+key+'.mp4'}|extra
  cases.append({'key':key,'request':request})
 for size,orientation in [('640x360','landscape'),('360x640','portrait')]:
  for mode in ['waves','bars','spectrum','cqt']:add(mode+'-'+orientation,mode,size)
 add('waves-cover','waves',coverPath='inputs/cover.png')
 add('bars-title','bars',parameters={'title':'音频可视化'},fontPath='inputs/font.ttf')
 add('spectrum-background','spectrum',backgroundPath='inputs/background.png')
 add('cqt-composite','cqt',backgroundPath='inputs/background.png',coverPath='inputs/cover.png',parameters={'title':'音频可视化'},fontPath='inputs/font.ttf')
 add('waves-colors','waves',parameters={'color':'#123456','waveColor':'magenta|yellow'})
 add('speech-reuse','waves',inputPath='inputs/speech-mix.wav',coverPath='inputs/cover.png',parameters={'title':'真实配音混音复用'},fontPath='inputs/font.ttf')
 add('title-literals','bars',parameters={'title':"Easel: VIZ '50%'"})
 sha=lambda f:hashlib.sha256(f.read_bytes()).hexdigest()
 source={'syntheticMedia':True,'dimensionsConfirmedByAcceptanceScenario':True,'sources':[{'path':f.relative_to(workspace).as_posix(),'sha256':sha(f)} for f in sorted(inputs.iterdir())],
         'reusedSpeechArtifact':{'originalPath':str(prior),'sha256':sha(prior),'priorCommit':'aeb58d88b82cf287901109fda89ef269636c90b9','naturalBusinessEvidence':False},'cases':cases}
 (workspace/'visualizer-source.json').write_text(json.dumps(source,ensure_ascii=False,indent=2)+'\n')
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);a=p.parse_args();fixtures(a.workspace)
