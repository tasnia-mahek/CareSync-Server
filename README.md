# CareSync Server

Express API for the CareSync telehealth and specialist-booking platform.

## Project status

- Live URL: to be added after deployment
- Test logins:
  - Admin: `admin@caresync.com` / `Admin@1234`
  - Doctor/Operator: `doctor@caresync.com` / `Doctor@1234`
  - Patient: `patient@caresync.com` / `Patient@1234`

## Requirements and local setup

- Node.js 20.19 or newer and npm.
- MongoDB Atlas configured for transactions (replica set).

1. Copy `.env.example` to `.env`.
2. Run `npm install`.
3. Set `MONGODB_URI` to the same `caresync_auth` database used by the client.
   Configure `CLIENT_URL=http://localhost:3000`,
   `BETTER_AUTH_JWKS_URL=http://localhost:3000/api/auth/jwks`,
   `BETTER_AUTH_ISSUER=http://localhost:3000`, and
   `BETTER_AUTH_AUDIENCE=http://localhost:3000`.
4. Run `npm run dev`; the default port is `4000`.
5. Check `http://localhost:4000/api/health`.

## API and integrations

- Better Auth JWT verification uses the configured JWKS endpoint. Protected
  modules enforce patient, operator, and admin roles.
- Doctors: public search, verified profiles, featured doctors, department
  counts, clinic locations, and available slots under `/api/doctors`.
- Patient and operator APIs manage owner-scoped appointments, non-overlapping
  slots, queues, prescriptions, notes, feedback metrics, and analytics.
- Admin APIs manage verification and roles and expose platform analytics and
  payment audit records.
- Profile details and private ImgBB avatar uploads use `/api/profile`.
- `POST /api/contact/tickets` validates and stores support tickets in MongoDB.
- `POST /api/ai/triage` calls Gemini 3.5 Flash-Lite from the server. Configure
  `GEMINI_API_KEY`; `GEMINI_MODEL` may override the default. Requests use
  `store: false`; the server does not log submitted symptom text.
- Patients start SSLCommerz Sandbox checkout at
  `POST /api/payments/sslcommerz/session`. Set `SSLCZ_STORE_ID`,
  `SSLCZ_STORE_PASSWORD`, and a publicly reachable `SERVER_PUBLIC_URL`.
  Browser callbacks and IPN validate the transaction ID, validation ID, BDT
  amount, and currency with SSLCommerz before the appointment is confirmed.
  Failure/cancel records remain unpaid and may be retried.

Only `CLIENT_URL` is allowed for browser CORS. Signed SSLCommerz callback
routes are exempted from the browser-origin check and still validate the
provider signature and transaction. Sandbox callbacks cannot reach
`localhost`; use public HTTPS when testing checkout. Do not commit `.env`.

Run `npm test` for JWT, API validation, booking-policy, and payment-validation
tests.

## Deployment

Use the Render blueprint in `render.yaml` (starter plan avoids free-service
sleep-related gateway timeouts). Set the production MongoDB URI and exact
Vercel origin in Render. Set the resulting Render public URL in
`SERVER_PUBLIC_URL`; configure the same client origin for Better Auth issuer,
audience, and JWKS URL.

The client must set `NEXT_PUBLIC_API_URL=https://<render-host>/api`. Vercel
serves the Next.js routes directly; no API catch-all rewrite is required.
Health checks use `/api/health`.

## Official integration references

- [Google Gemini Interactions API](https://ai.google.dev/gemini-api/docs/interactions)
- [Google Gemini models](https://ai.google.dev/gemini-api/docs/models)
- [SSLCommerz developer portal](https://developer.sslcommerz.com/doc/v4/)
