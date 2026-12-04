# Afara model worker. Needs an NVIDIA GPU for real-time speed (CPU works, slowly).
FROM nvidia/cuda:12.4.1-cudnn-runtime-ubuntu22.04

RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-pip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip3 install --no-cache-dir -r requirements.txt
COPY afara_worker ./afara_worker

ENV PORT=9000 \
    HF_HOME=/models
VOLUME /models
EXPOSE 9000
CMD ["python3", "-m", "afara_worker"]
