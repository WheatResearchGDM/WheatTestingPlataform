# Field Wheat Testing App

Plataforma de gerenciamento operacional da rede de ensaios de trigo.

## Hospedagem

O [guia de hospedagem e migração](docs/GUIA_DE_HOSPEDAGEM.md) reúne o passo a passo de implantação, a arquitetura, as integrações e o procedimento para preservar os dados do navegador atual.

### Compilar para a raiz de um domínio

Use Node.js 24 e pnpm 11.19.0, mesmas versões verificadas pelo GitHub Actions.

```sh
npm install -g pnpm@11.19.0
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
WHEAT_BASE_PATH=/ pnpm build:github-pages
```

No PowerShell, defina `$env:WHEAT_BASE_PATH = '/'` antes de executar `pnpm build:github-pages`.

O conteúdo de `dist/github-pages/` é a publicação estática. Para uma subpasta como `/ensaios/`, use esse valor em `WHEAT_BASE_PATH` e execute o build novamente.

## Estrutura

| Caminho | Conteúdo |
| --- | --- |
| `app/`, `components/` | Telas, mapas, cadastros e registros |
| `domain/`, `lib/`, `workers/` | Modelos, regras e processamento de planilhas |
| `public/` | Imagens, modelos Excel e aplicativo auxiliar PhenoSpin |
| `docs/` | Guia de implantação e revisão funcional da beta |
| `powerbi/` | Consultas, medidas, tema e modelo de dados |
| `scripts/` | Testes e preparação da saída estática |
| `github-pages/` | Entrada da aplicação estática |
