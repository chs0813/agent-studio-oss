"""Complete original platform task resources and existing count-facade contracts."""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[2]
MODULES = PROJECT / 'resources/plugins/launch/agent-studio.easel/modules'
REFERENCES = [
    'EASEL-META.md', 'references/platform-specs.md',
    'references/content-formats.md', 'references/hashtag-strategy.md',
    'skills/shared/references/hook-title-formulas.md',
    'skills/text-polisher/references/phrases-to-remove.md',
    'skills/text-polisher/references/structures-to-avoid.md',
    'skills/text-polisher/references/zh-ai-markers.md',
]


class SocialContentSmoke(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='easel-social-content-')
        self.workspace = Path(self.temporary.name)/'workspace'
        self.workspace.mkdir()

    def tearDown(self):
        self.temporary.cleanup()

    def call(self, request, code=0, modules=MODULES):
        result = subprocess.run(
            [sys.executable, '-S', str(modules/'content_bridge.py'),
             '--workspace', str(self.workspace)],
            input=json.dumps(request), text=True, capture_output=True, timeout=15)
        self.assertEqual(result.returncode, code, result.stderr)
        return json.loads(result.stdout)['value'] if code == 0 else result.stderr

    def test_complete_platform_references_and_profile_are_in_the_task(self):
        self.assertTrue(self.call({'operation':'skills.get','name':'social-content'})['entry']['taskReady'])
        self.call({'operation':'profiles.create','name':'社媒验收'})
        files = {'identity.md':'品牌：轻行写作实验室', 'audience.md':'成人写作初学者',
                 'platforms.md':'六个国内平台与X/LinkedIn兜底',
                 'preferences.md':'投稿时段20:30，只使用提供的素材，不虚构热点'}
        for filename, content in files.items():
            self.call({'operation':'profiles.writeFile','name':'社媒验收',
                       'filename':filename,'content':content})
        self.call({'operation':'profiles.select','name':'社媒验收'})
        task = self.call({'operation':'skills.prepare','name':'social-content',
                          'input':'从提供素材生成多平台帖子和变体，只保存本地'})
        self.assertEqual(task['profile'],'社媒验收')
        self.assertEqual({x['filename'] for x in task['references']},set(REFERENCES))
        for content in files.values():
            self.assertIn(content,task['prompt'])
        for resource in task['references']:
            name = resource['filename']
            if name.startswith('skills/shared/'):
                path = MODULES/'vendor/shared'/name.removeprefix('skills/shared/')
            elif name.startswith('skills/'):
                path = MODULES/'vendor'/name
            else:
                path = MODULES/'vendor/skills/social-content'/name
            self.assertIn(path.read_text(),task['prompt'])
            self.assertEqual(resource['sha256'],'sha256:'+hashlib.sha256(path.read_bytes()).hexdigest())
        self.assertIn('"operation":"text.count"',task['prompt'])
        for platform in ['小红书','抖音','B站','微博','公众号','知乎','LinkedIn','Twitter']:
            self.assertIn(platform,task['prompt'])

    def test_invalid_input_and_changed_platform_authority_are_rejected(self):
        for text in [' ', '字'*16001]:
            self.call({'operation':'skills.prepare','name':'social-content','input':text},code=2)
        modules = Path(self.temporary.name)/'modules'
        shutil.copytree(MODULES,modules)
        path = modules/'vendor/skills/social-content/references/platform-specs.md'
        path.write_text('silently changed platform limits')
        error = self.call({'operation':'skills.prepare','name':'social-content','input':'帖子'},code=2,modules=modules)
        self.assertIn('resource hash mismatch',error)

    def test_original_counter_supports_post_text_and_preserves_source_fields(self):
        text='每周用40分钟练习写一段。#写作练习#'
        count=self.call({'operation':'text.count','text':text})
        self.assertEqual(count['kind'],'text_count')
        self.assertIn('wordcount.py',self.call_envelope(text)['sourceHashes'])
        self.call({'operation':'text.count','text':text,'path':'post.txt'},code=2)
        failed=self.call({'operation':'text.check','text':text,'target':1,'tolerance':0})
        self.assertFalse(failed['check']['pass'])

    def call_envelope(self,text):
        result=subprocess.run([sys.executable,'-S',str(MODULES/'content_bridge.py'),
                               '--workspace',str(self.workspace)],
                              input=json.dumps({'operation':'text.count','text':text}),
                              text=True,capture_output=True,timeout=15,check=True)
        return json.loads(result.stdout)


if __name__=='__main__':
    unittest.main()
