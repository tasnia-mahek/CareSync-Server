# CareSync Server

Express API foundation for the CareSync telehealth and specialist booking platform.

## Requirements

- Node.js 20.9 or newer
- npm

## Local setup

1. Copy `.env.example` to `.env`.
2. Install dependencies with `npm install`.
3. Start the development server with `npm run dev`.
4. Open `http://localhost:4000/api/health`.

The health endpoint returns the API status. Authentication, persistence, and payment processing are intentionally not implemented in this foundation.

