# PowerPulse Worker Control

PowerPulse is a Cloudflare Worker that controls and monitors a remote power-button device. It serves a small dashboard, stores device and command state in Cloudflare D1, and exposes polling endpoints for firmware running on a device such as an ESP32.

## What It Does

- Serves the dashboard from `public/` through Worker static assets.
- Authenticates dashboard users with either Cloudflare Access headers or a signed session cookie.
- Stores registered devices and command history in D1.
- Lets an authenticated admin enqueue power-control commands.
- Lets a registered device poll for commands and acknowledge completion.
- Supports both JSON request bodies and a compact `text/plain` protocol for constrained firmware clients.

## Architecture

```text
Browser dashboard
  -> Cloudflare Worker routes in src/index.ts
  -> D1 binding DB
     -> devices table
     -> commands table

Device firmware
  -> /api/device/poll
  -> /api/device/ack
  -> D1 command lifecycle
```

Key files:

- `wrangler.jsonc`: Worker name, entrypoint, assets, and D1 binding.
- `src/index.ts`: HTTP router, dashboard redirect, device poll/ack handlers, firmware metadata endpoint.
- `src/handlers/commands.ts`: Admin command creation, command validation, basic per-device rate limiting.
- `src/middleware/auth.ts`: Cloudflare Access detection, admin password login, signed session cookies.
- `src/middleware/device.ts`: Device secret hashing and verification.
- `src/db/queries.ts`: D1 queries for devices, command creation, status, claiming, completion, and expiry.
- `migrations/0001_init.sql`: D1 schema.
- `scripts/bootstrap-local.mjs`: Applies migrations and registers a device by storing only its HMAC hash.

## Cloudflare Services Used

- Workers runtime: Runs the TypeScript backend in `src/index.ts`.
- Workers Assets: Serves `public/index.html`, `public/app.js`, and `public/style.css`.
- D1: Stores device registrations and command state through the `DB` binding.
- Wrangler: Runs local dev, applies migrations, manages secrets, and deploys.
- Cloudflare Access, optional: If the request includes `Cf-Access-Authenticated-User-Email`, the dashboard API treats it as authenticated.

The Worker does not call the Cloudflare REST API from request handlers. It uses Cloudflare platform bindings, mainly `env.DB`.

## Requirements

- Node.js 20 or newer.
- npm.
- A Cloudflare account for remote D1, Worker secrets, and deployment.
- Wrangler, installed from the project dependency with `npx wrangler`.

Install dependencies:

```bash
npm install
```

## Configuration

Create the D1 database:

```bash
npx wrangler d1 create powerpulse
```

Copy the returned `database_id` into `wrangler.jsonc`:

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "powerpulse",
    "database_id": "YOUR_D1_DATABASE_ID"
  }
]
```

Create local development secrets:

```bash
cp .dev.vars.example .dev.vars
```

Edit `.dev.vars` and replace every placeholder value:

```bash
ADMIN_PASSWORD=replace-with-local-admin-password
DEVICE_SECRET_PEPPER=replace-with-local-device-secret-pepper
SESSION_SECRET=replace-with-local-session-secret
```

Do not commit `.dev.vars`. It is ignored by `.gitignore`.

For a deployed Worker, set secrets with Wrangler:

```bash
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put DEVICE_SECRET_PEPPER
npx wrangler secret put SESSION_SECRET
```

## Device Secrets

There are two separate secret values:

- `DEVICE_SECRET_PEPPER`: Worker-only HMAC pepper. Store it in `.dev.vars` locally and in Wrangler secrets remotely. Do not put this in firmware.
- `POWERPULSE_DEVICE_SECRET`: Per-device shared secret. Put the same value in device firmware and use it when registering the device.

The database stores only `HMAC_SHA256(POWERPULSE_DEVICE_SECRET, DEVICE_SECRET_PEPPER)`, not the raw device secret.

## Local Development

Register a local development device and start Wrangler:

```bash
POWERPULSE_DEVICE_ID=device-1 \
POWERPULSE_DEVICE_NAME="Device 1" \
POWERPULSE_DEVICE_SECRET=replace-with-device-secret \
npm run dev
```

`npm run dev` runs `scripts/bootstrap-local.mjs` first, which applies local D1 migrations and upserts the device, then starts `wrangler dev`.

Open the dashboard:

```text
http://localhost:8787
```

The dashboard defaults to `device-1`. To inspect another device, pass a query parameter:

```text
http://localhost:8787?device_id=your-device-id
```

## Remote Setup

Apply migrations to the remote D1 database:

```bash
npm run migrate:remote
```

Register a remote device after setting the same `DEVICE_SECRET_PEPPER` value as the deployed Worker secret:

```bash
DEVICE_SECRET_PEPPER=replace-with-remote-device-secret-pepper \
POWERPULSE_DEVICE_ID=device-1 \
POWERPULSE_DEVICE_NAME="Device 1" \
POWERPULSE_DEVICE_SECRET=replace-with-device-secret \
npm run bootstrap:remote
```

Deploy:

```bash
npm run deploy
```

## Testing And Verification

This project does not currently include an automated test suite. Use these checks before deploying:

```bash
npx wrangler types --check
npx wrangler deploy --dry-run
```

For local functional testing:

```bash
npm run dev
```

Log in:

```bash
curl -i -X POST http://localhost:8787/login \
  -d "password=replace-with-local-admin-password"
