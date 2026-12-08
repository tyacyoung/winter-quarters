import { createReadStream, statSync, type Stats } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, resolve, sep } from "node:path";

const MIME: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".mp3": "audio/mpeg",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** Absolute client build directory, or null when that path is missing. */
export function resolveClientDist(candidate: string | undefined): string | null {
  if (!candidate) return null;
  const root = resolve(candidate);
  try {
    return statSync(root).isDirectory() ? root : null;
  } catch {
    return null;
  }
}

/**
 * Serve a file from the Vite build, or the SPA shell for extension-less paths.
 * Returns false when this request should stay on the JSON API (including 404).
 */
export function serveClient(
  root: string,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (decoded.includes("\0")) return false;

  const rootAbs = resolve(root);
  const relative = decoded.replace(/^\/+/, "");
  const target = resolve(rootAbs, relative);
  if (!inside(rootAbs, target)) {
    res.writeHead(400, { "content-type": "text/plain; charset=utf-8" });
    res.end(req.method === "HEAD" ? undefined : "bad path");
    return true;
  }

  const file = statFile(target);
  if (file) {
    sendFile(req, res, target, file.size);
    return true;
  }

  if (relative.length === 0 || extname(relative) === "") {
    const indexPath = resolve(rootAbs, "index.html");
    const index = statFile(indexPath);
    if (index && inside(rootAbs, indexPath)) {
      sendFile(req, res, indexPath, index.size);
      return true;
    }
  }
  return false;
}

function inside(root: string, candidate: string): boolean {
  const base = root.endsWith(sep) ? root : root + sep;
  return candidate === root || candidate.startsWith(base);
}

function statFile(file: string): Stats | null {
  try {
    const stat = statSync(file);
    return stat.isFile() ? stat : null;
  } catch {
    return null;
  }
}

function sendFile(req: IncomingMessage, res: ServerResponse, file: string, size: number): void {
  const type = MIME[extname(file).toLowerCase()] ?? "application/octet-stream";
  const hashed = file.replaceAll("\\", "/").includes("/assets/");
  res.writeHead(200, {
    "content-type": type,
    "content-length": size,
    "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache",
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(file);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end();
  });
  stream.pipe(res);
}
