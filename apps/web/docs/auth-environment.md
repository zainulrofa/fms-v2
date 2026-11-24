# Authentication environment

The Next.js BFF reads `API_BASE_URL` on the server to reach the NestJS API. In development, point it at the local API (typically `http://localhost:3001`). In production, set it to the private or publicly reachable HTTPS origin for the deployed NestJS API. Do not use a `NEXT_PUBLIC_` variable for this server connection.

`APP_ORIGIN` defines the canonical, trusted origin of the web application (e.g., `https://fms.example.com`). In production, `APP_ORIGIN` is required and strictly validated during request processing to prevent Host header spoofing and DNS rebinding attacks. In development and testing, it defaults safely to the incoming request origin if unset.

`SESSION_SECRET` encrypts and authenticates the iron-session cookie. It must contain at least 32 bytes; generate a fresh cryptographically secure value with Node.js:

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Set the generated value in the local environment file (kept out of Git) or the production secret manager. Never commit, log, share, or reuse the secret in source control. Use separate values for development and production. Production requires `SESSION_SECRET` to be configured; the application has no production default.

`CSRF_SECRET` is an optional server-side secret dedicated to signing HMAC-SHA256 CSRF tokens. It must contain at least 32 bytes. If unset, a dedicated 32-byte key is automatically and securely derived from `SESSION_SECRET` with cryptographic key separation (using HMAC-SHA256 with a unique context string).

## CSRF Cookies and Deployment

- In production HTTPS, the CSRF cookie uses the host-only prefix `__Host-fms_csrf`, with `Secure: true`, `Path: /`, `SameSite: Lax`, and `HttpOnly: false`.
- In development HTTP, the CSRF cookie uses `fms_csrf` to maintain local browser compatibility over plaintext HTTP.
- For seamless upgrades and backward compatibility, the server verification logic accepts either `__Host-fms_csrf` or `fms_csrf`.

The checked-in `.env.example` contains server-side variable names and local defaults. Copy it to an ignored local environment file, generate secrets, and provide production values through deployment configuration.
