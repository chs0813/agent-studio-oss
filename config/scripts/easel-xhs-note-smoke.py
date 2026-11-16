"""Original metadata gates, actual cards, immutable note bundle and process recovery."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from datetime import datetime

ROOT = Path(__file__).resolve().parents[2]
BRIDGE = ROOT / 'resources/plugins/launch/agent-studio.easel/modules/content_bridge.py'


def inputs(root, *, sparse=False):
    cards = [{'page': i + 1, 'type': kind, 'title': title,
              'content': '先明确任务再挑选工具。保留原始文件。核对真实产物。记录错误原因。确认结果再继续。',
              'synthesis_strategy': 'html_card'}
             for i, (kind, title) in enumerate([('cover', '把事情做清楚'), ('content', '按顺序核对'), ('ending', '留好交付记录')])]
    meta = {'title': '把一件事情做清楚', 'platform': '小红书', 'post_format': 'image',
            'created_at': '2026-10-08T08:00:00+08:00', 'caption': '开始新任务时，先说明问题、读者和希望得到的结果。把已有素材保存好，再按步骤完成内容和图卡。遇到错误时写清原因，先修复再继续。最后检查正文、卡片和文件能否对应，记录实际完成的部分。这样下次接续工作时，就能知道从哪里开始，不必重复猜测。你会从哪一步开始？',
            'hashtags': ['#工作方法', '#内容制作', '#任务管理', '#真实记录', '#图文笔记'],
            'card_count': 3, 'cards': cards}
    (root / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))
    (root / 'draft.md').write_text('## 从清楚的任务开始\n\n' + ('先说明问题，保留原始材料，按步骤完成内容并检查真实结果。' * 85))
    css = '<style>body{margin:0}.card{box-sizing:border-box;width:1080px;height:1440px;background:#fafaf8;color:#0a0a0a;padding:40px 60px;overflow:hidden;font-family:Arial,sans-serif}header,footer{font-size:32px;font-weight:400}h1{font-size:110px;font-weight:300;margin:24px 0 26px;line-height:1.25}section{height:174px;border-top:1px solid #d8d8d4;padding-top:12px;box-sizing:border-box}b{font-size:72px;font-weight:400}p{font-size:46px;line-height:1.2;margin:6px 0;color:#737373}footer{font-size:32px;border-top:1px solid #d8d8d4;padding-top:16px}</style>'
    articles = []
    for card in cards:
        sections = ''.join('<section><b>'+str(i+1)+' / '+a+'</b><p>'+b+'</p></section>' for i, (a,b) in enumerate([('明确任务','再挑选工具'),('保留文件','保留原始文件'),('核对产物','核对真实产物'),('记录原因','记录错误原因'),('确认结果','确认结果再继续')]))
        articles.append('<article class="card"><header>FIELD NOTES / 工作记录</header><h1>'+card['title'][:3]+'<br>'+card['title'][3:]+'</h1>' + ('' if sparse else sections) + '<footer>工作方法 / '+str(card['page'])+'</footer></article>')
    (root / 'cards.html').write_text('<!doctype html><meta charset="utf-8">'+css+''.join(articles))
    return meta


class XhsNoteTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        inputs(self.root)

    def request(self, **extra):
        return {'operation': 'xhs.run', 'mode': 'bundle', 'metaPath': 'meta.json',
                'draftPath': 'draft.md', 'inputPath': 'cards.html', 'topic': '工作方法',
                'style': 'swiss', 'scale': 1, **extra}

    def call(self, request):
        result = subprocess.run([sys.executable, '-B', str(BRIDGE), '--workspace', str(self.root)],
                                input=json.dumps(request), text=True, capture_output=True, timeout=120)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)['value']

    def test_original_text_gate_rejects_short_caption_without_artifacts(self):
        meta = inputs(self.root)
        meta['caption'] = '太短'
        (self.root / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))
        value = self.call(self.request())
        self.assertEqual(value['status'], 'rejected')
        self.assertIn('caption too short', value['textCheck']['diagnostics'])
        self.assertEqual(value['artifacts'], [])
        self.assertFalse((self.root / 'outputs/工作方法').exists())

    def test_check_is_read_only_and_source_body_rules_are_explainable(self):
        value = self.call({'operation': 'xhs.run', 'mode': 'check', 'metaPath': 'meta.json', 'draftPath': 'draft.md'})
        self.assertEqual(value['status'], 'passed')
        self.assertNotIn('recordPath', value)
        self.assertFalse((self.root / 'outputs').exists())
        (self.root / 'draft.md').write_text('# 错误H1\n【插入图片】')
        value = self.call({'operation': 'xhs.run', 'mode': 'check', 'metaPath': 'meta.json', 'draftPath': 'draft.md'})
        self.assertEqual(value['status'], 'rejected')
        self.assertIn('H1', value['textCheck']['diagnostics'])

    def test_actual_bundle_is_source_preserving_complete_and_restored_in_a_new_process(self):
        before = {p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in self.root.iterdir() if p.is_file()}
        value = self.call(self.request())
        self.assertEqual(value['status'], 'passed')
        self.assertEqual(len([a for a in value['artifacts'] if a['mediaType']=='image/png']), 3)
        from PIL import Image
        for artifact in value['artifacts']:
            path = self.root / artifact['path']
            self.assertEqual(artifact['bytes'], path.stat().st_size)
            self.assertEqual(artifact['sha256'], 'sha256:'+hashlib.sha256(path.read_bytes()).hexdigest())
            if artifact['mediaType']=='image/png':
                with Image.open(path) as image:self.assertEqual(image.size, (1080,1440))
        for name, sha in before.items():self.assertEqual(hashlib.sha256((self.root/name).read_bytes()).hexdigest(),sha)
        published = json.loads((self.root / value['outputDirectory'] / 'meta.json').read_text())
        self.assertEqual(len(published['images']),3)
        self.assertTrue(all((self.root/value['outputDirectory']/p).is_file() for p in published['images']))
        listing = self.call({'operation':'production.list'})
        restored = self.call({'operation':'production.get','id':listing['items'][0]['id']})
        self.assertEqual(restored['record']['value'],value)
        # Pin only the test clock so a wall-clock minute boundary cannot change the requested output.
        sys.path.insert(0,str(BRIDGE.parent))
        import content_xhs_note
        from content_paths import ContentPaths
        timestamp = Path(value['outputDirectory']).name.rsplit('_',1)[1]
        with patch.object(content_xhs_note,'datetime') as clock:
            clock.now.return_value = datetime.strptime(timestamp,'%Y%m%d%H%M')
            with self.assertRaisesRegex(ValueError,'already exists'):
                content_xhs_note.execute(ContentPaths(self.root),self.request())

    def test_sparse_cards_reject_the_entire_bundle(self):
        inputs(self.root,sparse=True)
        value=self.call(self.request())
        self.assertEqual(value['status'],'rejected')
        self.assertEqual(value['artifacts'],[])
        self.assertFalse((self.root/'outputs/工作方法').exists())

    def test_real_reference_files_are_preserved_and_included_in_the_bundle(self):
        meta = inputs(self.root)
        reference = self.root / 'summary.md'
        reference.write_text('## 参考记录\n这是一份验收夹具，不代表外部事实来源。')
        reference.chmod(0o444)
        meta['references'] = {'summary_file': 'reference/summary.md', 'source_count': 0}
        (self.root / 'meta.json').write_text(json.dumps(meta, ensure_ascii=False))
        original = reference.read_bytes()
        value = self.call(self.request(referencePaths=['summary.md']))
        self.assertEqual(value['status'], 'passed')
        self.assertEqual((self.root/value['outputDirectory']/'reference/summary.md').read_bytes(), original)
        self.assertEqual(reference.read_bytes(), original)

    def test_declared_reference_cannot_silently_disappear(self):
        meta = inputs(self.root)
        meta['references'] = {'summary_file': 'reference/missing.md', 'source_count': 1}
        (self.root/'meta.json').write_text(json.dumps(meta,ensure_ascii=False))
        result = subprocess.run([sys.executable,'-B',str(BRIDGE),'--workspace',str(self.root)],
                                input=json.dumps(self.request()),capture_output=True,text=True)
        self.assertNotEqual(result.returncode,0)
        self.assertIn('declared reference',result.stderr)
        self.assertFalse((self.root/'outputs/工作方法').exists())

    def test_card_count_mismatch_never_publishes_a_partial_note(self):
        meta = inputs(self.root)
        meta['cards'].insert(1, {**meta['cards'][1], 'page': 2})
        meta['card_count'] = 4
        (self.root/'meta.json').write_text(json.dumps(meta,ensure_ascii=False))
        result = subprocess.run([sys.executable,'-B',str(BRIDGE),'--workspace',str(self.root)],
                                input=json.dumps(self.request()),capture_output=True,text=True,timeout=120)
        self.assertNotEqual(result.returncode,0)
        self.assertIn('card count differs',result.stderr)
        self.assertFalse((self.root/'outputs/工作方法').exists())

    def test_original_skill_preserves_confirmation_and_polishing_in_the_shared_task(self):
        value = self.call({'operation':'skills.prepare','name':'xhs-note-creator','input':'工作方法，通用读者，无素材，3张瑞士风格图卡'})
        self.assertIn('用户确认文案',value['prompt'])
        self.assertIn('easel_xhs_note',value['prompt'])
        self.assertIn('cardImagePaths',value['prompt'])
        self.assertIn('crop_watermark.py',value['prompt'])
        self.assertIn('quality=92',value['prompt'])
        self.assertIn('semanticReview=unverified',value['prompt'])
        self.assertIn('不对外发布',value['prompt'])
        self.assertTrue(any('zh-ai-markers.md' in r['filename'] for r in value['references']))


if __name__ == '__main__':
    unittest.main()
