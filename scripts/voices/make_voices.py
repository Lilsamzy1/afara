"""Makes short spoken clips for videos and demos with open text-to-speech models.

MMS-TTS (Meta, CC-BY-NC 4.0) for most languages; MeloTTS (MIT) for Japanese, which MMS lacks.
Usage: python make_voices.py lines.json out/ [mms|jpn]
"""
import json
import sys
from pathlib import Path

import numpy as np
import scipy.io.wavfile as wavfile

lines = json.load(open(sys.argv[1]))
out = Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
ONLY = sys.argv[3] if len(sys.argv) > 3 else None
SR = 48000


def save(name, audio, sr):
    audio = np.asarray(audio, dtype=np.float32).flatten()
    if sr != SR:
        from scipy.signal import resample_poly
        audio = resample_poly(audio, SR, sr)
    audio = audio / (np.max(np.abs(audio)) + 1e-9) * 0.9
    wavfile.write(out / f"{name}.wav", SR, (audio * 32767).astype(np.int16))
    print(f"{name}: {len(audio) / SR:.2f} s", flush=True)


mms = {}
for line in lines:
    if line["lang"] == "jpn" or ONLY == "jpn":
        continue
    import torch
    from transformers import AutoTokenizer, VitsModel

    code = line["lang"]
    if code not in mms:
        mms[code] = (AutoTokenizer.from_pretrained(f"facebook/mms-tts-{code}"), VitsModel.from_pretrained(f"facebook/mms-tts-{code}"))
    tok, model = mms[code]
    torch.manual_seed(3)
    with torch.no_grad():
        wav = model(**tok(line["text"], return_tensors="pt")).waveform[0].numpy()
    save(line["id"], wav, model.config.sampling_rate)

ja = [l for l in lines if l["lang"] == "jpn"] if ONLY != "mms" else []
if ja:
    from melo.api import TTS

    tts = TTS(language="JP", device="cpu")
    spk = list(tts.hps.data.spk2id.values())[0]
    for line in ja:
        tmp = out / f"{line['id']}.tmp.wav"
        tts.tts_to_file(line["text"], spk, str(tmp), speed=0.95)
        sr, wav = wavfile.read(tmp)
        save(line["id"], wav.astype(np.float32) / 32768, sr)
        tmp.unlink()
