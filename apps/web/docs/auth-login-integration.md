# Login BFF HTTP integration harness

Run these steps in three PowerShell terminals from the repository root. They use process-local environment variables and do not read or modify `.env` files. The mock has no database and binds only to loopback.

## Terminal 1: backend mock

```powershell
Set-Location apps/web
$env:AUTH_MOCK_PORT = '3198'
node .\scripts\auth-backend-mock.mjs
```

## Terminal 2: Next.js development server

```powershell
Set-Location apps/web
$env:API_BASE_URL = 'http://127.0.0.1:3198'
$env:SESSION_SECRET = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
npm run dev -- --hostname 127.0.0.1 --port 3199
```

Keep this test secret only in that terminal process. The development server uses the normal Node.js default runtime. The cookie's Secure flag is disabled in development by the application; Secure production behavior is covered by the existing cookie serialization test, not by changing `NODE_ENV` for a dev server.

## Terminal 3: HTTP integration scenarios

```powershell
Set-Location apps/web
node .\scripts\auth-login.integration.mjs
```

The login script sends requests to `http://localhost:3199/api/auth/login`; each request omits Cookie, isolating scenarios. The register script sends requests to `http://localhost:3199/api/auth/register`. The mock selects responses using synthetic email addresses and does not log request bodies or tokens. Stop both servers with Ctrl+C after the run.

This harness checks the HTTP response and cookie issued by the running application. Session contents remain server-side; to inspect a session value in a separate process, that process would need the same test secret, so the harness does not print or persist it.
