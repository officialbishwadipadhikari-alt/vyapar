import { buildApp } from "./app.js";
import { verifyMailerConnection } from "./integrations/mailer.js";

const PORT = Number(process.env.PORT ?? 4000);
const HOST = process.env.HOST ?? "127.0.0.1";

async function start() {
  const app = await buildApp();

  const mailStatus = await verifyMailerConnection();
  if (mailStatus !== "ok") {
    app.log.warn(
      { mailStatus },
      "SMTP/Gmail connection check did not succeed at boot; /api/v1/ready will report mail=down until reachable"
    );
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, "Received shutdown signal — draining HTTP connections and closing Prisma pool");
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, "Error during graceful shutdown");
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  try {
    await app.listen({ port: PORT, host: HOST });
    app.log.info(
      {
        host: HOST,
        port: PORT,
        env: process.env.NODE_ENV ?? "development",
        paymentMode: process.env.PAYMENT_MODE ?? "sandbox",
      },
      "VyaparOS Nepal API listening"
    );
  } catch (err) {
    app.log.error({ err }, "Failed to bind VyaparOS API listener");
    process.exit(1);
  }
}

void start();
