import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../src/entry.js";

const TOKEN = "t".repeat(40);
const station = { id: 7, name: "Rádio Teste", website_url: null, logo_url: null, state: "SP", city: "Santos", description: "" };

function db(page = null) {
  const writes = [];
  return { writes, prepare(sql) { return {
    values: [],
    bind(...v) { this.values = v; return this; },
    async first() { return sql.includes("FROM station_pages") ? page : this.values[0] === 7 ? { ...station } : null; },
    async run() { writes.push({ sql, values: this.values }); return {}; }
  }; }, async batch(list) { for (const s of list) await s.run(); } };
}
const call = (DB, { method = "GET", id = 7, body, token = TOKEN } = {}) =>
  worker.fetch(new Request(`https://api.example.com/api/admin/stations/${id}`, {
    method, headers: { Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body)
  }), { DB, ADMIN_TOKEN: TOKEN });

test("rejects a wrong token without writing", async () => {
  const DB = db();
  assert.equal((await call(DB, { method: "POST", body: {}, token: "x" })).status, 401);
  assert.equal(DB.writes.length, 0);
});
test("returns station with an empty draft page", async () => {
  const data = await (await call(db())).json();
  assert.equal(data.station.name, "Rádio Teste");
  assert.equal(data.page.status, "draft");
  assert.ok(data.missing.includes("long_text"));
});
test("unknown station is 404", async () => {
  assert.equal((await call(db(), { id: 99 })).status, 404);
});
test("refuses to publish an incomplete page", async () => {
  const DB = db();
  const res = await call(DB, { method: "POST", body: { status: "published", long_text: "curto" } });
  assert.equal(res.status, 422);
  assert.deepEqual((await res.json()).missing, ["long_text", "source_notes"]);
  assert.equal(DB.writes.length, 0);
});
test("publishes a complete page", async () => {
  const DB = db();
  const res = await call(DB, { method: "POST", body: { status: "published", long_text: "a".repeat(600), source_notes: "site oficial" } });
  assert.equal(res.status, 200);
  assert.equal(DB.writes.length, 2);
});
test("partial edit keeps the saved text", async () => {
  const DB = db({ long_text: "texto salvo", status: "draft" });
  await call(DB, { method: "POST", body: { frequency: "99.1 FM" } });
  assert.ok(DB.writes[1].values.includes("texto salvo"));
});
test("rejects invalid status and empty name", async () => {
  assert.equal((await call(db(), { method: "POST", body: { status: "x" } })).status, 400);
  assert.equal((await call(db(), { method: "POST", body: { name: " " } })).status, 400);
});
test("lists pages with their status, only with a valid token", async () => {
  const DB = { prepare: () => ({ async all() { return { results: [{ id: 7, status: "draft", chars: 0 }] }; } }) };
  const get = token => worker.fetch(new Request("https://api.example.com/api/admin/pages", { headers: { Authorization: `Bearer ${token}` } }), { DB, ADMIN_TOKEN: TOKEN });
  assert.equal((await get("x")).status, 401);
  assert.equal((await (await get(TOKEN)).json()).pages[0].status, "draft");
});
