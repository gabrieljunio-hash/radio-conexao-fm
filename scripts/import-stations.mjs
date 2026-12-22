#!/usr/bin/env node
// Importação em lote de rádios a partir de arquivo JSON (formato do admin /
// Radio Browser). Valida antes de gerar SQL: stream https, nome, cidade e
// estado obrigatórios, dedupe por stream e por nome+cidade dentro do lote.
// Uso: node scripts/import-stations.mjs <lote.json> [--sql saida.sql]
// Sem --sql, imprime o relatório de aceitas/recusadas e o SQL no stdout.
// NÃO escreve no banco: o SQL gerado é aplicado manualmente (D1 console ou
// wrangler) só depois de aprovado.

import { readFileSync, writeFileSync } from "node:fs";

export function normalizeKey(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export function validateBatch(items) {
  const accepted = [];
  const rejected = [];
  const seenStreams = new Set();
  const seenNameCity = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    const name = String(item?.name || "").trim().replace(/\s+/g, " ");
    const city = String(item?.city || "").trim().replace(/\s+/g, " ");
    const state = String(item?.state || "").trim().replace(/\s+/g, " ");
    const stream = String(item?.stream_url || "").trim();
    const reject = (reason) => rejected.push({ name, city, reason });
    if (name.length < 2) { reject("name_required"); continue; }
    if (!/^https:\/\//i.test(stream)) { reject("stream_must_be_https"); continue; }
    try { new URL(stream); } catch { reject("invalid_stream_url"); continue; }
    if (!city) { reject("city_required"); continue; }
    if (!state) { reject("state_required"); continue; }
    const nameCity = normalizeKey(name) + "|" + normalizeKey(city);
    if (seenStreams.has(stream.toLowerCase()) || seenNameCity.has(nameCity)) {
      reject("duplicate_in_batch"); continue;
    }
    seenStreams.add(stream.toLowerCase());
    seenNameCity.add(nameCity);
    accepted.push({
      slug: "rb-" + String(item.stationuuid || "").toLowerCase().replace(/[^a-f0-9-]/g, "").slice(0, 40),
      name, city, state, stream_url: stream,
      website_url: item.website_url || null,
      logo_url: item.logo_url || null,
      country_code: String(item.country_code || "BR").slice(0, 2).toUpperCase(),
      language: String(item.language || "pt-BR"),
      frequency: String(item.frequency || "").trim(),
      tags: (Array.isArray(item.tags) ? item.tags : [])
        .map((tag) => normalizeKey(tag).replace(/ /g, "-")).filter(Boolean)
    });
  }
  return { accepted, rejected };
}

const sqlString = (value) => value == null ? "NULL" : "'" + String(value).replace(/'/g, "''") + "'";

export function batchToSql(accepted) {
  const lines = [
    "-- Lote gerado por scripts/import-stations.mjs — INSERT OR IGNORE, repetível sem duplicar.",
    "-- Aplicar manualmente no D1 radio-conexao-db somente após aprovação."
  ];
  for (const s of accepted) {
    const description = [s.frequency, ...s.tags].filter(Boolean).join(", ");
    lines.push(
      "INSERT OR IGNORE INTO stations (slug, name, stream_url, website_url, logo_url, country_code, state, city, language, description, is_active, is_verified) VALUES (" +
      [s.slug, s.name, s.stream_url, s.website_url, s.logo_url, s.country_code, s.state, s.city, s.language, description]
        .map(sqlString).join(", ") + ", 1, 0);"
    );
    for (const tag of s.tags) {
      lines.push(
        "INSERT OR IGNORE INTO station_categories (station_id, category_id) " +
        "SELECT st.id, c.id FROM stations st, categories c WHERE st.slug = " + sqlString(s.slug) +
        " AND c.slug = " + sqlString(tag) + ";"
      );
    }
  }
  return lines.join("\n") + "\n";
}

if (import.meta.url === "file://" + process.argv[1]) {
  const [inputPath, ...rest] = process.argv.slice(2);
  if (!inputPath) { console.error("Uso: node scripts/import-stations.mjs <lote.json> [--sql saida.sql]"); process.exit(2); }
  const items = JSON.parse(readFileSync(inputPath, "utf8"));
  const { accepted, rejected } = validateBatch(Array.isArray(items) ? items : items.stations);
  console.error(`Aceitas: ${accepted.length} | Recusadas: ${rejected.length}`);
  for (const r of rejected) console.error(`  RECUSADA ${r.name} (${r.city || "?"}): ${r.reason}`);
  const sql = batchToSql(accepted);
  const sqlIndex = rest.indexOf("--sql");
  if (sqlIndex >= 0 && rest[sqlIndex + 1]) writeFileSync(rest[sqlIndex + 1], sql);
  else process.stdout.write(sql);
}
