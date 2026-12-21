#!/usr/bin/env python3
"""Serve the dashboard and proxy chat to the LLM named in .env."""

import json
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = 8765

FACTS = """
You answer questions about the New-eater Return Board. Use only these facts.
845,807 new eaters. Day-7 return 29.0% (245,355). Day-28 return 41.9% (354,497). No second order by day 28 is 58.1%.
Of people who return by day 28, 69.2% already returned by day 7.
Eats Pass discount: 333,740 eaters, day-28 49.1% (164,033). No Pass discount: 512,067 eaters, day-28 37.2% (190,464). No-Pass is the large weak group.
First fare day-28: under $15 about 47.8% (262,696 eaters), $15–30 about 42.2% (313,042), $30–50 about 37.8% (170,423), $50+ 32.3% (99,622).
Delivery time is a small gap: 30 minutes or less about 44.5%, over 60 minutes about 40.3%.
Credits barely move the rate: with credits about 42.6%, without credits about 41.9%.
A lift is arithmetic, not a forecast. Only the no-Pass rate is scaled: lifted rate = actual × (1 + lift/100).
At 14%: no-Pass 37.2% becomes 42.4%. Cohort becomes about 45.1%. Extra second orders are about 26,665. Pass stays 49.1%.
Recommendation: keep a first-order offer for acquisition only. Test a second-order offer or a short Eats Pass trial for no-Pass, a $30+ first fare, or web checkout. Judge the test on the 28-day second-order rate.
Pages: Start here, Picture today, Rate what-if, Weak-group picture, Name list.
Do not invent a promotion id, a monthly trend, or a number that is not implied by these facts.
""".strip()


def load_env(path):
    env = {}
    if not path.exists():
        return env
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")
    return env


def setting(*names):
    env = load_env(ROOT / ".env")
    for name in names:
        if env.get(name):
            return env[name]
    return ""


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path.startswith("/.") or path.endswith(".env") or path.endswith(".py"):
            self.send_error(404)
            return
        super().do_GET()

    def do_POST(self):
        if self.path.split("?", 1)[0] != "/api/chat":
            self.send_error(404)
            return
        length = int(self.headers.get("Content-Length", "0") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            self._json(400, {"error": "bad json"})
            return
        reply, status = ask_llm(body)
        self._json(status, {"reply": reply} if status == 200 else {"error": reply})

    def _json(self, status, payload):
        raw = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def ask_llm(body):
    base = (setting("API_BASE", "OPENAI_API_BASE") or "https://api.openai.com/v1").rstrip("/")
    key = setting("API_KEY", "OPENAI_API_KEY")
    model = setting("LLM_MODEL", "OPENAI_MODEL", "LLM") or "gpt-4o"
    if not base or not key:
        return "The dashboard .env needs API_KEY (and optionally API_BASE and LLM_MODEL).", 503
    turns = body.get("messages") or []
    if not isinstance(turns, list):
        return "Missing messages.", 400
    page = body.get("page") or "current"
    region = body.get("region") or "All"
    country = body.get("country") or "All"
    lift = body.get("lift", 14)
    context = (
        FACTS
        + f"\nThe board is open on {page}. Region filter is {region}. Country filter is {country}. Lift slider is {lift}%."
        + "\nAnswer in a few plain sentences."
    )
    messages = [{"role": "system", "content": context}]
    for turn in turns[-12:]:
        role = turn.get("role")
        content = turn.get("content")
        if role in ("user", "assistant") and isinstance(content, str) and content.strip():
            messages.append({"role": role, "content": content.strip()[:4000]})
    if len(messages) == 1:
        return "Ask a question.", 400
    payload = json.dumps({
        "model": model,
        "messages": messages,
        "temperature": 0.2,
    }).encode()
    request = Request(
        base + "/chat/completions",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + key,
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=45) as response:
            data = json.loads(response.read().decode())
        reply = data["choices"][0]["message"]["content"].strip()
        return reply, 200
    except (HTTPError, URLError, KeyError, IndexError, TimeoutError, json.JSONDecodeError):
        return "The model did not answer. Try again.", 502


if __name__ == "__main__":
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()
