import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { formatBsDate } from "@vyaparos/bs-calendar";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../api/.env") });

const prisma = new PrismaClient();
const WORKER_INTERVAL_MS = Math.max(60_000, Number(process.env.WORKER_INTERVAL_MS ?? 15 * 60_000));
const WORKER_HEALTH_PORT = Number(process.env.WORKER_HEALTH_PORT ?? 4010);
const WORKER_HOST = process.env.WORKER_HOST ?? "0.0.0.0";

let lastSweepAt: string | null = null;
let lastSweepError: string | null = null;
let lastSweepSummary: {
  purgedOtps: number;
  purgedTokens: number;
  createdNotifications: number;
} = {
  purgedOtps: 0,
  purgedTokens: 0,
  createdNotifications: 0,
};

/**
 * VyaparOS Background Worker
 * 1. Purges expired OTP challenges (>24h old) and expired/revoked refresh tokens (>30d old).
 * 2. Scans active organizations for expiring business licenses (within 21 days) and creates alerts.
 */
export async function runOperationalSweep() {
  const now = new Date();
  const oneDayAgo = new Date(now.getTime() - 24 * 3600_000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 86_400_000);
  const soonDate = new Date(now.getTime() + 21 * 86_400_000);

  const [purgedOtps, purgedTokens] = await Promise.all([
    prisma.oTPVerification.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: oneDayAgo } }, { verifiedAt: { lt: oneDayAgo } }],
      },
    }),
    prisma.refreshToken.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: thirtyDaysAgo } }, { revokedAt: { lt: thirtyDaysAgo } }],
      },
    }),
  ]);

  const orgs = await prisma.organization.findMany({
    where: { isSuspended: false },
    select: { id: true },
  });

  let createdNotifications = 0;
  for (const org of orgs) {
    const expiringLicenses = await prisma.license.findMany({
      where: {
        organizationId: org.id,
        expiryDate: { lte: soonDate, gt: now },
      },
    });

    for (const lic of expiringLicenses) {
      const existing = await prisma.notification.findFirst({
        where: {
          organizationId: org.id,
          eventType: "LICENSE_EXPIRY",
          title: { contains: lic.licenseNumber },
        },
      });
      if (!existing) {
        await prisma.notification.create({
          data: {
            organizationId: org.id,
            severity: "WARNING",
            eventType: "LICENSE_EXPIRY",
            title: `License Renewal Due: ${lic.title} (${lic.licenseNumber})`,
            message: `Expires on ${formatBsDate(lic.expiryDate, { locale: "en", format: "long" })}.`,
            actionUrl: "/licenses",
          },
        });
        createdNotifications += 1;
      }
    }
  }

  lastSweepAt = new Date().toISOString();
  lastSweepError = null;
  lastSweepSummary = {
    purgedOtps: purgedOtps.count,
    purgedTokens: purgedTokens.count,
    createdNotifications,
  };
  return lastSweepSummary;
}

function renderWorkerLaunchpadHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VyaparOS Nepal — Platform Hub & Background Worker (:4010)</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.5;
      padding: 24px 16px;
    }
    .wrap { max-width: 960px; margin: 0 auto; }
    .hero {
      background: linear-gradient(135deg, #0f172a 0%, #0f4c81 100%);
      color: #ffffff;
      border-radius: 16px;
      padding: 24px;
      margin-bottom: 20px;
      box-shadow: 0 10px 25px rgba(15, 23, 42, 0.12);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: rgba(16, 185, 129, 0.2);
      border: 1px solid rgba(52, 211, 153, 0.45);
      color: #a7f3d0;
      font-size: 12px;
      font-weight: 700;
      padding: 3px 10px;
      border-radius: 999px;
      margin-bottom: 10px;
    }
    .dot { width: 8px; height: 8px; border-radius: 999px; background: #34d399; }
    h1 { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
    .sub { color: #cbd5e1; font-size: 13px; margin-top: 4px; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(290px, 1fr));
      gap: 16px;
      margin-bottom: 20px;
    }
    .card {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 20px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 14px;
      box-shadow: 0 2px 8px rgba(15, 23, 42, 0.04);
    }
    .tag {
      display: inline-block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      padding: 2px 8px;
      border-radius: 6px;
      margin-bottom: 6px;
    }
    .tag-cust { background: #dcfce7; color: #166534; }
    .tag-seller { background: #dbeafe; color: #1e40af; }
    .card h2 { font-size: 17px; font-weight: 800; color: #0f172a; }
    .card p { font-size: 13px; color: #475569; margin-top: 4px; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      text-decoration: none;
      font-size: 13px;
      font-weight: 700;
      padding: 10px 16px;
      border-radius: 10px;
      border: none;
      cursor: pointer;
      transition: opacity 0.15s;
    }
    .btn:hover { opacity: 0.92; }
    .btn-cust { background: #059669; color: #ffffff; }
    .btn-seller { background: #0f4c81; color: #ffffff; }
    .btn-dark { background: #0f172a; color: #ffffff; font-size: 12px; padding: 8px 14px; }
    .panel {
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 14px;
      padding: 18px 20px;
    }
    .panel-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 14px;
    }
    .panel-head h3 { font-size: 15px; font-weight: 700; }
    .stats {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
    }
    .stat {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 10px;
      padding: 12px;
    }
    .stat-label { font-size: 11px; color: #64748b; font-weight: 600; text-transform: uppercase; }
    .stat-val { font-size: 15px; font-weight: 800; color: #0f172a; margin-top: 3px; word-break: break-word; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hero">
      <div class="badge"><span class="dot"></span> Port 4010 Active • Background Worker & Platform Hub</div>
      <h1>VyaparOS Nepal — 2-Website Architecture & Worker Monitor</h1>
      <p class="sub">Open either standalone website below, or inspect real-time background maintenance sweeps (OTP cleanup & license renewal alerts).</p>
    </div>

    <div class="grid">
      <div class="card">
        <div>
          <span class="tag tag-cust">Website 1 • Port 5173</span>
          <h2>VyaparMart — Customer Shopping Website</h2>
          <p>Daraz / Blinkit style consumer marketplace with live OpenStreetMap shop locator, express cart, delivery pin & instant customer VAT bills.</p>
        </div>
        <a id="custLink" class="btn btn-cust" href="#" target="_blank" rel="noopener noreferrer">
          Open Customer Website (:5173) ↗
        </a>
      </div>

      <div class="card">
        <div>
          <span class="tag tag-seller">Website 2 • Port 5174</span>
          <h2>VyaparOS Seller Center — Shopkeeper Website</h2>
          <p>Merchant ERP with 2-step Gmail OTP registration, Counter POS, Incoming Online Orders + Bill Printing (A4 / 80mm Thermal), & Accounting.</p>
        </div>
        <a id="sellerLink" class="btn btn-seller" href="#" target="_blank" rel="noopener noreferrer">
          Open Shopkeeper Website (:5174) ↗
        </a>
      </div>
    </div>

    <div class="panel">
      <div class="panel-head">
        <h3>Background Worker Telemetry (vyaparos-worker :4010)</h3>
        <button id="sweepBtn" class="btn btn-dark" type="button">Run Maintenance Sweep Now</button>
      </div>
      <div class="stats">
        <div class="stat">
          <div class="stat-label">Worker Status</div>
          <div class="stat-val" id="stStatus">Checking...</div>
        </div>
        <div class="stat">
          <div class="stat-label">Last Sweep Time</div>
          <div class="stat-val" id="stTime">—</div>
        </div>
        <div class="stat">
          <div class="stat-label">Expired OTPs Purged</div>
          <div class="stat-val" id="stOtps">0</div>
        </div>
        <div class="stat">
          <div class="stat-label">License Alerts Created</div>
          <div class="stat-val" id="stAlerts">0</div>
        </div>
      </div>
    </div>
  </div>

  <script>
    (function () {
      var loc = window.location;
      var m = loc.hostname.match(/^(\\d+)-(.+)$/);
      var custUrl = m ? loc.protocol + "//5173-" + m[2] : loc.protocol + "//" + loc.hostname + ":5173";
      var sellerUrl = m ? loc.protocol + "//5174-" + m[2] : loc.protocol + "//" + loc.hostname + ":5174";
      document.getElementById("custLink").href = custUrl;
      document.getElementById("sellerLink").href = sellerUrl;

      function loadHealth() {
        fetch("/health")
          .then(function (r) { return r.json(); })
          .then(function (d) {
            document.getElementById("stStatus").textContent = (d.status || "ok").toUpperCase();
            document.getElementById("stTime").textContent = d.lastSweepAt ? new Date(d.lastSweepAt).toLocaleTimeString() : "Running initial sweep...";
            if (d.summary) {
              document.getElementById("stOtps").textContent = String(d.summary.purgedOtps ?? 0);
              document.getElementById("stAlerts").textContent = String(d.summary.createdNotifications ?? 0);
            }
          })
          .catch(function () {
            document.getElementById("stStatus").textContent = "ERROR";
          });
      }

      document.getElementById("sweepBtn").addEventListener("click", function () {
        var btn = document.getElementById("sweepBtn");
        btn.textContent = "Running Sweep...";
        btn.disabled = true;
        fetch("/sweep", { method: "POST" })
          .then(function () { return loadHealth(); })
          .finally(function () {
            btn.textContent = "Run Maintenance Sweep Now";
            btn.disabled = false;
          });
      });

      loadHealth();
      setInterval(loadHealth, 10000);
    })();
  </script>
</body>
</html>`;
}

async function main() {
  const runOnce = process.argv.includes("--once");

  if (runOnce) {
    const summary = await runOperationalSweep();
    process.stdout.write(`${JSON.stringify({ event: "worker.sweep.completed", ...summary })}\n`);
    await prisma.$disconnect();
    return;
  }

  const executeCycle = async () => {
    try {
      const summary = await runOperationalSweep();
      process.stdout.write(`${JSON.stringify({ event: "worker.sweep.ok", at: lastSweepAt, ...summary })}\n`);
    } catch (err) {
      lastSweepError = err instanceof Error ? err.message : "Unknown worker error";
      process.stderr.write(`${JSON.stringify({ event: "worker.sweep.error", error: lastSweepError })}\n`);
    }
  };

  const healthServer = http.createServer((req, res) => {
    const reqPath = (req.url ?? "/").split("?")[0];

    if (req.method === "GET" && reqPath === "/health") {
      const healthy = lastSweepError === null;
      res.writeHead(healthy ? 200 : 503, { "Content-Type": "application/json; charset=utf-8" });
      res.end(
        JSON.stringify({
          status: healthy ? "ok" : "degraded",
          service: "vyaparos-worker",
          lastSweepAt,
          lastSweepError,
          summary: lastSweepSummary,
        })
      );
      return;
    }

    if (req.method === "POST" && reqPath === "/sweep") {
      void executeCycle().then(() => {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            status: lastSweepError === null ? "ok" : "degraded",
            lastSweepAt,
            summary: lastSweepSummary,
          })
        );
      });
      return;
    }

    if (req.method === "GET" && (reqPath === "/" || reqPath === "/index.html")) {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(renderWorkerLaunchpadHtml());
      return;
    }

    res.writeHead(302, { Location: "/" });
    res.end();
  });

  healthServer.listen(WORKER_HEALTH_PORT, WORKER_HOST, () => {
    process.stdout.write(
      `${JSON.stringify({
        event: "worker.http.listening",
        host: WORKER_HOST,
        port: WORKER_HEALTH_PORT,
      })}\n`
    );
  });

  await executeCycle();
  const timer = setInterval(() => {
    void executeCycle();
  }, WORKER_INTERVAL_MS);

  const shutdown = async (signal: string) => {
    clearInterval(timer);
    process.stdout.write(`${JSON.stringify({ event: "worker.shutdown", signal })}\n`);
    healthServer.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

if (process.argv[1]?.endsWith("index.ts") || process.argv[1]?.endsWith("index.js")) {
  void main();
}
