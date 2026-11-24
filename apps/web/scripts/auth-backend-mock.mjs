import { createServer } from "node:http";

const host = "127.0.0.1";
const port = Number(process.env.AUTH_MOCK_PORT ?? 3198);
const server = createServer((req, res) => {
  if (req.method !== "POST" || !["/auth/login", "/auth/register", "/auth/refresh", "/auth/logout"].includes(req.url)) {
    res.writeHead(404).end();
    return;
  }
  let raw = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => {
    let body;
    try { body = raw ? JSON.parse(raw) : {}; } catch { res.writeHead(400).end(); return; }
    if (req.url === "/auth/logout") {
      const authorization = req.headers.authorization;
      if (authorization === "Bearer logout-invalid-access-token") {
        res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ message: "Unauthorized" })); return;
      }
      if (authorization === "Bearer logout-error-access-token") {
        res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ message: "synthetic backend detail" })); return;
      }
      if (authorization === "Bearer logout-timeout-access-token") { req.socket.destroy(); return; }
      if (authorization === "Bearer logout-malformed-access-token") {
        res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ unexpected: true })); return;
      }
      res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({ message: "Logout berhasil" })); return;
    }
    if (req.url === "/auth/refresh") {
      switch (body.refreshToken) {
        case "invalid-refresh-token":
        case "expired-refresh-token":
        case "reused-refresh-token":
          res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ message: "Refresh token tidak valid" })); return;
        case "error-refresh-token":
          res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ message: "synthetic backend detail" })); return;
        case "timeout-refresh-token": req.socket.destroy(); return;
        case "malformed-refresh-token":
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ accessToken: "synthetic-access-token" })); return;
        case "large-refresh-token":
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
            accessToken: "A".repeat(9000), refreshToken: "R".repeat(9000), tokenType: "Bearer", expiresIn: 900,
          })); return;
        case "rotated-refresh-token":
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
            accessToken: "second-rotated-access-token", refreshToken: "second-rotated-refresh-token", tokenType: "Bearer", expiresIn: 900,
          })); return;
        default:
          res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
            accessToken: "rotated-access-token", refreshToken: "rotated-refresh-token", tokenType: "Bearer", expiresIn: 900,
          })); return;
      }
    }
    if (req.url === "/auth/register") {
      switch (body.email) {
        case "taken@example.test": res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ message: "Email sudah terdaftar" })); return;
        case "error@example.test": res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ message: "synthetic backend detail" })); return;
        case "timeout@example.test": req.socket.destroy(); return;
        default:
          res.writeHead(201, { "content-type": "application/json" }).end(JSON.stringify({
            message: "Registrasi berhasil",
            user: { id: "synthetic-user", name: body.name, email: body.email, createdAt: "2026-01-01T00:00:00.000Z" },
          }));
          return;
      }
    }
    switch (body.email) {
      case "wrong@example.test": res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ message: "synthetic auth failure" })); return;
      case "error@example.test": res.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ message: "synthetic backend detail" })); return;
      case "timeout@example.test": return;
      case "large@example.test":
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          accessToken: "A".repeat(9000), refreshToken: "R".repeat(9000), tokenType: "Bearer", expiresIn: 900,
          user: { id: "synthetic-user", name: "Synthetic User", email: "large@example.test" },
        }));
        return;
      default:
        const refreshToken = body.email === "refresh-invalid@example.test" ? "invalid-refresh-token"
          : body.email === "refresh-expired@example.test" ? "expired-refresh-token"
          : body.email === "refresh-reused@example.test" ? "reused-refresh-token"
            : body.email === "refresh-error@example.test" ? "error-refresh-token"
              : body.email === "refresh-timeout@example.test" ? "timeout-refresh-token"
                : body.email === "refresh-malformed@example.test" ? "malformed-refresh-token"
                  : body.email === "refresh-large@example.test" ? "large-refresh-token"
                    : "synthetic-refresh-token";
        const accessToken = body.email === "logout-invalid@example.test" ? "logout-invalid-access-token"
          : body.email === "logout-error@example.test" ? "logout-error-access-token"
            : body.email === "logout-timeout@example.test" ? "logout-timeout-access-token"
              : body.email === "logout-malformed@example.test" ? "logout-malformed-access-token"
                : "synthetic-access-token";
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
          accessToken, refreshToken, tokenType: "Bearer", expiresIn: 900,
          user: { id: "synthetic-user", name: "Synthetic User", email: body.email },
        }));
    }
  });
});
server.listen(port, host, () => process.stdout.write(`Auth mock listening on ${host}:${port}\n`));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.close(() => process.exit(0)));
