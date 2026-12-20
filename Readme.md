# CareSync Server: REST API

Express and MongoDB API behind CareSync, a telehealth and specialist booking platform. It handles doctor search, slots, bookings, Stripe payments, doctor and admin tools, and the AI health assistant.

- **Live API:** https://care-sync-backend-vert.vercel.app
- **Live site:** https://caresync-telehealth-bd.vercel.app
- **Client repository:** ADD-YOUR-CLIENT-REPOSITORY-LINK

## Test credentials

| Role              | Email              | Password             |
| ----------------- | ------------------ | -------------------- |
| Admin             | admin@caresync.com | Admin@1234           |
| Doctor (Operator) | ADD-DOCTOR-EMAIL   | ADD-DOCTOR-PASSWORD  |
| Patient           | ADD-PATIENT-EMAIL  | ADD-PATIENT-PASSWORD |

## Tech stack

Node.js, Express, TypeScript (run with tsx), MongoDB driver, `jose` for JWT verification, Stripe Checkout, Google Gemini API (`@google/genai`).

## How authentication works

Login is handled by Better Auth in the client repository. The client sends a JWT in the `Authorization: Bearer` header. The `requireRole` middleware verifies the token against the client's JWKS endpoint and checks the user's role. Missing or invalid tokens get `401`. A valid token with the wrong role gets `403`.

## API overview

| Method and path                                     | Access               | Purpose                                                                               |
| --------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------- |
| `GET /api/doctors`                                  | Public               | Search with department, city, min and max fee, sorting, `skip` and `limit` pagination |
| `GET /api/doctors/featured`                         | Public               | Top-rated verified doctors                                                            |
| `GET /api/doctors/:id`                              | Public               | One verified doctor                                                                   |
| `GET /api/departments`                              | Public               | Verified doctor count per department                                                  |
| `GET /api/next-slots`                               | Public               | Next open slots for the home page                                                     |
| `POST /api/contact`                                 | Public               | Save a support ticket                                                                 |
| `POST /api/ai/chat`                                 | Public, rate limited | AI triage and specialist suggestions                                                  |
| `GET /api/slots`                                    | Signed in            | Open slots for a doctor                                                               |
| `POST /api/appointments`                            | Patient              | Request an appointment                                                                |
| `GET /api/appointments/mine`                        | Patient              | Own appointments                                                                      |
| `PATCH /api/appointments/:id/cancel`                | Patient              | Cancel a pending appointment                                                          |
| `PATCH /api/appointments/:id/rate`                  | Patient              | Rate a completed visit                                                                |
| `POST /api/payment/init`                            | Patient              | Start a Stripe Checkout session                                                       |
| `POST /api/payment/confirm`                         | Patient              | Verify the payment and confirm the appointment                                        |
| `GET /api/payments/mine`                            | Patient              | Payment history                                                                       |
| `GET/PUT/DELETE /api/wishlist`                      | Patient              | Saved specialists                                                                     |
| `GET/POST /api/operator/profile`                    | Doctor               | Read and save the doctor profile                                                      |
| `GET/POST/DELETE /api/slots`                        | Doctor               | Manage own slots                                                                      |
| `GET /api/operator/appointments`                    | Doctor               | Patient queue                                                                         |
| `PATCH /api/operator/appointments/:id/status`       | Doctor               | Move a visit forward                                                                  |
| `PATCH /api/operator/appointments/:id/prescription` | Doctor               | Save a prescription                                                                   |
| `GET /api/analytics/operator`                       | Doctor               | Aggregation analytics                                                                 |
| `GET /api/admin/overview`                           | Admin                | Platform statistics and lists                                                         |
| `PATCH /api/admin/doctors/:id`                      | Admin                | Approve or suspend a doctor                                                           |
| `PATCH /api/admin/users/:id`                        | Admin                | Change a user's role                                                                  |

## Technical challenges

1. **Aggregation pipeline:** `GET /api/analytics/operator` uses `$match`, `$group` and `$project` to compute total revenue, monthly appointment volume and average rating per doctor.
2. **Double-booking prevention:** a booking is rejected if the same doctor, date and time already has a confirmed appointment. A unique partial index on confirmed appointments backs this up at the database level, so two simultaneous payments cannot both win. The losing payment is refunded automatically.
3. **Role-based middleware:** `requireRole` protects slots, appointments, operator and admin routes with `401` and `403` responses.
4. **Compound query and pagination:** `GET /api/doctors` combines text search, department, city and fee range filters with sorting and server-side `skip` and `limit`.

## Local setup

1. Install dependencies:

```bash
npm install
```

2. Create a `.env` file in the project root:

```env
PORT=5000
MONGODB_URI=your_mongodb_connection_string_with_database_name
CLIENT_URL=http://localhost:3000
STRIPE_SECRET_KEY=your_stripe_test_secret_key
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=your_gemini_model_name
```

3. Optional demo data. Note that `seed.ts` replaces the whole `doctors` collection, so run it only on a fresh database:

```bash
npx tsx src/seed.ts
npx tsx src/seedSlots.ts
```

`seedSlots.ts` adds slots for the next three days and is safe to run again.

4. Start the server:

```bash
npm run dev
```

The API runs at http://localhost:5000.

## Deployment notes

- Allow connections from anywhere (`0.0.0.0/0`) in MongoDB Atlas Network Access, because the host's IP addresses change.
- `CLIENT_URL` must match the client's `BETTER_AUTH_URL` exactly, with no trailing slash. It is used for CORS, JWT verification and Stripe return links.
- Payments use Stripe test mode. Card `4242 4242 4242 4242` works with any future expiry date and any CVC.
