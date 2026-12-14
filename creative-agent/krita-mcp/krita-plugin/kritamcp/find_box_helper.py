# SPDX-FileCopyrightText: 2026 Yakub Rabiutheen <yakub.rabiutheen@gmail.com>
# SPDX-License-Identifier: GPL-3.0-or-later
"""Where a named part is on a painting, asked of a vision model with a typed answer (openspec repaint-from-asset 8.11).

The bridge runs it as a job on a thread of its own (locate_box_jobs.py), in Krita's Python with the vendored packages
(vendor.py; Pydantic AI is in python-packages.txt): the packaged app has no Python that runs by itself (its launcher
needs the Python.app packaging leaves out). `answer_request(request)` takes and gives the dicts below; run as a program
it reads one request on stdin as JSON and writes one answer on stdout:

  in:  {"provider": "openrouter" | "openai" | "anthropic" | "google" | "compatible", "model": "qwen/qwen3-vl-235b-a22b-instruct",
        "api_key": "...", "base_url": "https://..." (compatible only), "part": "the arched bridge",
        "painting": "<base64 PNG or JPEG>", "like": "<base64, the part's own picture>" | null, "timeout": 45}
  out: {"present": true, "box": [x1, y1, x2, y2], "points": [[x, y], ...], "mode": "tool" | "prompted", "model": "...", "ms": 4200}
       or {"error": "<class>", "message": "<short, no key in it>"}

Coordinates are on a 0-1000 scale of the painting (the first image), as the grounding models give them (Qwen3 VL,
Gemini). The answer is a Pydantic model: the box has four numbers in order with a size, the points lie inside the
picture; an answer that does not validate is asked for again (Pydantic AI's retry).
Measured 2026-11-24 on a test underpainting with Qwen3 VL through OpenRouter, three parts, twice each: Tool
Output answered every time and the same both times at temperature 0; Native Output is not supported by that model;
Prompted Output answered but moved (a box 55 lower on the repeat). So: Tool Output first, Prompted Output when the model
cannot call tools.
The key comes in with the request (the artist's own, from Settings; none ships with Toska) and goes nowhere but the
provider: never to a file, an argument, the environment or an error message.
"""
import base64
import json
import os
import sys
import time

os.environ.setdefault('PYDANTIC_AI_NO_BANNER', '1')

SCALE = 1000
MIN_SIDE = 5                      # of 1000: a box thinner than this is no box
PROVIDERS = ('openrouter', 'openai', 'anthropic', 'google', 'compatible')
MODES = ('tool', 'prompted')


def found_type():
    """The answer's type (made on first use: importing pydantic is the slow part of starting)."""
    from pydantic import BaseModel, Field, field_validator

    class Found(BaseModel):
        """Where the part is in the PAINTING (the first image), on a 0-1000 scale relative to that image."""
        present: bool = Field(description='Whether the part is in the painting at all')
        bbox_2d: list[int] = Field(description='[x1, y1, x2, y2], each 0-1000: around all of the part and as little else as possible. '
                                               '[0, 0, 0, 0] when it is not in the painting')
        points: list[list[int]] = Field(default_factory=list, max_length=6,
                                        description='Three points [x, y], each 0-1000, that lie on the part itself, spread over it')

        @field_validator('bbox_2d')
        @classmethod
        def four(cls, value):
            if len(value) != 4:
                raise ValueError('bbox_2d is four numbers: [x1, y1, x2, y2]')
            return [min(SCALE, max(0, int(v))) for v in value]

        @field_validator('points')
        @classmethod
        def pairs(cls, value):
            return [[min(SCALE, max(0, int(p[0]))), min(SCALE, max(0, int(p[1])))] for p in value if len(p) == 2]

    return Found


def answer(found):
    """The validated answer as the companion reads it: the box with its corners in order, the points inside it first."""
    x1, y1, x2, y2 = found.bbox_2d
    box = [min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)]
    if not found.present or box[2] - box[0] < MIN_SIDE or box[3] - box[1] < MIN_SIDE:
        return {'present': False, 'box': None, 'points': []}
    inside = [p for p in found.points if box[0] <= p[0] <= box[2] and box[1] <= p[1] <= box[3]]
    return {'present': True, 'box': box, 'points': inside}


