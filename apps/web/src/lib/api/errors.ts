export type ApiErrorKind =
  | "validation"
  | "unauthorized"
  | "forbidden"
  | "not-found"
  | "conflict"
  | "rate-limited"
  | "server"
  | "unavailable"
  | "http"
  | "network"
  | "invalid-json";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly kind: ApiErrorKind,
    readonly status?: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export function getHttpErrorKind(status: number): ApiErrorKind {
  if (status === 400 || status === 422) return "validation";
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not-found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate-limited";
  if (status === 500) return "server";
  if ([502, 503, 504].includes(status)) return "unavailable";
  return "http";
}

export function getErrorMessage(details: unknown, fallback: string): string {
  if (typeof details === "string" && details.length > 0) return safeMessage(details, fallback);
  if (isRecord(details)) {
    const message = details.message;
    if (typeof message === "string") return safeMessage(message, fallback);
    if (Array.isArray(message)) {
      const messages = message.filter((item): item is string => typeof item === "string");
      if (messages.length > 0) return safeMessage(messages.join("; "), fallback);
    }
    const error = details.error;
    if (typeof error === "string") return safeMessage(error, fallback);
  }
  return fallback;
}

export function getDefaultHttpErrorMessage(status: number): string {
  if (status === 400 || status === 422) return "Data tidak valid. Periksa kembali input yang dikirim.";
  if (status === 401) return "Sesi tidak valid atau telah berakhir. Silakan login kembali.";
  if (status === 403) return "Anda tidak memiliki izin untuk melakukan tindakan ini.";
  if (status === 404) return "Data atau endpoint tidak ditemukan.";
  if (status === 409) return "Data sudah berubah atau bertentangan dengan permintaan ini.";
  if (status === 429) return "Terlalu banyak permintaan. Coba kembali beberapa saat lagi.";
  if (status === 500) return "Terjadi gangguan pada server.";
  if ([502, 503, 504].includes(status)) return "Layanan sementara tidak tersedia. Coba kembali beberapa saat lagi.";
  return "Permintaan tidak dapat diproses.";
}

function safeMessage(value: string, fallback: string): string {
  const message = value.trim();
  if (
    !message || message.length > 300 || /[\r\n<>]/.test(message) ||
    /\b(?:Bearer\s|access[_ -]?token|refresh[_ -]?token|SESSION_SECRET|JWT_SECRET|stack trace|internal|database|postgres|ECONN\w*|ENOTFOUND|EAI_AGAIN|TypeError|(?:Error|Exception):|Prisma|SQL| at [\w.[\]<>]+\s*\()/i.test(message)
  ) return fallback;
  return message;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
