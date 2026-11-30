import { PrismaClient } from "@prisma/client";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../../../.env") });

const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Safely serializes PostgreSQL BIGINT paisa columns in JSON responses:
 * - Values within IEEE-754 exact integer range (+/- 9,007,199,254,740,991 paisa)
 *   serialize as exact JSON integers.
 * - Values outside safe integer range serialize as decimal strings so precision
 *   is never lost and JSON.stringify never throws on BigInt.
 */
export function serializeBigIntSafely(value: bigint): number | string {
  if (value >= MIN_SAFE_BIGINT && value <= MAX_SAFE_BIGINT) {
    return Number(value);
  }
  return value.toString();
}

(BigInt.prototype as unknown as { toJSON: () => number | string }).toJSON = function (this: bigint) {
  return serializeBigIntSafely(this);
};

export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === "test" ? ["error"] : ["error", "warn"],
  transactionOptions: {
    maxWait: 10_000,
    timeout: 30_000,
  },
});

export async function initDatabase(): Promise<void> {
  await prisma.$queryRawUnsafe("SELECT 1;");
}
