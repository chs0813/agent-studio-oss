"""Chart workspace boundaries and actual artifact bytes; provider mocks are explicit."""
import json
from pathlib import Path
import sys
import tempfile
from unittest import TestCase, main
from unittest.mock import patch

PROJECT = Path(__file__).resolve().parents[2]
MODULES = PROJECT / 'resources/plugins/launch/agent-studio.easel/modules'
sys.dont_write_bytecode = True
sys.path.insert(0, str(MODULES))
from content_paths import ContentPaths
import content_charts
from chart_antv import image_url


class ChartModuleSmoke(TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(prefix='easel-chart-component-')
        self.root = Path(self.folder.name)
        self.paths = ContentPaths(self.root)
        self.source = self.root / 'chart.json'
        self.source.write_text(json.dumps({'type': 'line', 'data': [{'time': 'Day 1', 'value': 10}]}))
        self.png = (PROJECT / 'tests/fixtures/easel/image-input.png').read_bytes()
        self.request = {'operation': 'charts.render', 'inputPath': 'chart.json', 'outputPath': 'outputs/chart.png'}
        self.provider = patch.object(content_charts, 'render_chart', return_value=(self.png, 'https://mdn.alipayobjects.com/chart.png'))
        self.render = self.provider.start()
        self.addCleanup(self.provider.stop)
        self.addCleanup(self.folder.cleanup)

    def test_actual_export_preserves_input_and_binds_both_files(self):
        original = self.source.read_bytes()
        result = content_charts.execute(self.paths, self.request)
        self.assertEqual(result['kind'], 'chart_export')
        self.assertEqual(result['chartType'], 'line')
        self.assertEqual([result['width'], result['height']], [48, 24])
        self.assertEqual(self.source.read_bytes(), original)
        self.assertEqual((self.root / 'outputs/chart.png').read_bytes(), self.png)
        self.assertEqual(len(result['files']), 2)
        self.assertEqual(json.loads((self.root / 'outputs/chart.chart.json').read_text())['remoteUrl'], result['remoteUrl'])

    def test_existing_output_and_source_replacement_refused_before_network(self):
        destination = self.root / 'outputs/chart.png'
        destination.parent.mkdir()
        destination.write_bytes(b'original owned file')
        for output in ('outputs/chart.png', 'chart.json', '../chart.png', '.easel-studio/chart.png'):
            with self.subTest(output=output), self.assertRaises(ValueError):
                content_charts.execute(self.paths, {**self.request, 'outputPath': output})
        self.render.assert_not_called()
        self.assertEqual(destination.read_bytes(), b'original owned file')

    def test_source_symlink_escape_and_unknown_owner_fields_refused(self):
        with tempfile.TemporaryDirectory() as outside:
            file = Path(outside) / 'outside.json'
            file.write_text(self.source.read_text())
            (self.root / 'linked.json').symlink_to(file)
            with self.assertRaises(ValueError):
                content_charts.execute(self.paths, {**self.request, 'inputPath': 'linked.json'})
        with self.assertRaises(ValueError):
            content_charts.execute(self.paths, {**self.request, 'endpoint': 'https://other.example'})
        self.render.assert_not_called()

    def test_unavailable_provider_does_not_publish_placeholder(self):
        self.render.side_effect = ValueError('provider unavailable')
        with self.assertRaisesRegex(ValueError, 'provider unavailable'):
            content_charts.execute(self.paths, self.request)
        self.assertFalse((self.root / 'outputs/chart.png').exists())

    def test_provider_controls_type_support_beyond_the_original_table(self):
        self.source.write_text('{"type":"provider-added-type","data":[]}')
        self.assertEqual(content_charts.execute(self.paths, self.request)['chartType'], 'provider-added-type')
        self.render.assert_called_once()

    def test_invalid_type_identifiers_are_rejected_before_network(self):
        for value in ([], None, 'https://other.example', ''):
            self.source.write_text(json.dumps({'type': value, 'data': []}))
            with self.subTest(value=value), self.assertRaises(ValueError):
                content_charts.execute(self.paths, self.request)
        self.render.assert_not_called()

    def test_changed_input_and_non_image_responses_do_not_publish(self):
        def changed(payload):
            self.source.write_text('{}')
            return self.png, 'https://mdn.alipayobjects.com/chart.png'
        self.render.side_effect = changed
        with self.assertRaises(ValueError):
            content_charts.execute(self.paths, self.request)
        self.render.side_effect = None
        self.render.return_value = (b'<html>error</html>', 'https://mdn.alipayobjects.com/chart.png')
        self.source.write_text('{"type":"line","data":[]}')
        with self.assertRaises(ValueError):
            content_charts.execute(self.paths, self.request)
        self.assertFalse((self.root / 'outputs/chart.png').exists())

    def test_provider_image_urls_cannot_select_another_host_or_transport(self):
        for url in ('http://mdn.alipayobjects.com/chart.png', 'https://localhost/chart.png',
                    'https://mdn.alipayobjects.com.evil.example/image', 'https://user:secret@mdn.alipayobjects.com/chart.png',
                    'https://mdn.alipayobjects.com:444/chart.png'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                image_url(url)


if __name__ == '__main__':
    main()
