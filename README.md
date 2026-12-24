# CareSync Server

Express API foundation for the CareSync telehealth and specialist booking platform.

## Requirements

- Node.js 20.19 or newer
- npm

## Local setup

1. Copy `.env.example` to `.env`.
2. Install dependencies with `npm install`.
3. Set `MONGODB_URI` to the same `caresync_auth` database used by the client,
   and configure `CLIENT_URL`, `BETTER_AUTH_JWKS_URL`, `BETTER_AUTH_ISSUER`,
   and `BETTER_AUTH_AUDIENCE` in `.env`.
4. Start the development server with `npm run dev`.
5. Open `http://localhost:4000/api/health`.

The health endpoint returns the API status. CORS allows only `CLIENT_URL`.
`src/middleware/verifyToken.js` verifies Better Auth JWTs through its JWKS
endpoint; use `verifyToken` before `requireRole("patient")`,
`requireRole("operator")`, or `requireRole("admin")` on protected routes.
Operators manage their own doctor profile at `/api/doctors/me`. Patient APIs
provide owner-scoped dashboard data, pending appointment cancellation, and
downloadable receipts and consultation notes under `/api/patient`. Operator
APIs manage non-overlapping slots and appointments, issue prescriptions and
consultation notes, and aggregate earnings and feedback under `/api/operator`.
Authenticated account details are available at `/api/profile/me`; avatar
uploads use `/api/profile/avatar` and require the private `IMGBB_API_KEY`.
The public `GET /api/doctors` endpoint lists approved, verified profiles with
`department`, `minFee`, `maxFee`, `location`, `sort`, `skip`, and `limit`
filters; `GET /api/doctors/featured` returns top-rated profiles, and
`GET /api/doctors/:id/slots` returns available future slots. Patients create
appointments through `POST /api/patient/appointments`; the server reserves
doctor/date intervals in a MongoDB transaction to prevent overlapping bookings.
Admins review doctor profiles, manage verification badges and user roles, and
view platform analytics and payment transactions under `/api/admin`. Dashboard
records use the `appointments`, `slots`, `payments`, `prescriptions`,
`consultation_notes`, and `feedback` MongoDB collections. Booking and checkout
flows are included. Patients create a booking and start an SSLCommerz Sandbox
session with `POST /api/payments/sslcommerz/session`. Set `SSLCZ_STORE_ID`,
`SSLCZ_STORE_PASSWORD`, and a publicly reachable `SERVER_PUBLIC_URL` in
`.env`; the callback endpoints validate each success against SSLCommerz's
validation API before setting the appointment to paid/confirmed. Sandbox
callbacks cannot reach `localhost`, so use a public HTTPS deployment or tunnel
when testing. Failed and cancelled payments remain unpaid and can be retried.
Run `npm test` for API policy and payment validation tests.

