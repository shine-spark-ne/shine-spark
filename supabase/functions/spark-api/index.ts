// spark-api: the only way the Spark website reads or writes data, and its route to Claude.
// Anyone with the link gets member access (submit ideas, feedback, partners).
//   SPARK_PASSCODE    – optional, also gives member access
//   SPARK_ADMIN_CODE  – editors (also change frameworks/settings, delete ideas)
// ANTHROPIC_API_KEY powers Claude scoring, plans and partner suggestions.
// The table has RLS on with no policies, so the browser can never reach it directly.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { unzipSync, strFromU8 } from "npm:fflate@0.8.2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";

const COLS = new Set(["ideas", "frameworks", "partners", "settings", "sprints", "methods", "feedback"]);
const EDITOR_COLS = new Set(["frameworks", "settings"]);
const MODEL = Deno.env.get("SPARK_MODEL") || "claude-sonnet-5-5";
const ALLOWED_TYPES = new Set([
  "application/pdf", "image/png", "image/jpeg", "image/gif", "image/webp", "text/plain", "text/csv",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/msword", "application/vnd.ms-excel",
]);
const ID_RE = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-spark-code, x-spark-env, apikey, authorization, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "content-type": "application/json" } });

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

// Light per-instance throttle on Claude calls (per passcode level).
const aiHits = new Map<string, number[]>();
function throttled(key: string, perMinute = 12) {
  const now = Date.now();
  const hits = (aiHits.get(key) || []).filter((t) => now - t < 60_000);
  if (hits.length >= perMinute) return true;
  hits.push(now);
  aiHits.set(key, hits);
  return false;
}

function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}


