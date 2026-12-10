import { config as loadDotenv } from "dotenv";
import { fileURLToPath } from "node:url";
import { buildApp } from "./server/app.js";

// Resolve from this module so workspace commands and built runs both load the monorepo root .env.
loadDotenv({ path: fileURLToPath(new URL("../../../.env", import.meta.url)) });

const host = process.env.API_HOST ?? "127.0.0.1";
const port = Number(process.env.API_PORT ?? 3001);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("API_PORT must be an integer between 1 and 65535");
}

const app = await buildApp();
try {
  await app.listen({ host, port });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}
