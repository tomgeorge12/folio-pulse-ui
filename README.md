# Folio Pulse Frontend

React, TypeScript, and Vite client for the Folio Pulse investment tracker.

## Run locally

```powershell
npm install
npm run dev
```

The client expects the API at `http://localhost:8000/api/v1` by default. Set `VITE_API_URL` in a local `.env` file to override it.

## Render deployment

This repository includes `render.yaml` for a free Render Static Site. Create the site from this repository's Blueprint. Render builds with `npm ci && npm run build` and publishes `dist`.

Set `VITE_API_URL` to the deployed backend URL ending in `/api/v1`, for example `https://folio-pulse-api.onrender.com/api/v1`. Vite embeds this value during the build, so save the setting and redeploy after changing it. Set the backend's `CORS_ORIGINS` to this site's exact `https://...onrender.com` origin.

The deployed API uses username/password accounts and server-side cookie sessions. Session cookies are sent with API requests; the frontend does not store passwords or session tokens. The backend must allow this site's exact origin in `CORS_ORIGINS`. Configure SMTP on the backend before testing registration, email verification, or password recovery; see [the deployment runbook](../deployment-runbook.md).
