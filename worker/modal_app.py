"""Run the Afara model worker on Modal (serverless GPU, scales to zero when idle).

One-time setup:
    pip install modal
    modal setup                                   # log in
    modal secret create afara-worker AFARA_WORKER_TOKEN=<long random string>

Deploy (from the worker/ folder):
    modal deploy modal_app.py

Modal prints a URL like https://<you>--afara-worker-serve.modal.run
Put it in the Afara server settings as AFARA_WORKER_URL, and the same token as AFARA_WORKER_TOKEN.

Costs: the GPU only runs while requests come in, plus SCALEDOWN_SECONDS after the last
one. The first request after a quiet spell waits for a cold start (loading the models).
"""

import os
import subprocess

import modal

GPU = os.environ.get("AFARA_GPU", "L4")
# Which translation model, and the Modal app name, are chosen at deploy time.
# The 7B model is about 30 GB to download once and needs more memory while loading.
APP_NAME = os.environ.get("AFARA_APP_NAME", "afara-worker")
MT_MODEL = os.environ.get("AFARA_MT_MODEL", "google/madlad400-3b-mt")
SCALEDOWN_SECONDS = 300  # keep the GPU warm for 5 minutes after the last request
PORT = 9000

image = (
    modal.Image.debian_slim(python_version="3.11")
    # Pinned: Whisper (CTranslate2 4.x) needs the CUDA 12 and cuDNN 9 libraries that this torch build
    # ships. ctranslate2 4.6 or later (4.5 will not load on Modal). Letting torch float to a newer CUDA broke speech on the GPU in December 2026.
    .pip_install(
        "torch==2.6.0",
        "transformers==4.57.1",
        "sentencepiece==0.2.0",
        "protobuf==5.29.3",
        "faster-whisper==1.2.0",
        "ctranslate2==4.6.0",
        "lingua-language-detector==2.0.2",
        "numpy==2.1.3",
        "accelerate==1.10.1",
    )
    .env(
        {
            "HF_HOME": "/models",
            "PORT": str(PORT),
            "AFARA_MT_MODEL": MT_MODEL,
            "AFARA_WHISPER_DEVICE": os.environ.get("AFARA_WHISPER_DEVICE", ""),
            # Let CTranslate2 find the CUDA libraries installed with torch.
            "LD_LIBRARY_PATH": "/usr/local/lib/python3.11/site-packages/nvidia/cublas/lib:"
            "/usr/local/lib/python3.11/site-packages/nvidia/cudnn/lib",
        }
    )
    .add_local_python_source("afara_worker")
)

models = modal.Volume.from_name("afara-models", create_if_missing=True)
app = modal.App(APP_NAME)


@app.function(
    image=image,
    gpu=GPU,
    volumes={"/models": models},
    secrets=[modal.Secret.from_name("afara-worker")],
    scaledown_window=SCALEDOWN_SECONDS,
    timeout=600,
    memory=32768,  # MB of RAM while loading the model onto the GPU
    startup_timeout=1800,  # the first start downloads the models into the volume
    max_containers=2,  # a hard cap on GPU spend
)
@modal.concurrent(max_inputs=8)
@modal.web_server(PORT, startup_timeout=1800)
def serve():
    subprocess.Popen(["python", "-m", "afara_worker"])


@app.function(
    image=image,
    volumes={"/models": models},
    cpu=2.0,
    memory=4096,
    timeout=3 * 60 * 60,
)
def download():
    """Downloads the translation model into the volume on a CPU machine (no GPU time).

    Run once before the first deploy of a new model, for example:
        AFARA_APP_NAME=afara-worker-7b AFARA_MT_MODEL=google/madlad400-7b-mt modal run modal_app.py::download
    """
    import time

    from huggingface_hub import snapshot_download

    started = time.time()
    path = snapshot_download(
        MT_MODEL,
        allow_patterns=["*.json", "*.model", "*.safetensors", "*.txt"],
        max_workers=8,
    )
    models.commit()
    size = sum(f.stat().st_size for f in __import__("pathlib").Path(path).rglob("*") if f.is_file())
    print(f"{MT_MODEL}: {size / 1e9:.1f} GB in {(time.time() - started) / 60:.0f} min at {path}")
