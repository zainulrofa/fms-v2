import { apiRequest, type ApiRequestOptions } from "./request";

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CSRF_COOKIE_BASE_NAME = "fms_csrf";
const CSRF_COOKIE_HOST_NAME = "__Host-fms_csrf";
const CSRF_HEADER_NAME = "x-csrf-token";
const ALLOWED_AUTH_SUBPATHS = new Set(["login", "register", "refresh", "logout", "csrf"]);

let inFlightCsrfPromise: Promise<string | null> | null = null;

function getCsrfTokenFromCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match =
    document.cookie.match(new RegExp(`(?:^|;\\s*)${CSRF_COOKIE_HOST_NAME}=([^;]+)`)) ??
    document.cookie.match(new RegExp(`(?:^|;\\s*)${CSRF_COOKIE_BASE_NAME}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export async function fetchCsrfToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;

  if (inFlightCsrfPromise) {
    return inFlightCsrfPromise;
  }

  inFlightCsrfPromise = (async () => {
    try {
      const res = await fetch(`${window.location.origin}/api/auth/csrf`, {
        method: "GET",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as { csrfToken?: string };
        if (typeof data?.csrfToken === "string") {
          return data.csrfToken;
        }
      }
    } catch {
      // If fetching fails, return null
    } finally {
      inFlightCsrfPromise = null;
    }
    return null;
  })();

  return inFlightCsrfPromise;
}

export function browserApiRequest<T>(
  path: string,
  options?: ApiRequestOptions,
): Promise<T | string | undefined> {
  if (/[?#]/.test(path) || /^[a-z][a-z\d+.-]*:/i.test(path.trim())) {
    throw new TypeError("Path API harus berupa path relatif tanpa query atau fragment.");
  }

  const rawSegments = path.split("/").filter(Boolean);
  if (rawSegments.some((segment) => segment === "." || segment === ".." || segment.includes("\\"))) {
    throw new TypeError("Path API tidak valid.");
  }
  const segments = rawSegments.map(encodeURIComponent);
  if (segments.length === 0) throw new TypeError("Path API tidak boleh kosong.");

  return executeBrowserRequest<T>(segments, options);
}

async function executeBrowserRequest<T>(
  segments: string[],
  options?: ApiRequestOptions,
): Promise<T | string | undefined> {
  const method = (options?.method ?? "GET").toUpperCase();
  const headers = new Headers(options?.headers);
  headers.delete("Authorization");
  headers.delete("Cookie");

  if (MUTATING_METHODS.has(method)) {
    if (!headers.has(CSRF_HEADER_NAME) && !headers.has("X-CSRF-Token")) {
      let token = getCsrfTokenFromCookie();
      if (!token && typeof window !== "undefined" && typeof document !== "undefined") {
        token = await fetchCsrfToken();
      }
      if (token) {
        headers.set(CSRF_HEADER_NAME, token);
      }
    }
  }

  return apiRequest<T>(window.location.origin, `/api/proxy/${segments.join("/")}`, {
    ...options,
    headers,
    credentials: "same-origin",
  });
}

export function normalizeAuthSubpath(path: string): string {
  if (/[?#]/.test(path) || /^[a-z][a-z\d+.-]*:/i.test(path.trim())) {
    throw new TypeError("Path Auth harus berupa path relatif tanpa query atau fragment.");
  }

  let clean = path.trim().replace(/^\/+/, "");
  if (clean.toLowerCase().startsWith("api/auth/")) {
    clean = clean.slice("api/auth/".length);
  } else if (clean.toLowerCase().startsWith("auth/")) {
    clean = clean.slice("auth/".length);
  }
  clean = clean.replace(/\/+$/, "");

  if (!ALLOWED_AUTH_SUBPATHS.has(clean.toLowerCase())) {
    throw new TypeError(`Endpoint auth tidak diizinkan: ${path}`);
  }

  return clean.toLowerCase();
}

export function browserAuthRequest<T>(
  path: string,
  options?: ApiRequestOptions,
): Promise<T | string | undefined> {
  const subpath = normalizeAuthSubpath(path);
  return executeBrowserAuthRequest<T>(subpath, options);
}

async function executeBrowserAuthRequest<T>(
  subpath: string,
  options?: ApiRequestOptions,
): Promise<T | string | undefined> {
  const method = (options?.method ?? "GET").toUpperCase();
  const headers = new Headers(options?.headers);
  headers.delete("Authorization");
  headers.delete("Cookie");

  if (MUTATING_METHODS.has(method)) {
    if (!headers.has(CSRF_HEADER_NAME) && !headers.has("X-CSRF-Token")) {
      let token = getCsrfTokenFromCookie();
      if (!token && typeof window !== "undefined" && typeof document !== "undefined") {
        token = await fetchCsrfToken();
      }
      if (token) {
        headers.set(CSRF_HEADER_NAME, token);
      }
    }
  }

  return apiRequest<T>(window.location.origin, `/api/auth/${subpath}`, {
    ...options,
    headers,
    credentials: "same-origin",
  });
}
