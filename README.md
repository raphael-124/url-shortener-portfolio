# URL Shortener with Analytics

A production-ready URL shortener service with click analytics, custom aliases, expiration, Redis caching, and rate limiting. Built with Node.js, TypeScript, Express, PostgreSQL, Prisma, and Redis.

**Live API:** https://url-shortener-0ecw.onrender.com  ·  **Demo UI:** https://url-shortener-0ecw.onrender.com/  ·  **API Docs:** https://url-shortener-0ecw.onrender.com/docs  ·  **Health:** https://url-shortener-0ecw.onrender.com/ready

![URL Shortener showcase](docs-showcase.jpg)

## Features

| Feature | Description |
|---------|-------------|
| **URL Shortening** | Convert long URLs into short, shareable links |
| **Custom Aliases** | Optional user-chosen short codes (e.g., `/my-link`) |
| **Expiration** | Set a date after which the link stops working |
| **Click Analytics** | Total clicks, clicks-by-day, top referrers, top countries |
| **Geo Tracking** | Country/city inferred from IP address |
| **Redis Caching** | Hot URLs served from cache for fast redirects |
| **Rate Limiting** | Redis-backed global (100/15m) + tiered shorten limits (20/15m anon, 200/15m auth) |
| **API Key Auth** | User registration + hashed `x-api-key` auth (SHA-256) |
| **Link Management** | List, update, and delete your own short URLs with cache eviction |
| **Privacy & Ops** | Hashed visitor IPs (SHA-256/HMAC), `/health` + `/ready` checks, graceful shutdown |
| **Docker Ready** | One-command local dev with PostgreSQL + Redis |

## Tech Stack

- **Runtime:** Node.js 20
- **Language:** TypeScript
- **Framework:** Express
- **Database:** PostgreSQL + Prisma ORM
- **Cache:** Redis (ioredis)
- **Validation:** Zod
- **Geo:** geoip-lite

## Quick Start

### Option 1: Docker (Recommended)

```bash
git clone <your-repo-url>
cd url-shortener

cp .env.example .env
# Edit .env if needed (defaults work with docker-compose)

docker-compose up --build
```

The API will be available at `http://localhost:3000`.

### Option 2: Local (No Docker)

1. Install [PostgreSQL](https://www.postgresql.org/) and [Redis](https://redis.io/).
2. Create a database named `urlshortener`.
3. Copy env and update `DATABASE_URL` and `REDIS_URL`:

   ```bash
   cp .env.example .env
   ```

4. Install dependencies and setup Prisma:

   ```bash
   npm install
   npx prisma generate
   npx prisma migrate dev --name init
   ```

5. Run in development:

   ```bash
   npm run dev
   ```

## API Reference

### Register a User (Get an API Key)

`POST /api/auth/register`

**Body:**
```json
{
  "email": "you@example.com"
}
```

**Response (201):**
```json
{
  "success": true,
  "data": {
    "id": "...",
    "email": "you@example.com",
    "apiKey": "sk_...",
    "createdAt": "2026-12-24T10:00:00Z"
  }
}
```

The raw `apiKey` is returned only once — only its SHA-256 hash is stored in PostgreSQL.

### Create a Short URL

`POST /api/shorten`

**Headers (optional):**
```
x-api-key: your-api-key
```

**Body:**
```json
{
  "originalUrl": "https://example.com/very-long-page",
  "customAlias": "my-page",
  "expiresAt": "2026-12-31T23:59:59Z"
}
```

**Response (201):**
```json
{
  "success": true,
  "data": {
    "shortUrl": "http://localhost:3000/my-page",
    "shortCode": "my-page",
    "originalUrl": "https://example.com/very-long-page",
    "expiresAt": "2026-12-31T23:59:59Z",
    "createdAt": "2026-12-24T10:00:00Z"
  }
}
```

### Redirect

`GET /:shortCode`

Redirects (302) to the original URL and records a click event atomically. Uses `302` so browsers do not permanently cache redirects and bypass analytics or expiration checks.

### Get Analytics

`GET /api/analytics/:shortCode`

**Headers:**
```
x-api-key: your-api-key
```

**Response (200):**
```json
{
  "success": true,
  "data": {
    "shortCode": "my-page",
    "originalUrl": "https://example.com/very-long-page",
    "totalClicks": 124,
    "clicksByDay": [
      { "date": "2026-12-24", "count": 12 },
      { "date": "2026-12-23", "count": 8 }
    ],
    "topReferrers": [
      { "referrer": "https://twitter.com", "count": 45 }
    ],
    "topCountries": [
      { "country": "US", "count": 60 }
    ],
    "recentClicks": [
      { "id": "...", "createdAt": "...", "country": "US", "referrer": "..." }
    ]
  }
}
```

### Manage Your Short URLs (Owner Only)

All require `x-api-key: your-api-key`:

- `GET /api/urls?page=1&limit=20` — list your shortened URLs (paginated)
- `PATCH /api/urls/:shortCode` — update `originalUrl` and/or `expiresAt` (`null` clears expiry); evicts the Redis cache entry
- `DELETE /api/urls/:shortCode` — delete the link (cascades clicks) and evicts the Redis cache entry

### Health & Readiness Checks

- `GET /health` → `{ "status": "ok", "service": "url-shortener" }` (liveness)
- `GET /ready` → checks PostgreSQL and Redis connectivity (`200` ready / `503` degraded)

## Project Structure

```
src/
├── config/         # Database, Redis, rate limiter setup
├── controllers/    # Route handlers (request/response)
├── middleware/     # Auth, error handling
├── routes/         # Express route definitions
├── services/       # Business logic (URL, analytics)
├── utils/          # Short code generation, validation
├── app.ts          # Express app setup
└── server.ts       # Server entry point
```

## Deployment

### Render

1. Create a PostgreSQL database and a Redis instance on Render.
2. Create a new Web Service, connect your GitHub repo.
3. Set environment variables:
   - `DATABASE_URL`
   - `REDIS_URL`
   - `PORT=3000`
   - `NODE_ENV=production`
   - `BASE_URL=https://your-app.onrender.com`
4. Set build command: `npm run build`
5. Set start command: `npm start`
6. After first deploy, run migrations in the Render shell:
   ```bash
   npx prisma migrate deploy
   ```

### Railway / Fly.io

Similar process — attach PostgreSQL + Redis services, set env vars, and deploy.

## Scripts

| Script | Description |
|--------|-------------|
| `npm run dev` | Start with hot reload (tsx) |
| `npm run build` | Compile TypeScript + generate Prisma client |
| `npm start` | Start production server |
| `npm run prisma:migrate` | Run database migrations |
| `npm run prisma:studio` | Open Prisma database GUI |
| `npm test` | Run Jest test suite |

## Testing

```bash
npm test
```

Tests use Jest + Supertest with mocked Prisma and Redis clients, covering short code generation, API key hashing, user registration, URL shortening/validation, redirects, expiration, and owner-only analytics.

## License

MIT

---

**Built for demonstrating backend engineering skills: API design, relational data modeling, caching, rate limiting, and observability.**
