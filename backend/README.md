# STK-ADJ FastAPI service

This directory is the root of the Python service inside the single Vercel project. It is not deployed
as a separate project — `vercel.json` at the repository root declares it as the `backend` service with
entrypoint `index:app`.

- Entrypoint: `index.py` (`app`)
- Dependencies: `requirements.txt`
- Python: 3.12 (`.python-version`)
- Route prefix: `/api/*`
- Processing engines: `core/` (pure Python, no UI framework)

## Local run

```bash
python -m venv .venv
source .venv/bin/activate            # Windows: .venv\Scripts\activate
pip install -r requirements.txt
uvicorn backend.index:app --reload --port 8000
```

Run from the repository root so `backend.index` resolves. Set `PYTHON_API_URL=http://127.0.0.1:8000`
in `.env.local` to let `npm run dev` proxy `/api/*` here.

## Environment

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | MongoDB connection string used by the archive, settings, templates and layouts |
| `MONGODB_DATABASE` | Database name (default `stockadj`) |
| `BLOB_READ_WRITE_TOKEN` | Read access to private Vercel Blob uploads (injected by Vercel) |

## Tests

```bash
pytest -q
```

`tests/test_api_contract.py` exercises HTTP validation without MongoDB, Blob or OCR.
`tests/test_matching_logic.py` covers the matcher rules.
