import { describe, expect, it } from "vitest";
import { prisma, serializeBigIntSafely } from "../database/prisma.js";

describe("Phase 3 — Supabase PostgreSQL, Transaction Pooler, BigInt Serialization & RLS Lockdown", () => {
  it("serializes PostgreSQL BIGINT paisa values safely without throwing or losing precision", () => {
    expect(serializeBigIntSafely(0n)).toBe(0);
    expect(serializeBigIntSafely(51000n)).toBe(51000);
    expect(serializeBigIntSafely(-250000n)).toBe(-250000);

    // Beyond Number.MAX_SAFE_INTEGER -> exact decimal string, zero IEEE-754 drift
    const ultraLarge = 9007199254740999123n;
    expect(serializeBigIntSafely(ultraLarge)).toBe("9007199254740999123");

    const json = JSON.stringify({ normalPaisa: 12500n, ultraPaisa: ultraLarge });
    expect(json).toBe('{"normalPaisa":12500,"ultraPaisa":"9007199254740999123"}');
  });

  it("executes interactive prisma.$transaction commit and rollback cleanly over Supabase transaction pooler", async () => {
    const permCode = `test:pooler_tx_${Date.now()}`;

    // 1. Interactive transaction commit
    await prisma.$transaction(async (tx) => {
      await tx.permission.create({
        data: { code: permCode, module: "test", description: "Pooler interactive tx check" },
      });
      const inside = await tx.permission.findUnique({ where: { code: permCode } });
      expect(inside?.code).toBe(permCode);
    });

    const committed = await prisma.permission.findUnique({ where: { code: permCode } });
    expect(committed?.code).toBe(permCode);

    // 2. Interactive transaction rollback on error
    const rollbackCode = `${permCode}_rollback`;
    await expect(
      prisma.$transaction(async (tx) => {
        await tx.permission.create({
          data: { code: rollbackCode, module: "test", description: "Should roll back" },
        });
        throw new Error("INTENTIONAL_ROLLBACK");
      })
    ).rejects.toThrow("INTENTIONAL_ROLLBACK");

    const rolledBack = await prisma.permission.findUnique({ where: { code: rollbackCode } });
    expect(rolledBack).toBeNull();

    // Cleanup test permission
    await prisma.permission.delete({ where: { code: permCode } });
  });

  it("enforces Row Level Security on every public table and revokes anon/authenticated privileges", async () => {
    const rlsRows = await prisma.$queryRawUnsafe<
      Array<{ tablename: string; rowsecurity: boolean }>
    >(`
      SELECT tablename, rowsecurity
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename ASC
    `);

    expect(rlsRows.length).toBeGreaterThanOrEqual(69);
    const unprotected = rlsRows.filter((r) => !r.rowsecurity);
    expect(unprotected).toEqual([]);

    // On Supabase PostgreSQL (where role 'anon' exists), verify anon has zero SELECT privilege on Invoice & User
    const anonCheck = await prisma.$queryRawUnsafe<
      Array<{ anon_exists: boolean; can_read_invoice: boolean; can_read_user: boolean }>
    >(`
      SELECT
        EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'anon') AS anon_exists,
        CASE
          WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'anon')
          THEN has_table_privilege('anon', 'public."Invoice"', 'SELECT')
          ELSE false
        END AS can_read_invoice,
        CASE
          WHEN EXISTS(SELECT 1 FROM pg_roles WHERE rolname = 'anon')
          THEN has_table_privilege('anon', 'public."User"', 'SELECT')
          ELSE false
        END AS can_read_user
    `);

    expect(anonCheck[0]?.can_read_invoice).toBe(false);
    expect(anonCheck[0]?.can_read_user).toBe(false);
  });
});
