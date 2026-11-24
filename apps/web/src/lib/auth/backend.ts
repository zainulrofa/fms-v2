import "server-only";

export class BackendConfigurationError extends Error {
  constructor() { super("Invalid backend configuration"); this.name = "BackendConfigurationError"; }
}

export function backendUrl(path: string) {
  const base = process.env.API_BASE_URL;
  if (!base) throw new BackendConfigurationError();
  let url: URL;
  try { url = new URL(base); } catch { throw new BackendConfigurationError(); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new BackendConfigurationError();
  return new URL(path.replace(/^\/+/, ""), `${url.toString().replace(/\/+$/, "")}/`);
}
