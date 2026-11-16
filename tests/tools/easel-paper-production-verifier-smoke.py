"""Check real subtitle parsing, offsets and narration comparison conventions."""
from pathlib import Path
import runpy
import tempfile

original = runpy.run_path(str(Path(__file__).with_name('verify-easel-paper-production.py')))
with tempfile.TemporaryDirectory(prefix='easel-paper-verifier-') as directory:
    file = Path(directory) / 'speech.srt'
    file.write_text('1\n00:00:00,075 --> 00:00:02,310\n共享特征，生成候选框。\n\n'
                    '2\n00:00:03,000 --> 00:00:05,050\nFaster R-CNN。\n', encoding='utf-8')
    events = original['subtitles'](file)
    assert events == [(0.075, 2.310, '共享特征，生成候选框。'), (3.0, 5.05, 'Faster R-CNN。\n')]
    assert original['words']('Ｆａｓｔｅｒ R-CNN，候选框！') == 'fasterrcnn候选框'
    for text in ['empty subtitle', '1\n00:00:02,000 --> 00:00:01,000\n倒序\n']:
        file.write_text(text)
        try:
            original['subtitles'](file)
        except AssertionError:
            pass
        else:
            raise AssertionError('Missing or reversed real subtitle events must fail')
print('paper production verifier: valid timing, Unicode normalization and invalid events passed')
