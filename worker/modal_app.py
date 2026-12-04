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
SCALEDOWN_SECONDS = 300  # keep the GPU warm for 5 minutes after the last request
PORT = 9000

image = (
    modal.Image.debian_slim(python_version="3.11")
    .pip_install(
        "torch>=2.2",
        "transformers>=4.40",
        "sentencepiece>=0.2",
        "protobuf>=4.25",
        "faster-whisper>=1.0",
        "lingua-language-detector>=2.0",
        "numpy>=1.26",
    )
    .env({"HF_HOME": "/models", "PORT": str(PORT)})
    .add_local_python_source("afara_worker")
)

models = modal.Volume.from_name("afara-models", create_if_missing=True)
app = modal.App("afara-worker")


@app.function(
    image=image,
    gpu=GPU,
    volumes={"/models": models},
    secrets=[modal.Secret.from_name("afara-worker")],
    scaledown_window=SCALEDOWN_SECONDS,
    timeout=600,
    startup_timeout=900,  # first start downloads about 16 GB of models into the volume
    max_containers=2,  # a hard cap on GPU spend
)
@modal.concurrent(max_inputs=8)
@modal.web_server(PORT, startup_timeout=900)
def serve():
    subprocess.Popen(["python", "-m", "afara_worker"])
