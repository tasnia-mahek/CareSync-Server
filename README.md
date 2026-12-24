# CareSync Server

Express API foundation for the CareSync telehealth and specialist booking platform.

## Requirements

- Node.js 20.9 or newer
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
Run `npm test` for middleware and CORS tests.

