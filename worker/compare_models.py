"""Sends the same sentences to two Afara workers and prints the translations side by side.

    python compare_models.py <url A> <url B>     (AFARA_WORKER_TOKEN must be set)
"""

import json
import os
import sys
import time
import urllib.request

SENTENCES = [
    ("en", "yo", "Good morning."),
    ("en", "yo", "How are you?"),
    ("en", "yo", "Thank you very much for your help."),
    ("en", "yo", "Where is the market?"),
    ("en", "yo", "I will see you tomorrow at 6."),
    ("en", "yo", "I want to help build a better world."),
    ("yo", "en", "Ẹ káàárọ̀."),
    ("yo", "en", "Báwo ni o ṣe wà?"),
    ("yo", "en", "Ẹ ṣé púpọ̀ fún ìrànlọ́wọ́ yín."),
    ("yo", "en", "Mo fẹ́ ràn yín lọ́wọ́."),
    ("en", "ja", "Thank you for coming today. See you next week."),
    ("en", "fr", "Please send me the documents before Friday."),
]


def call(base, path, body, timeout):
    req = urllib.request.Request(
        base.rstrip("/") + path,
        data=json.dumps(body).encode(),
        headers={"content-type": "application/json", "authorization": f"Bearer {os.environ['AFARA_WORKER_TOKEN']}"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def warm(base):
    """Waits for a worker to finish starting (the first start downloads its models)."""
    start = time.time()
    while time.time() - start < 2400:
        try:
            call(base, "/translate", {"text": "Hello.", "source": "en", "target": "fr"}, timeout=900)
            return time.time() - start
        except Exception as e:  # noqa: BLE001
            print(f"  waiting for {base}: {e}", flush=True)
            time.sleep(20)
    raise SystemExit(f"{base} did not start in 40 minutes")


def main():
    a, b = sys.argv[1], sys.argv[2]
    for url in (a, b):
        print(f"Warming {url} ...", flush=True)
        print(f"  ready after {warm(url):.0f} s", flush=True)
    rows = ["| From → To | Sentence | 3B (live now) | 7B | 3B time | 7B time |", "| --- | --- | --- | --- | --- | --- |"]
    for src, tgt, text in SENTENCES:
        cells = []
        times = []
        for url in (a, b):
            t = time.time()
            try:
                cells.append(call(url, "/translate", {"text": text, "source": src, "target": tgt}, timeout=300)["text"])
            except Exception as e:  # noqa: BLE001
                cells.append(f"error: {e}")
            times.append(f"{time.time() - t:.1f} s")
        rows.append(f"| {src} → {tgt} | {text} | {cells[0]} | {cells[1]} | {times[0]} | {times[1]} |")
    table = "\n".join(rows)
    print(table)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as f:
            f.write("## Translation models side by side\n\n" + table + "\n")


if __name__ == "__main__":
    main()
