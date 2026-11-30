/**
 * Upload the compiled Customer (:5173) and Seller (:5174) bundles into Supabase
 * Postgres (`public.web_assets`), where the `site` Edge Function serves them.
 *
 *   pnpm --filter @vyaparos/api exec tsx scripts/upload-web-assets.ts
 *
 * Run after every `vite build` — stale hashed assets of that portal are pruned.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const { prisma } = await import("../src/database/prisma.js");

const WEB_ROOT = path.resolve(here, "../../web");

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

interface PortalBuild {
  portal: "customer" | "seller";
  dir: string;
}

const builds: PortalBuild[] = [
  { portal: "customer", dir: path.join(WEB_ROOT, "dist-customer") },
  { portal: "seller", dir: path.join(WEB_ROOT, "dist-seller") },
];

function walk(dir: string, base = ""): Array<{ rel: string; abs: string }> {
  const out: Array<{ rel: string; abs: string }> = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...walk(abs, rel));
    else out.push({ rel, abs });
  }
  return out;
}

async function main() {
  let uploaded = 0;
  let bytes = 0;

  for (const build of builds) {
    if (!fs.existsSync(build.dir)) {
      console.warn(`skip ${build.portal}: ${build.dir} missing (run the vite build first)`);
      continue;
    }
    const files = walk(build.dir);
    const keep = new Set<string>();

    for (const file of files) {
      const key = `${build.portal}/${file.rel}`;
      const body = fs.readFileSync(file.abs);
      const ext = path.extname(file.rel).toLowerCase();
      const contentType = CONTENT_TYPES[ext] ?? "application/octet-stream";
      keep.add(key);
      await prisma.$executeRaw`
        INSERT INTO public.web_assets (path, portal, content_type, size_bytes, body, updated_at)
        VALUES (${key}, ${build.portal}, ${contentType}, ${body.length}, ${body}, now())
        ON CONFLICT (path) DO UPDATE
          SET content_type = EXCLUDED.content_type,
              size_bytes = EXCLUDED.size_bytes,
              body = EXCLUDED.body,
              updated_at = now()
      `;
      uploaded += 1;
      bytes += body.length;
    }

    // prune removed hashed chunks of this portal
    const existing = await prisma.$queryRaw<Array<{ path: string }>>`
      SELECT path FROM public.web_assets WHERE portal = ${build.portal}
    `;
    const stale = existing.map((r) => r.path).filter((p) => !keep.has(p));
    for (const p of stale) {
      await prisma.$executeRaw`DELETE FROM public.web_assets WHERE path = ${p}`;
    }
    console.log(
      `${build.portal}: ${keep.size} files uploaded, ${stale.length} stale pruned, ${(
        files.reduce((acc, f) => acc + fs.statSync(f.abs).size, 0) / 1024
      ).toFixed(0)} KiB`
    );
  }

  console.log(`TOTAL ${uploaded} objects (${(bytes / 1024).toFixed(0)} KiB) → public.web_assets`);
  await prisma.$disconnect();
}

main().catch(async (err) => {
  console.error(err);
  await prisma.$disconnect();
  process.exit(1);
});
