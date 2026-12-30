// The Supabase address, locally: /rest/v1 goes to PostgREST, sign-in and file storage are answered here.
import http from "node:http";
const PORT = Number(process.env.GATEWAY_PORT || 54321), REST = Number(process.env.PGRST_PORT || 54399), MAX_FILE = 50 * 1024 * 1024;   // the production bucket's limit
const files = new Map();
const claims = (h) => { try { return JSON.parse(Buffer.from(String(h || "").replace(/^Bearer /, "").split(".")[1], "base64url").toString()); } catch { return {}; } };
http.createServer((req, res) => {
  const send = (s, b) => { res.writeHead(s, { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "*" }); res.end(b === undefined ? "" : JSON.stringify(b)); };
  if (req.method === "OPTIONS") return send(200, {});
  if (req.url.startsWith("/rest/v1")) {
    const headers = { ...req.headers, host: `127.0.0.1:${REST}` }; if (!headers.authorization && headers.apikey) headers.authorization = `Bearer ${headers.apikey}`;
    const up = http.request({ host: "127.0.0.1", port: REST, path: req.url.slice("/rest/v1".length) || "/", method: req.method, headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on("error", (e) => send(503, { message: `local database is not answering: ${e.message}` })); req.pipe(up); return;
  }
  const c = claims(req.headers.authorization);
  if (req.url.startsWith("/auth/v1/user")) return c.sub ? send(200, { id: c.sub, email: c.email, aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" }) : send(401, { message: "not signed in" });
  if (req.url.startsWith("/storage/v1/object/")) {
    const path = decodeURIComponent(req.url.slice("/storage/v1/object/".length).split("?")[0]), chunks = [];
    if (req.method === "GET") { const f = files.get(path); if (!f) return send(400, { statusCode: "404", error: "not_found", message: "Object not found" }); res.writeHead(200, { "content-type": "application/octet-stream" }); return res.end(f); }
    req.on("data", (d) => chunks.push(d));
    req.on("end", async () => {
      let body = Buffer.concat(chunks); const type = req.headers["content-type"] || "";
      if (/^multipart/.test(type)) { const form = await new Response(body, { headers: { "content-type": type } }).formData(); for (const v of form.values()) if (typeof v !== "string") body = Buffer.from(await v.arrayBuffer()); }
      if (body.length > MAX_FILE) return send(413, { statusCode: "413", error: "Payload too large", message: "The object exceeded the maximum allowed size" });
      files.set(path, body); send(200, { Key: path });
    }); return;
  }
  if (req.url === "/files") return send(200, Object.fromEntries([...files].map(([k, v]) => [k, v.length])));
  send(404, { message: "not part of the local copy" });
}).listen(PORT, "127.0.0.1", () => console.log(`local Supabase address: http://localhost:${PORT}`));
