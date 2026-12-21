# Uber Eats

Two small dashboards in one folder:

| Folder | What it is |
|--------|------------|
| `delivery_dash/` | Delivery ops dashboard (Flask) |
| `eats_second_order/` | New-eater second-order return board |

---

## What you need first

1. A terminal
2. Python 3.9 or newer
3. An OpenAI API key (or any OpenAI-compatible endpoint) if you want the chat features
4. A GitHub account if you want to push this

All commands below are run from this folder unless the step says otherwise.

---

## Project 1 — Delivery dashboard (`delivery_dash`)

### Step 1 — Go into the folder

```bash
cd delivery_dash
```

### Step 2 — Create a virtual environment (first time only)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

Next time, only activate it:

```bash
source .venv/bin/activate
```

### Step 3 — Add your API key (first time only)

```bash
cp .env.example .env
```

Edit `.env`:

```text
OPENAI_API_BASE=https://api.openai.com/v1
OPENAI_API_KEY=your_key_here
OPENAI_MODEL=gpt-4o
```

The dashboard works without a key; only the chat needs it.

### Step 4 — Start the app

```bash
./run.sh
```

or

```bash
python app.py
```

### Step 5 — Open in the browser

```text
http://127.0.0.1:5050
```

To use another port: `PORT=8000 ./run.sh`

### Step 6 — Stop the app

Press `Ctrl + C` in the terminal.

---

## Project 2 — Second-order board (`eats_second_order`)

### Step 1 — Go into the folder

```bash
cd eats_second_order
```

### Step 2 — Add your API key (first time only)

```bash
cp .env.example .env
```

Edit `.env`:

```text
API_BASE=https://api.openai.com/v1
API_KEY=your_key_here
LLM_MODEL=gpt-4o
```

### Step 3 — Start the server

No extra packages are needed (standard library only).

```bash
python3 server.py
```

### Step 4 — Open in the browser

```text
http://127.0.0.1:8765
```

### Step 5 — Stop the server

Press `Ctrl + C` in the terminal.

### Optional — static page only

Open `eats-second-order.html` directly in a browser. The chat needs `server.py` and `.env`.

---

## Push this folder to GitHub

### Step 1 — Create an empty repo on GitHub

1. Go to github.com and click **New repository**
2. Name it, for example `uber-eats`
3. Leave it empty (no README, no .gitignore)
4. Click **Create repository**

### Step 2 — Commit the code (first time only)

From this folder:

```bash
git init -b main
git add -A
git status          # check that no .env file is listed
git commit -m "Initial commit"
```

### Step 3 — Connect and push

```bash
git remote add origin https://github.com/YOUR_USERNAME/uber-eats.git
git push -u origin main
```

Replace `YOUR_USERNAME` with your GitHub username. When asked for a password, use a GitHub personal access token.

### Alternative — with GitHub CLI

```bash
gh auth login
gh repo create uber-eats --private --source=. --remote=origin --push
```

Use `--public` instead of `--private` for a public repo.

### Later updates

```bash
git add -A
git commit -m "Describe your change"
git push
```

---

## Folder map

```text
.
├── README.md
├── .gitignore
├── delivery_dash/
│   ├── app.py              Flask app and API
│   ├── simulator.py
│   ├── run.sh              start script
│   ├── requirements.txt
│   ├── .env.example        copy to .env
│   ├── static/             CSS, JS, map data
│   ├── templates/          HTML page
│   └── *.csv               dashboard data
└── eats_second_order/
    ├── server.py           web server and chat proxy
    ├── index.html          the board
    ├── eats-second-order.html
    ├── .env.example        copy to .env
    └── *.csv               dashboard data
```

---

## Notes

- Never commit `.env` files. They are already in `.gitignore`.
- Ports: `delivery_dash` uses **5050**, `eats_second_order` uses **8765**. Both can run at once.
# Eats_Dashboard
