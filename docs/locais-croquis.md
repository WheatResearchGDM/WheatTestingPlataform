# Locais e croquis experimentais

## Estados e slots

```mermaid
stateDiagram-v2
  [*] --> EXPLORE
  EXPLORE --> CREATE_LOCATION: Novo local
  EXPLORE --> MANAGE_LOCATION: Abrir local
  EXPLORE --> ALLOCATE_TRIAL_MAP: Abrir um croqui na árvore
  CREATE_LOCATION --> EXPLORE: Cancelar ou recolher
  CREATE_LOCATION --> MANAGE_LOCATION: Salvar perímetro e metadados
  MANAGE_LOCATION --> EXPLORE: Abrir navegador
  MANAGE_LOCATION --> ALLOCATE_TRIAL_MAP: Carregar XLSX ou editar croqui
  ALLOCATE_TRIAL_MAP --> MANAGE_LOCATION: Fechar assistente
```

| Estado | Esquerda | Direita |
| --- | --- | --- |
| EXPLORE | Árvore de locais, croquis e ensaios, até 280 px | Sem Inspector |
| CREATE_LOCATION | Livre | Cadastro, até 380 px |
| MANAGE_LOCATION | Livre | Visão Geral e GPS, Ensaios e Croquis, Operações e Agenda, Camadas, até 400 px |
| ALLOCATE_TRIAL_MAP | Mapa do croqui em tela cheia | Controles da alocação, até 400 px |

A projeção do estado dá prioridade à alocação. Nesse estado, o editor substitui o shell de navegação por inteiro. Nos outros estados, os slots de busca e ferramentas usam CSS Grid. O mapa GIS é ancorado na viewport. O editor de alocação tem seu próprio canvas e abre com o perímetro do local quando disponível. O botão de fechar respeita rascunhos de croqui. Salvar confirma o vínculo e mantém aberta a edição para verificações ou ajustes.

## Entidades e chaves

```mermaid
erDiagram
  LOCATION ||--o{ TRIAL_MAP : possui
  TRIAL_MAP ||--o{ TRIAL : agrupa
  TRIAL ||--o{ PLOT : contem
  TRIAL ||--o{ CALENDAR_TASK : agenda
  TRIAL ||--o{ FIELD_LOG : registra
  PLOT o|--o{ FIELD_LOG : referencia
```

```ts
type LonLat = [longitude: number, latitude: number];
type Polygon4326 = { type: 'Polygon'; coordinates: LonLat[][] };
type Boundary4326 = Polygon4326 | { type: 'MultiPolygon'; coordinates: LonLat[][][] };

interface Location {
  harvestId: string;
  locationId: string;
  name: string;
  municipality: string;
  boundary: Boundary4326 | null;
  entrance: LonLat;
}

interface TrialMap {
  harvestId: string;
  locationId: string;
  mapId: string;
  sourceFileName: string;
  gridOrigin: LonLat;
  rotationDegrees: number;
  plotLengthM: number;
  plotWidthM: number;
}

interface Trial {
  harvestId: string;
  locationId: string;
  mapId: string;
  trialId: string;
  name: string;
  centroid: LonLat;
}

interface Plot {
  harvestId: string;
  locationId: string;
  mapId: string;
  trialId: string;
  row: number;
  col: number;
  plotId: string;
  genotype?: string;
  treatment?: string;
  block?: string;
  geometry: Polygon4326;
}

interface CalendarTask {
  taskId: string;
  trialId: string;
  locationId: string;
  startsOn: string;
  endsOn: string;
  status: 'Pendente' | 'Em Campo' | 'Concluído';
  destination: LonLat;
}

interface FieldLog {
  logId: string;
  locationId: string;
  trialId: string;
  taskId?: string;
  plotKey?: string;
  observedOn: string;
  notes: string;
  measurements: Record<string, string>;
  photoIds: string[];
  capturePosition?: LonLat;
}
```

No armazenamento atual, `LocalGISRecord` guarda o limite, `LayoutSnapshot` guarda croqui e parcelas, `Trial` identifica o ensaio e `PlannedActivity` e `Activity` alimentam agenda e registros. O status inicial da agenda continua sendo `Não iniciado`, equivalente a `Pendente`. A chave da parcela é a combinação de safra, local, croqui e célula `ROW/COL`. O registro guarda a chave da célula e resolve o croqui pelo ensaio. PlotID é o rótulo de campo e pode se repetir. A migração para SQL deve usar FKs compostas e uma relação FieldLogPlot quando um registro tiver várias parcelas.

