import { NextRequest } from "next/server";
import { backendUrl } from "@/lib/auth/backend";
import { getAuthSession, SessionConfigurationError } from "@/lib/auth/session";
import { hasSensitiveProxyQuery, isAllowedProxyRequest } from "@/lib/api/proxy-policy";
import { verifyCsrfProtection } from "@/lib/security/csrf";

type RouteContext = { params: Promise<{ path: string[] }> };

const safeErrors: Record<number, string> = {
  400: "Data tidak valid. Periksa kembali input yang dikirim.",
  401: "Sesi tidak valid atau telah berakhir. Silakan login kembali.",
  403: "Anda tidak memiliki izin untuk melakukan tindakan ini.",
  404: "Data tidak ditemukan.",
  409: "Data sudah berubah atau bertentangan dengan permintaan ini.",
  422: "Data tidak valid. Periksa kembali input yang dikirim.",
  429: "Terlalu banyak permintaan. Coba kembali beberapa saat lagi.",
};

async function proxy(request: NextRequest, context: RouteContext) {
  const method = request.method.toUpperCase();
  const { path } = await context.params;

  if (!isAllowedProxyRequest(method, path)) {
    return Response.json({ error: "Endpoint tidak tersedia." }, { status: 404 });
  }
  if (hasSensitiveProxyQuery(request.nextUrl.searchParams)) {
    return Response.json({ error: "Credential tidak boleh dikirim melalui query." }, { status: 400 });
  }

  const csrf = verifyCsrfProtection(request);
  if (!csrf.valid) {
    return Response.json({ error: csrf.error }, { status: csrf.status });
  }

  let session;
  try { session = await getAuthSession(); }
  catch (error) {
    if (error instanceof SessionConfigurationError) {
      return Response.json({ error: "Layanan autentikasi tidak tersedia." }, { status: 503 });
    }
    return Response.json({ error: "Layanan autentikasi tidak tersedia." }, { status: 503 });
  }
  if (!session.accessToken) {
    return Response.json({ error: "Autentikasi diperlukan." }, { status: 401 });
  }

  let target: URL;
  try { target = backendUrl(path.join("/")); }
  catch {
    return Response.json({ error: "Layanan backend tidak tersedia." }, { status: 503 });
  }
  target.search = request.nextUrl.search;

  const headers = new Headers({
    Accept: request.headers.get("accept") ?? "application/json",
    Authorization: `Bearer ${session.accessToken}`,
  });
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);

  let upstream: Response;
  try {
    const body = method === "GET" ? undefined : await request.arrayBuffer();
    upstream = await fetch(target, {
      method,
      headers,
      body: body?.byteLength ? body : undefined,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return Response.json({ error: "Layanan backend tidak tersedia." }, { status: 503 });
  }

  if (!upstream.ok) {
    const status = upstream.status === 503 ? 503 : upstream.status >= 500 ? 502 : upstream.status;
    return Response.json(
      { error: safeErrors[status] ?? (status === 502
        ? "Layanan backend sementara tidak tersedia. Coba kembali beberapa saat lagi."
        : "Permintaan ke backend tidak dapat diproses.") },
      { status },
    );
  }

  const responseHeaders = new Headers({
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  const responseType = upstream.headers.get("content-type");
  if (responseType) responseHeaders.set("Content-Type", responseType);

  return new Response(upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
