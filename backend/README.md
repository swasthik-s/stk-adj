# STK-ADJ FastAPI backend

This directory is the root directory for the separate Vercel backend project.

- Entrypoint: api/index.py
- Dependencies: requirements.txt
- Python: 3.12
- API prefix: /api/*
- Processing engines: core/

Create a Vercel project connected to the same GitHub repository and set its Root Directory to backend. Add MONGODB_URI, MONGODB_DATABASE, APP_PIN, SESSION_SECRET and BLOB_READ_WRITE_TOKEN as environment variables. The deployed backend project URL is then configured as PYTHON_API_URL in the frontend Vercel project.

The frontend proxies /api/backend/* to this service's /api/* routes. This keeps cookies and browser traffic same-origin.
