// serve_h2.mjs — serve a build of the app the way production does, for measuring (tools/perf/README.md).
//
//   node tools/perf/serve_h2.mjs <port> <app dir> <data dir>
//
// Production is HTTP/2 with gzip level 6 (common-bible-server's nginx). scripts/serve.py is HTTP/1.1 without
// compression on localhost, where the browser opens six connections and sw.js answers network-first (IS_DEV), so its
// load times say nothing about production's. measure.py opens this server as https://perf.test:<port>.
import crypto from "node:crypto";
import fs from "node:fs";
import http2 from "node:http2";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";

const [port, root, data] = process.argv.slice(2);
if (!port || !root || !data) {
  console.error("usage: node tools/perf/serve_h2.mjs <port> <app dir> <data dir>");
  process.exit(2);
}
if (!fs.existsSync(path.join(root, "index.html"))) {
  console.error(`${root} 폴더에 index.html이 없다`);
  process.exit(2);
}

const TYPES = {
  ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json", ".png": "image/png", ".webp": "image/webp",
  ".ico": "image/x-icon",
};
const TEXT = new Set([".js", ".css", ".json", ".html", ".svg", ".webmanifest"]);

/** A throwaway certificate for perf.test; the measuring browser ignores certificate errors. */
function certificate() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `perf-${crypto.randomUUID()}-`));
  const [key, cert] = [path.join(dir, "key.pem"), path.join(dir, "cert.pem")];
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2",
    "-subj", "/CN=perf.test"], { stdio: "ignore" });
  const pair = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  fs.rmSync(dir, { recursive: true });
  return pair;
}

/** The file for a path; an address of the app (no extension) gets index.html, like nginx's try_files. @param {string} p */
function fileFor(p) {
  const [base, rest] = p.startsWith("/data/") ? [data, p.slice("/data/".length)] : [root, p.slice(1)];
  const file = path.resolve(base, rest);
  if (file !== path.resolve(base) && !file.startsWith(path.resolve(base) + path.sep)) return null;
  if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  return path.extname(p) ? null : path.join(root, "index.html");
}

/** Compressed once and kept until the file changes, so compressing is not part of the measured time after the first request. */
const kept = new Map();
/** @param {string} p */
function answer(p) {
  const file = fileFor(p);
  if (!file) return null;
  const { mtimeMs, size } = fs.statSync(file);
  const stamp = `${mtimeMs}-${size}`;
  if (kept.get(file)?.stamp !== stamp) {
    const ext = path.extname(file);
    const raw = fs.readFileSync(file);
    kept.set(file, {
      stamp,
      body: TEXT.has(ext) ? zlib.gzipSync(raw, { level: 6 }) : raw,
      headers: { "content-type": TYPES[ext] ?? "application/octet-stream", ...(TEXT.has(ext) ? { "content-encoding": "gzip" } : {}) },
    });
  }
  return kept.get(file);
}

/** The path of a request, or null when its percent-encoding is broken. @param {string} address */
function pathOf(address) {
  try { return decodeURIComponent(address.split("?")[0]); } catch { return null; }
}

http2.createSecureServer(certificate()).on("stream", (stream, headers) => {
  stream.on("error", () => {});   // the page went away
  const asked = pathOf(headers[":path"] ?? "/");
  let found = null;
  try { found = asked === null ? null : answer(asked); } catch (e) { console.error(e instanceof Error ? e.message : e); }   // the copy is being rebuilt
  if (!found) {
    stream.respond({ ":status": 404 });
    stream.end();
    return;
  }
  stream.respond({ ":status": 200, "cache-control": "no-cache, must-revalidate", "content-length": found.body.length, ...found.headers });
  stream.end(found.body);
}).listen(Number(port), "127.0.0.1", () => console.log(`https://perf.test:${port} (measure.py만 연다)`));
