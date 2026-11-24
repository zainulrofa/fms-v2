# Frontend API Client

## Environment

Set server-only `API_BASE_URL` to the absolute HTTP(S) base URL of the NestJS API, for example `http://localhost:3001`. The browser does not receive or call this URL directly. `.env.example` provides a placeholder; configure it in the web application's development and production environments.

The frontend validates that the variable is present and is an absolute HTTP(S) URL when a request is made. It never logs the configured value.

## Architecture

- `src/lib/auth/backend.ts` validates and constructs backend URLs from server-only configuration.
- `src/lib/api/request.ts` is the shared native `fetch` implementation for JSON bodies, query parameters, custom headers, response parsing, and errors.
- `src/lib/api/server.ts` is server-only and exposes `serverApiRequest`; it attaches the access token from the encrypted session on the server.
- `src/lib/api/browser.ts` exposes `browserApiRequest` for Client Components and sends same-origin requests to the allowlisted BFF proxy at `/api/proxy/*`.
- `src/app/api/proxy/[...path]/route.ts` forwards only explicitly allowed current backend routes, never accepts a backend URL, and supplies the session Bearer token server-side.
- API/domain response types should be defined near their feature or in `src/types/` when genuinely shared. The generic client does not impose a response envelope.

## Usage

Server Component or server-side module:

```ts
import { serverApiRequest } from "@/lib/api/server";

type HealthResponse = { status: string };
const result = await serverApiRequest<string>("/");
```

Client Component (only when browser interaction requires it):

```ts
import { browserApiRequest } from "@/lib/api/browser";

type HealthResponse = { status: string };
const result = await browserApiRequest<string>("/", {
  headers: { "X-Request-Source": "web" },
});
```

Browser requests use the same-origin Next.js BFF; they do not need backend CORS access. The proxy allowlist covers `GET /auth/profile` and household routes implemented by `HouseholdsController`. Add routes to the allowlist deliberately as backend endpoints are introduced. Configure `API_BASE_URL` in the server environment; it is not a `NEXT_PUBLIC_` variable.

## Request and response behavior

`apiRequest<T>(baseUrl, path, options)` supports standard fetch options, HTTP method, custom headers, JSON body, and query parameters. It sets `Accept: application/json`, sets JSON content type when a body is provided, and defaults to `cache: "no-store"`. A caller can explicitly override cache options; personal or household data must remain uncached unless a reviewed policy guarantees user isolation. This default is suitable for the project's Next.js Cache Components setup.

Successful JSON responses return parsed data as `T`; successful non-JSON responses return text; empty responses (including `204`) return `undefined`. The client does not assume an envelope. Endpoint consumers should declare the response shape based on the backend contract.

## Errors

Requests throw `ApiError`, retaining `kind` and optional HTTP `status`. The BFF returns safe generic error messages and does not forward backend error bodies or internal details to the browser. Network failures and malformed successful JSON are represented as `ApiError` values.

Example handling:

```ts
try {
  await serverApiRequest("households");
} catch (error) {
  if (error instanceof ApiError && error.kind === "unauthorized") {
    // Let the caller decide how to present the 401.
  }
}
```

## Authentication boundary

The browser helper strips caller-provided Authorization and Cookie headers. The BFF reads access tokens from the server-side iron-session and sets the Bearer header itself. Refresh tokens are used only by the dedicated refresh route. The proxy does not automatically refresh tokens; a backend 401 is returned as a sanitized 401.

## Current API contract observations

The NestJS API has no global prefix, defaults to port `3001` (overridable by `PORT`), and does not enable CORS in its bootstrap. It uses Nest's default HTTP exception shape rather than a custom global filter/interceptor. Success payloads differ by endpoint: registration returns `{ message, user }`; login returns message, tokens, token metadata, and user; profile returns `{ message, user }`; refresh returns access/refresh tokens and token metadata; logout returns `{ message }`. Household list and invitation list return arrays; household detail/update return a household object extended with membership role and joined date; member listing returns `{ data, pagination }`; create returns `{ household, membership }`; invitation/membership mutations return membership data. Default Nest status behavior applies: POST generally returns `201`; GET/PATCH/DELETE return `200` unless explicitly overridden.

Observed endpoint outline (all household routes and auth profile/logout require a valid Bearer access token; register/login/refresh do not use the JWT guard):

| Method and path | Inputs | Success shape | Main observed errors |
|---|---|---|---|
| `POST /auth/register` | JSON `name`, `email`, `password` | `{ message, user }` | 400 validation, 409 duplicate email |
| `POST /auth/login` | JSON `email`, `password` | `{ message, accessToken, refreshToken, tokenType, expiresIn, user }` | 400 validation, 401 invalid credentials |
| `GET /auth/profile` | Bearer header | `{ message, user }` | 401 |
| `POST /auth/refresh` | JSON `refreshToken` | `{ accessToken, tokenType, expiresIn, refreshToken }` | 400 validation, 401 invalid/reused token |
| `POST /auth/logout` | Bearer header | `{ message }` | 401 |
| `GET /households` | Bearer header | Array of household records plus role/joinedAt | 401 |
| `POST /households` | JSON `name`, optional `description` | `{ household, membership }` | 400 validation, 401 |
| `GET /households/invitations` | Bearer header | Array of pending membership/invitation records | 401 |
| `PATCH /households/invitations/:membershipId/accept` | UUID path param | Updated membership object | 400 UUID validation, 401, 404 |
| `PATCH /households/invitations/:membershipId/reject` | UUID path param | Updated membership object | 400 UUID validation, 401, 404 |
| `GET /households/:householdId` | UUID path param | Household object plus role/joinedAt | 400 UUID validation, 401, 404 |
| `PATCH /households/:householdId` | UUID; optional `name` and/or `description` | Household object plus role/joinedAt | 400 validation, 401, 403, 404 |
| `GET /households/:householdId/members` | UUID; query `page` (default 1), `limit` (default 20, max 100) | `{ data, pagination: { page, limit, total, totalPages } }` | 400 UUID/query validation, 401, 404 |
| `POST /households/:householdId/members` | UUID; JSON `email` | Pending membership object | 400 validation, 401, 403, 404, 409 |
| `DELETE /households/:householdId/members/:membershipId` | UUID path params | Removed membership summary | 400 UUID validation, 401, 403, 404 |

Validation errors use Nest's default object shape with `statusCode`, `message` (often an array), and `error`. Other HTTP exceptions may have a string `message` or a custom object, so the client retains the decoded body without enforcing one envelope. Prisma/internal errors are not normalized by a global filter in the inspected bootstrap.

The current generic client intentionally leaves endpoint DTO/response types to feature services and does not normalize these payloads.
