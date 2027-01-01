import "dotenv/config";
import { createServer } from "node:http";
import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import { createApp } from "./app.js";
import connectDb, { MongoStartupError } from "./config/connectDb.js";
import { readConfig } from "./config/runtime.js";
import { assertPaymentEnvironment, PaymentStartupError } from "./config/paymentEnvironment.js";
import { validateFirebaseServiceAccount } from "./services/firebase.service.js";

async function start() {
  let config;
  let clientDirectory;
  try {
    config = readConfig();
    if (config.production) {
      clientDirectory = fileURLToPath(new URL("../client/dist", import.meta.url));
      await access(join(clientDirectory, "index.html"), constants.R_OK).catch(() => {
        throw new Error("Client build is missing. Run npm --prefix client run build before starting production.");
      });
      if (process.env.RENDER === "true") {
        await validateFirebaseServiceAccount(process.env.GOOGLE_APPLICATION_CREDENTIALS, process.env.FIREBASE_PROJECT_ID);
      } else if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
        await access(process.env.GOOGLE_APPLICATION_CREDENTIALS, constants.R_OK).catch(() => {
          throw new Error("The Firebase Admin credentials file is unavailable.");
        });
      }
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  let ready = false;
  let stopping = false;
  // Render Free allows 30 seconds after SIGTERM. Leave time before its SIGKILL.
  const shutdownTimeoutMs = process.env.RENDER === "true" ? 25_000 : 45_000;
  const server = createServer(
    { requestTimeout: 35_000, headersTimeout: 15_000, keepAliveTimeout: 5_000 },
    createApp(config, () => ready && mongoose.connection.readyState === 1, clientDirectory),
  );
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    ready = false;
    const deadline = setTimeout(() => {
      server.closeAllConnections();
      process.exit(1);
    }, shutdownTimeoutMs);
    deadline.unref();
    const drained = server.listening ? new Promise((resolve) => server.close(resolve)) : Promise.resolve();
    void drained.then(() => mongoose.disconnect()).catch(() => {
      console.error("Could not close the MongoDB connection.");
      process.exitCode = 1;
    }).finally(() => clearTimeout(deadline));
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  server.on("error", () => {
    console.error("Could not start or run the HTTP server.");
    process.exitCode = 1;
    shutdown();
  });
  try {
    await connectDb(process.env.MONGODB_URL);
    await assertPaymentEnvironment(config.payment);
    if (stopping) {
      await mongoose.disconnect();
      return;
    }
    ready = true;
    server.listen(config.port, config.production ? "0.0.0.0" : undefined,
      () => console.log(`AceIt listening on port ${config.port}.`));
  } catch (error) {
    if (!stopping) {
      console.error((error instanceof MongoStartupError || error instanceof PaymentStartupError) ? error.message : "AceIt startup failed.");
      process.exitCode = 1;
      shutdown();
    }
  }
}

await start();
