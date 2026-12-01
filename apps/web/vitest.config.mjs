import { fileURLToPath } from "node:url";

const vitestConfig = {
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    globals: true,
    include: ["src/**/*.spec.mjs"],
    // session-cookie.spec.mjs uses node:test and is executed with `node --test`.
    exclude: ["**/node_modules/**", "src/lib/auth/session-cookie.spec.mjs"],
  },
};

export default vitestConfig;
