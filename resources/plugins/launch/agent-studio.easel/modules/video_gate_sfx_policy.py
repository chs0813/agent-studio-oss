"""Apply an existing desktop-owner design decision without changing the pristine SDK gate."""
import json
import os
import re

from content_paths import digest


def apply(request, manifest, project, passed, report):
    raw = os.environ.get('ORCA_EASEL_APPROVED_SFX_POLICY', '')
    if not request.get('designApproval'):
        if raw:
            raise ValueError('Unbound design approval context')
        return passed, report
    if not raw:
        raise ValueError('Original design approval owner is unavailable')
    policy = json.loads(raw)
    if (not isinstance(policy, dict) or set(policy) != {
            'mode', 'approvalRef', 'designUri', 'designSha256', 'manifestPath', 'manifestSha256', 'sourceSha256'}
            or policy['mode'] not in {'required', 'forbidden'}
            or any(not isinstance(policy[key], str) or not re.fullmatch(r'sha256:[a-f0-9]{64}', policy[key])
                   for key in ['approvalRef', 'designSha256'])
            or not isinstance(policy['designUri'], str) or not policy['designUri'].startswith('file:')
            or policy['manifestPath'] != request.get('manifestPath')
            or policy['manifestSha256'] != digest(manifest)):
        raise ValueError('Original design approval context does not match this manifest')
    metadata = json.loads(manifest.read_text(encoding='utf-8'))
    if policy['sourceSha256'] != digest(project / metadata['source']):
        raise ValueError('Original design approval source changed')
    original_passed = passed
    if policy['mode'] == 'forbidden':
        passed = metadata.get('sfx') == [] and (
            passed or report.endswith("== 门⑤ 五件套：1 处不过 -> ['sfx 缺']"))
        report += '\n' + ('PASS' if passed else 'FAIL') + ' approved design forbids added SFX; not full five-kit'
    else:
        report += '\nApproved design SFX policy: required'
    report += ('; approvalRef=' + policy['approvalRef'] + '; designSha256=' + policy['designSha256']
               + '; pristine gate passed=' + str(original_passed).lower())
    return passed, report
