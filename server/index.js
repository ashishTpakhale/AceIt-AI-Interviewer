import "dotenv/config";
import { createServer } from "node:http";
import mongoose from "mongoose";
import { createApp } from "./app.js";
import connectDb from "./config/connectDb.js";
import { readConfig } from "./config/runtime.js";

async function start() {
  let config;
  try {
    config = readConfig();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }

  let ready = false;
  let stopping = false;
  const server = createServer(
    { requestTimeout: 35_000, headersTimeout: 15_000, keepAliveTimeout: 5_000 },
    createApp(config, () => ready && mongoose.connection.readyState === 1),
  );
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    ready = false;
    const deadline = setTimeout(() => {
      server.closeAllConnections();
      process.exit(1);
    }, 45_000);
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
    if (stopping) {
      await mongoose.disconnect();
      return;
    }
    ready = true;
    server.listen(config.port, () => console.log(`API listening on port ${config.port}.`));
  } catch {
    if (!stopping) {
      console.error("MongoDB startup checks failed. Check connectivity, transaction support, and indexes.");
      process.exitCode = 1;
      shutdown();
    }
  }
}

await start();
