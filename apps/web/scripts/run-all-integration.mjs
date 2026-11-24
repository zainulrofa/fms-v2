import { spawn } from "node:child_process";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, "..");

const mockPort = "3198";
const appPort = "3199";
const sessionSecret = "a".repeat(32);

console.log("Starting backend mock on port", mockPort);
const mockProcess = spawn(process.execPath, [resolve(__dirname, "auth-backend-mock.mjs")], {
  env: { ...process.env, AUTH_MOCK_PORT: mockPort },
  stdio: "inherit",
});

console.log("Starting Next.js server on port", appPort);
const nextBin = resolve(rootDir, "node_modules", "next", "dist", "bin", "next");
const appProcess = spawn(
  process.execPath,
  [nextBin, "dev", "--hostname", "127.0.0.1", "--port", appPort],
  {
    cwd: rootDir,
    env: {
      ...process.env,
      API_BASE_URL: `http://127.0.0.1:${mockPort}`,
      SESSION_SECRET: sessionSecret,
      APP_ORIGIN: `http://localhost:${appPort}`,
      NODE_ENV: "development",
    },
    stdio: "pipe",
  },
);

appProcess.stderr.on("data", (d) => process.stderr.write(d));

function cleanup() {
  try { appProcess.kill("SIGTERM"); } catch {}
  try { mockProcess.kill("SIGTERM"); } catch {}
}

process.on("SIGINT", () => { cleanup(); process.exit(1); });
process.on("SIGTERM", () => { cleanup(); process.exit(1); });

async function waitForServer(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Server at ${url} failed to start within ${timeoutMs}ms`);
}

async function runTestScript(scriptName) {
  console.log(`\n========================================`);
  console.log(`Running ${scriptName}...`);
  console.log(`========================================`);
  return new Promise((res, rej) => {
    const cp = spawn(process.execPath, [resolve(__dirname, scriptName)], {
      stdio: "inherit",
      env: process.env,
    });
    cp.on("close", (code) => {
      if (code === 0) {
        console.log(`✓ ${scriptName} passed`);
        res();
      } else {
        rej(new Error(`${scriptName} failed with code ${code}`));
      }
    });
  });
}

try {
  await waitForServer(`http://127.0.0.1:${appPort}/api/auth/csrf`);
  console.log("Next.js dev server is ready!");

  const scripts = [
    "auth-csrf.integration.mjs",
    "auth-login.integration.mjs",
    "auth-register.integration.mjs",
    "auth-refresh.integration.mjs",
    "auth-logout.integration.mjs",
    "api-proxy.integration.mjs",
  ];

  for (const script of scripts) {
    await runTestScript(script);
  }

  console.log("\n========================================");
  console.log("All HTTP integration test suites PASSED!");
  console.log("========================================\n");
  cleanup();
  process.exit(0);
} catch (error) {
  console.error("\nIntegration test suite failure:", error);
  cleanup();
  process.exit(1);
}
