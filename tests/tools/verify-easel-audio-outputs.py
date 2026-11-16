"""Independent FFprobe, decoded audio and encoded stream checks of actual exports."""
import shlex
import argparse
import array
import hashlib
import json
import math
from pathlib import Path
import re
import subprocess
import sys

sys.dont_write_bytecode = True


def run(args):
    return subprocess.run(args,capture_output=True,check=True)


def probe(path):
    return json.loads(run(['ffprobe','-v','error','-show_format','-show_streams','-of','json',str(path)]).stdout)


def pcm(path):
    data = array.array('f')
    data.frombytes(run(['ffmpeg','-v','error','-i',str(path),'-map','0:a:0','-ac','1',
                        '-ar','8000','-f','f32le','pipe:1']).stdout)
    if sys.byteorder!='little':data.byteswap()
    return data


def energy(samples):
    return sum(x*x for x in samples)/len(samples)


def power(samples, frequency):
    coefficient = 2*math.cos(2*math.pi*frequency/8000)
    a = b = 0
    for x in samples:
        value = x+coefficient*a-b
        b,a = a,value
    return a*a+b*b-coefficient*a*b


def peak(samples):
    window = samples[4000:8000]
    return max(range(350,951),key=lambda frequency:power(window,frequency))


def encoded(path, kind):
    stream,format_name = ('0:v:0','h264') if kind=='video' else ('0:a:0','adts')
    return run(['ffmpeg','-v','error','-i',str(path),'-map',stream,'-c','copy','-f',format_name,'pipe:1']).stdout


def verify(workspace):
    source = json.loads((workspace/'audio-source.json').read_text())
    rows = json.loads((workspace/'audio-results.json').read_text())['results']
    assert len(rows)==18 and {x['key'] for x in rows}=={x['key'] for x in source['cases']}
    for name,sha in source['sources'].items():
        assert hashlib.sha256((workspace/name).read_bytes()).hexdigest()==sha,'Original source changed'
    original = Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules/vendor/shared/scripts/audio_ops.py'
    original_sha = hashlib.sha256(original.read_bytes()).hexdigest()
    decoded, reports = {}, []
    expected_codec = {'mp3':'mp3','m4a':'aac','aac':'aac','flac':'flac','wav':'pcm_s16le','mp4':'aac'}
    for row in rows:
        request = next(x['request'] for x in source['cases'] if x['key']==row['key'])
        envelope = row['envelope'];value = envelope['value'];artifact = value['artifacts'][0]
        assert value['mode']==request['mode'] and value['status']=='passed'
        assert envelope['sourceHashes']['shared/scripts/audio_ops.py']==original_sha
        assert artifact['path']==request['outputPath']
        path = workspace/artifact['path'];sha = hashlib.sha256(path.read_bytes()).hexdigest()
        assert artifact['sha256']=='sha256:'+sha and artifact['bytes']==path.stat().st_size
        info = probe(path);audio = next(s for s in info['streams'] if s['codec_type']=='audio')
        assert audio['codec_name']==expected_codec[path.suffix[1:]]
        claimed = value['outputInfo']
        assert claimed['codec']==audio['codec_name'] and claimed['sample_rate']==audio['sample_rate']
        assert claimed['channels']==audio['channels']
        assert claimed['size_bytes']==path.stat().st_size
        assert claimed['duration_sec']==round(float(info['format']['duration']),3)
        assert value['executedCommands'] and all(shlex.split(c)[0]==value['runtimeTools']['ffmpeg']['path'] for c in value['executedCommands'])
        input_names = request.get('inputPaths',[request.get('inputPath')])
        assert value['inputSha256']==[source['sources'][name] for name in input_names]
        decoded[row['key']]=pcm(path)
        reports.append({'key':row['key'],'sha256':sha,'codec':audio['codec_name'],
                        'sampleRate':audio['sample_rate'],'channels':audio['channels'],
                        'durationSeconds':float(info['format']['duration'])})
    for name,seconds in [('trim-end',2),('trim-duration',1.5),('convert-wav',6),('concat',8),
                         ('fade',6),('speed-fast',1.5),('speed-slow',24)]:
        actual = len(decoded[name])/8000
        tolerance = .1+seconds*.015 if name.startswith('speed') else .02
        assert abs(actual-seconds)<=tolerance,(name,actual)
    converted = next(x for x in reports if x['key']=='convert-wav')
    assert converted['sampleRate']=='44100' and converted['channels']==2
    for key in ['convert-wav','convert-mp3','convert-m4a','convert-aac','convert-flac']:
        assert abs(len(decoded[key])/8000-6)<.07,key+': decoded conversion duration'
        assert peak(decoded[key]) in range(438,443),key+': original converted tone missing'
    for row in reports:
        if row['key'].startswith('denoise'):
            expected = 3 if row['key']=='denoise-video' else 6
            assert abs(row['durationSeconds']-expected)<.05
            assert row['sampleRate']=='48000'
    assert peak(decoded['speed-fast']) in range(438,443),'fast speed changed pitch'
    assert peak(decoded['speed-slow']) in range(438,443),'slow speed changed pitch'
    assert peak(decoded['concat'][:48000])==440 and peak(decoded['concat'][48000:])==880
    faded = decoded['fade'];middle = energy(faded[16000:20000])
    assert energy(faded[:1600])<middle*.08 and energy(faded[-1600:])<middle*.08
    normalized = workspace/'outputs/audio/normalize.wav'
    measured = run(['ffmpeg','-hide_banner','-i',str(normalized),'-af','ebur128=peak=true','-f','null','-']).stderr.decode()
    lufs = float(re.findall(r'I:\s+(-?\d+\.\d+) LUFS',measured)[-1])
    assert abs(lufs+14)<1,'Original loudnorm target not achieved'
    base = pcm(workspace/'inputs/tone.wav')[8000:16000]
    ratio = power(base,20)/power(base,440)
    for key in ['denoise-1','denoise-2','denoise-3']:
        samples = decoded[key][8000:16000]
        assert power(samples,20)/power(samples,440)<ratio*.25,'Low-frequency noise was not reduced'
    assert decoded['denoise-2']==decoded['denoise-3'],'Missing-model Tier3 must use original Tier2'
    tier3 = next(x for x in rows if x['key']=='denoise-3')['envelope']['value']
    assert tier3['requestedTier']==3 and tier3['effectiveTier']==2
    assert 'Tier3 降级为 Tier2' in tier3['diagnostics']
    video = workspace/'inputs/source.mp4'
    assert encoded(video,'video')==encoded(workspace/'outputs/audio/denoise-video.mp4','video'),'encoded video stream changed'
    assert encoded(video,'audio')==encoded(workspace/'outputs/audio/extract-copy.aac','audio')
    assert pcm(video)!=decoded['denoise-video'],'Denoise must process the audio track'
    return {'status':'passed','operations':18,'sourcesUnchanged':True,'outputs':reports,
            'loudnessLUFS':lufs,'trimConcatDurationVerified':True,'speedPitchVerified':True,
            'fadeAmplitudeVerified':True,'denoiseSyntheticLowFrequencyVerified':True,
            'missingModelTier3FallbackVerified':True,'videoEncodedStreamUnchanged':True,
            'extractEncodedAudioUnchanged':True,'naturalBusinessUseVerified':False,
            'speechDenoisingQualityVerified':False,'rnnoiseModelExecutionVerified':False}


if __name__=='__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--workspace',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    args = parser.parse_args();result = verify(args.workspace)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print('Verified 18 real original audio exports, independent signal/stream checks and source hashes')
