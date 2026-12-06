"""Real model backends for the Afara worker. All free and open:

- Translation: MADLAD-400 (google/madlad400-3b-mt, Apache 2.0, 400+ languages)
- Speech-to-text: Whisper through faster-whisper (MIT)
- Language detection: Lingua (Apache 2.0)

Heavy imports happen inside __init__ so the HTTP layer can be tested without them.
"""

from __future__ import annotations

import os
import re
import sys

# Beam width for translation. 2 is about twice as fast as 4 with almost the same output.
BEAMS = int(os.environ.get("AFARA_BEAMS", "2"))

# Sentence ends for Latin scripts and Japanese/Chinese full stops.
_SENTENCE_END = re.compile(r"(?<=[.!?。！？])\s+|(?<=[。！？])")


def split_sentences(text: str, max_chars: int = 400) -> list[str]:
    """Split text into sentence-sized chunks so long inputs are not cut off."""
    parts = [p.strip() for p in _SENTENCE_END.split(text) if p and p.strip()]
    chunks: list[str] = []
    for part in parts or [text.strip()]:
        while len(part) > max_chars:
            cut = part.rfind(" ", 0, max_chars)
            cut = cut if cut > max_chars // 2 else max_chars
            chunks.append(part[:cut].strip())
            part = part[cut:].strip()
        if part:
            chunks.append(part)
    return chunks


_YO_ONLY = re.compile(r"[ṣṢ]")
_YO_DOTTED = re.compile(r"[ẹọẸỌ]|\u0323")
_VI_ONLY = re.compile(r"[ăâđơưĂÂĐƠƯ]")
_ENDS_SENTENCE = re.compile(r"[。！？.!?]$")


def looks_yoruba(text: str) -> bool:
    """Yoruba-only letters are a stronger signal than statistics on a short sentence.
    ṣ is Yoruba; ẹ and ọ are shared with Vietnamese, which has letters of its own."""
    if _VI_ONLY.search(text):
        return False
    return bool(_YO_ONLY.search(text) or _YO_DOTTED.search(text))


def join_parts(parts: list[str], target: str) -> str:
    """Joins translated sentences. Languages written without spaces keep a full stop between sentences."""
    parts = [p.strip() for p in parts if p and p.strip()]
    if target in ("ja", "zh"):
        return "".join(p if _ENDS_SENTENCE.search(p) or i == len(parts) - 1 else p + "。" for i, p in enumerate(parts))
    if target == "th":
        return " ".join(parts)
    return " ".join(parts)


def pcm16_to_float32(pcm: bytes, sample_rate: int):
    """16-bit little-endian PCM to 16 kHz float32 in [-1, 1], as Whisper expects."""
    import numpy as np

    audio = np.frombuffer(pcm, dtype="<i2").astype(np.float32) / 32768.0
    if sample_rate != 16000 and audio.size:
        n = int(round(audio.size * 16000 / sample_rate))
        audio = np.interp(np.linspace(0, audio.size - 1, n), np.arange(audio.size), audio).astype(np.float32)
    return audio


