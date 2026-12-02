# Dataverse Experimental por local

## Jornada

```mermaid
stateDiagram-v2
    [*] --> EXPLORE
    EXPLORE --> CREATE_LOCATION: Cadastrar local
    EXPLORE --> MANAGE_LOCAL: Selecionar local
    CREATE_LOCATION --> MANAGE_LOCAL: Salvar local
    MANAGE_LOCAL --> ALLOCATE_MAP: Abrir ou importar croqui
    ALLOCATE_MAP --> MANAGE_LOCAL: Voltar aos croquis
    ALLOCATE_MAP --> MANAGE_LOCAL: Salvar e abrir Operações e Agenda
    MANAGE_LOCAL --> EXPLORE: Recolher painel
```

- **Dashboard Safra** mostra os cinco indicadores, qualidade por local e ensaio, ocorrências e mural. Selecione um local para abrir o GIS, iniciar sua navegação ou baixar o mestre.
- **Mapa & Locais** tem o mapa de fundo e um só inspetor. Em exploração aparece a árvore de locais. Escolher um local substitui a árvore pelas ferramentas do local. Alocar substitui o inspetor de gestão pelo editor. Depois de salvar, o botão **Planejar manejos e visitas** abre a aba operacional no mesmo painel.
- **Calendário & Rotas** usa as demandas do mesmo snapshot da safra. A rota do dia oferece paradas nos locais e nos ensaios com destino e demanda aberta.
- **Registro de Campo** registra a execução, as avaliações por ensaio ou parcela e as evidências. Configurações e consultas complementares ficam no menu secundário.

| Tela | Barra superior | Área principal | Painel lateral contextual |
| --- | --- | --- | --- |
| Dashboard | Safra e programa | Indicadores, ranking, ocorrências e mural | Nenhum |
| Mapa em exploração | Busca e controles do mapa | Mapa | Árvore de locais |
| Gestão do local | Local selecionado | Mapa | Visão geral, ensaios, operações ou camadas |
| Alocação | Ações do croqui | Mapa e geometria das parcelas | Importação, giro, ajuste e confirmação |
| Calendário e Campo | Filtros e ações da etapa | Agenda ou formulário | Nenhum |

## Contrato do XLSX mestre

| Aba | Chaves e conteúdo | Fluxo |
| --- | --- | --- |
| 00_Local_Contrato | Versão, SafraID, LocalID, nome, município e entrada | Exportar e validar a identidade na importação |
| 01_Croqui_Parcelas | MapaID, EnsaioID, AlocacaoID, PlotID, ROW, COL, cultivar, tratamento, bloco, dimensões e GeoJSON | Importar grade, posicionar, exportar geometria |
| 02_Ensaios_Meta | EnsaioID, MapaID, nome, categoria, parcelas, datas, responsável e status | Visão consolidada dos ensaios |
| 03_Planejamento_Manejos_Visitas | TarefaID, MapaID, EnsaioID, Escopo, Atividade, Fluxo, Início, Fim, Status, responsável e destino | Importar planejamento e exportar execução |
| 04_Reportes_Qualidade | RegistroID, vínculo, nota, CV, estande, descartes, severidade, PlotIDs, relato e evidências referenciadas | Exportar registros da plataforma |
| 06_Historico_Parcelas | MapaID, chave da célula, PlotID, evento, origem e valores associados | Exportar histórico e ocorrências do croqui |
| 05_Comentarios_Equipe | RegistroID, EnsaioID opcional, data, equipe, autor, tipo e comentário | Exportar mural da plataforma |

O nome da aba 04 usa a versão abreviada para respeitar o limite de nomes do Excel. O workbook é exportado como `Mapa_<LocalID>.xlsx` com todos os croquis do local. Para reimportar um mestre com múltiplos mapas, abra o croqui correspondente e carregue o mesmo arquivo. A operação atualiza as parcelas e o planejamento daquele croqui, além das demandas de escopo local. A aba de reportes e a do mural são saídas de consulta. Um XLSX editado fora da plataforma não sobrescreve reportes, comentários ou conclusões gravados. O upload não executa migração em lote, e o usuário confirma o posicionamento no GIS.

### Interfaces implementadas

- `LocalDataverse` reúne `harvestId`, `NetworkLocation`, `LayoutSnapshot[]`, `Trial[]`, `PlannedActivity[]` e `Activity[]`.
- `LayoutSnapshot` mantém parcelas, configurações e MapaID. A chave de célula usa ROW/COL dentro do mapa; PlotID é o rótulo.
- `PlannedActivity` usa `locationId`, `trialId`, `scope`, `stream`, `start`, `end`, `destination`, `status` e `completedOn`. Para compatibilidade com a agenda existente, uma demanda do local mantém um ensaio de referência, mas a execução usa o escopo do local.
- `Activity` pode apontar a demanda, ensaio e parcelas. O campo `teamUpdate` acrescenta equipe, tipo, severidade, CV, estande e descartes sem criar uma segunda base para o mural.

O indicador de parcelas semeadas soma as parcelas dos ensaios com registro de semeadura. A pontualidade usa demandas cujo prazo já chegou, com data de conclusão registrada. A média de qualidade considera os ensaios com nota medida. Os indicadores respeitam safra e programa ativos.

## Refatoração e migração

1. Preserve os backups da safra e exporte os arquivos atuais. Use uma cópia de uma safra para a primeira validação.
2. Valide a navegação e o mapa em desktop e celular. Confirme que cada estado exibe apenas o painel previsto.
3. Reimporte o mestre em um croqui já salvo. Compare células, IDs, tarefas concluídas e datas antes e depois. Verifique um local com dois mapas e um arquivo legado.
4. Registre execução, ocorrência, qualidade e comentário. Confira o painel, o calendário, a rota do dia e a exportação do mesmo local.
5. Migre os snapshots do navegador para um backend com chaves de safra, local, croqui, ensaio, célula e demanda. Preserve IDs na ingestão, execute reconciliação por local e registre alterações. Adicione controle de acesso, identidade de equipe e sincronização antes de habilitar colaboração entre dispositivos.
6. Só retire os módulos complementares após validar os fluxos e a recuperação de dados com a equipe.

Nesta fase o Dataverse é o modelo operacional e o formato XLSX da plataforma. Dados e anexos continuam no armazenamento do navegador. O mural não implica sincronização multiusuário, e o arquivo exporta referências dos anexos em vez de incorporar as fotos.
