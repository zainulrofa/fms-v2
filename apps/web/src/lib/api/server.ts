import "server-only";
import { backendUrl } from "../auth/backend";
import { getAuthSession } from "../auth/session";
import { refreshAuthSession } from "../auth/refresh-session";
import { apiRequest, type ApiRequestOptions } from "./request";
import { ApiError, getDefaultHttpErrorMessage, getHttpErrorKind } from "./errors";

export type ServerApiRequestOptions = ApiRequestOptions & {
  refreshOnUnauthorized?: boolean;
};

function mapBackendError(error: unknown): ApiError {
  if (error instanceof ApiError) {
    const message = error.status
      ? getDefaultHttpErrorMessage(error.status)
      : "Layanan backend tidak tersedia. Coba kembali beberapa saat lagi.";
    return new ApiError(message, error.kind, error.status);
  }
  return new ApiError("Layanan backend tidak tersedia.", "network");
}

export async function serverApiRequest<T>(
  path: string,
  options?: ServerApiRequestOptions,
) {
  const { refreshOnUnauthorized = true, ...requestOptions } = options ?? {};

  let session;
  try {
    session = await getAuthSession();
  } catch {
    throw new ApiError("Layanan autentikasi tidak tersedia.", "network");
  }

  const request = (accessToken: string | undefined) => {
    const headers = new Headers(requestOptions.headers);
    headers.delete("Authorization");
    if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

    return apiRequest<T>(backendUrl("").href, path, {
      ...requestOptions,
      headers,
      cache: requestOptions.cache ?? "no-store",
      redirect: "error",
      signal: requestOptions.signal ?? AbortSignal.timeout(10_000),
    });
  };

  try {
    return await request(session.accessToken);
  } catch (error) {
    if (
      !refreshOnUnauthorized ||
      !(error instanceof ApiError) ||
      error.status !== 401
    ) {
      throw mapBackendError(error);
    }
  }

  const refreshed = await refreshAuthSession(session);
  if (!refreshed.ok) {
    throw new ApiError(
      refreshed.message,
      getHttpErrorKind(refreshed.status),
      refreshed.status,
    );
  }

  try {
    return await request(session.accessToken);
  } catch (error) {
    throw mapBackendError(error);
  }
}