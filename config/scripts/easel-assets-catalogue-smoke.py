"""Real shared CLI asset indexing, filtering and mutation boundary checks."""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'


class CatalogueTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix='studio-assets-catalogue-')
        self.workspace = Path(self.directory.name)
        (self.workspace / 'outputs').mkdir()

    def tearDown(self):
        self.directory.cleanup()

    def call(self, operation, **fields):
        completed = subprocess.run(
            [sys.executable, '-S', str(MODULES / 'content_bridge.py'),
             '--workspace', str(self.workspace)],
            input=json.dumps({'operation': operation, **fields}), text=True, capture_output=True)
        if completed.returncode:
            raise ValueError(completed.stderr)
        return json.loads(completed.stdout)['value']

    def test_original_search_tags_date_and_statistics_survive_fresh_process(self):
        (self.workspace / 'outputs/xhs-script-20261011.md').write_text('摄影课，借三脚架', encoding='utf-8')
        (self.workspace / 'outputs/weibo-poster-20261010.png').write_bytes(b'asset-index-fixture')
        scan = self.call('assets.scan')
        self.assertEqual(scan['total'], 2)
        script = next(e for e in scan['items'] if e['assetType'] == 'script')
        self.call('assets.tag', id=script['id'], add=['摄影', '草稿'])
        self.call('assets.tag', id=script['id'], add=['小红书'], remove=['草稿'])
        found = self.call('assets.search', query='三脚架', platform='xiaohongshu',
                          assetType='script', date='2026-10', tags=['摄影', '小红书'])
        self.assertEqual(found['total'], 1)
        self.assertEqual(found['items'][0]['tags'], ['小红书', '摄影'])
        self.assertEqual(self.call('assets.search', tags=['摄影', '未有'])['total'], 0)
        report = self.call('assets.report')
        self.assertEqual(report['total'], 2)
        self.assertEqual(report['types'], {'poster': 1, 'script': 1})
        self.assertEqual(report['platforms']['xiaohongshu']['latest'], '2026-10-11')
        self.assertEqual(self.call('assets.scan')['total'], 2)
        self.assertFalse((self.workspace / 'outputs/INDEX.json').exists())
        self.assertFalse((self.workspace / 'outputs/tags.json').exists())

    def test_import_selection_and_immutable_bytes_keep_the_original_owner(self):
        source = self.workspace / 'xhs-note-20261011.md'
        source.write_text('原素材', encoding='utf-8')
        imported = self.call('assets.import', paths=[source.name])['items'][0]
        self.call('assets.select', ids=[imported['id']])
        scanned = self.call('assets.scan')
        self.assertEqual(scanned['total'], 1)
        self.assertEqual(scanned['items'][0]['id'], imported['id'])
        self.assertEqual(scanned['selected'], [imported['id']])
        self.assertEqual(scanned['items'][0]['platform'], 'xiaohongshu')
        self.call('assets.tag', id=imported['id'], add=['导入'])
        self.assertEqual(self.call('assets.get', id=imported['id'])['entry']['tags'], ['导入'])
        index = self.workspace / '.easel-studio/assets.json'
        before = index.read_bytes()
        (self.workspace / imported['path']).write_text('被修改', encoding='utf-8')
        with self.assertRaises(ValueError):
            self.call('assets.scan')
        self.assertEqual(index.read_bytes(), before)

    def test_symlink_escape_and_invalid_tag_preserve_metadata(self):
        (self.workspace / 'outputs/weibo-20261011.md').write_text('仅本工作区')
        asset = self.call('assets.scan')['items'][0]
        index = self.workspace / '.easel-studio/assets.json'
        before = index.read_bytes()
        with self.assertRaises(ValueError):
            self.call('assets.tag', id=asset['id'], add=[''])
        with tempfile.TemporaryDirectory() as external:
            target = Path(external) / 'private.md'
            target.write_text('外部内容')
            (self.workspace / 'outputs/escape.md').symlink_to(target)
            with self.assertRaises(ValueError):
                self.call('assets.scan')
            self.assertEqual(target.read_text(), '外部内容')
        self.assertEqual(index.read_bytes(), before)

    def test_old_tags_are_read_once_into_the_shared_owner_without_rewriting_source(self):
        (self.workspace / 'outputs/weibo-20261011.md').write_text('历史素材')
        tags = self.workspace / 'outputs/tags.json'
        tags.write_text(json.dumps({'weibo-20261011.md': ['历史', '待选']}))
        before = tags.read_bytes()
        asset = self.call('assets.scan')['items'][0]
        self.assertEqual(asset['tags'], ['历史', '待选'])
        self.call('assets.tag', id=asset['id'], remove=['待选'])
        self.assertEqual(self.call('assets.scan')['items'][0]['tags'], ['历史'])
        self.assertEqual(tags.read_bytes(), before)

    def test_queries_do_not_rehash_videos_or_mutate_the_saved_index(self):
        original = self.workspace / 'outputs/dy-video-20261011.mp4'
        original.write_bytes(b'index-test-only-not-playable-video')
        (self.workspace / 'outputs/alias.mp4').symlink_to(original)
        scanned = self.call('assets.scan')
        self.assertEqual(scanned['total'], 1)
        index = self.workspace / '.easel-studio/assets.json'
        before = index.read_bytes()
        original.write_bytes(b'changed index fixture bytes')
        searched = self.call('assets.search', platform='douyin')
        self.assertEqual(searched['total'], 1)
        self.assertEqual(searched['items'][0]['sha256'], scanned['items'][0]['sha256'])
        self.assertEqual(self.call('assets.report')['total'], 1)
        self.assertEqual(index.read_bytes(), before)
        self.assertNotEqual(self.call('assets.scan')['items'][0]['sha256'], scanned['items'][0]['sha256'])

    def test_structured_argv_entry_does_not_need_a_shell_temporary_script(self):
        (self.workspace / 'outputs/xhs-20261011.md').write_text('摄影素材')
        result = subprocess.run(
            [sys.executable, '-S', str(MODULES / 'content_bridge.py'),
             '--workspace', str(self.workspace), '--request', '{"operation":"assets.scan"}'],
            text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['value']['total'], 1)

    def test_inclusive_original_date_ranges_intersect_filters_without_mutating_index(self):
        for day in ['10', '11', '12']:
            (self.workspace / f'outputs/xhs-note-202610{day}.md').write_text('摄影三脚架素材')
        entries = self.call('assets.scan')['items']
        chosen = next(e for e in entries if e['date'] == '2026-10-11')
        self.call('assets.tag', id=chosen['id'], add=['摄影', '可复用'])
        index = self.workspace / '.easel-studio/assets.json'
        before = index.read_bytes()
        exact = self.call('assets.search', since='2026-10-11', until='2026-10-11')
        self.assertEqual([e['id'] for e in exact['items']], [chosen['id']])
        self.assertEqual(self.call('assets.search', since='2026-10-11')['total'], 2)
        self.assertEqual(self.call('assets.search', until='2026-10-11')['total'], 2)
        matched = self.call('assets.search', date='2026-10', since='2026-10-11',
                            until='2026-10-12', platform='xiaohongshu', query='三脚架',
                            tags=['摄影', '可复用'])
        self.assertEqual([e['id'] for e in matched['items']], [chosen['id']])
        report = self.call('assets.report', since='2026-10-11', until='2026-10-12')
        self.assertEqual(report['total'], 2)
        self.assertEqual(set(report['dates']), {'2026-10-11', '2026-10-12'})
        self.assertEqual(self.call('assets.search', since='2026-10-12', until='2026-10-10')['total'], 0)
        for fields in [{'since': '2026-02-30'}, {'until': '2026-13-01'}, {'since': 7}]:
            with self.assertRaises(ValueError):
                self.call('assets.search', **fields)
        self.assertEqual(index.read_bytes(), before)


if __name__ == '__main__':
    unittest.main()