// Reads a file from the Spark files bucket so Claude can read it (PDF natively; Word/PowerPoint/text as extracted text).
function xmlText(xml: string, para: string) {
  return xml.replace(new RegExp(`</${para}>`, "g"), "\n").replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n").trim();
}
async function docBlock(url: string): Promise<Record<string, unknown>> {
  const base = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/spark-files/`;
  if (!url.startsWith(base) || url.includes("..")) throw new Error("Spark can only read files uploaded to Spark");
  const r = await fetch(url);
  if (!r.ok) throw new Error("Could not open that file");
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.length > 25 * 1024 * 1024) throw new Error("That file is too big for Spark to read");
  const ext = decodeURIComponent(url.split("?")[0]).toLowerCase().split(".").pop() || "";
  if (ext === "pdf") return { type: "document", source: { type: "base64", media_type: "application/pdf", data: encodeBase64(buf) } };
  let text = "";
  if (ext === "docx" || ext === "pptx") {
    const files = unzipSync(buf, { filter: (f) => ext === "docx" ? /^word\/(document|header\d*|footer\d*)\.xml$/.test(f.name) : /^ppt\/slides\/slide\d+\.xml$/.test(f.name) });
    const names = Object.keys(files).sort((a, b) => (parseInt(a.replace(/\D/g, "")) || 0) - (parseInt(b.replace(/\D/g, "")) || 0));
    text = names.map((n, i) => (ext === "pptx" ? `--- Slide ${i + 1} ---\n` : "") + xmlText(strFromU8(files[n]), ext === "docx" ? "w:p" : "a:p")).join("\n\n");
  } else if (["txt", "csv", "md"].includes(ext)) {
    text = new TextDecoder().decode(buf);
  } else throw new Error("Spark can read PDF, Word (.docx), PowerPoint (.pptx) or text files");
  if (!text.trim()) throw new Error("No text found in that file");
  return { type: "text", text: "UPLOADED DOCUMENT:\n" + text.slice(0, 150_000) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const code = (req.headers.get("x-spark-code") || "").trim();
  const member = Deno.env.get("SPARK_PASSCODE") || "";
  const editor = Deno.env.get("SPARK_ADMIN_CODE") || "";
  // No code = open member access (anyone with the link). A wrong code is still refused.
  const level = !code ? "member" : safeEqual(code, editor) ? "admin" : safeEqual(code, member) ? "member" : null;
  if (!level) return json({ error: "Passcode not recognised", code: "not_granted" }, 401);
  // The staging site sends x-spark-env: test and gets its own separate data.
  const env = req.headers.get("x-spark-env") === "test" ? "test" : "live";

  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Bad request" }, 400); }
  const { action, collection, id, data } = body as { action: string; collection: string; id: string; data: Record<string, unknown> };

  if (["list", "set", "update", "delete"].includes(action)) {
    if (!COLS.has(collection)) return json({ error: "Unknown collection" }, 400);
    if (action !== "list") {
      if (typeof id !== "string" || !ID_RE.test(id)) return json({ error: "Bad id" }, 400);
      if (EDITOR_COLS.has(collection) && level !== "admin") return json({ error: "Only editors can change this", code: "not_granted" }, 403);
      if (action === "delete" && (collection === "ideas" || collection === "sprints" || collection === "methods" || collection === "feedback") && level !== "admin") return json({ error: "Only editors can delete this", code: "not_granted" }, 403);
    }
    // Feedback can be sent by anyone but only read by editors.
    if (collection === "feedback" && action !== "set" && level !== "admin") return json({ error: "Only editors can read feedback", code: "not_granted" }, 403);
    if (action === "set" || action === "update") {
      if (!data || typeof data !== "object" || Array.isArray(data)) return json({ error: "Bad data" }, 400);
      if (JSON.stringify(data).length > 250_000) return json({ error: "That's too much data for one record" }, 413);
    }
  }

  switch (action) {
    case "auth":
      return json({ level });

    case "list": {
      const { data: rows, error } = await sb.from("spark_docs").select("id,data").eq("env", env).eq("collection", collection).limit(5000);
      if (error) return json({ error: error.message }, 500);
      return json({ docs: rows });
    }

    case "set": {
      const { error } = await sb.from("spark_docs").upsert({ env, collection, id, data, updated_at: new Date().toISOString() });
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    case "update": {
      const { data: row, error: e1 } = await sb.from("spark_docs").select("data").eq("env", env).eq("collection", collection).eq("id", id).maybeSingle();
      if (e1) return json({ error: e1.message }, 500);
      if (!row) return json({ error: "Not found" }, 404);
      const merged: Record<string, unknown> = { ...(row.data as Record<string, unknown>) };
      for (const [k, v] of Object.entries(data)) {
        if (v && typeof v === "object" && (v as Record<string, unknown>).__delete__ === true) delete merged[k];
        else merged[k] = v;
      }
      const { error } = await sb.from("spark_docs").update({ data: merged, updated_at: new Date().toISOString() }).eq("env", env).eq("collection", collection).eq("id", id);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    case "delete": {
      const { error } = await sb.from("spark_docs").delete().eq("env", env).eq("collection", collection).eq("id", id);
      if (error) return json({ error: error.message }, 500);
      return json({ ok: true });
    }

    case "upload": {
      // Returns a one-time signed URL; the browser uploads the file straight to storage.
      const name = String(body.filename || "file").replace(/[^A-Za-z0-9._ -]/g, "").replace(/\s+/g, "-").slice(-100) || "file";
      const type = String(body.type || "");
      const size = Number(body.size || 0);
      if (!ALLOWED_TYPES.has(type)) return json({ error: "That file type isn't allowed. Use PDF, Word, PowerPoint, Excel, CSV, text or an image." }, 400);
      if (!(size > 0) || size > 25 * 1024 * 1024) return json({ error: "Files must be 25 MB or smaller" }, 413);
      const path = `${env === "test" ? "test/" : ""}uploads/${crypto.randomUUID()}/${name}`;
      const { data: up, error } = await sb.storage.from("spark-files").createSignedUploadUrl(path);
      if (error || !up) return json({ error: error?.message || "Could not prepare upload" }, 500);
      const { data: pub } = sb.storage.from("spark-files").getPublicUrl(path);
      return json({ uploadUrl: up.signedUrl, path, url: pub.publicUrl });
    }

    case "ai": {
      const key = Deno.env.get("ANTHROPIC_API_KEY");
      if (!key) return json({ error: "Spark's AI isn't set up on this site yet", code: "not_granted" }, 503);
      const prompt = String(body.prompt || "");
      if (!prompt || prompt.length > 60_000) return json({ error: "Bad prompt" }, 400);
      if (throttled(level, body.web === true || body.doc_url ? 6 : 12)) return json({ error: "Too many requests, try again in a minute", code: "rate_limited" }, 429);
      const wantJson = body.mode === "json";
      const web = body.web === true;
      // Web search (server tool) lets Claude find real, recent sector examples and cite them.
      const docUrl = typeof body.doc_url === "string" ? body.doc_url : "";
      const content0: unknown[] = [];
      if (docUrl) {
        try { content0.push(await docBlock(docUrl)); } catch (e) { return json({ error: (e as Error).message }, 400); }
      }
      content0.push({ type: "text", text: wantJson ? prompt + "\n\nRespond with the JSON only: no code fences, no commentary." : prompt });
      const messages: unknown[] = [{ role: "user", content: content0 }];
      const sources = new Map<string, string>();
      let text = "";
      for (let turn = 0; turn < 4; turn++) {
        const r = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({
            model: MODEL,
            max_tokens: 16000,
            messages,
            ...(web ? { tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 6, user_location: { type: "approximate", country: "GB" } }] } : {}),
          }),
        });
        if (r.status === 429 || r.status === 529) return json({ error: "Spark is busy", code: "rate_limited" }, 429);
        const j = await r.json().catch(() => ({}));
        if (!r.ok) return json({ error: j?.error?.message || "Spark request failed" }, 502);
        const content = (j.content || []) as Array<Record<string, any>>;
        for (const b of content) {
          if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
            for (const res of b.content) if (res?.url) sources.set(res.url, res.title || res.url);
          }
          if (b.type === "text") {
            text += b.text;
            for (const c of b.citations || []) if (c?.url) sources.set(c.url, c.title || c.url);
          }
        }
        if (j.stop_reason !== "pause_turn") break;
        messages.push({ role: "assistant", content });
      }
      const src = [...sources].map(([url, title]) => ({ url, title }));
      if (!wantJson) return json({ text, sources: src });
      const s = text.indexOf("{"), e = text.lastIndexOf("}");
      try { return json({ json: JSON.parse(text.slice(s, e + 1)), sources: src }); }
      catch { return json({ error: "Spark's AI answer wasn't valid JSON", code: "invalid_json" }, 502); }
    }

    default:
      return json({ error: "Unknown action" }, 400);
  }
});
