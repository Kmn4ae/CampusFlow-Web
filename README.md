# CampusFlow-Web

Web front end of CampusFlow, the ledger of a student council: approvals, student fees, bank
statements, events, settlement and year close. The ledger lives in Supabase; receipt OCR, bank
PDF parsing and the settlement files come from the API (`Kmn4ae/CampusFlow-Engine`, `api/`).

## Setup

```bash
cp .env.example .env   # fill in VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY (never a secret/service_role key)
npm install
npm run dev            # http://localhost:5173, proxies /api and /health to the API
```

Run the API next to it (in CampusFlow-Engine): `uvicorn api.app:app --port 8000`.
Point the dev proxy elsewhere with `VITE_API_PROXY_TARGET`, or call a deployed API directly
with `VITE_API_BASE_URL` (the API's `CORS_ORIGINS` must then allow this site).

## Scripts

- `npm run dev`: dev server
- `npm test`: unit tests (Vitest)
- `npm run build`: type check and production build into `dist/`

## License

MIT, see [LICENSE](LICENSE).