class ModelBackends:
    def __init__(self):
        import torch
        from faster_whisper import WhisperModel
        from lingua import LanguageDetectorBuilder
        from transformers import T5ForConditionalGeneration, T5Tokenizer

        cuda = torch.cuda.is_available()
        self.device = "cuda" if cuda else "cpu"

        mt_name = os.environ.get("AFARA_MT_MODEL", "google/madlad400-3b-mt")
        self.tokenizer = T5Tokenizer.from_pretrained(mt_name)
        self.mt = T5ForConditionalGeneration.from_pretrained(
            mt_name, torch_dtype=torch.float16 if cuda else torch.float32, low_cpu_mem_usage=True
        ).to(self.device)
        self.mt.eval()
        self.torch = torch

        whisper_name = os.environ.get("AFARA_WHISPER_MODEL", "large-v3")
        # AFARA_WHISPER_DEVICE=cpu keeps speech off the GPU, for when a large translation model needs all of it.
        whisper_device = os.environ.get("AFARA_WHISPER_DEVICE") or self.device
        self.whisper = WhisperModel(
            whisper_name, device=whisper_device, compute_type="float16" if whisper_device == "cuda" else "int8"
        )
        # Whisper runs on CTranslate2, which needs its own CUDA libraries. If they do not load on this
        # machine, every phrase would fail; check once now and fall back to the CPU instead.
        if whisper_device == "cuda" and not self._whisper_works():
            print("whisper: GPU run failed at startup; using the CPU for speech instead", file=sys.stderr)
            self.whisper = WhisperModel(whisper_name, device="cpu", compute_type="int8")

        # Only Afara's languages: choosing among 75 makes short sentences far less likely to be misread.
        from lingua import IsoCode639_1

        from .server import LANGUAGES

        codes = []
        for code in LANGUAGES:
            for name in ({"no": ["NB", "NN"]}.get(code) or [code.upper()]):
                if hasattr(IsoCode639_1, name):
                    codes.append(getattr(IsoCode639_1, name))
        try:
            builder = LanguageDetectorBuilder.from_iso_codes_639_1(*codes)
        except Exception:  # noqa: BLE001 - never stop the worker over detection settings
            builder = LanguageDetectorBuilder.from_all_languages()
        self.detector = builder.with_preloaded_language_models().build()

    def translate(self, text: str, source: str | None, target: str) -> str:
        # MADLAD-400 picks the output language from a "<2xx>" prefix; it reads the source itself.
        chunks = split_sentences(text)
        inputs = self.tokenizer([f"<2{target}> {c}" for c in chunks], return_tensors="pt", padding=True).to(self.device)
        with self.torch.inference_mode():
            # Two beams: nearly the quality of four, at about half the time.
            longest = int(inputs["input_ids"].shape[1])
            out = self.mt.generate(**inputs, max_new_tokens=min(512, longest * 3 + 16), num_beams=BEAMS)
        parts = self.tokenizer.batch_decode(out, skip_special_tokens=True)
        return join_parts(parts, target)

    def detect(self, text: str) -> tuple[str, float]:
        if looks_yoruba(text):
            return "yo", 0.95
        values = self.detector.compute_language_confidence_values(text)
        if not values:
            raise ValueError("no language detected")
        top = values[0]
        code = top.language.iso_code_639_1.name.lower()
        # Lingua splits Norwegian into Bokmal (nb) and Nynorsk (nn); Afara uses "no".
        return {"nb": "no", "nn": "no"}.get(code, code), float(top.value)

    def _whisper_works(self) -> bool:
        import numpy as np

        try:
            segments, _ = self.whisper.transcribe(np.zeros(16000, dtype=np.float32), language="en", beam_size=1)
            list(segments)
            return True
        except Exception as e:  # noqa: BLE001
            print(f"whisper: startup check failed: {type(e).__name__}: {e}", file=sys.stderr)
            return False

    def transcribe(self, pcm: bytes, sample_rate: int, language: str | None) -> tuple[str, str | None]:
        audio = pcm16_to_float32(pcm, sample_rate)
        if audio.size < 1600:  # under 0.1 s
            return "", language
        def run(lang):
            segments, info = self.whisper.transcribe(audio, language=lang, beam_size=5, vad_filter=True)
            return " ".join(s.text.strip() for s in segments).strip(), info.language

        try:
            return run(language)
        except Exception as first:  # noqa: BLE001
            if language is None:
                # Nothing that sounds like speech (silence, noise): Whisper cannot pick a language.
                print(f"transcribe: no result ({type(first).__name__}: {str(first)[:300]})", file=sys.stderr)
                return "", None
            # Whisper has no model for some languages (for example Igbo, Zulu, Xhosa): let it detect.
            try:
                return run(None)
            except Exception as second:  # noqa: BLE001
                print(f"transcribe: no result ({type(second).__name__}: {str(second)[:300]})", file=sys.stderr)
                return "", language
