"""Registered host renderer preserves original audits, workspace boundaries and immutable exports."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2]/'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
from content_bridge import execute
from paper_slide_font import original_renderer


class PaperSlidesTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='easel-paper-host-slides-')
        self.root = Path(self.temp.name)
        self.plan = self.root/'plan.json'
        self.plan.write_text(json.dumps(original_renderer()._sample_plan(), ensure_ascii=False))

    def tearDown(self):
        self.temp.cleanup()

    def test_render_original_audit_and_read_only_audit_no_overwrite(self):
        request = {'operation':'paperslides.run','mode':'render','inputPath':'plan.json',
                   'outputDirectory':'outputs/paper/assets/slides'}
        result = execute(self.root, request)['value']
        self.assertEqual(result['kind'], 'paper_slides')
        self.assertEqual(result['status'], 'passed')
        self.assertEqual(result['slideCount'], 3)
        self.assertTrue(result['auditReport']['pass'])
        self.assertEqual(result['backend']['capability'], 'paperslides.run')
        self.assertEqual(len(result['artifacts']), 6)
        html=self.root/'outputs/paper/assets/slides/slides.html'
        self.assertEqual(result['intermediates'][0]['path'],'outputs/paper/assets/slides/slides.html')
        self.assertEqual(result['intermediates'][0]['bytes'],html.stat().st_size)
        before = {str(p.relative_to(self.root)):p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        with self.assertRaisesRegex(ValueError, 'exists|overwrite'):
            execute(self.root, request)
        audit = execute(self.root, {'operation':'paperslides.run','mode':'audit','inputPath':'plan.json',
                                  'slidesDirectory':'outputs/paper/assets/slides'})['value']
        self.assertTrue(audit['auditReport']['pass'])
        after = {str(p.relative_to(self.root)):p.read_bytes() for p in self.root.rglob('*') if p.is_file()}
        self.assertEqual(before, after)
        for target in ['outputs/paper/assets/slides', 'outputs/audit-collision.json']:
            request={'operation':'paperslides.run','mode':'audit','inputPath':'plan.json',
                     'slidesDirectory':'outputs/paper/assets/slides','reportPath':target,
                     'contactSheetPath':target}
            with self.assertRaises(ValueError):
                execute(self.root,request)
        self.assertFalse((self.root/'outputs/audit-collision.json').exists())
        self.assertEqual(before,{str(p.relative_to(self.root)):p.read_bytes()
                                for p in self.root.rglob('*') if p.is_file()})

    def test_reject_outside_figure_and_invalid_plan_before_export(self):
        plan = original_renderer()._sample_plan()
        outside = self.root.parent/'outside-paper-figure.svg'
        plan['slides'][0]['figure']={'path':str(outside),'caption':'outside'}
        self.plan.write_text(json.dumps(plan,ensure_ascii=False))
        with self.assertRaises(ValueError):
            execute(self.root,{'operation':'paperslides.run','mode':'render','inputPath':'plan.json',
                               'outputDirectory':'outputs/rejected'})
        self.assertFalse((self.root/'outputs/rejected').exists())
        self.plan.write_text(json.dumps({'slides':[],'version':1}))
        with self.assertRaises(ValueError):
            execute(self.root,{'operation':'paperslides.run','mode':'validate','inputPath':'plan.json'})

    def test_empty_export_private_metadata_and_malformed_modes_are_rejected(self):
        empty=self.root/'outputs/empty'
        empty.mkdir(parents=True)
        for fields in [
            {'mode':'render','outputDirectory':'outputs/empty'},
            {'mode':'render','outputDirectory':'.'},
            {'mode':'render','outputDirectory':'.easel-studio/forbidden'},
            {'mode':[]},
            {'mode':'validate','outputDirectory':'outputs/forbidden'},
        ]:
            with self.assertRaises(ValueError):
                execute(self.root,{'operation':'paperslides.run','inputPath':'plan.json',**fields})
        self.assertEqual(list(empty.iterdir()),[])
        self.assertFalse((self.root/'.easel-studio/forbidden').exists())


if __name__=='__main__':
    unittest.main()
