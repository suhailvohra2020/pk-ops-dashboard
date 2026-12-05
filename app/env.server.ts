// Loads the project's .env file during development (Node 21.7+ feature).
// In production your host (Render/Railway) sets environment variables instead, and there is no .env file.
import fs from "node:fs";

if (fs.existsSync(".env")) {
  try {
    process.loadEnvFile(".env");
  } catch (err) {
    console.warn("[env] could not load .env", err);
  }
}

export {};
