# Troca para domínio próprio (preparado, ainda não executado)

Estado atual: o site roda em `https://radio-conexao-fm.pages.dev` (Cloudflare
Pages). O domínio próprio fica para o mês seguinte; nada aqui deve ser feito
antes de o domínio estar comprado e apontado no Cloudflare.

## O que já está preparado no código

- `scripts/generate-radio-pages.mjs` lê a base pública da variável de ambiente
  `SITE_URL` (padrão: `https://radio-conexao-fm.pages.dev`). Com `SITE_URL`
  definida, a regeneração atualiza canonical/OG/schema das páginas de rádio,
  `sitemap.xml` (inclusive as URLs institucionais) e `robots.txt`.
- `_redirects` (gerado) cuida dos slugs antigos das rádios curadas e continua
  valendo em qualquer domínio servido pelo mesmo projeto do Pages.

## Passo a passo no dia da troca

1. Comprar o domínio e conectá-lo ao projeto no Cloudflare Pages
   (Custom domains), mantendo o `pages.dev` ativo durante a transição.
2. Definir `SITE_URL=https://SEU-DOMINIO` no ambiente que roda
   `node scripts/generate-radio-pages.mjs` (local e/ou workflow) e regenerar.
   Conferir o diff: canonical das rádios, `sitemap.xml` e `robots.txt` devem
   apontar para o domínio novo.
3. Atualizar os canonicals/OG das páginas estáticas da raiz (busca por
   `radio-conexao-fm.pages.dev` nos `*.html` da raiz: `index.html`,
   `sobre.html`, guias, `privacidade.html`, `contato.html`, etc.).
4. Adicionar o domínio novo às origens permitidas da API em
   `api/src/index.js` (CORS) e fazer deploy do Worker; sem isso o player e o
   catálogo podem falhar no domínio novo.
5. Redirecionar o endereço antigo para o novo (regra no Cloudflare ou
   `_redirects` com domínio, conforme o plano), preservando os caminhos.
6. Google Search Console: adicionar a propriedade do domínio novo, enviar o
   `sitemap.xml` novo e acompanhar a migração (ferramenta de mudança de
   endereço, se aplicável). Manter a propriedade antiga monitorada.
7. AdSense: adicionar o domínio novo na conta, aguardar a revisão do site
   nesse domínio e só então reaplicar/ativar anúncios nele. Não reaplicar
   antes de o conteúdo curado estar no ar e indexado no domínio novo.
8. Atualizar links externos conhecidos (perfis, descrições) para o domínio
   novo e conferir `ads.txt` acessível na raiz do domínio novo.
