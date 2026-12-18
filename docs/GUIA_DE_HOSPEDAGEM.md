# Guia de hospedagem e migração · Field Wheat Testing

Este pacote parte da versão publicada no commit `da5557ab61257f6d08cf1ea64f08832e090363cb`. A versão de entrega permite definir o caminho-base do site ao compilar.

## Conteúdo da entrega

| Item | Uso |
| --- | --- |
| `site-estatico/` | Publicação pronta para a raiz de um domínio HTTPS |
| `codigo-fonte/` | Projeto completo, com dependências declaradas, testes, modelos e documentação |
| `GUIA_DE_HOSPEDAGEM.md` | Passo a passo para implantar e preparar a migração |

Se você baixou o ZIP de código-fonte, use o build abaixo para gerar `dist/github-pages/`. A pasta compilada vem pronta no pacote de hospedagem gerado pelo GitHub Actions.

## Implantação

### Raiz do domínio

1. Extraia o pacote e publique **o conteúdo** de `site-estatico/` na raiz do serviço de hospedagem estática. `index.html`, `assets/` e `sw.js` devem ficar no mesmo nível.
2. Configure a URL de destino com HTTPS. Sirva `index.html` como documento padrão. Configure os tipos de conteúdo de JavaScript, CSS, JSON, SVG e `.webmanifest` conforme o servidor.
3. Faça o servidor retornar HTTP 404 para arquivos estáticos ausentes. Para uma troca de versão, entregue o HTML inicial e `sw.js` com revalidação e preserve os arquivos de `assets/` produzidos no mesmo build.
4. Acesse a URL final a partir de um navegador com um conjunto de teste e execute a conferência funcional ao final deste guia.

A publicação é estática. Node.js e pnpm são necessários no computador ou na esteira que compila o projeto. O servidor que entrega os arquivos pode ser Nginx, Apache, IIS, hospedagem estática ou serviço equivalente.

### Subpasta ou recompilação

Use Node.js 24 e pnpm 11.19.0, versões da esteira de publicação. Rode os comandos na raiz do código-fonte.

```sh
npm install -g pnpm@11.19.0
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
WHEAT_BASE_PATH=/ensaios/ pnpm build:github-pages
```

No PowerShell, a linha de build equivale a:

```powershell
$env:WHEAT_BASE_PATH = '/ensaios/'
pnpm build:github-pages
```

Use `/` para a raiz do domínio. Para uma URL como `https://campo.exemplo.com/ensaios/`, use `/ensaios/` e publique o conteúdo de `dist/github-pages/` nessa subpasta. A URL do diretório deve incluir a barra final. Sem `WHEAT_BASE_PATH`, o build usa `/WheatTestingPlataform/` para acompanhar a publicação no GitHub Pages. Para pré-visualizar a compilação local, mantenha a mesma variável e execute `pnpm exec vite preview --config vite.github.config.ts`. [Guia de publicação estática do Vite](https://vite.dev/guide/static-deploy)

## Arquitetura e integrações

| Responsabilidade | Implementação |
| --- | --- |
| Interface web e entrada estática | React, Vite, `app/`, `components/` e `github-pages/` |
| Croquis e mapas | Leaflet, camadas em canvas, `lib/layoutGeometry.ts`, armazenamento em IndexedDB |
| Planilhas | ExcelJS, leitor de XLSX com suporte a namespaces e processamento de parcelas em worker |
| Planejamento | Semeadura efetiva ou prevista, dias do RHA e atividades configuradas por categoria |
| Registros, safras e configurações | localStorage por origem, com cópias de fotos e croquis em IndexedDB |
| Uso offline | Service worker com cache de arquivos da aplicação |
| Apoio ao Power BI | Consultas Power Query, medidas DAX, tema e modelo de dados em `powerbi/` |

A edição é executada no navegador. Esta versão usa login e permissões demonstrativos. Para produção com dados institucionais, a integração precisa definir controle de acesso institucional, armazenamento central, autorização das operações e política de backup. O pacote estático é utilizável para homologação do fluxo atual. As configurações de desenvolvimento em `.openai/`, `vite.config.ts` e `next.config.ts` não são necessárias para servir `site-estatico/`.

As integrações a seguir são chamadas a partir do navegador. A equipe de infraestrutura deve considerar os destinos ao configurar proxy e política de conteúdo.

| Recurso | Destino usado pela aplicação |
| --- | --- |
| Satélite | `server.arcgisonline.com`, `mt1.google.com` |
| Mapa de ruas | `tile.openstreetmap.org` e seus subdomínios |
| Clima | `api.open-meteo.com`, `historical-forecast-api.open-meteo.com` |
| Rotas | `router.project-osrm.org` |
| PhenoSpin auxiliar | `phenospin/`, com acesso a câmera e imagem externa quando usados |

Banco, credenciais e dados históricos do ambiente publicado são itens da integração, separados do código e dos arquivos de build.

## Migração dos dados

O armazenamento do navegador é separado por origem, definida por protocolo, domínio e porta. Ao apontar a aplicação para outro domínio, valide a migração antes de fazer o corte com os usuários. [Política de mesma origem do navegador](https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/Same-origin_policy#cross-origin_data_storage_access)

1. Acesse a URL atual no mesmo navegador e perfil que registrou os dados. Antes da troca de endereço, exporte os XLSX por croqui e por local. Exporte o histórico e os resumos de programa e Brasil quando fizerem parte do acervo necessário.
2. Guarde os arquivos originais das grades, os GeoJSON dos croquis, as ocorrências e as fotos originais. Os XLSX exportados servem à consulta e à atualização de dados nos fluxos já suportados. A reimportação dos registros e do planejamento por croqui valida a safra, o local e o ID do croqui de destino.
3. Para migração integral, inclua a origem de cada navegador da equipe e defina uma rotina de extração, validação e importação do localStorage **e** do IndexedDB antes de desligar o endereço atual. Os bancos relevantes são `field-wheat-map-storage-v1` para croquis e `field-wheat-photos-v1` para fotos. Os relatórios em Excel e o JSON de recuperação são saídas parciais do aplicativo. A rotina de migração integral precisa preservar as chaves que vinculam safras, locais, croquis, ensaios, visitas e fotos.
4. Compare os totais por safra e programa no destino, depois abra uma amostra de croquis, registros com fotos e vínculos de parcelas. Preserve as exportações e o acesso à origem até a homologação.

## Conferência funcional no destino

- Abrir a URL HTTPS e conferir o carregamento do logotipo, dos estilos, do aplicativo e do service worker.
- Em uma safra de teste, cadastrar um local com RHA, criar um croqui e abrir as parcelas no mapa.
- Importar dados de parcelas e testar a exportação de croqui e local.
- Informar a semeadura efetiva no Registro operacional. Editar um prazo de atividade da categoria e conferir a atualização das visitas pendentes e a preservação das atividades concluídas.
- Conferir o código do ensaio, os filtros do Histórico, um registro com foto, o mapa-base, o clima e as rotas.
- Reabrir a aplicação no mesmo navegador e confirmar a persistência dos dados de teste.

O [histórico técnico da beta](BETA-READINESS.md) documenta os fluxos e a validação de rodadas anteriores. Para a hospedagem atual, use este guia e o código incluído no pacote.
