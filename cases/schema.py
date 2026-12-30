"""Offline reproduction of openai/openai-python#4585 on openai 3.76.1."""

import asyncio
import json

import httpx2
import openai
import pydantic
from openai import AsyncOpenAI, OpenAI
from openai.lib._parsing._responses import type_to_text_format_param


class Short(pydantic.BaseModel):
    answer: str


class Detailed(Short):
    evidence: str


DATA = {"answer": "yes", "evidence": "receipt"}
WIRE = {"format": type_to_text_format_param(Detailed)}


def response(request: httpx2.Request, stream: bool) -> httpx2.Response:
    body = json.loads(request.content)
    assert request.method == "POST" and request.url.path == "/v1/responses"
    assert body["text"] == WIRE
    assert set(body["text"]["format"]["schema"]["required"]) == set(DATA)
    assert body.get("stream", False) is stream
    item = {
        "id": "msg_fixture",
        "type": "message",
        "role": "assistant",
        "status": "completed",
        "content": [
            {"type": "output_text", "text": json.dumps(DATA), "annotations": []}
        ],
    }
    complete = {
        "id": "resp_fixture",
        "object": "response",
        "model": "offline",
        "created_at": 1,
        "status": "completed",
        "output": [item],
        "parallel_tool_calls": True,
        "tool_choice": "auto",
        "tools": [],
    }
    if not stream:
        return httpx2.Response(200, json=complete)
    events = [
        {
            "type": "response.created",
            "sequence_number": 0,
            "response": {**complete, "status": "in_progress", "output": []},
        },
        {"type": "response.completed", "sequence_number": 1, "response": complete},
    ]
    content = "".join(
        f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events
    )
    return httpx2.Response(
        200, headers={"content-type": "text/event-stream"}, content=content.encode()
    )


async def check(use_async, stream, override):
    calls = []

    def serve(request):
        calls.append(request.method)
        return response(request, stream)

    transport = httpx2.MockTransport(serve)
    cls = httpx2.AsyncClient if use_async else httpx2.Client
    settings = {
        "api_key": "offline-fixture",
        "base_url": "https://sdk.invalid/v1",
        "max_retries": 0,
        "http_client": cls(transport=transport, trust_env=False),
    }
    params = {
        "model": "offline",
        "input": "test",
        "text_format": Short if override else Detailed,
    }
    if override:
        params["extra_body"] = {"text": WIRE}
    if use_async:
        async with AsyncOpenAI(**settings) as client:
            if stream:
                async with client.responses.stream(**params) as events:
                    output = await events.get_final_response()
            else:
                output = await client.responses.parse(**params)
    else:
        with OpenAI(**settings) as client:
            if stream:
                with client.responses.stream(**params) as events:
                    output = events.get_final_response()
            else:
                output = client.responses.parse(**params)
    assert calls == ["POST"]
    assert json.loads(output.output_text) == DATA
    parsed = output.output_parsed.model_dump()
    assert parsed == ({"answer": "yes"} if override else DATA)
    return list(parsed)


async def main():
    assert openai.__version__ == "3.76.1" and pydantic.VERSION.startswith("2.")
    for use_async in (False, True):
        for stream in (False, True):
            for override in (False, True):
                fields = await check(use_async, stream, override)
                print(
                    "async" if use_async else "sync",
                    "stream" if stream else "parse",
                    "override" if override else "direct",
                    ",".join(fields),
                )


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without -O so assertions are enabled.")
    asyncio.run(main())
