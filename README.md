# Rádio Conexão FM

Site estático responsivo para descobrir e ouvir rádios online, sem APIs pagas, servidor próprio ou processo de build.

## Páginas
- `index.html`: início e player de rádio.
- `radios.html`: descoberta por gênero musical.
- `favoritos.html`: lista dos favoritos salvos neste navegador.
- `sobre.html`: informações sobre o projeto.
- `indicar.html`: formulário que prepara uma mensagem para enviar pelo WhatsApp.
- `privacidade.html`: explica o armazenamento local, a medição de audiência e o uso de serviços externos, incluindo o código do Google AdSense.
- `contato.html`: canal de atendimento pelo WhatsApp do projeto.

## Recursos
- Layout para celular e computador
- Busca no catálogo e categorias
- Favoritos salvos localmente no navegador
- Player com play/pause, parar, mute e volume
- Metadados SEO por página, `robots.txt`, `sitemap.xml` e Open Graph
- Política de privacidade atualizada para os recursos atuais, incluindo as divulgações do Google AdSense
- Página pública de contato e links de atendimento no rodapé
- Sitemap XML com páginas públicas úteis; páginas de emissoras sem descrição oficial substancial ficam fora da indexação
- Curadoria editorial em `data/editorial.json`: rádios selecionadas (lote inicial do estado de São Paulo) ganham texto próprio, slug legível, indexação, entrada no sitemap e redirect 301 do slug antigo via `_redirects` gerado. As demais páginas seguem `noindex`
- Base pública configurável por `SITE_URL` no gerador de páginas (padrão `https://radio-conexao-fm.pages.dev`); passo a passo da troca para domínio próprio em `docs/DOMINIO.md`
- Guias originais sobre catálogo, consumo de internet e uso de rádio online
- Acessibilidade: foco de teclado visível e suporte a movimento reduzido
- Manifesto web para facilitar a instalação em dispositivos compatíveis
- Catálogo comunitário Radio Browser com carregamento dinâmico de estações verificadas quando disponíveis

## Publicar com GitHub Pages
1. Abra **Settings → Pages** neste repositório.
2. Em **Build and deployment**, escolha **Deploy from a branch**.
3. Selecione a branch **main** e a pasta **/(root)** e salve.
4. Aguarde alguns minutos e abra o endereço exibido na tela do Pages.

## Catálogo de rádios online
A página inicial consulta o diretório comunitário Radio Browser para carregar estações brasileiras com streams listados como ativos. O diretório é gratuito e não exige chave de API, mas é um serviço de terceiros: pode ficar indisponível e algumas transmissões podem falhar, mudar de endereço ou bloquear reprodução no navegador.

## Adicionar transmissões próprias
No arquivo `index.html`, procure `const RADIO_STATIONS`. Em cada estação manual, troque `streamUrl:""` por um endereço direto de áudio autorizado pela emissora. Links para páginas comuns não funcionam como stream. Algumas estações bloqueiam reprodução externa; use HTTPS sempre que possível.

As estações demonstrativas iniciais ainda não têm áudio configurado; as estações reais são carregadas do diretório quando a página abre. Os favoritos ficam salvos localmente no navegador do dispositivo atual e não sincronizam automaticamente entre aparelhos. A página de favoritos usa `noindex` porque o conteúdo é pessoal e local ao dispositivo.

Medição: Cloudflare Web Analytics ativado no projeto Pages (2026-12-22).
