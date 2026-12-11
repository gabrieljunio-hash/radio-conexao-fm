// Entrada do Worker: trata a edição de rádios e repassa o restante para index.js.
import api from "./index.js";

const PAGE_FIELDS = { long_text: 8000, frequency: 40, schedule: 3000, social_links: 1000, source_notes: 1000 };
const STATION_FIELDS = { name: 120, website_url: 500, logo_url: 500, state: 80, city: 100, description: 500 };
const STATUSES = ["draft", "review", "published"];

const clean = (value, max) => String(value ?? "").trim().slice(0, max);
const isWebUrl = value => /^https?:\/\/[^\s]+$/i.test(value);

function missingFields(station, page) {
  const missing = [];
  if (!station.city) missing.push("city");
  if (page.long_text.length < 600) missing.push("long_text");
  if (!page.source_notes) missing.push("source_notes");
  return missing;
}

async function listPages(env, headers) {
  const { results } = await env.DB.prepare(
    `SELECT s.id, s.name, s.city, s.state, COALESCE(p.status, 'draft') AS status, length(COALESCE(p.long_text, '')) AS chars
     FROM stations s LEFT JOIN station_pages p ON p.station_id = s.id ORDER BY s.name COLLATE NOCASE`
  ).all();
  return new Response(JSON.stringify({ pages: results }), { headers });
}

async function handleStation(request, env, id, headers) {
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
  const station = await env.DB.prepare(
    "SELECT id, slug, name, website_url, logo_url, state, city, description FROM stations WHERE id = ?"
  ).bind(id).first();
  if (!station) return reply({ error: "station_not_found" }, 404);

  const saved = await env.DB.prepare("SELECT * FROM station_pages WHERE station_id = ?").bind(id).first();
  const page = { status: saved?.status || "draft" };
  for (const key of Object.keys(PAGE_FIELDS)) page[key] = saved?.[key] || "";
  if (request.method === "GET") return reply({ station, page, missing: missingFields(station, page) });

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return reply({ error: "invalid_json" }, 400);
  for (const [key, max] of Object.entries(STATION_FIELDS)) {
    if (key in body) station[key] = clean(body[key], max);
  }
  for (const [key, max] of Object.entries(PAGE_FIELDS)) {
    if (key in body) page[key] = clean(body[key], max);
  }
  if ("status" in body) page.status = body.status;
  if (!STATUSES.includes(page.status)) return reply({ error: "invalid_status" }, 400);
  if (String(station.name || "").length < 2) return reply({ error: "name_required" }, 400);
  for (const key of ["website_url", "logo_url"]) {
    if (key in body && station[key] && !isWebUrl(station[key])) return reply({ error: "invalid_url", field: key }, 400);
  }
  const missing = missingFields(station, page);
  if (page.status === "published" && missing.length) return reply({ error: "page_incomplete", missing }, 422);

  const keys = Object.keys(PAGE_FIELDS);
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE stations SET ${Object.keys(STATION_FIELDS).map(k => `${k} = ?`).join(", ")}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`
    ).bind(...Object.keys(STATION_FIELDS).map(k => station[k] ?? null), id),
    env.DB.prepare(
      `INSERT INTO station_pages (station_id, ${keys.join(", ")}, status) VALUES (?, ${keys.map(() => "?").join(", ")}, ?)
       ON CONFLICT(station_id) DO UPDATE SET ${[...keys, "status"].map(k => `${k} = excluded.${k}`).join(", ")}, updated_at = CURRENT_TIMESTAMP`
    ).bind(id, ...keys.map(k => page[k]), page.status)
  ]);
  return reply({ ok: true, station, page, missing });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const match = url.pathname.match(/^\/api\/admin\/stations\/(\d+)$/);
    const isList = request.method === "GET" && url.pathname === "/api/admin/pages";
    if (!(isList || (match && ["GET", "POST"].includes(request.method))) || !env.DB) return api.fetch(request, env, ctx);

    // Reaproveita a autenticação e o CORS do painel: uma rota inexistente responde 404 só se o token for válido.
    const auth = await api.fetch(new Request(new URL("/api/admin/_auth", url), { headers: request.headers }), env, ctx);
    if (auth.status !== 404) return auth;
    try {
      return isList ? await listPages(env, auth.headers) : await handleStation(request, env, Number(match[1]), auth.headers);
    } catch (error) {
      const noTable = String(error?.message).includes("no such table");
      return new Response(JSON.stringify({ error: noTable ? "migration_pending" : "admin_operation_failed" }),
        { status: noTable ? 503 : 500, headers: auth.headers });
    }
  }
};
