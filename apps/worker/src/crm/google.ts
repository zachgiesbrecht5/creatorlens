// Google access for the CRM jobs: a short-lived token from the mailbox owner's stored
// connection, the two Sheets reads, and the Gmail reads (list, message, attachment).
import type { SupabaseClient } from "@supabase/supabase-js";

export type GToken = { token: string; scopes: string };

export async function googleToken(sb: SupabaseClient, userId: string): Promise<GToken | null> {
  const { data: gc } = await sb.from("google_connections").select("refresh_token,scopes").eq("user_id", userId).maybeSingle();
  if (!gc?.refresh_token || !process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return null;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET, refresh_token: gc.refresh_token, grant_type: "refresh_token" }) });
  if (!r.ok) return null;
  const j = (await r.json()) as any;
  return j.access_token ? { token: j.access_token, scopes: [...(gc.scopes || []), j.scope || ""].join(" ") } : null;
}

const auth = (t: string) => ({ headers: { Authorization: `Bearer ${t}` } });

export async function sheetTabs(token: string, sheetId: string): Promise<string[] | null> {
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}?fields=sheets.properties.title`, auth(token));
  if (!r.ok) return null;
  return (((await r.json()) as any).sheets || []).map((s: any) => s.properties?.title).filter(Boolean);
}
export async function sheetValues(token: string, sheetId: string, tab: string): Promise<string[][] | null> {
  const r = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/${encodeURIComponent(tab)}?majorDimension=ROWS`, auth(token));
  if (!r.ok) return null;
  return (((await r.json()) as any).values || []).map((row: unknown[]) => row.map((c) => String(c ?? "")));
}

// ── Gmail ─────────────────────────────────────────────────────────────────
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Gmail said no for a reason that isn't "this message is gone": slow down, or the grant is missing. Never treat it as read. */
export class GmailError extends Error { constructor(public status: number, public limited: boolean, body: string) { super(`gmail ${status}: ${body.slice(0, 180)}`); } }
/** GET with patience: rate limits and 5xx are retried with a growing pause; 404 is returned for the caller to treat as missing. */
async function gget(url: string, token: string): Promise<Response> {
  for (let i = 0; ; i++) {
    const r = await fetch(url, auth(token));
    if (r.ok || r.status === 404) return r;
    const body = await r.text().catch(() => "");
    const limited = r.status === 429 || r.status >= 500 || (r.status === 403 && /rate|quota|limit|backend/i.test(body));
    if (!limited || i >= 3) throw new GmailError(r.status, limited, body);
    await sleep(1200 * (i + 1) ** 2);
  }
}
export async function gmailList(token: string, q: string, cap: number): Promise<{ id: string; threadId: string }[]> {
  const out: { id: string; threadId: string }[] = []; let page = "";
  for (let i = 0; i < 12 && out.length < cap; i++) {
    const r = await gget(`https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=100&q=${encodeURIComponent(q)}${page ? `&pageToken=${page}` : ""}`, token);
    if (!r.ok) break;
    const j = (await r.json()) as any;
    out.push(...(j.messages || []));
    if (!j.nextPageToken) break;
    page = j.nextPageToken;
  }
  return out;
}
/** The full message, or null when it no longer exists. */
export async function gmailMessage(token: string, id: string): Promise<any | null> {
  const r = await gget(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`, token);
  return r.ok ? r.json() : null;
}
/**
 * A whole thread, trimmed to what contract-spotting needs: who, when, the opening words and the attachment names.
 * No bodies are downloaded.
 */
export async function gmailThread(token: string, id: string): Promise<any | null> {
  const part = "filename,mimeType";
  const fields = `id,messages(id,threadId,internalDate,labelIds,snippet,payload(headers(name,value),${part},parts(${part},parts(${part},parts(${part},parts(${part}))))))`;
  const url = `https://gmail.googleapis.com/gmail/v1/users/me/threads/${id}?format=full`;
  let r: Response;
  try { r = await gget(`${url}&fields=${encodeURIComponent(fields)}`, token); }
  catch (e) { if (!(e instanceof GmailError) || e.status !== 400) throw e; r = await gget(url, token); }      // the trimmed read was refused: take the whole thread instead
  return r.ok ? r.json() : null;
}
/** Every saved draft in the mailbox: its id, and the id of the message inside it, which changes each time it's edited. */
export async function gmailDrafts(token: string, cap = 2000): Promise<{ id: string; messageId: string; threadId: string }[] | null> {
  const out: { id: string; messageId: string; threadId: string }[] = []; let page = "";
  for (let i = 0; i < 8 && out.length < cap; i++) {
    const r = await gget(`https://gmail.googleapis.com/gmail/v1/users/me/drafts?maxResults=500${page ? `&pageToken=${page}` : ""}`, token);
    if (!r.ok) return null;
    const j = (await r.json()) as any;
    for (const d of j.drafts || []) if (d.message?.id) out.push({ id: d.id, messageId: d.message.id, threadId: d.message.threadId });
    if (!j.nextPageToken) return out;
    page = j.nextPageToken;
  }
  return out;
}
export async function gmailAttachment(token: string, messageId: string, attachmentId: string): Promise<string | null> {
  const r = await gget(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}/attachments/${attachmentId}`, token);
  if (!r.ok) return null;
  const d = ((await r.json()) as any).data;
  return d ? b64(d) : null;
}

export const b64 = (s: string) => Buffer.from(String(s || "").replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
export const header = (msg: any, name: string): string => (msg?.payload?.headers || []).find((x: any) => String(x.name).toLowerCase() === name.toLowerCase())?.value || "";

const htmlToText = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<br\s*\/?>(?!\n)/gi, "\n").replace(/<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;|&rsquo;/g, "'").replace(/&quot;|&ldquo;|&rdquo;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/[ \t]+/g, " ").replace(/\n\s*\n\s*\n+/g, "\n\n").trim();
function findPart(p: any, mime: string): any | null {
  if (!p) return null;
  if (p.mimeType === mime && (p.body?.data || p.body?.attachmentId)) return p;
  for (const c of p.parts || []) { const hit = findPart(c, mime); if (hit) return hit; }
  return null;
}
/** The message as plain text: the text part if there is one, otherwise the HTML flattened. */
export function bodyText(payload: any): string {
  const plain = findPart(payload, "text/plain");
  if (plain?.body?.data) { const t = b64(plain.body.data); if (t.trim().length > 20) return t; }
  const html = findPart(payload, "text/html");
  return html?.body?.data ? htmlToText(b64(html.body.data)) : plain?.body?.data ? b64(plain.body.data) : "";
}
export function firstLink(payload: any, host: RegExp): string | null {
  const html = findPart(payload, "text/html"); const src = html?.body?.data ? b64(html.body.data) : bodyText(payload);
  for (const m of src.matchAll(/https?:\/\/[^\s"'<>)]+/g)) if (host.test(m[0])) return m[0].replace(/&amp;/g, "&");
  return null;
}
/** The invitation inside a message (inline or attached), as text. */
export async function calendarText(token: string, msg: any): Promise<string | null> {
  const walk = (p: any): any | null => { if (!p) return null; if (/^(text\/calendar|application\/ics)/i.test(p.mimeType || "") || /\.ics$/i.test(p.filename || "")) return p; for (const c of p.parts || []) { const h = walk(c); if (h) return h; } return null; };
  const part = walk(msg.payload);
  if (!part) return null;
  if (part.body?.data) return b64(part.body.data);
  return part.body?.attachmentId ? gmailAttachment(token, msg.id, part.body.attachmentId) : null;
}
