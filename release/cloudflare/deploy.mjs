// SPDX-License-Identifier: MIT OR Apache-2.0
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { filesIn, paths, readJson, root, verify } from "../verify.mjs";

const assetLimit = 25 * 1024 * 1024;
const largeFileTypes = { ".wasm": "application/wasm" };
const beta = process.argv.includes("--beta");
const largeFiles = { bucket: "capycanvas-downloads", prefix: beta ? "beta" : "editor", origin: "https://downloads.capycanvas.art" };
const brotli = { params: { [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_LGWIN]: constants.BROTLI_MAX_WINDOW_BITS } };
const { config: source, doc: site, manifest } = paths(beta);
const assets = join(root, ".release-work/cloudflare-assets");
const compressed = join(root, ".release-work/cloudflare-large");
const config = join(root, "release/cloudflare", beta ? "beta.jsonc" : "wrangler.jsonc");
const wrangler = (...args) => execFileSync("npx", ["--yes", "wrangler@4.160.0", ...args, "--config", config], { stdio: "inherit" });
const web = process.env.CAPYCANVAS_WEB;
if (!web) throw new Error("Set CAPYCANVAS_WEB to a capycanvas-web checkout");

console.log(verify(site, readJson(manifest), readJson(source)));
rmSync(assets, { recursive: true, force: true });
rmSync(compressed, { recursive: true, force: true });
const redirects = [], uploaded = [];
for (const path of filesIn(site)) {
  const file = join(site, path);
  if (statSync(file).size <= assetLimit) {
    mkdirSync(dirname(join(assets, path)), { recursive: true });
    cpSync(file, join(assets, path));
    continue;
  }
  const type = largeFileTypes[extname(path)];
  if (!type || !/\.[a-f0-9]{20}\.[a-z0-9]+$/.test(path)) throw new Error(`Cannot serve large file from R2: ${path}`);
  const upload = join(compressed, path);
  mkdirSync(dirname(upload), { recursive: true });
  writeFileSync(upload, brotliCompressSync(readFileSync(file), brotli));
  const key = `${largeFiles.prefix}/${path}`;
  uploaded.push(key);
  wrangler("r2", "object", "put", `${largeFiles.bucket}/${key}`, "--remote", "--file", upload, "--content-type", type, "--content-encoding", "br", "--cache-control", "public, max-age=31536000, immutable");
  redirects.push(`/${path} ${largeFiles.origin}/${key} 302`);
}
writeFileSync(join(assets, "_redirects"), redirects.map((line) => `${line}\n`).join(""));
if (beta) writeFileSync(join(assets, "_headers"), "/*\n  X-Robots-Tag: noindex\n");
const allowDownloads = () => execFileSync("node", [join(web, "site/scripts/allow-downloads.mjs")], { stdio: "inherit" });
allowDownloads();
wrangler("deploy");
if (beta) {
  const stale = (await bucketKeys(`${largeFiles.prefix}/`)).filter((key) => !uploaded.includes(key));
  for (const key of stale) wrangler("r2", "object", "delete", `${largeFiles.bucket}/${key}`, "--remote");
  if (stale.length) allowDownloads();
}

async function bucketKeys(prefix) {
  const { CLOUDFLARE_API_TOKEN: token, CLOUDFLARE_ACCOUNT_ID: account } = process.env;
  const keys = [];
  let cursor = "";
  do {
    const query = new URLSearchParams({ prefix, per_page: "1000", ...(cursor && { cursor }) });
    const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${largeFiles.bucket}/objects?${query}`, { headers: { authorization: `Bearer ${token}` } });
    const body = await response.json();
    if (!body.success) throw new Error(`Listing ${prefix} failed with ${response.status}: ${JSON.stringify(body.errors)}`);
    keys.push(...body.result.map((object) => object.key));
    cursor = body.result_info?.is_truncated ? body.result_info.cursor : "";
  } while (cursor);
  return keys;
}
