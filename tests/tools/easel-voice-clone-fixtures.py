"""Synthetic preview/BGM/silent video fixtures; never uploaded or called a person's voice."""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
import runpy as _host_tools;HOST=_host_tools.run_path(str(Path(__file__).with_name('easel-production-host-tools.py')))
p=argparse.ArgumentParser();p.add_argument('--workspace',type=Path,required=True);a=p.parse_args();root=a.workspace;folder=root/'inputs/voice-clone';folder.mkdir(parents=True);ff=HOST['speech_ffmpeg']();commands=[]
def run(args):
 commands.append(args);subprocess.run(args,check=True,capture_output=True)
run([ff,'-v','error','-f','lavfi','-i','sine=frequency=880:sample_rate=24000:duration=12','-af','volume=0.1','-c:a','pcm_s16le',str(folder/'synthetic-tone.wav')])
run([ff,'-v','error','-f','lavfi','-i','color=c=blue:s=320x180:r=10:d=12','-an','-c:v','libx264','-preset','ultrafast',str(folder/'silent.mp4')])
probe=json.loads(Path(os.environ.get('ORCA_EASEL_VOICE_CATALOGUE_PROOF','/tmp/easel-voice-clone-public-voice-probe.json')).read_text());assert probe['status']=='passed' and probe['selectedPublicVoiceId']
source={'publicVoiceId':probe['selectedPublicVoiceId'],'publicVoicesObserved':probe['systemVoices'],'voiceSource':'Actual MiniMax system-voice catalogue','model':'speech-2.8-hd','sample':'inputs/voice-clone/synthetic-tone.wav','video':'inputs/voice-clone/silent.mp4','syntheticToneIsNotAuthorizedPersonalVoice':True,'enrollmentAllowedInThisRun':False,'sampleCloningVerified':False,'naturalQualityVerified':False,'lipSyncVerified':False,'constructionCommands':commands,'fixtures':[{'path':f.relative_to(root).as_posix(),'sha256':hashlib.sha256(f.read_bytes()).hexdigest(),'bytes':f.stat().st_size} for f in sorted(folder.iterdir())]}
(root/'voice-source.json').write_text(json.dumps(source,ensure_ascii=False,indent=2)+'\n');print('Built two explicit synthetic fixtures; no upload')