## Contrato de ingestão

- As abas tabulares visíveis têm `PlotID`, `ROW` (ou `Linha`) e `COL` (ou `Coluna`). `Ensaio` ou `Layer` substitui o nome da aba. Campos adicionais incluem `Genótipo`, `Tratamento`, `Bloco`, `Pedigree`, `Comprimento` e `Largura` em metros. Use células de grade únicas no arquivo inteiro e um par de dimensões por croqui. Folhas em grade continuam disponíveis no fluxo legado.
- Para importar uma agenda, use uma aba chamada `Cronograma`, `Condução`, `Agenda` ou `Schedule`, com cabeçalho na primeira linha. Campos: `Atividade`, `Início`, `Fim`, `Ensaio`, `Estádio` e `TarefaID`. `Atividade` e `Início` são obrigatórios. Datas podem ser células de data do Excel, ISO ou DD/MM/AAAA. Fim vazio usa início. Ensaio vazio aplica a demanda a todos os ensaios do croqui. Use TarefaID estável em reimportações, especialmente quando repetir a atividade. Sem cronograma explícito, a agenda padrão segue as atividades configuradas.
- A confirmação gera anéis GeoJSON em longitude/latitude, mantém os metadados de grade e valida o perímetro quando cadastrado. O cálculo de troca metro/grau é local e usa a aproximação já existente do editor. Locais legados sem perímetro continuam editáveis.
- Demandas importadas incluem o centro das parcelas do ensaio. O planejador de rotas otimiza paradas por local e pelos ensaios com demanda aberta para o dia. O centro do ensaio pode ficar dentro do talhão, então use o acesso do local para navegação veicular quando necessário. O botão de rota do dia semeia sua seleção para a safra e a data da sessão atual.
- O Registro de Campo carrega PlotIDs do croqui salvo para o ensaio selecionado e guarda o vínculo junto da atividade e de suas fotos. A seleção de parcela é opcional. O botão Vincular posição GPS grava uma coordenada compartilhada pelo registro e seus anexos. Múltiplos alvos na mesma coleta ficam para a migração do serviço de registros.
- Ortomosaico e NDVI aceitam camadas XYZ HTTPS e opacidade. GeoTIFF bruto precisa ser publicado em mosaicos XYZ antes de usar a camada.

## Checklist de migração

1. Exportar as planilhas de controle dos croquis ativos e preservar o catálogo IndexedDB e o snapshot local da safra.
2. Validar os quatro estados e os pontos de entrada do catálogo em desktop e telefone. Abrir, editar, salvar e sair de um croqui de exemplo com dois ensaios.
3. Importar uma cópia de XLSX antigo em grade e um XLSX tabular com duas abas e uma aba Cronograma. Conferir total, dimensões, sobreposições e os limites do talhão.
4. Reimportar o mesmo XLSX preservando chaves e confirmar que a agenda não duplica tarefas. Conferir registros e tarefas concluídas. Confirmar mapa e cadastro voltam ao estado anterior após falha de gravação.
5. Abrir Google Maps e Waze a partir do local e conferir a entrada. Montar rota com dois locais e comparar os centros dos ensaios nas demandas.
6. Registrar uma observação com foto e parcela em mobile, conferir a chave persistida e tentar substituir a célula em um novo XLSX.
7. Para migrar a persistência, criar tabelas de locais, croquis, ensaios, parcelas, agenda, registros, anexos e revisões. Importar as chaves existentes, registrar exceções legadas e validar FKs antes de ativar escrita.
8. Trocar gravação IndexedDB e localStorage por uma transação única em PostGIS com controle de revisão, proteção contra reimportação concorrente e fila offline. Os dois bancos atuais operam no navegador. A compensação no editor reduz o risco de divergência em erro, mas não garante atomicidade entre bancos em caso de interrupção.
9. Publicar após validação com dados da safra em cópia. Manter backup e capacidade de voltar à versão anterior sem limpar os catálogos locais.
