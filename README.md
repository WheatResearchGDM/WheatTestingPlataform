# Field Wheat Testing App

Plataforma de gerenciamento operacional da rede de ensaios de trigo da GDM Seeds.

## Funcionalidades

- cadastro de áreas e ensaios por croqui em Excel;
- posicionamento georreferenciado sobre imagens de satélite;
- identificação automática dos ensaios pelos PlotIDs;
- planejamento de atividades baseado na data prevista de semeadura;
- registros operacionais e avaliações de campo;
- acompanhamento de qualidade, alertas e estádios fenológicos;
- exportação da base consolidada para Excel e integração com Power BI;
- armazenamento local para operação e testes do fluxo offline.

## Desenvolvimento local

Requer Node.js 22 ou superior e pnpm.

```bash
pnpm install
pnpm dev
```

A aplicação ficará disponível em `http://localhost:3000`.

## Build

```bash
pnpm build
pnpm start
```

## Estrutura principal

- `app/`: páginas, dados e estilos da plataforma;
- `components/`: mapa da rede e editor georreferenciado dos croquis;
- `public/`: imagens e modelos de planilhas;
- `powerbi/`: consultas, medidas e tema de apoio ao dashboard.

## Cadastro e gerenciamento GIS de locais

A plataforma inclui um ambiente cartográfico para cadastrar e gerenciar locais por safra, desenhar ou editar perímetros e subáreas, importar GeoJSON/KML/KMZ/shapefile compactado, medir geometria e guardar anexos e histórico localmente no navegador.

Consulte [Locais e croquis experimentais](docs/locais-croquis.md) para o formato do Excel, as integrações do módulo e o checklist de migração.
