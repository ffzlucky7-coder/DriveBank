/**
 * Self-contained Node worker_threads script running the authenticated localhost HTTP/WebDAV
 * bridge on its own OS thread, preventing synchronous Windows filesystem calls to H:\ from
 * deadlocking the loopback server event loop.
 */
export function getLoopbackWorkerSource(): string {
  return String.raw`"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const zlib = require("node:zlib");
const { pipeline } = require("node:stream/promises");
const { parentPort, workerData } = require("node:worker_threads");

const bridgeUsername = workerData.bridgeUsername;
const bridgePassword = workerData.bridgePassword;
let preferredPort = Number(workerData.preferredPort || 0);
let currentTarget = workerData.target || null;

const metrics = {
  listening: false,
  baseUrl: null,
  mode: currentTarget ? currentTarget.mode : null,
  upstreamBytesRead: 0,
  upstreamBytesWritten: 0,
  activeForegroundReads: 0,
  requestCount: 0,
  errorCount: 0,
  lastError: null,
};

const simVersions = new Map();
const httpAgent = new http.Agent({ keepAlive: true, maxSockets: 24 });
const httpsAgent = new https.Agent({ keepAlive: true, maxSockets: 24 });

let availableBytes = 0;
let lastRefillMs = Date.now();

async function throttleConsume(bytes, mbps) {
  if (!mbps || mbps <= 0) return;
  const rateBytesPerSec = (mbps * 1_000_000) / 8;
  const burstCap = Math.max(64 * 1024, rateBytesPerSec * 0.25);
  while (true) {
    const now = Date.now();
    const elapsedSec = Math.max(0, (now - lastRefillMs) / 1000);
    lastRefillMs = now;
    availableBytes = Math.min(burstCap, availableBytes + elapsedSec * rateBytesPerSec);
    const need = Math.min(bytes, burstCap);
    if (availableBytes >= need) {
      availableBytes -= need;
      return;
    }
    const waitMs = Math.min(250, Math.max(5, Math.ceil(((need - availableBytes) / rateBytesPerSec) * 1000)));
    await new Promise((r) => setTimeout(r, waitMs));
  }
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function stripLeadingDriveBankPrefix(vpath) {
  const clean = String(vpath || "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (clean === "/DriveBank") return "";
  if (clean.startsWith("/DriveBank/")) return clean.slice("/DriveBank/".length);
  return clean.replace(/^\/+/, "");
}

function encodeUrlPathSegments(relPath, isDir) {
  const parts = String(relPath || "").split("/").filter(Boolean).map((p) => encodeURIComponent(p));
  let out = parts.length > 0 ? "/" + parts.join("/") : "/";
  if (isDir && !out.endsWith("/")) out += "/";
  return out;
}

function rewriteRemotePath(rawReqUrl, authorizedVirtualPath) {
  const parsed = new URL(rawReqUrl || "/", "http://127.0.0.1");
  const prefix = stripLeadingDriveBankPrefix(authorizedVirtualPath);
  const cleanReqPath = decodeURIComponent(parsed.pathname).replace(/^\/+/, "");
  const joined = [prefix, cleanReqPath].filter(Boolean).join("/");
  const encodedSegments = joined.split("/").filter(Boolean).map((s) => encodeURIComponent(s));
  const webdavPath = encodedSegments.length > 0 ? "/webdav/" + encodedSegments.join("/") : "/webdav";
  return webdavPath + parsed.search;
}

function checkLocalAuth(req) {
  const auth = req.headers.authorization || "";
  if (!auth) return false;
  if (auth.startsWith("Basic ")) {
    try {
      const decoded = Buffer.from(auth.slice(6).trim(), "base64").toString("utf8");
      const sep = decoded.indexOf(":");
      if (sep < 0) return false;
      const u = decoded.slice(0, sep);
      const p = decoded.slice(sep + 1);
      return (
        u === bridgeUsername &&
        p.length === bridgePassword.length &&
        crypto.timingSafeEqual(Buffer.from(p), Buffer.from(bridgePassword))
      );
    } catch {
      return false;
    }
  }
  if (auth.startsWith("Bearer ")) {
    const tok = auth.slice(7).trim();
    return tok.length === bridgePassword.length && crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(bridgePassword));
  }
  return false;
}

function postMetrics() {
  parentPort.postMessage({ type: "metrics", metrics: { ...metrics } });
}

async function proxyRemoteWebDav(req, res, target) {
  const remoteBase = new URL(target.serverUrl);
  const upstreamPath = rewriteRemotePath(req.url || "/", target.authorizedVirtualPath);
  const isHttps = remoteBase.protocol === "https:";
  const mod = isHttps ? https : http;

  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) {
    if (v === undefined) continue;
    const lower = k.toLowerCase();
    if (lower === "host" || lower === "authorization" || lower === "connection" || lower === "accept-encoding") continue;
    if (lower === "destination" && typeof v === "string") {
      try {
        const destParsed = new URL(v, "http://127.0.0.1");
        const mapped = rewriteRemotePath(destParsed.pathname, target.authorizedVirtualPath);
        headers[k] = remoteBase.origin + mapped;
      } catch {
        headers[k] = v;
      }
    } else {
      headers[k] = v;
    }
  }
  headers["accept-encoding"] = "identity";
  headers["authorization"] = "Bearer " + target.hyperdiskToken;
  headers["x-hyperdisk-device-id"] = target.deviceId;
  headers["host"] = remoteBase.host;

  const prefixSub = stripLeadingDriveBankPrefix(target.authorizedVirtualPath);
  const prefixHref = prefixSub ? "/webdav/" + prefixSub.split("/").map(encodeURIComponent).join("/") : "/webdav";
  const hasBody = Boolean(req.headers["transfer-encoding"]) || Number(req.headers["content-length"] || 0) > 0;

  await new Promise((resolve, reject) => {
    const upReq = mod.request(
      {
        protocol: remoteBase.protocol,
        hostname: remoteBase.hostname,
        port: remoteBase.port || (isHttps ? 443 : 80),
        path: upstreamPath,
        method: req.method,
        headers,
        agent: isHttps ? httpsAgent : httpAgent,
      },
      (upRes) => {
        const statusCode = upRes.statusCode || 502;
        const outHeaders = {};
        for (const [hk, hv] of Object.entries(upRes.headers)) {
          if (hv !== undefined && hk.toLowerCase() !== "transfer-encoding") {
            outHeaders[hk] = hv;
          }
        }

        if (req.method === "PROPFIND" && statusCode === 207) {
          const chunks = [];
          upRes.on("data", (c) => chunks.push(c));
          upRes.on("end", () => {
            let rawBuf = Buffer.concat(chunks);
            const enc = String(upRes.headers["content-encoding"] || "").toLowerCase();
            try {
              if (enc.includes("gzip")) rawBuf = zlib.gunzipSync(rawBuf);
              else if (enc.includes("deflate")) rawBuf = zlib.inflateSync(rawBuf);
              else if (enc.includes("br")) rawBuf = zlib.brotliDecompressSync(rawBuf);
            } catch {
              // fallback to raw buffer if encoding header mislabeled plaintext XML
            }
            const xml = rawBuf.toString("utf8");
            const rewritten = xml.replace(/<D:href>([^<]+)<\/D:href>/g, (_m, hrefVal) => {
              let nextHref = hrefVal;
              if (nextHref.startsWith(prefixHref)) {
                nextHref = nextHref.slice(prefixHref.length) || "/";
              } else if (nextHref.startsWith("/webdav/")) {
                nextHref = nextHref.slice("/webdav".length);
              }
              if (!nextHref.startsWith("/")) nextHref = "/" + nextHref;
              return "<D:href>" + nextHref + "</D:href>";
            });
            delete outHeaders["content-length"];
            delete outHeaders["content-encoding"];
            outHeaders["content-length"] = String(Buffer.byteLength(rewritten, "utf8"));
            res.writeHead(statusCode, outHeaders);
            res.end(rewritten);
            resolve();
          });
          upRes.on("error", reject);
          return;
        }

        res.writeHead(statusCode, outHeaders);
        upRes.on("data", (c) => {
          metrics.upstreamBytesRead += c.length;
        });
        pipeline(upRes, res).then(resolve).catch(reject);
      }
    );

    upReq.on("error", reject);
    if (!hasBody) {
      req.resume();
      upReq.end();
    } else {
      req.on("data", (c) => {
        metrics.upstreamBytesWritten += c.length;
      });
      pipeline(req, upReq).catch((err) => {
        upReq.destroy(err);
        reject(err);
      });
    }
  });
}

function simResolvePath(rootDir, urlPath) {
  const cleanRel = decodeURIComponent(new URL(urlPath || "/", "http://127.0.0.1").pathname)
    .replace(/^\/+/, "")
    .replace(/\\/g, "/");
  const safeSegments = cleanRel.split("/").filter((s) => s && s !== "." && s !== "..");
  const absPath = path.resolve(rootDir, ...safeSegments);
  const resolvedRoot = path.resolve(rootDir);
  if (absPath !== resolvedRoot && !absPath.startsWith(resolvedRoot + path.sep)) {
    throw new Error("Path traversal blocked.");
  }
  return { absPath, relPosix: safeSegments.join("/") };
}

function simEtag(relPosix, st) {
  const ver = simVersions.get(relPosix) || 1;
  const h = crypto.createHash("sha1").update(relPosix).digest("hex").slice(0, 12);
  return '"sim-' + h + "-v" + ver + "-" + st.size + "-" + Math.trunc(st.mtimeMs) + '"';
}

async function serveSimCloudWebDav(req, res, target) {
  if (target.latencyMs && target.latencyMs > 0) {
    await new Promise((r) => setTimeout(r, target.latencyMs));
  }
  const method = (req.method || "GET").toUpperCase();
  if (method === "OPTIONS") {
    res.writeHead(200, {
      DAV: "1, 2",
      Allow: "OPTIONS, PROPFIND, GET, HEAD, PUT, MKCOL, MOVE, COPY, DELETE",
      "MS-Author-Via": "DAV",
    });
    res.end();
    return;
  }

  const { absPath, relPosix } = simResolvePath(target.rootDir, req.url || "/");

  if (method === "PROPFIND") {
    req.resume();
    if (!fs.existsSync(absPath)) {
      res.writeHead(404);
      res.end();
      return;
    }
    const depth = String(req.headers.depth || "1").toLowerCase();
    const st = fs.statSync(absPath);
    const responses = [];
    const pushEntry = (entryRel, entryStat) => {
      const isDir = entryStat.isDirectory();
      const href = encodeUrlPathSegments(entryRel, isDir);
      const name = entryRel ? path.posix.basename(entryRel) : "HyperDisk";
      const etag = isDir ? '"dir-' + entryRel + '"' : simEtag(entryRel, entryStat);
      const lenXml = isDir
        ? ""
        : "<D:getcontentlength>" + entryStat.size + "</D:getcontentlength><D:getcontenttype>application/octet-stream</D:getcontenttype>";
      responses.push(
        "<D:response><D:href>" + escapeXml(href) + "</D:href><D:propstat><D:prop>" +
          "<D:displayname>" + escapeXml(name) + "</D:displayname>" +
          "<D:resourcetype>" + (isDir ? "<D:collection/>" : "") + "</D:resourcetype>" +
          lenXml + "<D:getetag>" + escapeXml(etag) + "</D:getetag>" +
          "<D:getlastmodified>" + escapeXml(entryStat.mtime.toUTCString()) + "</D:getlastmodified>" +
          "</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>"
      );
    };
    pushEntry(relPosix, st);
    if (st.isDirectory() && depth !== "0") {
      for (const child of fs.readdirSync(absPath)) {
        try {
          const cAbs = path.join(absPath, child);
          const cRel = relPosix ? relPosix + "/" + child : child;
          pushEntry(cRel, fs.statSync(cAbs));
        } catch {}
      }
    }
    const body = '<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">' + responses.join("") + "</D:multistatus>";
    res.writeHead(207, { "Content-Type": "application/xml; charset=utf-8", "Content-Length": Buffer.byteLength(body) });
    res.end(body);
    return;
  }

  if (method === "MKCOL") {
    req.resume();
    fs.mkdirSync(absPath, { recursive: true });
    res.writeHead(201);
    res.end();
    return;
  }

  if (method === "PUT") {
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    const tmp = absPath + ".tmp." + process.pid;
    const ws = fs.createWriteStream(tmp);
    let written = 0;
    req.on("data", (c) => {
      written += c.length;
      metrics.upstreamBytesWritten += c.length;
    });
    await pipeline(req, ws);
    if (target.bandwidthMbps && written > 0) await throttleConsume(written, target.bandwidthMbps);
    fs.renameSync(tmp, absPath);
    simVersions.set(relPosix, (simVersions.get(relPosix) || 0) + 1);
    const st = fs.statSync(absPath);
    res.writeHead(201, { ETag: simEtag(relPosix, st) });
    res.end();
    return;
  }

  if (method === "GET" || method === "HEAD") {
    req.resume();
    if (!fs.existsSync(absPath) || fs.statSync(absPath).isDirectory()) {
      res.writeHead(404);
      res.end();
      return;
    }
    const st = fs.statSync(absPath);
    const etag = simEtag(relPosix, st);
    const lastMod = st.mtime.toUTCString();
    const inm = req.headers["if-none-match"];
    if (typeof inm === "string" && inm.trim() === etag) {
      res.writeHead(304, { ETag: etag, "Last-Modified": lastMod });
      res.end();
      return;
    }
    let start = 0;
    let end = st.size > 0 ? st.size - 1 : -1;
    let partial = false;
    const rangeHdr = typeof req.headers.range === "string" ? req.headers.range : undefined;
    if (rangeHdr && st.size > 0) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHdr.trim());
      if (m && (m[1] || m[2])) {
        if (!m[1]) {
          start = Math.max(0, st.size - Number(m[2]));
          end = st.size - 1;
        } else {
          start = Number(m[1]);
          end = m[2] ? Math.min(st.size - 1, Number(m[2])) : st.size - 1;
        }
        if (start >= st.size || start > end) {
          res.writeHead(416, { "Content-Range": "bytes */" + st.size, ETag: etag });
          res.end();
          return;
        }
        partial = true;
      }
    }
    const contentLen = st.size === 0 ? 0 : end - start + 1;
    const hdrs = {
      "Accept-Ranges": "bytes",
      ETag: etag,
      "Last-Modified": lastMod,
      "Content-Type": "application/octet-stream",
      "Content-Length": contentLen,
    };
    if (partial) hdrs["Content-Range"] = "bytes " + start + "-" + end + "/" + st.size;
    res.writeHead(partial ? 206 : 200, hdrs);
    if (method === "HEAD" || contentLen === 0) {
      res.end();
      return;
    }
    const rs = fs.createReadStream(absPath, { start, end, highWaterMark: 128 * 1024 });
    for await (const chunk of rs) {
      if (target.bandwidthMbps) await throttleConsume(chunk.length, target.bandwidthMbps);
      metrics.upstreamBytesRead += chunk.length;
      if (!res.write(chunk)) await new Promise((r) => res.once("drain", r));
    }
    res.end();
    return;
  }

  if (method === "MOVE" || method === "COPY") {
    req.resume();
    const destHdr = req.headers.destination;
    if (typeof destHdr !== "string" || !fs.existsSync(absPath)) {
      res.writeHead(typeof destHdr !== "string" ? 400 : 404);
      res.end();
      return;
    }
    const dest = simResolvePath(target.rootDir, destHdr);
    fs.mkdirSync(path.dirname(dest.absPath), { recursive: true });
    if (method === "MOVE") {
      if (fs.existsSync(dest.absPath)) fs.rmSync(dest.absPath, { recursive: true, force: true });
      fs.renameSync(absPath, dest.absPath);
    } else {
      fs.cpSync(absPath, dest.absPath, { recursive: true, force: true });
    }
    simVersions.set(dest.relPosix, (simVersions.get(dest.relPosix) || 0) + 1);
    res.writeHead(201);
    res.end();
    return;
  }

  if (method === "DELETE") {
    req.resume();
    if (!fs.existsSync(absPath)) {
      res.writeHead(404);
      res.end();
      return;
    }
    fs.rmSync(absPath, { recursive: true, force: true });
    res.writeHead(204);
    res.end();
    return;
  }

  res.writeHead(405);
  res.end();
}

const server = http.createServer(async (req, res) => {
  if (!checkLocalAuth(req)) {
    res.writeHead(401, { "WWW-Authenticate": 'Basic realm="DriveBank HyperDisk Loopback"' });
    res.end("Unauthorized");
    return;
  }
  if (!currentTarget) {
    res.writeHead(503);
    res.end("HyperDisk target unconfigured");
    return;
  }
  metrics.requestCount += 1;
  const isPrefetch = req.headers["x-hyperdisk-prefetch"] === "1";
  const isRead = req.method === "GET" || req.method === "HEAD";
  if (!isPrefetch && isRead) {
    metrics.activeForegroundReads += 1;
    parentPort.postMessage({ type: "foreground", activeCount: metrics.activeForegroundReads });
  }
  try {
    if (currentTarget.mode === "remote") {
      await proxyRemoteWebDav(req, res, currentTarget);
    } else {
      await serveSimCloudWebDav(req, res, currentTarget);
    }
  } catch (err) {
    metrics.errorCount += 1;
    metrics.lastError = err && err.message ? err.message : String(err);
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain" });
      res.end(metrics.lastError);
    } else {
      res.destroy();
    }
  } finally {
    if (!isPrefetch && isRead) {
      metrics.activeForegroundReads = Math.max(0, metrics.activeForegroundReads - 1);
      parentPort.postMessage({ type: "foreground", activeCount: metrics.activeForegroundReads });
    }
    postMetrics();
  }
});

server.requestTimeout = 0;
server.headersTimeout = 60000;

parentPort.on("message", (msg) => {
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "setTarget") {
    currentTarget = msg.target;
    metrics.mode = currentTarget ? currentTarget.mode : null;
    if (currentTarget && currentTarget.mode === "simcloud") {
      fs.mkdirSync(currentTarget.rootDir, { recursive: true });
    }
    postMetrics();
  } else if (msg.type === "stop") {
    server.close(() => {
      httpAgent.destroy();
      httpsAgent.destroy();
      process.exit(0);
    });
  }
});

if (currentTarget && currentTarget.mode === "simcloud") {
  fs.mkdirSync(currentTarget.rootDir, { recursive: true });
}

server.listen(preferredPort, "127.0.0.1", () => {
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : preferredPort;
  metrics.listening = true;
  metrics.baseUrl = "http://127.0.0.1:" + actualPort;
  postMetrics();
  parentPort.postMessage({ type: "started", baseUrl: metrics.baseUrl });
});
`;
}
