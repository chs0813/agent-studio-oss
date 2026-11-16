"""Operating recipes use original prepared skills and never execute while preparing."""
import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import sys
import unittest

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location(
    'skill_task_smoke', Path(__file__).with_name('easel-skill-task-smoke.py'))
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)


class RecipeSmoke(base.SkillTaskSmoke):
    def test_all_recipes_prepare_real_original_resources_without_business_writes(self):
        recipes = self.call({'operation': 'workflows.list'})
        self.assertEqual(recipes['kind'], 'workflow_recipes')
        self.assertEqual(len(recipes['items']), 6)
        for recipe in recipes['items']:
            task = self.call({'operation': 'workflows.prepare', 'id': recipe['id'],
                              'input': '仅使用给定材料，缺少数据明确说明。'})
            self.assertEqual(task['kind'], 'workflow_task')
            self.assertEqual([s['skill'] for s in task['steps']], recipe['skills'])
            self.assertLess(len(task['prompt']), 100000)
            self.assertIn('orca factory call', task['prompt'])
            self.assertIn('python3 -c', task['prompt'])
            self.assertIn('不要使用here-doc', task['prompt'])
            self.assertIn(str(self.workspace.resolve()), task['prompt'])
            self.assertIn('不对外发布', task['prompt'])
            self.assertIn('音乐', task['prompt'])
            self.assertIn('artifactPaths中的所有路径必须相对原执行工作区', task['prompt'])
            review = task['reviewDraft']
            if recipe['id'] == 'source-video-production':
                self.assertIsNone(review)
                stages = task['sourcePipeline']['stages']
                self.assertEqual([stage['id'] for stage in stages], [
                    'ingest', 'transcribe', 'scenes', 'design-table', 'scaffold',
                    'build', 'verify', 'preview', 'render', 'deliver'])
                self.assertEqual([stage['approvalAfter']['id'] for stage in stages
                                  if 'approvalAfter' in stage], ['checkpoint-1', 'checkpoint-2'])
                for stage in stages:
                    self.assertIn('artifactPath及artifactPaths中的所有路径必须相对原执行工作区', stage['prompt'])
                    self.assertIn('首阶段没有前序产物' if stage['id'] == 'ingest' else '按原生输出回执实际路径读取前序',
                                  stage['prompt'])
                    self.assertNotIn('绝对artifactPath', stage['prompt'])
            else:
                self.assertLessEqual(len(review['prompt'].encode('utf-16-le')) // 2, 10000)
                self.assertIn('workflows.prepare', review['prompt'])
                self.assertIn(str(self.workspace.resolve()), review['prompt'])
                self.assertIn(recipe['id'], review['prompt'])
                self.assertIn('不对外发布', review['prompt'])
                self.assertIn('artifactPath', review['prompt'])
                self.assertIn('未核验', review['reviewCriteria'])
                self.assertLess(len(review['prompt']), len(task['prompt']))
            for step in task['steps']:
                original = base.MODULES / 'vendor/skills' / step['skill'] / 'SKILL.md'
                self.assertIn(original.read_text(), task['prompt'])
                self.assertEqual(step['sha256'], 'sha256:' + hashlib.sha256(original.read_bytes()).hexdigest())
                self.assertGreater(len(step['references']), 0)
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_maximum_input_is_embedded_once_and_fits_existing_n8n_import_limit(self):
        input_text = '材料' * 8000
        task = self.call({'operation': 'workflows.prepare', 'id': 'content-preflight',
                          'input': input_text})
        self.assertEqual(task['input'], input_text)
        self.assertEqual(task['prompt'].count(input_text), 1)
        self.assertLess(len(task['prompt']), 100000)
        self.assertIsNone(task['reviewDraft'], 'Review limit must not truncate the business input')

    def test_review_limit_counts_utf16_and_preserves_complete_single_role_task(self):
        input_text = '🎥' * 6000
        task = self.call({'operation': 'workflows.prepare', 'id': 'operating-plan',
                          'input': input_text})
        self.assertIn(input_text, task['prompt'])
        self.assertIsNone(task['reviewDraft'])

    def test_review_source_json_and_hash_pin_the_original_input_and_profile(self):
        self.call({'operation': 'profiles.create', 'name': 'review-example'})
        self.call({'operation': 'profiles.writeFile', 'name': 'review-example',
                   'filename': 'style.md', 'content': '平实，不保证效果。'})
        request = {'operation': 'workflows.prepare', 'id': 'content-preflight',
                   'input': '课程299元。\n文字材料含"引号"和{{原始占位符}}，不能变成命令。', 'profile': 'review-example'}
        first = self.call(request)
        brief = first['reviewDraft']['prompt']
        self.assertNotIn('{{', brief, 'Original review compiler must not treat user material as bindings')
        encoded = next(line.split('=', 1)[1] for line in brief.splitlines()
                       if line.startswith('source_request_base64='))
        source = json.loads(base64.b64decode(encoded).decode('utf-8'))
        self.assertEqual(source, request)
        self.assertIn(hashlib.sha256(first['prompt'].encode()).hexdigest(), brief)
        self.assertEqual(self.call(source)['prompt'], first['prompt'])
        self.call({'operation': 'profiles.writeFile', 'name': 'review-example',
                   'filename': 'style.md', 'content': '现在是新画像；不能悄悄换用。'})
        changed = self.call(source)
        self.assertNotEqual(changed['prompt'], first['prompt'])
        self.assertNotIn(hashlib.sha256(changed['prompt'].encode()).hexdigest(), brief)

    def test_invalid_recipe_input_and_profile_fail_before_preparing(self):
        for extra in [{'id': 'unknown'}, {'input': ' '}, {'input': 'a' * 16001},
                      {'profile': 'missing'}]:
            self.call({'operation': 'workflows.prepare', 'id': 'content-preflight',
                       'input': '材料', **extra}, code=2)
        self.assertFalse((self.workspace / 'outputs').exists())

    def test_selected_profile_context_and_step_order_are_preserved(self):
        self.call({'operation': 'profiles.create', 'name': 'example'})
        self.call({'operation': 'profiles.writeFile', 'name': 'example', 'filename': 'style.md',
                   'content': '不要制造焦虑。'})
        self.call({'operation': 'profiles.select', 'name': 'example'})
        task = self.call({'operation': 'workflows.prepare', 'id': 'content-preflight', 'input': '原稿'})
        self.assertEqual(task['profile'], 'example')
        self.assertIn('不要制造焦虑', task['prompt'])
        positions = [task['prompt'].index(f'## 步骤 {i + 1} · /{step["skill"]}')
                     for i, step in enumerate(task['steps'])]
        self.assertEqual(positions, sorted(positions))


if __name__ == '__main__':
    unittest.main()
