// Curadoria editorial SP: páginas curadas indexáveis (data/editorial.json).
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Base pública do site. Troca de domínio: definir SITE_URL no ambiente que gera
// as páginas (ver docs/DOMINIO.md). Sem a variável, mantém o endereço atual.
export function siteBaseUrl(env = process.env) {
  const raw = String(env.SITE_URL || "https://radio-conexao-fm.pages.dev").trim().replace(/\/+$/, "");
  const url = new URL(raw);
  if (url.protocol !== "https:" && url.hostname !== "localhost") {
    throw new Error("SITE_URL deve ser uma URL https: " + raw);
  }
  return url.origin;
}

const SITE = siteBaseUrl();
// Automatic enrichment runs during every scheduled or code-triggered generation.
const API = process.env.RADIO_API_URL || "https://radio-conexao-api.bieljuniho.workers.dev";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT = path.join(ROOT, "radio");

export function escapeHtml(value = "") {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function safeHttps(value) {
  try {
    const url = new URL(String(value || ""));
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || !host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return "";
    if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^\[?(::1|fc|fd|fe80:)/i.test(host)) return "";
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return "";
    return url.href;
  } catch {
    return "";
  }
}

// Stream do player inline: só https público. Diferente de safeHttps, aceita
// IP público (muito stream de rádio é servido assim); rede privada/localhost não.
function safeStreamUrl(value) {
  try {
    const url = new URL(String(value || ""));
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || !host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) return "";
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^\[?(::1|fc|fd|fe80:)/i.test(host)) return "";
    return url.href;
  } catch {
    return "";
  }
}

function decodeEntities(value = "") {
  return String(value).replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|nbsp);/gi, (match, entity) => {
    const key = entity.toLowerCase();
    if (key === "amp") return "&";
    if (key === "quot") return '"';
    if (key === "apos") return "'";
    if (key === "lt") return "<";
    if (key === "gt") return ">";
    if (key === "nbsp") return " ";
    const number = key.startsWith("#x") ? parseInt(key.slice(2), 16) : parseInt(key.slice(1), 10);
    return Number.isFinite(number) && number > 0 && number <= 0x10ffff ? String.fromCodePoint(number) : match;
  });
}

