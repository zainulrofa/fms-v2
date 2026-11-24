const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";

export function isAllowedProxyRequest(method: string, path: string[]): boolean {
  const normalizedMethod = method.toUpperCase();
  const value = path.join("/").toLowerCase();

  if (value === "auth/profile") return normalizedMethod === "GET";
  if (value === "households") return normalizedMethod === "GET" || normalizedMethod === "POST";
  if (value === "households/invitations") return normalizedMethod === "GET";
  if (new RegExp(`^households/invitations/${uuid}/(accept|reject)$`, "i").test(value)) return normalizedMethod === "PATCH";
  if (new RegExp(`^households/${uuid}$`, "i").test(value)) return normalizedMethod === "GET" || normalizedMethod === "PATCH";
  if (new RegExp(`^households/${uuid}/members$`, "i").test(value)) return normalizedMethod === "GET" || normalizedMethod === "POST";
  if (new RegExp(`^households/${uuid}/members/${uuid}$`, "i").test(value)) return normalizedMethod === "DELETE";
  return false;
}

export function hasSensitiveProxyQuery(searchParams: URLSearchParams): boolean {
  const sensitiveNames = new Set(["token", "accesstoken", "refreshtoken", "authorization", "session", "sessionid"]);
  return Array.from(searchParams.keys()).some((key) =>
    sensitiveNames.has(key.toLowerCase().replace(/[^a-z]/g, "")),
  );
}
