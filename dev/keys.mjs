// Tokens for the local database only. The secret is public on purpose: it opens nothing but dev/up.sh.
import { createHmac } from "node:crypto";
export const SECRET = "local-development-secret-local-development-secret";
const b = (x) => Buffer.from(typeof x === "string" ? x : JSON.stringify(x)).toString("base64url");
export function sign(claims) { const h = b({ alg: "HS256", typ: "JWT" }), p = b({ iss: "local", exp: 4102444800, ...claims }); return `${h}.${p}.${createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url")}`; }
export const SERVICE = sign({ role: "service_role" }), ANON = sign({ role: "anon" });
export const ADMIN = { id: "11111111-1111-4111-8111-111111111111", email: "admin@example.com" };
/** The cookie the site reads a signed-in person from. */
export const cookieFor = (user) => { const s = { access_token: sign({ sub: user.id, email: user.email, role: "authenticated", aud: "authenticated" }), refresh_token: "r", token_type: "bearer", expires_in: 999999, expires_at: 4102444800, user }; return `sb-localhost-auth-token=base64-${Buffer.from(JSON.stringify(s)).toString("base64url")}`; };
if (process.argv[1]?.endsWith("keys.mjs") && process.argv[2]) console.log({ service: SERVICE, anon: ANON }[process.argv[2]] || "");
