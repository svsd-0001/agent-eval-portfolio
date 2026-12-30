"""Offline openai-python #4575 experiment. Run in a fresh process for each variant."""

import argparse
import asyncio
import hashlib
import json
import platform
from importlib.machinery import SourceFileLoader
from pathlib import Path
from unittest.mock import patch

import httpx2
import pydantic


def load_sdk(variant):
    """Simulate one generator output at import. Leave installed files untouched."""
    original = SourceFileLoader.get_code
    observed = []
    annotation = {
        "base": "int",
        "preview": "Optional[int]",
        "required": "Optional[int] = Field(...)",
    }[variant]

    def get_code(loader, fullname):
        if fullname != "openai.types.file_object":
            return original(loader, fullname)
        data = Path(loader.path).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        assert (
            digest == "99920a88e0d320f471f09b1c8665f16514c9975ca37eaab8ff2cb8126956eb46"
        ), digest
        observed.append(fullname)
        if variant == "base":
            return original(loader, fullname)
        source = data.decode()
        assert source.count("    bytes: int\n") == 1
        source = source.replace("    bytes: int\n", "    bytes: " + annotation + "\n")
        if variant == "required":
            source = "from pydantic import Field\n" + source
        return compile(source, loader.path, "exec")

    with patch.object(SourceFileLoader, "get_code", get_code):
        import openai
        from openai.types import FileObject
        from openai.types.upload import Upload

        assert Upload.__name__ == "Upload"
        assert observed == ["openai.types.file_object"]
        assert openai.__version__ == "3.76.1"
        return openai, FileObject


OMITTED = object()
CASES = (
    ("null", None, 12, True),
    ("omitted", OMITTED, 12, True),
    ("zero", 0, 12, True),
    ("positive", 12, 12, True),
    ("malformed", "bad", 12, True),
    ("outer_null", 12, None, True),
    ("outer_omitted", 12, OMITTED, True),
    ("default_null", None, 12, False),
    ("default_omitted", OMITTED, 12, False),
)


def payload(value, outer):
    file = {
        "id": "file_demo",
        "object": "file",
        "created_at": 1,
        "filename": "demo.jsonl",
        "purpose": "batch",
        "status": "processed",
    }
    if value is not OMITTED:
        file["bytes"] = value
    upload = {
        "id": "upload_demo",
        "object": "upload",
        "created_at": 1,
        "expires_at": 3601,
        "filename": "demo.jsonl",
        "purpose": "batch",
        "status": "completed",
        "file": file,
    }
    if outer is not OMITTED:
        upload["bytes"] = outer
    return upload


def expected(case, variant, v1):
    if case.startswith("outer_"):
        return "error:bytes"
    if (case == "null" and variant == "base") or case == "malformed":
        return "error:file.bytes"
    if case == "omitted" and not (v1 and variant == "preview"):
        return "error:file.bytes"
    return {
        "zero": "0",
        "positive": "12",
        "omitted": "unset",
        "default_omitted": "unset",
    }.get(case, "null")


async def test(sdk, file_model, variant):
    v1 = pydantic.VERSION.startswith("1.")
    schema = file_model.schema() if v1 else file_model.model_json_schema()
    required = "bytes" in schema["required"]
    assert required == (not (v1 and variant == "preview"))
    results = {}
    for mode in ("sync", "async"):
        for name, value, outer, strict in CASES:
            calls = []
            fixture = payload(value, outer)

            def reply(request, calls=calls, fixture=fixture):
                assert request.method == "POST"
                assert (
                    str(request.url)
                    == "https://uploads.invalid/v1/uploads/upload_demo/complete"
                )
                assert json.loads(request.content) == {"part_ids": ["part_demo"]}
                calls.append(request.method)
                return httpx2.Response(200, json=fixture)

            transport = httpx2.MockTransport(reply)
            cls = httpx2.Client if mode == "sync" else httpx2.AsyncClient
            opts = {
                "api_key": "offline-fixture",
                "base_url": "https://uploads.invalid/v1",
                "max_retries": 0,
                "http_client": cls(transport=transport, trust_env=False),
            }
            if strict:
                opts["_strict_response_validation"] = True
            try:
                if mode == "sync":
                    with sdk.OpenAI(**opts) as client:
                        result = client.uploads.complete(
                            "upload_demo", part_ids=["part_demo"]
                        )
                else:
                    async with sdk.AsyncOpenAI(**opts) as client:
                        result = await client.uploads.complete(
                            "upload_demo", part_ids=["part_demo"]
                        )
            except sdk.APIResponseValidationError as exc:
                errors = exc.__cause__.errors()
                assert len(errors) == 1, errors
                outcome = "error:" + ".".join(errors[0]["loc"])
            else:
                assert isinstance(result.file, file_model)
                assert result.bytes == 12 and result.id == "upload_demo"
                assert ("bytes" in result.file.model_fields_set) == (
                    value is not OMITTED
                )
                assert ("bytes" in result.file.to_dict()) == (value is not OMITTED)
                if value is OMITTED:
                    assert getattr(result.file, "bytes", None) is None
                    outcome = "unset"
                else:
                    assert result.file.bytes == value
                    outcome = json.dumps(result.file.bytes)
            assert calls == ["POST"]
            assert outcome == expected(name, variant, v1), (mode, name, outcome)
            results[f"{mode}/{name}"] = outcome
    print(
        json.dumps(
            {
                "python": platform.python_version(),
                "sdk": sdk.__version__,
                "httpx2": httpx2.__version__,
                "pydantic": pydantic.VERSION,
                "variant": variant,
                "required": required,
                "requests": len(results),
                "results": results,
            },
            sort_keys=True,
        )
    )


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without -O so assertions are enabled.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("variant", choices=("base", "preview", "required"))
    choice = parser.parse_args().variant
    sdk, model = load_sdk(choice)
    asyncio.run(test(sdk, model, choice))
