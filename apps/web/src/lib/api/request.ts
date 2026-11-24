import { ApiError, getDefaultHttpErrorMessage, getErrorMessage, getHttpErrorKind } from "./errors";

export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue | QueryValue[]> | URLSearchParams;

export type ApiRequestOptions = Omit<RequestInit, "body" | "headers" | "method"> & {
  method?: string;
  body?: unknown;
  headers?: HeadersInit;
  query?: QueryParams;
};

export async function apiRequest<T>(
  baseUrl: string,
  path: string,
  options: ApiRequestOptions = {},
): Promise<T | string | undefined> {
  const { method = "GET", body, headers: suppliedHeaders, query, cache, ...fetchOptions } = options;
  const url = buildRequestUrl(baseUrl, path, query);
  const headers = new Headers(suppliedHeaders);
  headers.set("Accept", "application/json");

  let requestBody: BodyInit | undefined;
  if (body !== undefined) {
    if (!headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    requestBody = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...fetchOptions,
      method,
      headers,
      body: requestBody,
      cache: cache ?? "no-store",
    });
  } catch {
    throw new ApiError(
      "Tidak dapat terhubung ke layanan. Periksa koneksi lalu coba lagi.",
      "network",
      undefined,
    );
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    throw new ApiError(
      "Koneksi terputus saat menerima respons. Coba lagi.",
      "network",
      undefined,
    );
  }
  const isJson = response.headers.get("content-type")?.toLowerCase().includes("json") ?? false;
  let data: unknown = text || undefined;

  if (text && isJson) {
    try {
      data = JSON.parse(text) as unknown;
    } catch {
      if (response.ok) {
        throw new ApiError("Layanan mengirim respons yang tidak dapat diproses.", "invalid-json", response.status);
      }
      data = undefined;
    }
  }
  if (!response.ok && !isJson) data = undefined;

  if (!response.ok) {
    const fallback = getDefaultHttpErrorMessage(response.status);
    const message = getErrorMessage(data, fallback);
    throw new ApiError(
      message,
      getHttpErrorKind(response.status),
      response.status,
      { error: message },
    );
  }

  if (!text) return undefined;
  if (isJson) return data as T;
  return text;
}

function buildRequestUrl(baseUrl: string, path: string, query?: QueryParams): string {
  const normalizedBase = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  const normalizedPath = path.replace(/^\/+/, "");
  if (/^[a-z][a-z\d+.-]*:/i.test(normalizedPath)) {
    throw new TypeError("Path API harus berupa path relatif, bukan URL absolut.");
  }
  const url = new URL(normalizedPath, normalizedBase);
  if (url.origin !== new URL(normalizedBase).origin) {
    throw new TypeError("Path API tidak boleh mengarah ke origin lain.");
  }

  if (query instanceof URLSearchParams) {
    query.forEach((value, key) => url.searchParams.append(key, value));
  } else if (query) {
    for (const [key, rawValue] of Object.entries(query)) {
      const values = Array.isArray(rawValue) ? rawValue : [rawValue];
      for (const value of values) {
        if (value !== null && value !== undefined) url.searchParams.append(key, String(value));
      }
    }
  }

  return url.toString();
}
