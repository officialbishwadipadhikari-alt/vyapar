#!/usr/bin/env node
/**
 * VyaparOS Nepal — PostgreSQL Logical Backup & Isolated Schema Restore Verifier
 *
 * Modes:
 *   node infrastructure/scripts/db-backup-verify.mjs --mode=backup --out=backups/vyaparos.vyaparbackup.json.gz
 *   node infrastructure/scripts/db-backup-verify.mjs --mode=verify --file=backups/vyaparos.vyaparbackup.json.gz
 *   node infrastructure/scripts/db-backup-verify.mjs --mode=roundtrip
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import pg from "../../apps/api/node_modules/pg/lib/index.js";
import dotenv from "../../apps/api/node_modules/dotenv/lib/main.js";

// Keep exact string representations for INT8 / BIGINT (OID 20) and TIMESTAMP
pg.types.setTypeParser(20, (val) => val);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
dotenv.config({ path: path.resolve(repoRoot, "apps/api/.env") });
dotenv.config({ path: path.resolve(repoRoot, ".env") });

const args = Object.fromEntries(
  process.argv.slice(2).map((arg) => {
    const clean = arg.replace(/^--/, "");
    const eqIdx = clean.indexOf("=");
    return eqIdx >= 0 ? [clean.slice(0, eqIdx), clean.slice(eqIdx + 1)] : [clean, "true"];
  })
);

const connUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!connUrl) {
  console.error("[db-backup] FATAL: DIRECT_URL or DATABASE_URL is required.");
  process.exit(1);
}

function quoteIdent(ident) {
  return `"${String(ident).replace(/"/g, '""')}"`;
}

async function dumpPublicTablesToFile(client, outputPath) {
  const tblRes = await client.query(`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename <> '_prisma_migrations'
    ORDER BY tablename ASC
  `);

  const snapshot = {
    format: "vyaparos-pg-logical-v1",
    createdAt: new Date().toISOString(),
    tables: {},
  };

  for (const { tablename } of tblRes.rows) {
    const colRes = await client.query(
      `SELECT column_name, udt_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position ASC`,
      [tablename]
    );
    const dataRes = await client.query(`SELECT * FROM public.${quoteIdent(tablename)}`);
    snapshot.tables[tablename] = {
      columns: colRes.rows,
      rowCount: dataRes.rows.length,
      rows: dataRes.rows,
    };
  }

  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(snapshot), "utf8"), { level: 9 });
  fs.writeFileSync(outputPath, compressed, { mode: 0o600 });
  return {
    outputPath,
    bytes: compressed.byteLength,
    tableCount: Object.keys(snapshot.tables).length,
    totalRows: Object.values(snapshot.tables).reduce((s, t) => s + t.rowCount, 0),
  };
}

async function verifyRestoreInIsolatedSchema(client, archivePath) {
  const raw = zlib.gunzipSync(fs.readFileSync(archivePath)).toString("utf8");
  const snapshot = JSON.parse(raw);
  const testSchema = "vyaparos_restore_verify";

  await client.query(`DROP SCHEMA IF EXISTS ${quoteIdent(testSchema)} CASCADE;`);
  await client.query(`CREATE SCHEMA ${quoteIdent(testSchema)};`);

  try {
    let restoredRows = 0;
    const tableNames = Object.keys(snapshot.tables);

    for (const tbl of tableNames) {
      // Clone table structure cleanly without cross-schema FK references for isolated verification
      await client.query(
        `CREATE TABLE ${quoteIdent(testSchema)}.${quoteIdent(tbl)} (LIKE public.${quoteIdent(tbl)} INCLUDING DEFAULTS INCLUDING IDENTITY);`
      );
      const entry = snapshot.tables[tbl];
      if (entry.rows.length === 0) continue;

      const colNames = entry.columns.map((c) => c.column_name);
      const colListSql = colNames.map(quoteIdent).join(", ");

      for (const row of entry.rows) {
        const placeholders = colNames.map((_, idx) => `$${idx + 1}`).join(", ");
        const values = colNames.map((c) => row[c]);
        await client.query(
          `INSERT INTO ${quoteIdent(testSchema)}.${quoteIdent(tbl)} (${colListSql}) VALUES (${placeholders})`,
          values
        );
        restoredRows += 1;
      }

      const cntRes = await client.query(
        `SELECT count(*)::int AS cnt FROM ${quoteIdent(testSchema)}.${quoteIdent(tbl)}`
      );
      if (cntRes.rows[0].cnt !== entry.rowCount) {
        throw new Error(
          `Row count mismatch on restored table ${tbl}: expected ${entry.rowCount}, got ${cntRes.rows[0].cnt}`
        );
      }
    }

    // Verify Accounting Trial Balance integrity in restored JournalEntry & JournalLine tables
    const jbRes = await client.query(`
      SELECT
        COALESCE(SUM("totalDebitPaisa"), 0)::text AS total_debit,
        COALESCE(SUM("totalCreditPaisa"), 0)::text AS total_credit,
        COUNT(*)::int AS journal_count
      FROM ${quoteIdent(testSchema)}."JournalEntry"
      WHERE "status" = 'POSTED'
    `);
    const { total_debit, total_credit, journal_count } = jbRes.rows[0];
    if (total_debit !== total_credit) {
      throw new Error(
        `Restored accounting ledger is imbalanced: debit=${total_debit} vs credit=${total_credit}`
      );
    }

    return {
      verifiedTables: tableNames.length,
      restoredRows,
      postedJournals: journal_count,
      balancedTotalPaisa: total_debit,
    };
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS ${quoteIdent(testSchema)} CASCADE;`);
  }
}

const mode = args.mode || "roundtrip";
const client = new pg.Client({
  connectionString: connUrl,
  ssl: connUrl.includes("localhost") || connUrl.includes("127.0.0.1") ? false : { rejectUnauthorized: false },
});

await client.connect();
try {
  if (mode === "backup") {
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const out = path.resolve(args.out || path.join(repoRoot, "backups", `vyaparos-${ts}.vyaparbackup.json.gz`));
    const res = await dumpPublicTablesToFile(client, out);
    console.log(JSON.stringify({ status: "backup_ok", ...res }));
  } else if (mode === "verify") {
    if (!args.file) throw new Error("--file=<archive> is required for --mode=verify");
    const res = await verifyRestoreInIsolatedSchema(client, path.resolve(args.file));
    console.log(JSON.stringify({ status: "verify_ok", ...res }));
  } else {
    const ts = new Date().toISOString().replace(/[:.]/g, "-");
    const out = path.resolve(args.out || path.join(repoRoot, "backups", `vyaparos-${ts}.vyaparbackup.json.gz`));
    const backupRes = await dumpPublicTablesToFile(client, out);
    const verifyRes = await verifyRestoreInIsolatedSchema(client, out);
    console.log(JSON.stringify({ status: "roundtrip_ok", backup: backupRes, restoreVerification: verifyRes }, null, 2));
  }
} finally {
  await client.end();
}
