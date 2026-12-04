"""HTTP layer of the Afara model worker.

Endpoints (all JSON unless noted):
  GET  /health                      -> {"ok": true}
  GET  /languages                   -> {"languages": ["en", "fr", ...]}
  POST /translate {text, source, target} -> {"text": "..."}
  POST /detect    {text}            -> {"language": "yo", "confidence": 0.93}
  POST /transcribe?sample_rate=16000[&language=fr]
       body: raw 16-bit little-endian mono PCM -> {"text": "...", "language": "fr"}

The models live behind a `backends` object so this layer can be tested without them.
"""

from __future__ import annotations

import hmac
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

MAX_JSON_BYTES = 256 * 1024
MAX_AUDIO_BYTES = 8 * 1024 * 1024
MAX_TEXT_CHARS = 5000

LANGUAGES = [
    "en", "fr", "ja", "es", "yo", "af", "am", "ar", "bn", "cs", "da", "de", "el", "fa", "fi",
    "ha", "he", "hi", "hu", "id", "ig", "it", "ko", "ms", "nl", "no", "pl", "pt", "ro", "ru",
    "so", "sv", "sw", "ta", "te", "th", "tl", "tr", "uk", "ur", "vi", "xh", "zh", "zu",
]
LANGUAGE_SET = set(LANGUAGES)


class RequestError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code


def make_server(backends, host: str = "0.0.0.0", port: int = 9000, token: str | None = None) -> ThreadingHTTPServer:
    # One request at a time per model: GPUs do not like concurrent generate() calls.
    lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        server_version = "AfaraWorker/0.1"

        def log_message(self, fmt, *args):  # Log method, path and status only. Never text or audio.
            pass

        def _send(self, status: int, body: dict):
            data = json.dumps(body, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _auth(self):
            if not token:
                return
            given = self.headers.get("Authorization", "")
            expected = f"Bearer {token}"
            if not hmac.compare_digest(given.encode(), expected.encode()):
                raise RequestError(401, "unauthorized", "Missing or wrong worker token.")

        def _body(self, limit: int) -> bytes:
            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                raise RequestError(400, "bad_length", "Bad Content-Length.")
            if length < 0 or length > limit:
                raise RequestError(413, "too_large", f"Body must be at most {limit} bytes.")
            return self.rfile.read(length)

        def _json(self) -> dict:
            try:
                body = json.loads(self._body(MAX_JSON_BYTES) or b"null")
            except (json.JSONDecodeError, UnicodeDecodeError):
                raise RequestError(400, "bad_json", "Body is not valid JSON.")
            if not isinstance(body, dict):
                raise RequestError(400, "bad_json", "Body must be a JSON object.")
            return body

        def _handle(self, method: str):
            url = urlparse(self.path)
            try:
                if method == "GET" and url.path == "/health":
                    return self._send(200, {"ok": True})
                self._auth()
                if method == "GET" and url.path == "/languages":
                    return self._send(200, {"languages": LANGUAGES})
                if method == "POST" and url.path == "/translate":
                    body = self._json()
                    text, source, target = body.get("text"), body.get("source"), body.get("target")
                    if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT_CHARS:
                        raise RequestError(400, "bad_text", f"text must be 1 to {MAX_TEXT_CHARS} characters.")
                    if target not in LANGUAGE_SET:
                        raise RequestError(400, "bad_target", "Unsupported target language.")
                    if source is not None and source != "auto" and source not in LANGUAGE_SET:
                        raise RequestError(400, "bad_source", "Unsupported source language.")
                    with lock:
                        out = backends.translate(text, source, target)
                    return self._send(200, {"text": out})
                if method == "POST" and url.path == "/detect":
                    body = self._json()
                    text = body.get("text")
                    if not isinstance(text, str) or not text.strip():
                        raise RequestError(400, "bad_text", "text must be a non-empty string.")
                    language, confidence = backends.detect(text[:MAX_TEXT_CHARS])
                    return self._send(200, {"language": language, "confidence": confidence})
                if method == "POST" and url.path == "/transcribe":
                    q = parse_qs(url.query)
                    try:
                        sample_rate = int(q.get("sample_rate", ["16000"])[0])
                    except ValueError:
                        raise RequestError(400, "bad_sample_rate", "sample_rate must be a number.")
                    if not 8000 <= sample_rate <= 48000:
                        raise RequestError(400, "bad_sample_rate", "sample_rate must be 8000 to 48000.")
                    language = q.get("language", [None])[0]
                    if language is not None and language not in LANGUAGE_SET:
                        raise RequestError(400, "bad_language", "Unsupported language.")
                    pcm = self._body(MAX_AUDIO_BYTES)
                    if len(pcm) % 2:
                        pcm = pcm[:-1]
                    with lock:
                        text, detected = backends.transcribe(pcm, sample_rate, language)
                    return self._send(200, {"text": text, "language": detected})
                raise RequestError(404, "not_found", "No such endpoint.")
            except RequestError as e:
                return self._send(e.status, {"error": {"code": e.code, "message": str(e)}})
            except Exception:  # noqa: BLE001 - never leak model errors or user text
                return self._send(500, {"error": {"code": "internal", "message": "The model failed on this request."}})

        def do_GET(self):
            self._handle("GET")

        def do_POST(self):
            self._handle("POST")

    return ThreadingHTTPServer((host, port), Handler)
