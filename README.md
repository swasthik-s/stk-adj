# STK-ADJ Web
Next.js App Router frontend and FastAPI/Python backend prepared for Vercel.

## Layout
- app and components: Next.js 16 frontend.
- api/index.py: Vercel Python Function entrypoint exporting one FastAPI app.
- backend/core: copied calculation, document-format and MongoDB persistence engines from the Streamlit source.

## Local development
Use Python 3.12 and a Node.js release supported by the selected Next.js version.
1. Create and activate a Python virtual environment.
2. Install Python dependencies with pip install -r requirements.txt.
3. Install frontend dependencies with npm install.
4. Run npm run dev for the Next.js frontend.
5. For Vercel-equivalent routing, install Vercel CLI and run vercel dev.

## Vercel environment variables
- MONGODB_URI: existing MongoDB Atlas URI.
- MONGODB_DATABASE: defaults to stockadj.
- APP_PIN: secure fallback PIN. Existing MongoDB settings PIN takes precedence.
- SESSION_SECRET: stable random secret used to sign the authentication cookie. Configure this before deployment.
Never commit secrets or expose MongoDB credentials to browser code.

## Limits and deployment
The initial API accepts uploads up to 4 MB, matching the standard Vercel Function request-body limit. Larger uploads must be sent directly to object storage. PDF and image conversion currently run synchronously; long/large jobs need a durable queue or worker. Do not run a permanent process inside a Vercel Function.

## Migration status
This is an active feature-preserving port, not yet a production parity release. See MIGRATION_PARITY.md and MIGRATION_STATUS.md. Do not use adjustment exports for live posting until end-to-end parity checks pass.
