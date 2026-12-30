#!/usr/bin/env python3
"""
Persistent local neural embedding worker for OpenCatch RuVector RVF (384-dim BGE-small-en-v1.5).
Protocol: one JSON line per request on stdin -> one JSON line per response on stdout.
  Request:  {"id": 1, "texts": ["text1", "text2"]}
  Response: {"id": 1, "ok": true, "dim": 384, "model": "BAAI/bge-small-en-v1.5", "vectors": [[...], [...]]}
"""
import json
import os
import sys

MODEL_NAME = os.environ.get("OPENCATCH_EMBED_MODEL", "BAAI/bge-small-en-v1.5")

try:
    from sentence_transformers import SentenceTransformer
    model = SentenceTransformer(MODEL_NAME)
    DIM = int(model.get_sentence_embedding_dimension())
    sys.stdout.write(json.dumps({"ready": True, "model": MODEL_NAME, "dim": DIM}) + "\n")
    sys.stdout.flush()
except Exception as exc:
    sys.stdout.write(json.dumps({"ready": False, "error": str(exc)}) + "\n")
    sys.stdout.flush()
    sys.exit(1)

for raw_line in sys.stdin:
    line = raw_line.strip()
    if not line:
        continue
    req_id = None
    try:
        req = json.loads(line)
        req_id = req.get("id")
        texts = req.get("texts") or []
        if not isinstance(texts, list) or not texts:
            resp = {"id": req_id, "ok": True, "dim": DIM, "model": MODEL_NAME, "vectors": []}
        else:
            clean = [str(t or "")[:4000] for t in texts]
            vecs = model.encode(clean, normalize_embeddings=True, show_progress_bar=False)
            resp = {
                "id": req_id,
                "ok": True,
                "dim": DIM,
                "model": MODEL_NAME,
                "vectors": [v.tolist() for v in vecs],
            }
    except Exception as exc:
        resp = {"id": req_id, "ok": False, "error": str(exc)}
    sys.stdout.write(json.dumps(resp) + "\n")
    sys.stdout.flush()
