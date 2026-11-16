"""Independently compare actual six authored outputs with the original counter."""
import argparse
import hashlib
import importlib.util
import json
import sys
from pathlib import Path

sys.dont_write_bytecode = True


def verify(workspace):
    project = Path(__file__).resolve().parents[2]
    original = project / 'resources/plugins/launch/agent-studio.easel/modules/vendor/wordcount.py'
    spec = importlib.util.spec_from_file_location('easel_original_wordcount', original)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    source = json.loads((workspace / 'copywriting-input.json').read_text())
    metadata = json.loads((workspace / 'module-result.json').read_text())
    assert metadata['sourceSha256'] == hashlib.sha256((workspace / 'copywriting-input.json').read_bytes()).hexdigest()
    assert metadata['wordcountSha256'] == hashlib.sha256(original.read_bytes()).hexdigest()
    assert len(metadata['results']) == len(source['cases']) == 6
    result_by_key = {item['key']: item for item in metadata['results']}
    assert len(result_by_key) == 6
    rows = []
    for case in source['cases']:
        key = case['key']
        text = (workspace / f'outputs/{key}.txt').read_text()
        draft = json.loads((workspace / f'outputs/{key}.json').read_text())
        report = (workspace / f'outputs/{key}.md').read_text()
        actual = module.count(text)
        reported = result_by_key[key]['count']
        assert reported['value']['stats'] == actual, f'{key}: actual original counts differ'
        assert reported['sourceHashes']['wordcount.py'] == metadata['wordcountSha256']
        assert 20 < actual['social_count'] <= case['limit'], f'{key}: length constraint'
        assert text == '\n'.join([draft['title'], draft['body'], draft['cta']])
        assert draft['type'] == case['type'] and draft['platform'] == case['platform']
        assert source['product'] in text and '轻行课程实验室' in text
        for fact in source['facts']:
            assert fact in text, f'{key}: missing provided fact {fact}'
        for word in ['保证', '逆袭', '闭眼入', '全网第一']:
            assert word not in text, f'{key}: profile red line {word}'
        assert len(draft['titleAlternatives']) >= 2 and len(draft['ctaAlternatives']) >= 2
        assert len(draft['sellingPoints']) >= 3 and draft['framework'] and draft['rationale']
        assert draft['quality']['aiStyleScore'] >= 45 and draft['quality']['overallScore'] >= 35
        for point in draft['sellingPoints']:
            assert all(isinstance(point.get(name), str) and point[name].strip()
                       for name in ['feature', 'advantage', 'benefit'])
        for value in [draft['title'], draft['cta'], *draft['titleAlternatives'], *draft['ctaAlternatives']]:
            assert value in report, f'{key}: deliverable absent from readable report'
        rows.append({'key': key, 'type': case['type'], 'platform': case['platform'],
                     'socialCount': actual['social_count'], 'limit': case['limit'],
                     'sourceFactsVerified': len(source['facts']),
                     'sha256': hashlib.sha256(text.encode()).hexdigest(),
                     'qualityEvidence': 'Agent self-assessment only'})
    missing = (workspace / 'outputs/missing-input.md').read_text()
    assert all(word in missing for word in ['类型', '产品', '目标', '平台'])
    assert all(fact not in missing for fact in source['facts'])
    return {'status': 'passed', 'cases': rows, 'missingInputClarification': True,
            'independentOriginalCountsMatch': True, 'businessNaturalUseVerified': False}


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--workspace', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    result = verify(args.workspace)
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    print('Verified six actual authored copy types and original counts; quality scores remain self-assessed')