function cleanText(value, max = 500) {
  return decodeEntities(String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim())
    .replace(/[|•·]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

export function isUsefulStationDescription(value) {
  const text = cleanText(value, 500);
  const words = text.toLowerCase().match(/[a-záàâãéêíóôõúç]+/g) || [];
  const unique = new Set(words);
  if (text.length < 120 || words.length < 20 || unique.size / words.length < 0.38) return false;
  if (/vastos anos de experiência|aceito pela crítica|elaboração de mais|rádio online|a melhor rádio|ouça ao vivo|transmitindo música/i.test(text)) return false;
  if (/^(?:música|music|radio|rádio|online|ao vivo|pop|sertanejo|gospel)(?:[,. ]|$)/i.test(text) && words.length < 28) return false;
  return true;
}

export function isIndexableStationPage(station) {
  // Página curada (data/editorial.json) tem texto próprio validado em
  // applyEditorial e entra no índice. As demais seguem a regra antiga:
  // só indexa com descrição oficial substancial e localização.
  if (station?.editorial) return true;
  const enrichment = station?.enrichment || {};
  const source = safeHttps(enrichment.source_url);
  const hasLocation = Boolean(station?.city && station?.state) || Boolean(enrichment.frequency || enrichment.founded);
  return Boolean(source && hasLocation && isUsefulStationDescription(enrichment.description));
}

const SLUG_PATTERN = /^[a-z0-9-]{1,70}$/;

function wordCount(text) {
  return (String(text || "").match(/\S+/g) || []).length;
}

// Aplica a curadoria editorial (data/editorial.json) sobre as estações do
// catálogo. A chave é o slug atual do catálogo; a página curada ganha slug
// legível (pageSlug), categorias corrigidas quando informadas e links para
// outras rádios curadas de estilo parecido. Curadoria inválida interrompe a
// geração: página fina não deve entrar no índice por acidente.
export function applyEditorial(stations, editorial) {
  const entries = editorial?.stations || {};
  const bySlug = new Map(stations.map(station => [station.slug, station]));
  const usedPageSlugs = new Map();

  for (const [slug, entry] of Object.entries(entries)) {
    const station = bySlug.get(slug);
    if (!station) throw new Error("Curadoria para estação fora do catálogo: " + slug);
    if (!SLUG_PATTERN.test(String(entry?.slug || ""))) {
      throw new Error("Slug curado inválido para " + slug + ": " + entry?.slug);
    }
    const paragraphs = Array.isArray(entry.paragraphs)
      ? entry.paragraphs.map(text => String(text || "").trim()).filter(Boolean)
      : [];
    if (paragraphs.length < 2 || wordCount(paragraphs.join(" ")) < 180) {
      throw new Error("Texto curado curto demais para indexar: " + slug);
    }
    if (usedPageSlugs.has(entry.slug)) {
      throw new Error("Slug curado duplicado: " + entry.slug);
    }
    usedPageSlugs.set(entry.slug, slug);
    station.editorial = { ...entry, paragraphs };
    station.pageSlug = entry.slug;
    if (Array.isArray(entry.categories) && entry.categories.length) {
      station.categories = entry.categories;
    }
  }

  for (const station of stations) {
    if (station.pageSlug) continue;
    if (usedPageSlugs.has(station.slug)) {
      throw new Error("Slug curado colide com página existente: " + station.slug);
    }
  }

  const curated = stations.filter(station => station.editorial);
  for (const station of curated) {
    const own = new Set(station.categories || []);
    station.relatedStations = curated
      .filter(other => other !== station)
      .map(other => ({
        other,
        shared: (other.categories || []).filter(category => own.has(category)).length
      }))
      .sort((a, b) => b.shared - a.shared || a.other.name.localeCompare(b.other.name, "pt-BR"))
      .slice(0, 4)
      .map(({ other }) => ({
        name: other.editorial.displayName || other.name,
        pageSlug: other.pageSlug,
        cityLabel: other.editorial.cityLabel || ""
      }));
  }
  return stations;
}

// Coleções cidade/gênero (data/editorial.json > collections): página
// indexável só com rádios curadas suficientes e texto introdutório próprio.
// Coleção fina interrompe a geração, igual à curadoria de estação.
export function buildCollections(stations, editorial) {
  const defs = Array.isArray(editorial?.collections) ? editorial.collections : [];
  const curated = stations.filter(station => station.editorial);
  const seen = new Set();
  return defs.map(def => {
    if (!SLUG_PATTERN.test(String(def?.slug || ""))) throw new Error("Slug de coleção inválido: " + def?.slug);
    if (seen.has(def.slug)) throw new Error("Coleção duplicada: " + def.slug);
    seen.add(def.slug);
    const paragraphs = Array.isArray(def.paragraphs) ? def.paragraphs.map(t => String(t || "").trim()).filter(Boolean) : [];
    if (paragraphs.length < 2 || wordCount(paragraphs.join(" ")) < 120) {
      throw new Error("Texto introdutório curto demais para a coleção: " + def.slug);
    }
    const match = def.match || {};
    const members = curated.filter(station => {
      if (match.cityLabel) return station.editorial.cityLabel === match.cityLabel;
      if (Array.isArray(match.categories) && match.categories.length) {
        return (station.categories || []).some(category => match.categories.includes(category));
      }
      return false;
    }).sort((a, b) => (a.editorial.displayName || a.name).localeCompare(b.editorial.displayName || b.name, "pt-BR"));
    const min = Number(def.minStations) || 4;
    if (members.length < min) {
      throw new Error(`Coleção ${def.slug} tem ${members.length} rádios curadas, mínimo ${min}: página fina não entra.`);
    }
    const collection = { ...def, paragraphs, stations: members };
    for (const station of members) {
      station.collectionLinks = [...(station.collectionLinks || []), { slug: def.slug, title: def.title }];
    }
    return collection;
  });
}

export function buildCollectionPage(collection, site = SITE) {
  const canonical = `${site}/${collection.slug}/`;
  const title = `${collection.title} | Conexão FM`;
  const metaDescription = String(collection.summary || "").slice(0, 155);
  const items = collection.stations.map(station => {
    const name = station.editorial.displayName || station.name;
    const meta = [station.editorial.cityLabel, station.editorial.frequency, (station.categories || []).join(", ")].filter(Boolean).join(" · ");
    return `<li><a href="/radio/${escapeHtml(station.pageSlug)}/">${escapeHtml(name)}</a>${meta ? ` <span>${escapeHtml(meta)}</span>` : ""}${station.editorial.summary ? `<p>${escapeHtml(station.editorial.summary)}</p>` : ""}</li>`;
  }).join("");
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    "name": collection.title,
    ...(collection.summary ? { "description": collection.summary } : {}),
    "url": canonical,
    "numberOfItems": collection.stations.length,
    "itemListElement": collection.stations.map((station, index) => ({
      "@type": "ListItem", "position": index + 1,
      "name": station.editorial.displayName || station.name,
      "url": `${site}/radio/${station.pageSlug}/`
    }))
  };
  const json = JSON.stringify(jsonLd).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#17213A">
<meta name="robots" content="index,follow">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(metaDescription)}">
<link rel="canonical" href="${canonical}">
<link rel="icon" type="image/svg+xml" href="/assets/radio.svg">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Conexão FM">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(metaDescription)}">
<meta property="og:url" content="${canonical}">
<meta name="twitter:card" content="summary">
<script type="application/ld+json">${json}</script>
<style>*{box-sizing:border-box}body{margin:0;background:#f5f4ef;color:#17213a;font:16px/1.6 system-ui,-apple-system,sans-serif}.wrap{width:min(760px,calc(100% - 28px));margin:28px auto 70px}.back{display:inline-block;padding:10px 14px;border:1px solid #17213a26;border-radius:12px;background:#fff;color:#17213a;text-decoration:none;font-weight:700}.card{margin-top:20px;padding:clamp(22px,5vw,40px);border:1px solid #17213a20;border-radius:22px;background:#fff;box-shadow:0 12px 36px #17213a0c}.brand{color:#e66b55;font-size:13px;font-weight:800;letter-spacing:.05em}h1{margin:14px 0 8px;font-size:clamp(26px,6vw,38px);line-height:1.2}.card>p{color:#344057}.stations{margin:22px 0 0;padding:0;list-style:none}.stations li{padding:14px 0;border-top:1px solid #17213a14}.stations a{font-weight:800;color:#17213a}.stations span{color:#59657c;font-size:13px}.stations p{margin:4px 0 0;color:#344057}.footer{margin-top:22px;text-align:center;color:#59657c;font-size:13px}.footer a{color:inherit}</style>
</head>
<body>
<main class="wrap">
<a class="back" href="/radios.html">← Explorar rádios</a>
<article class="card">
<div class="brand">CONEXÃO FM · A MÚSICA QUE CONECTA VOCÊ</div>
<h1>${escapeHtml(collection.title)}</h1>
${collection.paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join("\n")}
<ul class="stations">${items}</ul>
<p class="source">Lista montada só com rádios de transmissão verificada e página curada na Conexão FM. A disponibilidade do áudio pode mudar; se uma emissora falhar, tente outra da lista ou volte em alguns minutos.</p>
</article>
<footer class="footer">Conexão FM — A música que conecta você · <a href="/privacidade.html">Privacidade</a> · <a href="/contato.html">Contato</a></footer>
</main>
</body>
</html>`;
}

export function buildRedirects(stations) {
  const lines = [
    "# Gerado por scripts/generate-radio-pages.mjs — não editar na mão.",
    "# Páginas curadas mudaram do slug do catálogo para slug legível."
  ];
  for (const station of stations) {
    if (!station.pageSlug || station.pageSlug === station.slug) continue;
    lines.push(`/radio/${station.slug}/ /radio/${station.pageSlug}/ 301`);
    lines.push(`/radio/${station.slug} /radio/${station.pageSlug}/ 301`);
  }
  return lines.join("\n") + "\n";
}

export function buildRobots(site = SITE) {
  return `User-agent: *\nAllow: /\nSitemap: ${site}/sitemap.xml\n`;
}

function getMeta(html, keys) {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const name = (tag.match(/\b(?:name|property)\s*=\s*["']([^"']+)["']/i) || [])[1] || "";
    const content = (tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i) || [])[1] || "";
    if (keys.some(key => name.toLowerCase() === key.toLowerCase()) && content) return cleanText(content, 500);
  }
  return "";
}

function jsonLdObjects(html) {
  const objects = [];
  for (const match of html.matchAll(/<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const parsed = JSON.parse(match[1].replace(/^\s*<!--|-->\s*$/g, ""));
      const visit = value => {
        if (!value || typeof value !== "object") return;
        if (Array.isArray(value)) return value.forEach(visit);
        objects.push(value);
        if (value["@graph"]) visit(value["@graph"]);
        if (value.itemListElement) visit(value.itemListElement);
      };
      visit(parsed);
    } catch {}
  }
  return objects;
}

function extractOfficialFacts(html) {
  const objects = jsonLdObjects(html);
  const radio = objects.find(item => /RadioStation|BroadcastService|Organization|LocalBusiness/i.test(String(item["@type"] || ""))) || {};
  const addressObject = typeof radio.address === "string" ? radio.address : radio.address?.streetAddress
    ? [radio.address.streetAddress, radio.address.addressLocality, radio.address.addressRegion].filter(Boolean).join(", ")
    : "";
  const description = getMeta(html, ["description", "og:description", "twitter:description"])
    || cleanText(radio.description, 500);
  const title = getMeta(html, ["og:site_name"]) || cleanText((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1], 140);
  const slogan = cleanText(radio.slogan || radio.alternateName, 160);
  const founded = cleanText(radio.foundingDate, 40);
  const telephone = cleanText(radio.telephone, 50);
  const frequency = cleanText(radio.broadcastFrequency || radio.frequency, 60);
  const address = cleanText(addressObject, 180);
  return { description, title, slogan, founded, telephone, frequency, address };
}

function findAboutLinks(html, baseUrl) {
  const links = [];
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = cleanText(match[2], 100);
    if (!/(sobre|about|a-r[aá]dio|quem somos|hist[oó]ria|institucional)/i.test(label + " " + match[1])) continue;
    try {
      const url = new URL(decodeEntities(match[1]), baseUrl);
      if (url.protocol !== "https:" || url.hostname !== new URL(baseUrl).hostname) continue;
      url.hash = "";
      if (!links.includes(url.href)) links.push(url.href);
    } catch {}
    if (links.length >= 2) break;
  }
  return links;
}

async function fetchOfficialPage(url, fetchImpl) {
  try {
    const target = new URL(url);
    if (target.protocol !== "https:" || target.username || target.password) return null;
    const response = await fetchImpl(target.href, {
      headers: { Accept: "text/html,application/xhtml+xml", "User-Agent": `ConexaoFM-RadioInfoBot/1.0 (+${SITE}/)` },
      redirect: "follow",
      signal: AbortSignal.timeout(7000)
    });
    if (!response.ok || !/text\/html|application\/xhtml\+xml/i.test(response.headers.get("content-type") || "")) return null;
    const finalUrl = new URL(response.url || target.href);
    if (finalUrl.protocol !== "https:" || finalUrl.hostname !== target.hostname) return null;
    const contentLength = Number(response.headers.get("content-length") || 0);
    if (contentLength > 700000) return null;
    const html = await response.text();
    if (!html || html.length > 700000) return null;
    return { html, url: finalUrl.href };
  } catch {
    return null;
  }
}

function normalizeStationName(value) {
  return String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
}

async function findDirectoryWebsite(station, fetchImpl) {
  const uuid = String(station.slug || "").match(/^rb-([a-f0-9-]{36})$/i)?.[1];
  const endpoint = uuid
    ? "https://all.api.radio-browser.info/json/stations/byuuid/" + uuid
    : "https://all.api.radio-browser.info/json/stations/byname/" + encodeURIComponent(String(station.name || "").slice(0, 100));
  if (!uuid && (!station.country_code || !station.name)) return "";
  try {
    const response = await fetchImpl(endpoint, {
      headers: { Accept: "application/json", "User-Agent": "ConexaoFM-RadioInfoBot/1.0" },
      signal: AbortSignal.timeout(7000)
    });
    if (!response.ok || !/application\/json/i.test(response.headers.get("content-type") || "")) return "";
    const data = await response.json();
    const records = Array.isArray(data) ? data : data ? [data] : [];
    let matches = records;
    if (!uuid) {
      const expectedName = normalizeStationName(station.name);
      const expectedCountry = String(station.country_code || "").toUpperCase();
      matches = records.filter(item =>
        normalizeStationName(item.name) === expectedName &&
        String(item.countrycode || "").toUpperCase() === expectedCountry
      );
    }
    const websites = [...new Set(matches.map(item => safeHttps(item.homepage)).filter(Boolean))];
    return websites.length === 1 ? websites[0] : "";
  } catch {
    return "";
  }
}

export async function enrichStation(station, fetchImpl = fetch) {
  // Página curada usa texto próprio e fatos do catálogo; não busca descrição
  // no site oficial para não misturar conteúdo de terceiro na página indexável.
  if (station.editorial) return { ...station, enrichment: null };
  let website = safeHttps(station.website_url);
  if (!website) website = await findDirectoryWebsite(station, fetchImpl);
  if (!website) return { ...station, enrichment: null };
  const currentDescription = cleanText(station.description, 500);
  const needsMore = currentDescription.length < 120 || !station.city || !station.state;
  if (!needsMore) return { ...station, enrichment: null };
  const homepage = await fetchOfficialPage(website, fetchImpl);
  if (!homepage) return { ...station, enrichment: null };
  const facts = extractOfficialFacts(homepage.html);
  let aboutFacts = {};
  let sourceUrl = homepage.url;
  const shouldCheckAbout = facts.description.length < 100 && !facts.slogan && !facts.founded;
  if (shouldCheckAbout) {
    for (const link of findAboutLinks(homepage.html, homepage.url)) {
      const aboutPage = await fetchOfficialPage(link, fetchImpl);
      if (!aboutPage) continue;
      const candidate = extractOfficialFacts(aboutPage.html);
      if (candidate.description.length > facts.description.length || candidate.slogan || candidate.founded) {
        aboutFacts = candidate;
        sourceUrl = aboutPage.url;
        if (candidate.description.length >= 100) break;
      }
    }
  }
  const merged = { ...facts, ...Object.fromEntries(Object.entries(aboutFacts).filter(([, value]) => Boolean(value))) };
  const description = merged.description.length >= currentDescription.length ? merged.description : "";
  const hasFacts = description || merged.slogan || merged.founded || merged.frequency || merged.telephone || merged.address;
  return {
    ...station,
    enrichment: hasFacts ? {
      description: description.slice(0, 500),
      slogan: merged.slogan,
      founded: merged.founded,
      frequency: merged.frequency,
      telephone: merged.telephone,
      address: merged.address,
      source_url: sourceUrl,
      source_name: new URL(website).hostname
    } : null
  };
}

export async function enrichStations(stations, fetchImpl = fetch, concurrency = 4) {
  const results = new Array(stations.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, concurrency), 6, stations.length) }, async () => {
    while (cursor < stations.length) {
      const index = cursor++;
      results[index] = await enrichStation(stations[index], fetchImpl);
    }
  });
  await Promise.all(workers);
  return results;
}

export function buildStationPage(station, site = SITE) {
  const slug = String(station.slug || "");
  if (!SLUG_PATTERN.test(slug)) throw new Error("Slug inválido: " + slug);
  const pageSlug = String(station.pageSlug || slug);
  if (!SLUG_PATTERN.test(pageSlug)) throw new Error("Slug de página inválido: " + pageSlug);
  const editorial = station.editorial || null;

  const name = String(editorial?.displayName || station.name || "Rádio online").trim();
  if (!name) throw new Error("Emissora sem nome: " + slug);
  const city = editorial?.cityLabel || [station.city, station.state].filter(Boolean).join(", ");
  const country = station.country_code === "BR" ? "Brasil" : (station.country_code || "Rádio online");
  const location = [city, country].filter(Boolean).join(" · ");
  const categories = Array.isArray(station.categories) ? station.categories : [];
  const description = String(station.description || "").trim();
  const enrichment = station.enrichment || {};
  const officialDescription = isUsefulStationDescription(enrichment.description) ? String(enrichment.description).trim() : "";
  const catalogDescription = isUsefulStationDescription(description) ? description : "";
  // Página curada usa só o texto próprio; descrição raspada não entra nela.
  const pageDescription = editorial ? "" : officialDescription;
  const indexable = isIndexableStationPage(station);
  const language = String(station.language || "").trim();
  const categoriesText = categories.map(value => String(value).replace(/-/g, " ")).join(", ");
  const metaParts = [`Ouça ${name} ao vivo na Conexão FM.`, location, categoriesText ? `Estilos: ${categoriesText}.` : "", indexable ? pageDescription : ""].filter(Boolean);
  const metaDescription = String(editorial?.summary || metaParts.join(" ")).slice(0, 155);
  const canonical = `${site}/radio/${pageSlug}/`;
  const logo = safeHttps(station.logo_url);
  const streamUrl = safeStreamUrl(station.stream_url);
  const website = safeHttps(station.website_url);
  const title = `${name} ao vivo — Ouvir rádio online | Conexão FM`;
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "RadioStation",
    "name": name,
    ...(editorial?.summary ? { "description": editorial.summary } : indexable && pageDescription ? { "description": pageDescription } : {}),
    ...(enrichment.slogan ? { "slogan": enrichment.slogan } : {}),
    ...(enrichment.founded ? { "foundingDate": enrichment.founded } : {}),
    ...(enrichment.telephone ? { "telephone": enrichment.telephone } : {}),
    ...(categories.length ? { "genre": categories } : {}),
    ...(language ? { "inLanguage": language } : {}),
    "url": canonical,
    ...(logo ? { "image": logo } : {}),
    ...(city ? { "address": { "@type": "PostalAddress", "addressLocality": editorial?.cityLabel ? editorial.cityLabel.replace(/\s*\(.*\)\s*$/, "") : station.city || undefined, "addressRegion": editorial?.region || station.state || undefined, "addressCountry": station.country_code || undefined } } : {}),
    "broadcastDisplayName": name,
    ...(website ? { "sameAs": [website] } : {})
  };
  const json = JSON.stringify(jsonLd).replace(/</g, "\\u003c");
  const tags = categories.map(category => `<li>${escapeHtml(category.replace(/-/g, " "))}</li>`).join("");
  const facts = [
    city ? ["Cidade", city] : null,
    station.state && !city ? ["Estado", station.state] : null,
    country ? ["País", country] : null,
    language ? ["Idioma", language] : null,
    categoriesText ? ["Estilos musicais", categoriesText] : null,
    editorial?.frequency ? ["Frequência", editorial.frequency] : enrichment.frequency ? ["Frequência", enrichment.frequency] : null,
    enrichment.founded ? ["Fundação", enrichment.founded] : null,
    enrichment.address ? ["Endereço informado", enrichment.address] : null,
    enrichment.telephone ? ["Telefone", enrichment.telephone] : null
  ].filter(Boolean);
  const factsMarkup = facts.length ? `<section class="details" aria-labelledby="details-title"><h2 id="details-title">Informações da emissora</h2><dl>${facts.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl></section>` : "";
  const logoMarkup = logo
    ? `<img class="logo" src="${escapeHtml(logo)}" alt="Logotipo de ${escapeHtml(name)}" width="112" height="112">`
    : '<div class="logo-placeholder" aria-hidden="true">♫</div>';
  const editorialMarkup = editorial ? `<section class="about editorial" aria-labelledby="about-title"><h2 id="about-title">Ouvir ${escapeHtml(name)} online</h2>${editorial.paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join("")}<p class="source">Texto de curadoria da Conexão FM a partir dos dados do catálogo (nome, localidade, estilos e transmissão verificada). A disponibilidade do áudio pode mudar; se o player falhar, tente de novo em alguns minutos ou consulte o site da emissora.</p></section>` : "";
  const related = Array.isArray(station.relatedStations) ? station.relatedStations : [];
  const collectionLinks = Array.isArray(station.collectionLinks) ? station.collectionLinks : [];
  const collectionsMarkup = editorial && collectionLinks.length ? `<nav class="related" aria-label="Coleções"><h2>Veja também</h2><ul>${collectionLinks.map(item => `<li><a href="/${escapeHtml(item.slug)}/">${escapeHtml(item.title)}</a></li>`).join("")}</ul></nav>` : "";
  const relatedMarkup = editorial && related.length ? `<nav class="related" aria-labelledby="related-title"><h2 id="related-title">Outras rádios para conhecer</h2><ul>${related.map(item => `<li><a href="/radio/${escapeHtml(item.pageSlug)}/">${escapeHtml(item.name)}</a>${item.cityLabel ? ` <span>${escapeHtml(item.cityLabel)}</span>` : ""}</li>`).join("")}</ul><p>Quer entender como o catálogo é montado e verificado? Leia <a href="/catalogo-radio-online.html">como funciona o catálogo de rádios</a> e o <a href="/guia-radio-online.html">guia para ouvir rádio online</a>.</p></nav>` : "";

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#17213A">
<meta name="robots" content="${indexable ? "index,follow" : "noindex,follow"}">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(metaDescription)}">
<link rel="canonical" href="${canonical}">
<link rel="icon" type="image/svg+xml" href="/assets/radio.svg">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Conexão FM">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(metaDescription)}">
<meta property="og:url" content="${canonical}">
<meta name="twitter:card" content="summary">
${logo ? `<meta property="og:image" content="${escapeHtml(logo)}">` : ""}
<script type="application/ld+json">${json}</script>
<style id="radio-page-styles">
*{box-sizing:border-box}body{margin:0;background:#f5f4ef;color:#17213a;font:16px/1.6 system-ui,-apple-system,sans-serif}.wrap{width:min(760px,calc(100% - 28px));margin:28px auto 70px}.back{display:inline-block;padding:10px 14px;border:1px solid #17213a26;border-radius:12px;background:#fff;color:#17213a;text-decoration:none;font-weight:700}.card{margin-top:20px;padding:clamp(22px,5vw,40px);border:1px solid #17213a20;border-radius:22px;background:#fff;box-shadow:0 12px 36px #17213a0c}.brand{color:#e66b55;font-size:13px;font-weight:800;letter-spacing:.05em}.logo{display:block;width:112px;height:112px;margin:22px 0 18px;object-fit:contain;border-radius:22px;background:#f1eee9}.logo-placeholder{display:grid;place-items:center;width:112px;height:112px;margin:22px 0 18px;border-radius:22px;background:#f1eee9;color:#e66b55;font-size:40px}h1{margin:0 0 8px;font-size:clamp(26px,6vw,38px);line-height:1.2;overflow-wrap:anywhere}.location{margin:0;color:#59657c}.description{margin:22px 0;color:#344057}.tags{display:flex;flex-wrap:wrap;gap:8px;padding:0;list-style:none}.tags li{padding:6px 11px;border-radius:999px;background:#f1eee9;font-size:13px}.details{margin-top:26px;padding-top:20px;border-top:1px solid #17213a18}.details h2,.about h2{font-size:19px;margin:0 0 12px}.details dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;margin:0}.details dl div{padding:12px;border-radius:12px;background:#f5f4ef}.details dt{font-size:12px;color:#59657c}.details dd{margin:3px 0 0;font-weight:700;overflow-wrap:anywhere}.about{margin-top:24px}.about p{margin:0;color:#344057}.about .source{margin-top:12px;font-size:13px}.about .source a{color:#344057}.listen{display:inline-flex;align-items:center;justify-content:center;min-height:48px;margin:10px 0 12px;padding:10px 20px;border-radius:12px;background:#17213a;color:#fff;text-decoration:none;font-weight:800;box-shadow:0 4px 12px #17213a20}.listen:focus-visible{outline:3px solid #e66b55;outline-offset:3px}.website{display:block;margin-top:16px;color:#344057}.footer{margin-top:22px;text-align:center;color:#59657c;font-size:13px}.footer a{color:inherit}@media(max-width:520px){.wrap{margin-top:16px}.card{border-radius:17px}}
.listen{font:inherit;cursor:pointer;border:0}.listen[disabled]{opacity:.55;cursor:not-allowed}.station-player{display:flex;align-items:center;flex-wrap:wrap;gap:12px;margin:10px 0 12px}.station-player .listen{margin:0}.station-player-status{color:#59657c;font-size:14px;font-weight:700}${editorial ? "\n.editorial p{margin:0 0 14px}.related{margin-top:26px;padding-top:20px;border-top:1px solid #17213a18}.related h2{font-size:19px;margin:0 0 12px}.related ul{margin:0 0 14px;padding-left:20px}.related li{margin:6px 0}.related span{color:#59657c;font-size:13px}.related p{color:#344057}" : ""}
</style>
</head>
<body>
<main class="wrap">
<a class="back" href="/radios.html">← Explorar rádios</a>
<article class="card">
<div class="brand">CONEXÃO FM · A MÚSICA QUE CONECTA VOCÊ</div>
${logoMarkup}
<h1>${escapeHtml(name)}</h1>
<div class="station-player" data-station-player data-stream-url="${escapeHtml(streamUrl)}" data-station-name="${escapeHtml(name)}" data-station-location="${escapeHtml(location)}" data-station-logo="${escapeHtml(logo)}">
<button class="listen" type="button" id="stationPlayToggle"${streamUrl ? "" : " disabled"} aria-pressed="false">▶ Ouvir rádio</button>
<span class="station-player-status" id="stationPlayerStatus" role="status" aria-live="polite">${streamUrl ? "Toque para ouvir ao vivo" : "Transmissão online indisponível no momento"}</span>
<audio id="stationAudio" preload="none"></audio>
</div>
<p class="location">${escapeHtml(location || "Rádio online")}</p>
${tags ? `<ul class="tags" aria-label="Estilos musicais">${tags}</ul>` : ""}
${editorialMarkup || (pageDescription ? '<section class="about" aria-labelledby="about-title"><h2 id="about-title">Informações da emissora</h2><p class="description">' + escapeHtml(pageDescription) + '</p>' + (enrichment.source_url ? '<p class="source">Descrição consultada no <a href="' + escapeHtml(enrichment.source_url) + '" rel="nofollow noopener noreferrer" target="_blank">' + escapeHtml(enrichment.source_name || "site oficial da emissora") + '</a>.</p>' : '') + '</section>' : catalogDescription ? '<section class="about" aria-labelledby="catalog-title"><h2 id="catalog-title">Descrição cadastrada no catálogo</h2><p class="description">' + escapeHtml(catalogDescription) + '</p><p class="source">Esta descrição foi enviada ao diretório e não foi confirmada pela emissora.</p></section>' : '<p class="description">Esta página reúne os dados disponíveis no catálogo para identificar a emissora e facilitar o acesso à transmissão online. As informações e a disponibilidade do áudio podem mudar; consulte também o site oficial, quando informado.</p>')}${factsMarkup}${collectionsMarkup ? "\n" + collectionsMarkup : ""}${relatedMarkup ? "\n" + relatedMarkup : ""}
${website ? `<a class="website" href="${escapeHtml(website)}" target="_blank" rel="noopener noreferrer">Visitar o site da emissora ↗</a>` : ""}
</article>
<footer class="footer">Conexão FM — A música que conecta você · <a href="/privacidade.html">Privacidade</a> · <a href="/contato.html">Contato</a></footer>
</main>
<script src="/assets/js/stream-recovery.js?v=20261222b"></script>
<script>
(function(){
  var box=document.querySelector("[data-station-player]");
  if(!box)return;
  var button=document.getElementById("stationPlayToggle");
  var status=document.getElementById("stationPlayerStatus");
  var audio=document.getElementById("stationAudio");
  var streamUrl=box.getAttribute("data-stream-url")||"";
  if(!button||!status||!audio||!streamUrl||!window.ConexaoFmStreamRecovery)return;
  function setStatus(text){status.textContent=text}
  function syncButton(){
    var playing=!audio.paused;
    button.textContent=playing?"⏸ Pausar":"▶ Ouvir rádio";
    button.setAttribute("aria-pressed",playing?"true":"false");
    if("mediaSession" in navigator){try{navigator.mediaSession.playbackState=playing?"playing":"paused"}catch(e){}}
  }
  var recovery=window.ConexaoFmStreamRecovery.createStreamRecovery(audio,{onEvent:function(type){
    if(type==="reconnecting"||type==="resuming"||type==="retry-scheduled")setStatus("Reconectando à transmissão…");
    else if(type==="playing")setStatus("Tocando agora");
    else if(type==="waiting")setStatus("Carregando transmissão…");
    else if(type==="giveup"||type==="initial-failure")setStatus("Transmissão indisponível — toque para tentar de novo");
    syncButton();
  }});
  recovery.setSource(streamUrl);
  function setupMediaSession(){
    if(!("mediaSession" in navigator))return;
    try{
      var logo=box.getAttribute("data-station-logo")||"";
      navigator.mediaSession.metadata=new MediaMetadata({
        title:box.getAttribute("data-station-name")||"Rádio online",
        artist:"Conexão FM",
        album:box.getAttribute("data-station-location")||"Rádio online",
        artwork:logo?[{src:logo}]:[]
      });
      navigator.mediaSession.setActionHandler("play",function(){recovery.userPlay().catch(function(){});syncButton()});
      navigator.mediaSession.setActionHandler("pause",function(){recovery.userPause();setStatus("Pausado");syncButton()});
    }catch(e){}
  }
  button.addEventListener("click",function(){
    if(audio.paused){
      setStatus("Carregando transmissão…");
      setupMediaSession();
      recovery.userPlay().then(syncButton).catch(function(){setStatus("Transmissão indisponível — toque para tentar de novo");syncButton()});
    }else{
      recovery.userPause();
      setStatus("Pausado");
    }
    syncButton();
  });
  audio.addEventListener("playing",function(){setStatus("Tocando agora");setupMediaSession();syncButton()});
  audio.addEventListener("pause",syncButton);
  window.addEventListener("online",function(){recovery.nudge("online")});
  document.addEventListener("visibilitychange",function(){if(document.visibilityState==="visible")recovery.nudge("return")});
})();
</script>
</body>
</html>`;
}

export function buildSitemap(existingXml, stations, site = SITE, collections = []) {
  const base = existingXml.match(/<url>[\s\S]*?<\/url>/g) || [];
  // Páginas institucionais são mantidas, com a origem reescrita para a base
  // atual: é o que permite trocar de domínio só mudando SITE_URL. URLs de
  // rádios e coleções são regeneradas, então saem da base para não duplicar.
  const collectionPaths = collections.map(collection => `/${collection.slug}/`);
  const kept = base
    .filter(entry => !entry.includes("/radio/") && !collectionPaths.some(path => entry.includes(path)))
    .map(entry => entry.replace(/(<loc>)https?:\/\/[^/<]+/, `$1${site}`));
  const stationUrls = stations.filter(isIndexableStationPage).map(station =>
    `  <url><loc>${site}/radio/${station.pageSlug || station.slug}/</loc></url>`
  );
  const collectionUrls = collections.map(collection =>
    `  <url><loc>${site}/${collection.slug}/</loc></url>`
  );
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...kept, ...collectionUrls, ...stationUrls].join("\n")}\n</urlset>\n`;
}

export async function fetchAllStations(fetchImpl = fetch) {
  const stations = [];
  let offset = 0;
  while (true) {
    const response = await fetchImpl(`${API}/api/stations?limit=100&offset=${offset}`, {
      headers: { Accept: "application/json" }
    });
    if (!response.ok) throw new Error(`API de rádios respondeu HTTP ${response.status}`);
    const data = await response.json();
    const batch = Array.isArray(data.stations) ? data.stations : [];
    stations.push(...batch);
    if (!data.pagination?.has_more || batch.length === 0) break;
    offset += batch.length;
    if (offset > 100000) throw new Error("Catálogo excedeu o limite de segurança");
  }
  const seen = new Set();
  return stations.filter(station => {
    if (!/^[a-z0-9-]{1,70}$/.test(String(station.slug || "")) || seen.has(station.slug)) return false;
    seen.add(station.slug);
    return station.is_active !== false;
  });
}

export async function loadEditorial() {
  try {
    return JSON.parse(await readFile(path.join(ROOT, "data", "editorial.json"), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return { stations: {} };
    throw error;
  }
}

export async function generate() {
  const catalogStations = await fetchAllStations();
  if (!catalogStations.length) throw new Error("A API não retornou rádios; páginas existentes foram preservadas.");
  const editorial = await loadEditorial();
  // Valida a curadoria antes de apagar qualquer página existente.
  applyEditorial(catalogStations, editorial);
  const collections = buildCollections(catalogStations, editorial);
  const stations = await enrichStations(catalogStations);
  const enrichedCount = stations.filter(station => station.enrichment).length;
  const curatedCount = stations.filter(station => station.editorial).length;
  console.log(`Informações adicionais encontradas em ${enrichedCount} de ${stations.length} rádios.`);
  console.log(`Páginas curadas indexáveis: ${curatedCount}. Coleções cidade/gênero: ${collections.length}. Base do site: ${SITE}`);

  await mkdir(OUTPUT, { recursive: true });
  for (const entry of await readdir(OUTPUT, { withFileTypes: true })) {
    if (entry.isDirectory()) await rm(path.join(OUTPUT, entry.name), { recursive: true, force: true });
  }
  for (const station of stations) {
    const dir = path.join(OUTPUT, station.pageSlug || station.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), buildStationPage(station), "utf8");
  }

  for (const collection of collections) {
    const dir = path.join(ROOT, collection.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), buildCollectionPage(collection), "utf8");
  }
  const sitemapPath = path.join(ROOT, "sitemap.xml");
  const current = await readFile(sitemapPath, "utf8");
  await writeFile(sitemapPath, buildSitemap(current, stations, SITE, collections), "utf8");
  await writeFile(path.join(ROOT, "_redirects"), buildRedirects(stations), "utf8");
  await writeFile(path.join(ROOT, "robots.txt"), buildRobots(), "utf8");
  return stations.length;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  generate().then(count => {
    console.log(`Páginas individuais geradas: ${count}`);
  }).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
