"""Whole-film source resources prepare without installing or starting the old engine."""
import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.dont_write_bytecode = True
MODULES = Path(__file__).resolve().parents[2] / 'resources/plugins/launch/agent-studio.easel/modules'
sys.path.insert(0, str(MODULES))
import content_skill_tasks
from content_bridge import execute
from content_paths import ContentPaths
from motion_inputs import prepare as prepare_motion


class VideoProductionResources(unittest.TestCase):
    def test_ingest_reads_business_inputs_without_requiring_a_predecessor(self):
        user_input = '原片 inputs/geometry.mp4；已提供字幕 inputs/geometry.srt。'
        with tempfile.TemporaryDirectory() as directory:
            task = execute(Path(directory), {'operation': 'workflows.prepare',
                'id': 'source-video-production', 'input': user_input})['value']
        stages = task['sourcePipeline']['stages']
        self.assertEqual(stages[0]['id'], 'ingest')
        self.assertIn('首阶段没有前序产物', stages[0]['prompt'])
        self.assertNotIn('缺前序结果', stages[0]['prompt'])
        self.assertIn(user_input, stages[0]['prompt'])
        self.assertIn('相对原执行工作区', stages[0]['prompt'])
        self.assertIn('缺前序结果', stages[1]['prompt'])

    def test_original_sdk_and_binary_font_prepare_as_verified_read_only_resources(self):
        with tempfile.TemporaryDirectory() as directory:
            task = execute(Path(directory), {'operation': 'skills.prepare',
                'name': 'video-production', 'input': '先准备整片产线；缺源片就停止。'})['value']
        self.assertEqual(len(task['references']), 96)
        self.assertIn('原字体资源路径：', task['prompt'])
        self.assertIn('MaShanZheng-Regular.ttf', task['prompt'])
        self.assertIn('原SDK资源路径：', task['prompt'])
        self.assertIn('## Studio 整片产线接线与验收边界', task['prompt'])
        self.assertIn('两道真实人工确认', task['prompt'])
        self.assertIn('不运行原bootstrap', task['prompt'])
        self.assertIn('没有源片不创建占位成片', task['prompt'])
        self.assertNotIn('class AbsoluteFill', task['prompt'])

    def test_recipe_prepares_original_flow_for_existing_owner_without_dispatch(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory).resolve()
            listed = execute(workspace, {'operation': 'workflows.list'})['value']
            recipe = next(x for x in listed['items'] if x['id'] == 'source-video-production')
            self.assertEqual(recipe['skills'], ['video-production'])
            before = {str(p.relative_to(workspace)): p.read_bytes()
                      for p in workspace.rglob('*') if p.is_file()}
            task = execute(workspace, {'operation': 'workflows.prepare', 'id': recipe['id'],
                'input': '准备整片包装，未提供源片，不执行渲染。'})['value']
            self.assertEqual([x['skill'] for x in task['steps']], ['video-production'])
            self.assertIn('两道真实人工确认', task['prompt'])
            self.assertIsNone(task['reviewDraft'])
            self.assertEqual([stage['id'] for stage in task['sourcePipeline']['stages']], [
                'ingest', 'transcribe', 'scenes', 'design-table', 'scaffold',
                'build', 'verify', 'preview', 'render', 'deliver'])
            self.assertIn('checkpoint-1', task['prompt'])
            self.assertIn('checkpoint-2', task['prompt'])
            self.assertIn('八类质量门', task['prompt'])
            after = {str(p.relative_to(workspace)): p.read_bytes()
                     for p in workspace.rglob('*') if p.is_file()}
            self.assertEqual(after, before)

    def test_prepared_workflow_separates_source_projects_from_exports(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory).resolve()
            task = execute(workspace, {'operation': 'workflows.prepare',
                'id': 'source-video-production', 'input': '准备已批准设计的工程。'})['value']
            self.assertFalse('全部文件写入新的outputs子目录' in task['prompt'],
                'Workflow guidance must permit the source directory required by the renderer')
            self.assertTrue('源工程必须位于outputs之外' in task['prompt'])
            self.assertTrue('报告、预览和导出文件写入新的outputs子目录' in task['prompt'])
            project = workspace / 'projects' / 'current-film'
            project.mkdir(parents=True)
            (project / 'index.html').write_text('<!doctype html><title>Shape Lab</title>')
            source, output, *_ = prepare_motion(ContentPaths(workspace), {
                'operation': 'motion.render', 'renderer': 'hyperframes',
                'projectPath': 'projects/current-film', 'outputPath': 'outputs/film.mp4'
            }, 'hyperframes', 'index.html')
            self.assertEqual(source, project)
            self.assertEqual(output, workspace / 'outputs/film.mp4')

    def test_frame_guidance_distinguishes_renderer_support(self):
        with tempfile.TemporaryDirectory() as directory:
            task = execute(Path(directory), {'operation': 'skills.prepare',
                'name': 'video-production', 'input': '准备精确帧验证。'})['value']
            self.assertTrue('Remotion精确帧用motion.frames/easel_motion_frames' in task['prompt'])
            self.assertTrue('motion.frames当前不接收HyperFrames工程' in task['prompt'])

    def test_hyperframes_preparation_uses_exact_snapshots_without_extra_output_or_ai(self):
        with tempfile.TemporaryDirectory() as directory:
            task = execute(Path(directory), {'operation': 'skills.prepare',
                'name': 'video-production', 'input': '用HyperFrames准备切点前后精确帧。'})['value']
        prompt = task['prompt']
        self.assertIn('hyperframes snapshot', prompt)
        self.assertIn('frame/实际fps', prompt)
        self.assertIn('--no-end', prompt)
        self.assertIn('--describe=false', prompt)
        self.assertIn('尚不存在的outputs子目录', prompt)
        self.assertIn('Remotion精确帧复用motion.frames/easel_motion_frames', prompt)
        self.assertIn('HyperFrames按共享渲染说明使用snapshot', prompt)
        with tempfile.TemporaryDirectory() as directory:
            workflow = execute(Path(directory), {'operation': 'workflows.prepare',
                'id': 'source-video-production', 'input': '准备HyperFrames整片。'})['value']
        verification = next(stage for stage in workflow['sourcePipeline']['stages']
                            if stage['id'] == 'verify')
        self.assertIn('HyperFrames复用snapshot精确时刻PNG', verification['prompt'])

    def test_corrupt_font_reference_fails_before_delivery(self):
        with tempfile.TemporaryDirectory() as directory:
            workspace = Path(directory).resolve()
            root = workspace / 'skills'
            skill = root / 'video-production'
            skill.mkdir(parents=True)
            font = skill / 'font.ttf'
            font.write_bytes(b'\x00\x01\x00\x00\xff\xfe')
            with patch.object(content_skill_tasks, 'ROOT', root):
                with self.assertRaisesRegex(ValueError, 'hash mismatch'):
                    content_skill_tasks.prepare(ContentPaths(workspace), {'input': 'Prepare only'},
                        {'entry': {'name': 'video-production', 'sha256': 'sha256:' + 'a' * 64},
                         'markdown': 'Original workflow'},
                        [{'filename': 'font.ttf', 'sha256': hashlib.sha256(b'other').hexdigest()}])


if __name__ == '__main__':
    unittest.main()
