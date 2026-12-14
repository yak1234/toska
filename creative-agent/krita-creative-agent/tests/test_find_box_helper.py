# SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
# SPDX-License-Identifier: GPL-3.0-or-later
"""The Find it helper (kritamcp/find_box_helper.py): the typed answer, the output modes, the request on stdin and that
the key never leaves in an answer. Pydantic AI's own stand-in models answer; nothing goes to a network."""
import base64
import io
import json
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'krita-mcp/krita-plugin/kritamcp'))
import find_box_helper as helper                                        # noqa: E402

from pydantic_ai.messages import ModelResponse, TextPart, ToolCallPart    # noqa: E402
from pydantic_ai.models.function import FunctionModel                    # noqa: E402

PNG = b'\x89PNG\r\n\x1a\n' + b'0' * 16


def tool_model(arguments, seen=None):
    def reply(messages, info):
        if seen is not None:
            seen.append((messages, info))
        return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, arguments)])
    return FunctionModel(reply)


class FoundAnswer(unittest.TestCase):
    def test_a_box_with_its_corners_in_order_and_only_the_points_inside_it(self):
        found = helper.found_type()(present=True, bbox_2d=[850, 555, 397, 476], points=[[500, 496], [10, 10], [700, 500]])
        self.assertEqual(helper.answer(found), {'present': True, 'box': [397, 476, 850, 555], 'points': [[500, 496], [700, 500]]})

    def test_not_present_or_a_box_without_a_size_is_no_box(self):
        Found = helper.found_type()
        self.assertEqual(helper.answer(Found(present=False, bbox_2d=[0, 0, 0, 0]))['box'], None)
        self.assertEqual(helper.answer(Found(present=True, bbox_2d=[100, 100, 102, 400]))['present'], False)

    def test_numbers_are_kept_on_the_scale_and_a_box_of_three_numbers_is_refused(self):
        Found = helper.found_type()
        self.assertEqual(Found(present=True, bbox_2d=[-20, 0, 1200, 500]).bbox_2d, [0, 0, 1000, 500])
        with self.assertRaises(ValueError):
            Found(present=True, bbox_2d=[1, 2, 3])


class Locate(unittest.TestCase):
    def test_tool_output_first_the_painting_then_the_parts_own_picture(self):
        seen = []
        reply = helper.locate(tool_model({'present': True, 'bbox_2d': [397, 476, 850, 555], 'points': [[500, 496]]}, seen), 'The arched bridge.', PNG, PNG)
        self.assertEqual(reply, {'present': True, 'box': [397, 476, 850, 555], 'points': [[500, 496]], 'mode': 'tool'})
        content = seen[0][0][0].parts[0].content
        texts = [c for c in content if isinstance(c, str)]
        self.assertEqual(len(content) - len(texts), 2, 'two pictures')
        self.assertIn('PAINTING', texts[0]); self.assertIn('REFERENCE', texts[1]); self.assertIn('"The arched bridge"', texts[2])
        self.assertEqual(seen[0][1].model_settings.get('temperature'), 0)

    def test_an_answer_that_does_not_validate_is_asked_for_again(self):
        calls = []

        def reply(messages, info):
            calls.append(1)
            return ModelResponse(parts=[ToolCallPart(info.output_tools[0].name, {'present': True, 'bbox_2d': [1, 2, 3] if len(calls) == 1 else [100, 100, 300, 300]})])
        self.assertEqual(helper.locate(FunctionModel(reply), 'the sky', PNG)['box'], [100, 100, 300, 300])
        self.assertEqual(len(calls), 2)

    def test_a_model_that_cannot_call_tools_answers_in_prompted_output(self):
        def reply(messages, info):
            if info.output_tools:
                raise RuntimeError('this model has no tools')
            return ModelResponse(parts=[TextPart(json.dumps({'present': True, 'bbox_2d': [0, 0, 1000, 356], 'points': []}))])
        self.assertEqual(helper.locate(FunctionModel(reply), 'the sky', PNG), {'present': True, 'box': [0, 0, 1000, 356], 'points': [], 'mode': 'prompted'})


