import { test } from "node:test";
import assert from "node:assert/strict";
import { validateBatch, batchToSql } from "./import-stations.mjs";

const base = {
  stationuuid: "123e4567-e89b-12d3-a456-426614174000",
  name: "Rádio Teste FM", stream_url: "https://stream.example.com/live",
  city: "Campinas", state: "São Paulo", tags: ["Pop", "notícias"]
};

test("aceita rádio válida e normaliza tags", () => {
  const { accepted, rejected } = validateBatch([base]);
  assert.equal(accepted.length, 1);
  assert.equal(rejected.length, 0);
  assert.deepEqual(accepted[0].tags, ["pop", "noticias"]);
  assert.equal(accepted[0].slug, "rb-123e4567-e89b-12d3-a456-426614174000");
});

test("recusa http, sem cidade e sem estado com motivo", () => {
  const { accepted, rejected } = validateBatch([
    { ...base, stream_url: "http://stream.example.com/live" },
    { ...base, city: "" },
    { ...base, state: " " }
  ]);
  assert.equal(accepted.length, 0);
  assert.deepEqual(rejected.map((r) => r.reason),
    ["stream_must_be_https", "city_required", "state_required"]);
});

test("dedupe por stream e por nome+cidade dentro do lote", () => {
  const { accepted, rejected } = validateBatch([
    base,
    { ...base, stationuuid: "999e4567-e89b-12d3-a456-426614174000", name: "Outra" },
    { ...base, stationuuid: "888e4567-e89b-12d3-a456-426614174000", stream_url: "https://outro.example.com/live" }
  ]);
  assert.equal(accepted.length, 1);
  assert.deepEqual(rejected.map((r) => r.reason), ["duplicate_in_batch", "duplicate_in_batch"]);
});

test("SQL é INSERT OR IGNORE com escape e vínculo de categoria", () => {
  const sql = batchToSql(validateBatch([{ ...base, name: "Rádio D'Teste" }]).accepted);
  assert.match(sql, /INSERT OR IGNORE INTO stations/);
  assert.match(sql, /Rádio D''Teste/);
  assert.match(sql, /INSERT OR IGNORE INTO station_categories/);
});
