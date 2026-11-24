import "server-only";
import { backendUrl } from "@/lib/auth/backend";
import { getAuthSession } from "@/lib/auth/session";
import { apiRequest, type ApiRequestOptions } from "./request";
import { ApiError, getDefaultHttpErrorMessage } from "./errors";

export async function serverApiRequest<T>(path: string, options?: ApiRequestOptions) {
  let session;
  try { session = await getAuthSession(); }
  catch {
    throw new ApiError("Layanan autentikasi tidak tersedia.", "network");
  }

  const headers = new Headers(options?.headers);
  headers.delete("Authorization");
  if (session.accessToken) headers.set("Authorization", `Bearer ${session.accessToken}`);

  try {
    return await apiRequest<T>(backendUrl("").href, path, {
      ...options,
      headers,
      cache: options?.cache ?? "no-store",
      redirect: "error",
      signal: options?.signal ?? AbortSignal.timeout(10_000),
    });
  } catch (error) {
    if (error instanceof ApiError) {
      const message = error.status
        ? getDefaultHttpErrorMessage(error.status)
        : "Layanan backend tidak tersedia. Coba kembali beberapa saat lagi.";
      throw new ApiError(message, error.kind, error.status);
    }
    throw new ApiError("Layanan backend tidak tersedia.", "network");
  }
}
