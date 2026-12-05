import json
import threading
import unittest
import urllib.error
import urllib.request

from afara_worker.backends import join_parts, looks_yoruba, split_sentences
from afara_worker.server import make_server


class FakeBackends:
    def __init__(self):
        self.calls = []

    def translate(self, text, source, target):
        self.calls.append(("translate", text, source, target))
        return f"<{target}>{text}"

    def detect(self, text):
        return "yo", 0.91

    def transcribe(self, pcm, sample_rate, language):
        self.calls.append(("transcribe", len(pcm), sample_rate, language))
        return "Ẹ kú àárọ̀", language or "yo"


class WorkerServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.backends = FakeBackends()
        cls.server = make_server(cls.backends, host="127.0.0.1", port=0, token="tok")
        cls.base = f"http://127.0.0.1:{cls.server.server_address[1]}"
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def call(self, method, path, body=None, token="tok", content_type="application/json"):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if token:
            req.add_header("Authorization", f"Bearer {token}")
        if data is not None:
            req.add_header("Content-Type", content_type)
        try:
            with urllib.request.urlopen(req) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_health_needs_no_token(self):
        self.assertEqual(self.call("GET", "/health", token=None), (200, {"ok": True}))

    def test_token_is_required(self):
        status, body = self.call("GET", "/languages", token="wrong")
        self.assertEqual(status, 401)
        self.assertEqual(body["error"]["code"], "unauthorized")

    def test_languages_include_launch_set(self):
        status, body = self.call("GET", "/languages")
        self.assertEqual(status, 200)
        for code in ["en", "fr", "ja", "es", "yo"]:
            self.assertIn(code, body["languages"])

    def test_translate(self):
        status, body = self.call("POST", "/translate", {"text": "Hello", "source": "en", "target": "yo"})
        self.assertEqual((status, body), (200, {"text": "<yo>Hello"}))

    def test_translate_validation(self):
        self.assertEqual(self.call("POST", "/translate", {"text": "", "target": "yo"})[0], 400)
        self.assertEqual(self.call("POST", "/translate", {"text": "Hi", "target": "xx"})[0], 400)
        self.assertEqual(self.call("POST", "/translate", {"text": "Hi", "source": "xx", "target": "fr"})[0], 400)
        self.assertEqual(self.call("POST", "/translate", b"{bad")[0], 400)
        self.assertEqual(self.call("POST", "/translate", [1, 2])[0], 400)

    def test_detect(self):
        self.assertEqual(self.call("POST", "/detect", {"text": "Ẹ kú"}), (200, {"language": "yo", "confidence": 0.91}))

    def test_transcribe_passes_audio_and_options(self):
        status, body = self.call("POST", "/transcribe?sample_rate=16000&language=fr", b"\x00\x01" * 800, content_type="application/octet-stream")
        self.assertEqual(status, 200)
        self.assertEqual(body["language"], "fr")
        self.assertEqual(self.backends.calls[-1], ("transcribe", 1600, 16000, "fr"))
        self.assertEqual(self.call("POST", "/transcribe?sample_rate=100", b"\x00\x00")[0], 400)
        self.assertEqual(self.call("POST", "/transcribe?language=xx", b"\x00\x00")[0], 400)

    def test_unknown_path(self):
        self.assertEqual(self.call("GET", "/nope")[0], 404)


class SplitTest(unittest.TestCase):
    def test_splits_sentences_and_long_text(self):
        self.assertEqual(split_sentences("Hello there. How are you? Fine!"), ["Hello there.", "How are you?", "Fine!"])
        self.assertEqual(split_sentences("こんにちは。元気ですか？"), ["こんにちは。", "元気ですか？"])
        long = "word " * 200
        chunks = split_sentences(long, max_chars=100)
        self.assertTrue(all(len(c) <= 100 for c in chunks))
        self.assertEqual(" ".join(chunks).split(), long.split())


class HelpersTest(unittest.TestCase):
    def test_looks_yoruba(self):
        self.assertTrue(looks_yoruba("Báwo ni o ṣe wà? Ṣé dáadáa ni?"))
        self.assertTrue(looks_yoruba("Ẹ káàárọ̀"))
        self.assertTrue(looks_yoruba("Mo fe\u0323"))  # combining dot below
        self.assertFalse(looks_yoruba("Tôi muốn học tiếng Việt, cảm ơn bạn rất nhiều. Đẹp quá"))
        self.assertFalse(looks_yoruba("Good morning, see you at 6."))
        self.assertFalse(looks_yoruba("Où est le marché ?"))

    def test_join_parts_keeps_japanese_full_stops(self):
        self.assertEqual(join_parts(["今日来てくれてありがとう", "また来週ね"], "ja"), "今日来てくれてありがとう。また来週ね")
        self.assertEqual(join_parts(["こんにちは。", "元気？"], "ja"), "こんにちは。元気？")
        self.assertEqual(join_parts(["Hello.", "See you."], "en"), "Hello. See you.")


if __name__ == "__main__":
    unittest.main()
