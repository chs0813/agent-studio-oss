"""Independently decode speech, subtitles, prosody and actual reused audio."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import runpy
import statistics
import subprocess

AUDIO=runpy.run_path(str(Path(__file__).with_name('verify-easel-audio-mix-outputs.py')))
MIME={'.mp3':'audio/mpeg','.wav':'audio/wav','.m4a':'audio/mp4','.srt':'application/x-subrip'}
CODEC={'.mp3':'mp3','.wav':'pcm_s16le','.m4a':'aac'}
sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()


def probe(file):return json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-show_format','-of','json',str(file)]))


def rms(values):return math.sqrt(sum(x*x for x in values)/len(values))


def pitch(values):
    frequencies=[]
    for start in range(0,len(values)-320,160):
        frame=values[start:start+320]
        if rms(frame)<.018:continue
        mean=sum(frame)/len(frame);frame=[x-mean for x in frame];scores={}
        for lag in range(16,81):
            a=frame[:-lag];b=frame[lag:];den=math.sqrt(sum(x*x for x in a)*sum(x*x for x in b))
            scores[lag]=sum(x*y for x,y in zip(a,b))/den if den else 0
        peaks=[lag for lag in range(17,80) if scores[lag]>scores[lag-1] and scores[lag]>=scores[lag+1] and scores[lag]>.6]
        if peaks:
            best=max(scores[lag] for lag in peaks);lag=min(lag for lag in peaks if scores[lag]>.9*best);frequencies.append(8000/lag)
    assert len(frequencies)>12,'No voiced speech pitch frames'
    assert statistics.pstdev(frequencies)>5,'Stationary tone is not this requested speech'
    return statistics.median(frequencies)


def normalized(text):return ''.join(c for c in text if c.isalnum())


def subtitles(file,text,duration):
    blocks=re.split(r'\n\s*\n',file.read_text(encoding='utf-8').replace('\r','').strip());captions=[];last=0;previous=-1
    def time(value):
        h,m,s,ms=map(int,re.split(r'[:,]',value));return h*3600+m*60+s+ms/1000
    for index,block in enumerate(blocks,1):
        lines=block.splitlines();assert len(lines)>=3 and int(lines[0])==index
        stamps=re.fullmatch(r'(\d\d:\d\d:\d\d,\d{3}) --> (\d\d:\d\d:\d\d,\d{3})',lines[1]);assert stamps,'Not actual SRT'
        begin,end=map(time,stamps.groups())
        # Original Edge boundary events overlap by50ms; preserve ordered starts/ends.
        assert begin>=previous and end>=last and end>begin and end<=duration+.35
        previous=begin;last=end;captions.extend(lines[2:])
    assert normalized(''.join(captions))==normalized(text),'Subtitle does not represent requested speech text'
    assert last>duration*.85,'Subtitle timing is unrelated to this fixture audio'
    return len(blocks)


def verify(workspace,require_reuse=False):
    source=json.loads((workspace/'tts-source.json').read_text());rows=json.loads((workspace/'tts-results.json').read_text())['results']
    assert len(rows)==len(source['cases'])==10 and [r['key'] for r in rows]==[c['key'] for c in source['cases']]
    for item in source['sources']:assert sha(workspace/item['path'])==item['sha256']
    decoded={};durations={};records=[]
    for case,row in zip(source['cases'],rows):
        request=case['request'];value=row['envelope']['value'];file=workspace/request['outputPath'];subtitle=workspace/request['subtitlePath']
        assert value['kind']=='speech' and value['mode']=='speak' and value['status']=='passed'
        assert value['backend']['capability']=='tts.run' and value['backend']['id']=='easel-tts'
        assert len(value['artifacts'])==2 and value['originalReport'] and value['executedCommands']
        for artifact,target in zip(value['artifacts'],[file,subtitle]):
            assert artifact['path']==target.relative_to(workspace).as_posix() and artifact['sha256']=='sha256:'+sha(target)
            assert artifact['bytes']==target.stat().st_size>10 and artifact['mediaType']==MIME[target.suffix]
        info=probe(file);audio=next(s for s in info['streams'] if s['codec_type']=='audio');duration=float(info['format']['duration'])
        assert audio['codec_name']==CODEC[file.suffix] and audio['channels']==1 and duration>1
        assert value['outputInfo']['codec']==audio['codec_name'] and value['outputInfo']['size_bytes']==file.stat().st_size
        assert abs(value['outputInfo']['duration_sec']-duration)<.001
        if request.get('textPath'):
            actual=workspace/request['textPath'];assert value['inputInfo']['sha256']==sha(actual)
            assert Path(value['inputInfo']['path']).resolve()==actual.resolve()
        decoded[case['key']]=AUDIO['decode'](file);durations[case['key']]=duration
        assert rms(decoded[case['key']])>.005
        measured_pitch=pitch(decoded[case['key']])
        cues=subtitles(subtitle,case['text'],duration)
        records.append({'key':case['key'],'path':request['outputPath'],'duration':duration,'codec':audio['codec_name'],
                        'subtitleCues':cues,'medianVoicedPitch':measured_pitch})
    assert durations['fast']<durations['baseline']*.85 and durations['slow']>durations['baseline']*1.15,'Speech rate ineffective'
    quiet_ratio=rms(decoded['quiet'])/rms(decoded['baseline']);assert .25<quiet_ratio<.75,'Speech volume ineffective'
    base_pitch=pitch(decoded['baseline']);high_pitch=pitch(decoded['high-pitch']);assert high_pitch>base_pitch*1.06,'Speech pitch ineffective'
    reuse=None
    if require_reuse:
        reuse=runpy.run_path(str(Path(__file__).with_name('verify-easel-speech-reuse.py')))['verify'](workspace)
    return {'status':'passed','cases':10,'outputs':records,'reuse':reuse,'quietRmsRatio':quiet_ratio,'baselineMedianPitch':base_pitch,
            'highMedianPitch':high_pitch,'actualSpeechAndSubtitlesVerified':True,'sourcesUnchanged':True,
            'asrTextAccuracyVerified':False,'naturalSpeechQualityVerified':False,'paidClosedProvidersVerified':False}


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--workspace',required=True,type=Path);p.add_argument('--output',required=True,type=Path)
    p.add_argument('--require-reuse',action='store_true')
    a=p.parse_args();a.output.write_text(json.dumps(verify(a.workspace,a.require_reuse),indent=2)+'\n')