class Request(unittest.TestCase):
    def run_main(self, request):
        out = io.StringIO()
        code = helper.main(io.StringIO(json.dumps(request)), out)
        return code, json.loads(out.getvalue())

    def test_a_failure_is_an_answer_too_and_never_holds_the_key(self):
        key = 'sk-secret-123456'
        code, reply = self.run_main({'provider': 'compatible', 'model': 'm', 'api_key': key, 'part': 'the sky', 'painting': base64.b64encode(PNG).decode()})
        self.assertEqual(code, 1); self.assertEqual(reply['error'], 'ValueError'); self.assertIn('base_url', reply['message'])
        original = helper.build_model
        helper.build_model = lambda *a, **k: (_ for _ in ()).throw(RuntimeError('401 for key ' + key))
        try:
            code, reply = self.run_main({'provider': 'openrouter', 'model': 'm', 'api_key': key, 'part': 'the sky', 'painting': base64.b64encode(PNG).decode()})
        finally:
            helper.build_model = original
        self.assertNotIn(key, json.dumps(reply)); self.assertIn('[key]', reply['message'])

    def test_a_request_is_answered_with_the_model_named(self):
        original = helper.build_model
        helper.build_model = lambda *a, **k: tool_model({'present': True, 'bbox_2d': [10, 20, 300, 400], 'points': [[50, 60]]})
        try:
            code, reply = self.run_main({'provider': 'openrouter', 'model': 'qwen/vl', 'api_key': 'k', 'part': 'the tower', 'painting': base64.b64encode(PNG).decode(), 'like': None})
        finally:
            helper.build_model = original
        self.assertEqual(code, 0); self.assertEqual(reply['box'], [10, 20, 300, 400]); self.assertEqual(reply['model'], 'openrouter/qwen/vl')

    def test_every_provider_builds_with_the_artists_key_and_an_unknown_one_is_refused(self):
        for provider in ('openrouter', 'openai', 'anthropic', 'google'):
            self.assertIsNotNone(helper.build_model(provider, 'qwen/some-model' if provider == 'openrouter' else 'some-model', 'key'))
        self.assertIsNotNone(helper.build_model('compatible', 'local', '', 'http://localhost:11434/v1'))
        with self.assertRaises(ValueError):
            helper.build_model('elsewhere', 'm', 'k')


if __name__ == '__main__':
    unittest.main()


class Jobs(unittest.TestCase):
    """The bridge's locate_box action (kritamcp/locate_box_jobs.py): a job started, then asked for."""
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location('locate_box_jobs', Path(helper.__file__).with_name('locate_box_jobs.py'))
        self.jobs = importlib.util.module_from_spec(spec); spec.loader.exec_module(self.jobs)

    def wait(self, job):
        import time
        for _ in range(200):
            reply = self.jobs.poll(job)
            if not reply.get('pending'):
                return reply
            time.sleep(0.01)
        self.fail('the job never answered')

    def test_a_job_is_pending_then_answers_once(self):
        import threading
        gate = threading.Event()
        job = self.jobs.start({'part': 'the sky'}, answer=lambda request: (gate.wait(2), {'present': True, 'box': [0, 0, 1000, 400], 'part': request['part']})[1])
        self.assertEqual(self.jobs.poll(job), {'pending': True})
        gate.set()
        self.assertEqual(self.wait(job)['box'], [0, 0, 1000, 400])
        self.assertEqual(self.jobs.poll(job)['error'], 'UnknownJob', 'given once')

    def test_a_failing_job_answers_with_its_error_and_bad_requests_are_refused(self):
        job = self.jobs.start({}, answer=lambda request: (_ for _ in ()).throw(ImportError('No module named pydantic_ai')))
        self.assertEqual(self.wait(job)['error'], 'ImportError')
        self.assertEqual(self.jobs.handle({'action': 'locate_box'})['error'], 'BadRequest')
        self.assertEqual(self.jobs.handle({'poll': 'nope'})['error'], 'UnknownJob')
