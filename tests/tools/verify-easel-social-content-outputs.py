"""Independent original counts, source anchors, platform formats and deliverable proof."""
import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True


def verify(workspace):
    project = Path(__file__).resolve().parents[2]
    original = project/'resources/plugins/launch/agent-studio.easel/modules/vendor/wordcount.py'
    spec = importlib.util.spec_from_file_location('easel_original_wordcount', original)
    counter = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(counter)
    source_path = workspace/'social-source.json'
    source = json.loads(source_path.read_text())
    metadata = json.loads((workspace/'module-result.json').read_text())
    source_sha = hashlib.sha256(source_path.read_bytes()).hexdigest()
    wordcount_sha = hashlib.sha256(original.read_bytes()).hexdigest()
    assert metadata['sourceSha256'] == source_sha
    assert metadata['wordcountSha256'] == wordcount_sha
    counts = {(r['platformKey'], r['index']): r for r in metadata['results']}
    assert len(counts) == len(metadata['results']) == 24
    results = []

    def counted(text, envelope, name):
        stats = counter.count(text)
        assert envelope['value']['kind'] == 'text_count'
        assert envelope['value']['stats'] == stats, name+': original count mismatch'
        assert envelope['sourceHashes']['wordcount.py'] == wordcount_sha
        return stats

    for case in source['platforms']:
        key = case['key']
        draft = json.loads((workspace/f'outputs/{key}.json').read_text())
        report = (workspace/f'outputs/{key}.md').read_text()
        assert draft['platform'] == case['name'] and len(draft['posts']) == 3
        assert draft['strategy']['postingTime'] == '20:30'
        assert draft['strategy']['timezone'] == 'Asia/Shanghai'
        assert draft['strategy']['basis'] and draft['strategy']['followUp']
        assert '虚构' in report and '未发布' in report
        previous = set()
        tag_sets = set()
        hooks = set()
        bodies = set()
        for index, post in enumerate(draft['posts']):
            name = f'{key}/{index}'
            row = counts[(key,index)]
            text = post['caption']
            title = post['title']
            assert text.strip() and text not in previous, name+': duplicate variant'
            previous.add(text)
            hooks.add(post['hook'])
            bodies.add(post['body'])
            tags = post['tags']
            assert len(set(tags)) == len(tags)
            assert len(tags) >= case['tagsMin']
            if case['tagsMax'] is not None:
                assert len(tags) <= case['tagsMax'], name+': topic count'
            tag_sets.add(frozenset(tags))
            stats = counted(text,row['count'],name)
            title_stats = counted(title,row['titleCount'],name+'/title')
            assert stats['social_count'] >= case['min'], name+': minimum body length'
            if case['max'] is not None:
                assert stats['social_count'] <= case['max'], name+': body limit'
            if case['titleMax'] is not None:
                assert len(title) <= case['titleMax'] and title_stats['social_count'] <= case['titleMax'], name+': title limit'
            assert title in report and text in report, name+': readable delivery missing'
            assert post['quality']['aiStyleScore'] >= 45 and post['quality']['overallScore'] >= 35
            assert post['quality']['notes']
            visual = post['visual']
            assert visual['description']
            if case['size'] is not None:
                assert visual['size'] == case['size'], name+': original visual dimensions'
            authored = text
            if key == 'x':
                segments = post['segments']
                assert len(segments) >= 5
                assert text == '\n\n'.join(segments)
                assert len(row['extraCounts']) == len(segments)
                for segment,envelope in zip(segments,row['extraCounts']):
                    assert len(segment) <= 280, name+': original free segment character limit'
                    counted(segment,envelope,name+'/segment')
                assert all(tag in segments[-1] for tag in tags)
                assert post['cta'] in segments[-1]
            else:
                assert post['body'].startswith(post['hook'])
                tail = '' if key in {'zhihu','bilibili'} else ' '.join(tags)
                expected = '\n\n'.join(value for value in [post['body'],post['cta'],tail] if value)
                assert text == expected, name+': caption assembly'
            if key == 'linkedin':
                assert len(text) <= 3000, name+': original LinkedIn character limit'
                pages = visual['pages']
                assert len(pages) >= 5 and [p['number'] for p in pages] == list(range(1,len(pages)+1))
                assert len(row['extraCounts']) == len(pages)
                for page,envelope in zip(pages,row['extraCounts']):
                    page_text = page['title']+'\n'+page['text']
                    assert counted(page_text,envelope,name+'/page')['en_words'] <= 40
                    authored += '\n'+page_text
            if key == 'xiaohongshu':
                assert 5 <= len(visual['cards']) <= 9
                assert visual['cards'][0]['role']=='cover' and visual['cards'][-1]['role']=='cta'
                authored += '\n'+'\n'.join(c['text'] for c in visual['cards'])
            if key == 'douyin':
                timeline = visual['timeline']
                assert len(timeline) >= 4 and timeline[0]['start']==0 and timeline[0]['end']<=3
                previous_end = 0
                for shot in timeline:
                    assert shot['start']==previous_end and 0 < shot['end']-shot['start'] <= 5
                    assert shot['spokenText'] and shot['screenText']
                    previous_end=shot['end']
                assert 15 <= previous_end <= 60
                script='\n'.join(s['spokenText'] for s in timeline)
                counted(script,row['scriptCount'],name+'/script')
                authored+='\n'+script
            if key == 'bilibili':
                assert 0 < visual['introSeconds'] <= 15 and len(visual['chapters'])>=3
                assert visual['forwardHook'] and visual['nextEpisode']
                script=visual['intro']+'\n'+'\n'.join(c['spokenText'] for c in visual['chapters'])+'\n'+visual['ending']
                counted(script,row['scriptCount'],name+'/script')
                assert '三连' in script
                authored+='\n'+script
            if case['language']=='zh':
                assert '40分钟' in authored and '150字' in authored, name+': source numeric anchors'
                for term in ['选题','起草','检查','重写']:
                    assert term in authored, name+': source step '+term
                assert '轻行写作实验室' in report
            else:
                assert '40 minutes' in authored and '150 Chinese characters' in authored
                assert '150 words' not in authored.lower()
                for term in ['topic', 'draft', 'check', 'rewrit']:
                    assert term in authored.lower(), name+': source English step '+term
                assert 'LightSteps Writing Lab' in report
            for word in ['保证','逆袭','闭眼入','全网第一']:
                assert word not in authored, name+': profile red line'
            if key=='weibo':
                assert all(t.startswith('#') and t.endswith('#') for t in tags)
            elif key in {'zhihu','bilibili'}:
                assert all('#' not in t for t in tags)
            elif key!='wechat':
                assert all(t.startswith('#') and not t.endswith('#') for t in tags)
            results.append({'platformKey':key,'index':index,'socialCount':stats['social_count'],
                            'titleCount':title_stats['social_count'],
                            'sha256':hashlib.sha256(text.encode()).hexdigest(),
                            'qualityEvidence':'Agent self-assessment only'})
        if case['tagsMin'] > 0:
            assert len(tag_sets) == 3, key+': identical topic combinations in variants'
        assert len(hooks) == len(bodies) == 3, key+': variants only change metadata'
    plan = json.loads((workspace/'cross-platform-plan.json').read_text())
    assert 7 <= plan['days'] <= 14
    assert {item['platformKey'] for item in plan['entries']} == {c['key'] for c in source['platforms']}
    assert all(item['time']=='20:30' and item['followUp'] for item in plan['entries'])
    return {'status':'passed','platforms':8,'posts':24,'results':results,
            'originalCountsMatch':True,'originalFormatConstraintsVerified':True,
            'platformPolicyCurrentCertification':False,'actualMediaRenderingVerified':False,
            'businessNaturalUseVerified':False}


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--workspace',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args()
    result=verify(args.workspace)
    args.output.write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print('Verified eight platforms/24 authored posts, original counts and delivery formats')
