import { test } from "node:test";
import assert from "node:assert/strict";
import { applyEditorial, buildCollectionPage, buildCollections, buildRedirects, buildRobots, buildStationPage, buildSitemap, escapeHtml, enrichStation, enrichStations, isUsefulStationDescription, isIndexableStationPage, siteBaseUrl } from "./generate-radio-pages.mjs";

const station = {
  slug: "radio-teste",
  name: "Rádio <Teste> & Cia",
  description: "Música para todos.",
  language: "Português",
  city: "Campinas",
  state: "SP",
  country_code: "BR",
  categories: ["pop", "flashback"],
  logo_url: "https://example.com/logo.png",
  website_url: "https://example.com",
  stream_url: "https://stream.example.com/live.mp3"
};

test("escapa conteúdo fornecido pelo catálogo", () => {
  assert.equal(escapeHtml("<script>"), "&lt;script&gt;");
});

test("gera página individual com SEO e conteúdo visível antes do JavaScript", () => {
  const html = buildStationPage(station);
  assert.match(html, /<title>Rádio &lt;Teste&gt; &amp; Cia ao vivo/);
  assert.match(html, /name="description"/);
  assert.match(html, /rel="canonical" href="https:\/\/radio-conexao-fm\.pages\.dev\/radio\/radio-teste\//);
  assert.match(html, /application\/ld\+json/);
  assert.match(html, /<style id="radio-page-styles">[\s\S]*\.listen\{[\s\S]*<\/style>/);
  assert.match(html, /<h1>Rádio &lt;Teste&gt; &amp; Cia<\/h1>\s*<div class="station-player" data-station-player data-stream-url="https:\/\/stream\.example\.com\/live\.mp3"/);
  assert.match(html, /id="stationPlayToggle" aria-pressed="false">▶ Ouvir rádio<\/button>/);
  assert.match(html, /<audio id="stationAudio" preload="none"><\/audio>/);
  assert.match(html, /src="\/assets\/js\/stream-recovery\.js\?v=20261222b"/);
  assert.match(html, /Campinas, SP/);
  assert.match(html, /name="robots" content="noindex,follow"/);
  assert.match(html, /Esta página reúne os dados disponíveis no catálogo/);
  assert.doesNotMatch(html, /Sobre a Rádio &lt;Teste&gt; &amp; Cia/);
  assert.match(html, /Estilos musicais/);
  assert.doesNotMatch(html, /stationPlayerOverlay|station-player-frame|Voltar à rádio|<iframe/);
  assert.doesNotMatch(html, /radio\.html\?station=/);
  assert.match(html, /https:\/\/example\.com\/logo\.png/);
});

test("rejeita slug inválido para impedir caminhos inseguros", () => {
  assert.throws(() => buildStationPage({ ...station, slug: "../fora" }), /Slug inválido/);
});

test("sitemap mantém páginas institucionais e adiciona URLs de rádios", () => {
  const current = '<?xml version="1.0"?><urlset><url><loc>https://radio-conexao-fm.pages.dev/</loc></url></urlset>';
  const indexable = { ...station, enrichment: {
    description: "A emissora apresenta uma programação regional com música brasileira, entrevistas, notícias locais e serviços para os moradores. A equipe acompanha acontecimentos da cidade e oferece conteúdos variados durante diferentes horários da semana.",
    source_url: "https://radio.example/sobre",
    source_name: "radio.example"
  }};
  const xml = buildSitemap(current, [station, indexable]);
  assert.match(xml, /https:\/\/radio-conexao-fm\.pages\.dev\//);
  assert.match(xml, /https:\/\/radio-conexao-fm\.pages\.dev\/radio\/radio-teste\//);
  assert.doesNotMatch(xml, /\/radio\/radio-teste\/.*\/radio\/radio-teste/);
});


test("página não inventa descrição quando o catálogo não possui uma", () => {
  const html = buildStationPage({ ...station, description: "", categories: [], language: "" });
  assert.doesNotMatch(html, /Sobre a Rádio/);
  assert.match(html, /noindex,follow/);
  assert.match(html, /Informações da emissora/);
  assert.match(html, /Ouvir rádio/);
});


test("busca descrição e dados no site oficial e em página interna Sobre", async () => {
  const requests = [];
  const fetchImpl = async url => {
    requests.push(String(url));
    const isAbout = String(url).endsWith("/sobre");
    const html = isAbout
      ? '<html><head><meta name="description" content="A Rádio Teste transmite jornalismo, música e informação regional desde sua fundação. Sua programação acompanha a comunidade local durante todo o dia."></head><body><script type="application/ld+json">{"@type":"RadioStation","name":"Rádio Teste","broadcastFrequency":"FM 98.7","foundingDate":"1985"}</script></body></html>'
      : '<html><head><title>Rádio Teste</title></head><body><a href="/sobre">Sobre a rádio</a></body></html>';
    return new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  };
  const result = await enrichStation({ ...station, description: "", website_url: "https://radio.example/" }, fetchImpl);
  assert.match(result.enrichment.description, /jornalismo, música e informação regional/);
  assert.equal(result.enrichment.frequency, "FM 98.7");
  assert.equal(result.enrichment.founded, "1985");
  assert.equal(result.enrichment.source_url, "https://radio.example/sobre");
  assert.equal(requests.length, 2);
  const enrichedStation = { ...result, enrichment: { ...result.enrichment, description: "A Rádio Teste transmite jornalismo, música e informação regional desde sua fundação. Sua programação acompanha a comunidade local durante todo o dia, oferece entrevistas, prestação de serviços e notícias que ajudam os ouvintes a conhecer os acontecimentos da região." }};
  assert.equal(isIndexableStationPage(enrichedStation), true);
  const html = buildStationPage(enrichedStation);
  assert.match(html, /name="robots" content="index,follow"/);
  assert.match(html, /Descrição consultada no/);
  assert.match(html, /FM 98\.7/);
  assert.match(html, /Rádio Teste transmite jornalismo/);
  assert.match(html, /<p class="description">A Rádio Teste transmite jornalismo/);
  assert.doesNotMatch(html, /\\?\$\{pageDescription/);
});

test("usa o diretório Radio Browser para localizar o site oficial quando o cadastro não tem URL", async () => {
  const requests = [];
  const fetchImpl = async url => {
    requests.push(String(url));
    if (String(url).includes("byuuid")) {
      return new Response(JSON.stringify([{ homepage: "https://radio.example/" }]), {
        status: 200, headers: { "content-type": "application/json" }
      });
    }
    return new Response('<html><head><meta name="description" content="Emissora regional com programação de música, notícias e prestação de serviços para a comunidade."></head></html>', {
      status: 200, headers: { "content-type": "text/html" }
    });
  };
  const result = await enrichStation({ ...station, slug: "rb-12345678-1234-1234-1234-123456789abc", description: "", website_url: "" }, fetchImpl);
  assert.match(result.enrichment.description, /Emissora regional/);
  assert.equal(requests.length, 2);
});

test("não consulta rádios que já possuem descrição completa e localização", async () => {
  let calls = 0;
  const result = await enrichStation({
    ...station,
    description: "Uma descrição detalhada da emissora com programação, história, equipe, região e informações suficientes para apresentar o conteúdo ao público.",
    city: "Campinas", state: "SP"
  }, async () => { calls += 1; throw new Error("não deveria consultar"); });
  assert.equal(calls, 0);
  assert.equal(result.enrichment, null);
});

test("não aceita redirecionamento para outro domínio como fonte oficial", async () => {
  const result = await enrichStation({ ...station, description: "", website_url: "https://radio.example/" }, async () => ({
    ok: true,
    url: "https://outro-dominio.example/",
    headers: new Headers({ "content-type": "text/html" }),
    text: async () => '<html><head><meta name="description" content="Descrição falsa suficientemente longa para ser usada."></head></html>'
  }));
  assert.equal(result.enrichment, null);
});

test("enriquece várias rádios sem interromper o lote quando um site falha", async () => {
  const result = await enrichStations([
    { ...station, description: "", website_url: "https://ok.example/" },
    { ...station, slug: "radio-sem-site", description: "", website_url: "" }
  ], async url => {
    if (String(url).includes("ok.example")) {
      return new Response('<html><head><meta name="description" content="Rádio com programação regional, música e notícias para os ouvintes de toda a região."></head></html>', {
        status: 200, headers: { "content-type": "text/html" }
      });
    }
    throw new Error("site fora do ar");
  }, 2);
  assert.match(result[0].enrichment.description, /programação regional/);
  assert.equal(result[1].enrichment, null);
});


test("localiza o site oficial por nome e país quando a rádio não tem UUID nem site cadastrado", async () => {
  const requests = [];
  const fetchImpl = async url => {
    requests.push(String(url));
    if (String(url).includes("/byname/")) {
      return new Response(JSON.stringify([
        { name: station.name, countrycode: "BR", homepage: "https://radio.example/" },
        { name: "Outra Rádio", countrycode: "BR", homepage: "https://other.example/" }
      ]), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response('<html><head><meta name="description" content="Emissora com música, informação e programação local para a comunidade durante toda a semana."></head></html>', {
      status: 200, headers: { "content-type": "text/html" }
    });
  };
  const result = await enrichStation({ ...station, slug: "radio-sem-uuid", description: "", website_url: "" }, fetchImpl);
  assert.match(result.enrichment.description, /música, informação e programação local/);
  assert.match(requests[0], /byname/);
  assert.equal(requests.length, 2);
});

test("não escolhe um site quando o diretório retorna duas fontes possíveis para a mesma rádio", async () => {
  const result = await enrichStation({ ...station, slug: "radio-sem-uuid", description: "", website_url: "" }, async () =>
    new Response(JSON.stringify([
      { name: station.name, countrycode: "BR", homepage: "https://one.example/" },
      { name: station.name, countrycode: "BR", homepage: "https://two.example/" }
    ]), { status: 200, headers: { "content-type": "application/json" } })
  );
  assert.equal(result.enrichment, null);
});


test("descrições genéricas, curtas ou suspeitas não qualificam páginas para indexação", () => {
  assert.equal(isUsefulStationDescription("Música para todos."), false);
  assert.equal(isUsefulStationDescription("Vastos anos de experiência tem sido aceito pela crítica na elaboração de mais delícias musicais."), false);
  assert.equal(isIndexableStationPage({ ...station, enrichment: { description: "Descrição útil e longa, mas sem fonte oficial.", source_url: "" }}), false);
});

test("páginas sem descrição oficial substancial ficam fora do sitemap", () => {
  const current = '<?xml version="1.0"?><urlset><url><loc>https://radio-conexao-fm.pages.dev/</loc></url></urlset>';
  const thin = { ...station, enrichment: { description: "Rádio local com música.", source_url: "https://radio.example/" }};
  const xml = buildSitemap(current, [thin]);
  assert.doesNotMatch(xml, /\/radio\/radio-teste\//);
});

const editorialEntry = {
  slug: "radio-teste-campinas",
  cityLabel: "Campinas (SP)",
  region: "SP",
  frequency: "98.7 FM",
  categories: ["pop"],
  summary: "Ouça a Rádio Teste de Campinas online na Conexão FM.",
  paragraphs: [
    "A Rádio Teste é a emissora de Campinas para quem quer pop conhecido acompanhando o dia, seja no trabalho, no carro ou em casa. O catálogo registra a cidade e o estilo, e essa combinação simples é justamente o que torna a escuta fácil: você aperta o play sabendo o clima que vai encontrar, sem precisar montar playlist nem trocar de estação a cada hora para fugir de um gênero que não combina com o momento.",
    "Para quem mora na região de Campinas, ouvir online também resolve os pontos onde o sinal FM falha, como garagens, prédios e o transporte com fone de ouvido. Para quem saiu da cidade, a transmissão pela internet mantém o vínculo com uma emissora conhecida do dial local. É uma companhia leve para tarefas do dia a dia, estudo com música de fundo e deslocamentos pela cidade e pela região metropolitana.",
    "Nesta página da Conexão FM, o botão de ouvir abre a transmissão cadastrada da Rádio Teste no player, com stream verificado na checagem mais recente do catálogo. Se o áudio demorar alguns segundos para começar, é o carregamento normal de uma transmissão ao vivo pela internet. Em rede móvel, vale preferir o Wi-Fi em escutas longas para economizar a franquia de dados do celular."
  ]
};

test("página curada é indexável, usa slug legível e texto próprio sem descrição raspada", () => {
  const stations = applyEditorial([
    { ...station, slug: "rb-12345678-1234-1234-1234-123456789abc", enrichment: { description: "Descrição oficial raspada que não deve aparecer na página curada de forma alguma.", source_url: "https://radio.example/" } },
    { ...station, slug: "outra-radio", name: "Outra Rádio" }
  ], { stations: { "rb-12345678-1234-1234-1234-123456789abc": editorialEntry, "outra-radio": { ...editorialEntry, slug: "outra-radio-campinas" } } });
  const curated = stations[0];
  assert.equal(isIndexableStationPage(curated), true);
  const html = buildStationPage(curated);
  assert.match(html, /name="robots" content="index,follow"/);
  assert.match(html, /rel="canonical" href="https:\/\/radio-conexao-fm\.pages\.dev\/radio\/radio-teste-campinas\/"/);
  assert.match(html, /data-station-player data-stream-url="https:\/\/stream\.example\.com\/live\.mp3"/);
  assert.match(html, /Ouvir Rádio &lt;Teste&gt; &amp; Cia online/);
  assert.match(html, /Campinas \(SP\)/);
  assert.match(html, /98\.7 FM/);
  assert.match(html, /href="\/radio\/outra-radio-campinas\/"/);
  assert.doesNotMatch(html, /Descrição oficial raspada/);
  const xml = buildSitemap("<urlset><url><loc>https://radio-conexao-fm.pages.dev/</loc></url></urlset>", stations);
  assert.match(xml, /\/radio\/radio-teste-campinas\//);
  assert.doesNotMatch(xml, /rb-12345678/);
  const redirects = buildRedirects(stations);
  assert.match(redirects, /\/radio\/rb-12345678-1234-1234-1234-123456789abc\/ \/radio\/radio-teste-campinas\/ 301/);
});

test("curadoria inválida interrompe a geração em vez de indexar página fina", () => {
  assert.throws(
    () => applyEditorial([{ ...station }], { stations: { "radio-teste": { slug: "x", paragraphs: ["curto"] } } }),
    /Texto curado curto demais/
  );
  assert.throws(
    () => applyEditorial([{ ...station }], { stations: { "nao-existe": editorialEntry } }),
    /fora do catálogo/
  );
});

test("base do site é configurável por SITE_URL e reescreve sitemap e robots", () => {
  assert.equal(siteBaseUrl({}), "https://radio-conexao-fm.pages.dev");
  assert.equal(siteBaseUrl({ SITE_URL: "https://conexaofm.example.com/" }), "https://conexaofm.example.com");
  assert.throws(() => siteBaseUrl({ SITE_URL: "http://conexaofm.example.com" }), /https/);
  const xml = buildSitemap(
    "<urlset><url><loc>https://radio-conexao-fm.pages.dev/sobre.html</loc></url></urlset>",
    [],
    "https://conexaofm.example.com"
  );
  assert.match(xml, /https:\/\/conexaofm\.example\.com\/sobre\.html/);
  assert.match(buildRobots("https://conexaofm.example.com"), /Sitemap: https:\/\/conexaofm\.example\.com\/sitemap\.xml/);
});

test("coleções cidade/gênero só com rádios curadas suficientes e entram no sitemap", () => {
  const mk = (slug, name, categories, cityLabel) => ({ ...station, slug, name });
  const stations = applyEditorial([
    mk("a", "Rádio A", ["pop"], "Campinas (SP)"), mk("b", "Rádio B", ["pop"], "Campinas (SP)"),
    mk("c", "Rádio C", ["pop"], "Campinas (SP)"), mk("d", "Rádio D", ["rock"], "Campinas (SP)")
  ], { stations: {
    a: { ...editorialEntry, slug: "radio-a", categories: ["pop"] },
    b: { ...editorialEntry, slug: "radio-b", categories: ["pop"] },
    c: { ...editorialEntry, slug: "radio-c", categories: ["pop"] },
    d: { ...editorialEntry, slug: "radio-d", categories: ["rock"] }
  } });
  const editorial = { collections: [
    { slug: "radios-de-campinas", title: "Rádios de Campinas online", summary: "Rádios de Campinas.",
      match: { cityLabel: "Campinas (SP)" }, paragraphs: editorialEntry.paragraphs },
    { slug: "radio-pop-online", title: "Rádio pop online", summary: "Pop online.", minStations: 3,
      match: { categories: ["pop"] }, paragraphs: editorialEntry.paragraphs }
  ] };
  const collections = buildCollections(stations, editorial);
  assert.equal(collections[0].stations.length, 4);
  assert.equal(collections[1].stations.length, 3);
  const html = buildCollectionPage(collections[0]);
  assert.match(html, /name="robots" content="index,follow"/);
  assert.match(html, /rel="canonical" href="https:\/\/radio-conexao-fm\.pages\.dev\/radios-de-campinas\/"/);
  assert.match(html, /href="\/radio\/radio-a\/"/);
  assert.match(buildStationPage(stations[0]), /href="\/radios-de-campinas\/"/);
  const xml = buildSitemap("<urlset><url><loc>https://radio-conexao-fm.pages.dev/radios-de-campinas/</loc></url></urlset>", stations, undefined, collections);
  assert.equal((xml.match(/radios-de-campinas/g) || []).length, 1);
  assert.match(xml, /\/radio-pop-online\//);
  assert.throws(() => buildCollections(stations, { collections: [
    { slug: "radio-rock-online", title: "Rock", match: { categories: ["rock"] }, paragraphs: editorialEntry.paragraphs }
  ] }), /página fina/);
});

test("player inline: sem stream https válido, botão desabilitado e página intacta", () => {
  for (const stream_url of ["http://stream.example.com/live", "", "https://127.0.0.1/live"]) {
    const html = buildStationPage({ ...station, stream_url });
    assert.match(html, /id="stationPlayToggle" disabled/);
    assert.match(html, /Transmissão online indisponível no momento/);
    assert.doesNotMatch(html, /data-stream-url="http:/);
    assert.match(html, /rel="canonical"/);
  }
});
