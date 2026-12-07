// Loads the project's .env file during development (Node 21.7+ feature).
// In production the start script (scripts/start-production.ps1) loads .env.production instead, and
// .env (your TEST settings) is deliberately NOT loaded, so test keys can never leak into the live app.
import fs from "node:fs";

if (process.env.NODE_ENV !== "production" && fs.existsSync(".env")) {
  try {
    process.loadEnvFile(".env");
  } catch (err) {
    console.warn("[env] could not load .env", err);
  }
}

export {};
