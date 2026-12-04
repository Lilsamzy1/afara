"""Run the worker: python -m afara_worker"""

import os

from .backends import ModelBackends
from .server import make_server


def main():
    port = int(os.environ.get("PORT", "9000"))
    token = os.environ.get("AFARA_WORKER_TOKEN") or None
    if not token:
        print("Warning: AFARA_WORKER_TOKEN is not set. Anyone who can reach this port can use the models.")
    print("Loading models (first start downloads them; this can take several minutes)...")
    backends = ModelBackends()
    server = make_server(backends, port=port, token=token)
    print(f"Afara worker listening on port {port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