def build_model(provider, model, api_key, base_url=None):
    """The Pydantic AI model for a provider the artist connected, with their key."""
    if provider not in PROVIDERS:
        raise ValueError('unknown provider: %s' % provider)
    if provider == 'openrouter':
        from pydantic_ai.models.openrouter import OpenRouterModel
        from pydantic_ai.providers.openrouter import OpenRouterProvider
        return OpenRouterModel(model, provider=OpenRouterProvider(api_key=api_key))
    if provider == 'anthropic':
        from pydantic_ai.models.anthropic import AnthropicModel
        from pydantic_ai.providers.anthropic import AnthropicProvider
        return AnthropicModel(model, provider=AnthropicProvider(api_key=api_key))
    if provider == 'google':
        from pydantic_ai.models.google import GoogleModel
        from pydantic_ai.providers.google import GoogleProvider
        return GoogleModel(model, provider=GoogleProvider(api_key=api_key))
    from pydantic_ai.models.openai import OpenAIChatModel
    from pydantic_ai.providers.openai import OpenAIProvider
    if provider == 'compatible' and not base_url:
        raise ValueError('a compatible provider needs its base_url')
    return OpenAIChatModel(model, provider=OpenAIProvider(api_key=api_key or 'none', **({'base_url': base_url} if provider == 'compatible' else {})))


def media_type(data):
    return 'image/png' if data[:8] == b'\x89PNG\r\n\x1a\n' else 'image/jpeg'


def message(part, painting, like):
    """What the model is shown: the painting, the part's own picture when there is one, and what to locate."""
    from pydantic_ai import BinaryContent
    name = part.strip().rstrip('.?!')
    parts = ['PAINTING: a painting in progress, possibly an early underpainting (soft, without detail).',
             BinaryContent(data=painting, media_type=media_type(painting))]
    if like:
        parts += ['REFERENCE: a separate study of "%s" as it will look when painted. Its place and size in the painting are not given by this picture.' % name,
                  BinaryContent(data=like, media_type=media_type(like))]
    parts.append('Locate "%s" in the PAINTING (the first image).' % name)
    return parts


def locate(model, part, painting, like=None, modes=MODES):
    """The part's box and points, by the first output mode the model answers in. `model` is a Pydantic AI model."""
    from pydantic_ai import Agent, PromptedOutput, ToolOutput
    found, last = found_type(), None
    for mode in modes:
        output = ToolOutput(found, name='located') if mode == 'tool' else PromptedOutput(found)
        try:
            result = Agent(model, output_type=output, model_settings={'temperature': 0, 'max_tokens': 400}, retries=2).run_sync(message(part, painting, like))
        except Exception as error:                        # no tools on this model, a refusal, an answer that never validated
            last = error
            continue
        return {**answer(result.output), 'mode': mode}
    raise last


def safe(text, key):
    """An error's words without the key in them."""
    text = str(text)[:300]
    return text.replace(key, '[key]') if key else text


def answer_request(request):
    """A request (the dict above) answered: the answer, or {"error", "message"}; never raises, never holds the key."""
    started, key = time.monotonic(), ''
    try:
        key = str(request.get('api_key') or '')
        part = str(request.get('part') or '').strip()
        if not part:
            raise ValueError('no part named')
        painting = base64.b64decode(request['painting'])
        like = base64.b64decode(request['like']) if request.get('like') else None
        model = build_model(str(request.get('provider')), str(request.get('model')), key, request.get('base_url'))
        reply = locate(model, part, painting, like)
        reply['model'] = '%s/%s' % (request.get('provider'), request.get('model'))
    except Exception as error:
        reply = {'error': type(error).__name__, 'message': safe(error, key)}
    reply['ms'] = int((time.monotonic() - started) * 1000)
    return reply


def main(stdin=sys.stdin, stdout=sys.stdout):
    try:
        reply = answer_request(json.load(stdin))
    except Exception as error:
        reply = {'error': type(error).__name__, 'message': str(error)[:300]}
    json.dump(reply, stdout)
    stdout.flush()
    return 0 if 'error' not in reply else 1


if __name__ == '__main__':
    sys.exit(main())
