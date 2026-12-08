# STK-ADJ Web

A feature-preserving migration from Streamlit to a modern Next.js frontend and a Python FastAPI backend.

## Deployment architecture

This repository is deployed as two Vercel projects. This avoids route collisions between Next.js App Router endpoints and a catch-all FastAPI application, without relying on Vercel Services private beta.

### Project A — frontend
- Vercel Root Directory: repository root (/)
- Framework: Next.js
- App: Next.js App Router, TypeScript, Tailwind CSS
- Required environment variables:
  - PYTHON_API_URL: URL of the deployed backend project, without a trailing slash
  - BLOB_READ_WRITE_TOKEN: Vercel Blob private store token

### Project B — backend
- Vercel Root Directory: backend/
- Framework: FastAPI
- Entrypoint: backend/index.py
- Python: 3.12
- Required environment variables:
  - MONGODB_URI: existing MongoDB Atlas connection string
  - MONGODB_DATABASE: existing database name; defaults to stockadj
  - BLOB_READ_WRITE_TOKEN: same private Blob store token as the frontend

## Deployment order

1. Create a private Vercel Blob store and copy its read/write token.
2. Import this GitHub repository into Vercel as the backend project. Set Root Directory to backend/. Add MONGODB_URI, MONGODB_DATABASE and BLOB_READ_WRITE_TOKEN. Deploy and copy its production URL.
3. Import the same repository again as the frontend project. Keep Root Directory at /. Add PYTHON_API_URL using the backend URL and BLOB_READ_WRITE_TOKEN. Deploy.
4. Open the frontend deployment. The workspace is public and does not require a PIN or session. Test health, upload, processing, archive and downloads.
5. Use a separate MongoDB database and backend project for Preview deployments so test data cannot modify production records.

In Vercel project routing, send `/api/backend/(.*)` to the FastAPI backend and leave all other paths (including `/api/blob/upload`) on the Next.js frontend. The backend strips the `/backend` service prefix so `/api/backend/health` maps to its internal `/api/health` route. Authentication has been removed from the frontend, backend API and direct-upload authorization route.

## Local development

Use Python 3.12 and a Node.js version supported by the Next.js version in package.json.

Backend:
1. Create a Python virtual environment.
2. Install dependencies from backend/requirements.txt.
3. Run the FastAPI app with a local ASGI server or use Vercel CLI from the backend project root.

Frontend:
1. Run npm install at the repository root.
2. Set PYTHON_API_URL to the local backend origin in .env.local.
3. Run npm run dev.

For deployment-equivalent testing, use Vercel CLI with the corresponding linked project and environment variables.

## Public access and private file storage

**Security warning:** This deployment is intentionally unauthenticated. Anyone who can reach the public URL can call the API, process files, access data exposed by API endpoints, and invoke archive, template, settings and stock-adjustment operations. Private Blob storage protects raw object URLs, but it does not make the application or its API private. Do not connect production inventory or confidential supplier data unless this public access is intentional. Add an access-control layer (for example, Vercel Deployment Protection or application-level authentication) before using sensitive operational data.

## Private file uploads

Uploads use Vercel Blob private storage. The public Next.js route issues a short-lived, path-scoped private PUT URL using Vercel Blob Signed URLs. The browser uploads directly to the private store, then sends only the pathname to FastAPI. The signed URL is limited to one PUT, one content type, one pathname, a 15-minute expiry and a 50 MB maximum; temporary source blobs expire after one day. This avoids the standard Vercel Function request-body limit without exposing a store token to the browser. Connect the same private Blob store to both Vercel projects.

## Important runtime limits

FastAPI is deployed as a Vercel Function, not a permanent process. The backend function is configured for up to 300 seconds, within the Hobby maximum and below Pro limits. Longer jobs and continuous work must use a durable queue/worker. The backend's Python bundle must remain below Vercel's 500 MB limit.

## Migration status

This branch is an active port, not yet a production parity release. See MIGRATION_PARITY.md and MIGRATION_STATUS.md. Do not use adjustment exports for live posting until end-to-end parity checks pass. The original Streamlit app on main remains unchanged.