```

Use the returned `session` cookie in later admin requests.

Check status:

```bash
curl "http://localhost:8787/api/status?device_id=device-1" \
  -b "session=YOUR_SESSION_COOKIE"
```

Create a command:

```bash
curl -X POST http://localhost:8787/api/command \
  -H "Content-Type: application/json" \
  -b "session=YOUR_SESSION_COOKIE" \
  -d '{"device_id":"device-1","action":"press_power"}'
```

Device poll:

```bash
curl -X POST http://localhost:8787/api/device/poll \
  -H "Content-Type: application/json" \
  -d '{"device_id":"device-1","device_secret":"replace-with-device-secret","firmware_version":"1.0.0","last_command_id":null}'
```

Device acknowledgement:

```bash
curl -X POST http://localhost:8787/api/device/ack \
  -H "Content-Type: application/json" \
  -d '{"device_id":"device-1","device_secret":"replace-with-device-secret","command_id":1,"result":"done"}'
```

Compact firmware poll example:

```bash
curl -X POST http://localhost:8787/api/device/poll \
  -H "Content-Type: text/plain" \
  --data-binary $'d=device-1\ns=replace-with-device-secret\nv=1.0.0\n'
```

## API Reference

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/` | No | Redirects to `/index.html`. |
| `POST` | `/login` | No | Creates a signed session cookie from form field `password`. |
| `POST` | `/logout` | Session | Clears the session cookie. |
| `GET` | `/api/status?device_id=...` | Session or Cloudflare Access | Returns device row and recent commands. |
| `POST` | `/api/command` | Session or Cloudflare Access | Creates a command for a registered device. |
| `POST` | `/api/device/poll` | Device secret | Updates device presence and returns the next command, if any. |
| `POST` | `/api/device/ack` | Device secret | Marks a command as done or failed. |
| `GET` | `/api/device/firmware` | No | Returns firmware metadata stub fields. |

Supported command actions:

- `press_power`
- `long_press_power`
- `status_only`
- `firmware_update_check`

Acknowledgement results:

- `done`
- `invalid_pulse_ms`
- `unknown_action`
- `execution_failed`

## Data Model

`devices` stores:

- `device_id`
- `secret_hash`
- `display_name`
- `last_seen`
- `last_ip`
- `firmware_version`
- `created_at`

`commands` stores:

- `id`
- `device_id`
- `action`
- `status`
- `pulse_ms`
- `created_at`
- `claimed_at`
- `completed_at`
- `expires_at`
- `claimed_by_firmware`
- `error`

Command lifecycle:

```text
pending -> claimed -> done
pending -> claimed -> failed
pending/claimed -> expired
```

Commands expire after 120 seconds. The admin endpoint rejects a second pending command for the same device and applies a 10 second in-memory rate limit per device.
