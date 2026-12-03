import json
import urllib.request

from .config import MODEL_NAME, MODEL_URL, load_api_key


def ask_model(prompt: str) -> str:
    body = {"model": MODEL_NAME, "messages": [{"role": "user", "content": prompt}]}
    req = urllib.request.Request(
        MODEL_URL,
        data=json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {load_api_key()}", "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req) as r:
        return json.loads(r.read())["choices"][0]["message"]["content"]
