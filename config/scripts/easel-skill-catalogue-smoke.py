"""Original catalogue parity and skill shorthand through the public content bridge."""
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
import content_skills


class SkillCatalogue(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix='studio-skill-catalogue-')
        self.addCleanup(directory.cleanup)
        self.workspace = Path(directory.name)

    def call(self, operation, **params):
        return execute(self.workspace, dict(operation=operation, **params))['value']

    def test_all_documents_and_three_catalogue_pages(self):
        expected = content_skills.catalogue()
        self.assertEqual(len(expected), 114)
        items, offset = [], 0
        while offset is not None:
            result = self.call('skills.list', offset=offset)
            self.assertEqual(result['total'], 114)
            items.extend(result['items'])
            offset = result['nextOffset']
        self.assertEqual([item['name'] for item in items], [entry['name'] for entry in expected])
        for entry in expected:
            with self.subTest(skill=entry['name']):
                data = (content_skills.ROOT / entry['name'] / 'SKILL.md').read_bytes()
                result = self.call('skills.get', name=entry['name'])
                self.assertEqual(result['markdown'], data.decode('utf-8'))
                self.assertEqual(result['entry']['sha256'], 'sha256:' + hashlib.sha256(data).hexdigest())
                if entry['name'].startswith('skill-'):
                    self.assertEqual(self.call('skills.get', name=entry['name'][6:]), result)

    def test_shorthand_prepares_same_task_and_resources(self):
        full = self.call('skills.prepare', name='skill-news-intelligence', input='目录协议检查')
        short = self.call('skills.prepare', name='news-intelligence', input='目录协议检查')
        self.assertEqual(short, full)
        self.assertEqual(len(short['references']), 3)

    def test_search_layer_and_invalid_page_inputs(self):
        result = self.call('skills.list', query='NEWS-INTELLIGENCE')
        self.assertIn('skill-news-intelligence', [item['name'] for item in result['items']])
        result = self.call('skills.list', layer='produce')
        self.assertGreater(result['total'], 0)
        self.assertTrue(all(item['layer'] == 'produce' for item in result['items']))
        self.assertEqual(self.call('skills.list', query='no-skill-with-this-name')['total'], 0)
        for params in [{'layer': 'missing'}, {'offset': -1}, {'offset': '0'}]:
            with self.subTest(params=params), self.assertRaises(ValueError):
                self.call('skills.list', **params)

    def test_exact_name_takes_priority_over_prefix(self):
        entries = [{'name': 'example'}, {'name': 'skill-example'}]
        with patch.object(content_skills, 'catalogue', return_value=entries), \
                patch.object(content_skills, 'read', side_effect=lambda entry: {'entry': entry}):
            self.assertEqual(self.call('skills.get', name='example')['entry']['name'], 'example')

    def test_unknown_unsafe_and_tampered_documents_are_rejected(self):
        for name in ['nonexistent-skill', '../skill-news-intelligence', 'skill-../news-intelligence']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.call('skills.get', name=name)
        entry = dict(content_skills.catalogue()[0], sha256='0' * 64)
        with patch.object(content_skills, 'catalogue', return_value=[entry]), \
                self.assertRaisesRegex(ValueError, 'hash mismatch'):
            self.call('skills.get', name=entry['name'])
        self.assertFalse((self.workspace / 'outputs').exists())


if __name__ == '__main__':
    unittest.main()
