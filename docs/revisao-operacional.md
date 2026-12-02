# Revisão da plataforma Field Wheat Testing

## Resumo do código

O inventário da revisão cobriu os 107 arquivos rastreados na versão anterior, incluindo rotas, dependências, estilos, dados gerados, recursos e scripts de validação. A revisão de código priorizou pontos de entrada, dependências e fluxos que gravam dados. `app/page.tsx` passou de 1780 para 1259 linhas. A redução combinada nos arquivos alterados foi de aproximadamente 94 mil caracteres de fonte. Isso não é uma medição de bundle ou tempo de carregamento.

| Área | Responsabilidade |
| --- | --- |
| `app/page.tsx` | Seleção de safra e programa, navegação, estado operacional e integração das telas |
| `HarvestExecutiveDashboard` | Painel inicial, indicadores, ranking, ocorrências e mural |
| `LocalGISWorkspace` e `FieldLayoutMap` | Busca, perímetro, exploração da rede, edição georreferenciada e alocação de croquis |
| `MapManagementWorkspace` | Controle contextual de um local: prévia leve, vínculo de planilhas, anotações e histórico de parcelas |
| `LocalOperations`, calendário, `RoutePlanner` e registro | Planejamento, execução, navegação, qualidade e reportes |
| `domain/` e `lib/` | Tipos, validação, vínculo entre croquis e ensaios, persistência, importação, exportação e integrações |
| `workers/`, `public/sw.js` | Leitura de planilhas em segundo plano e cache local |
| `scripts/`, `github-pages/` e Actions | Testes existentes, build estático e publicação |
| `app/data/`, `public/` e `powerbi/` | Material de exemplo, modelos, ativos e integração analítica |

## Consolidação aplicada

- Um dashboard como tela inicial. O filtro de grupos e os pontos da rede foram para o GIS. O mapa e o dashboard antigos saíram da navegação.
- Um editor de croqui, acessado por **Mapa & Locais**. A tela de controle de parcelas abre pelo croqui selecionado e mantém histórico, prévia leve e vínculo de planilhas, sem outro editor.
- Um XLSX mestre por local. A aba `06_Historico_Parcelas` preserva eventos, uploads e ocorrências do croqui. A base consolidada da safra continua disponível para Power BI.
- Remoção do cadastro de croqui paralelo, três abas administrativas sem acesso, editor de pesos que não influenciava as notas, botões de demonstração e CSS associado.
- Menos carregamento no caminho inicial. O GIS consulta índices de croquis quando disponíveis e o editor carrega as parcelas sob demanda. Clima é consultado nas telas que o usam.
- A entrada identifica o operador local. Perfil é uma preferência de navegação armazenada no navegador.

As mudanças de interface não exigem migração dos dados. Chaves de safra, local, mapa e parcela permanecem compatíveis. O histórico de parcelas deve ser conferido no XLSX após a primeira exportação.

## Limites da versão operacional

A aplicação é publicada como site estático. A persistência usa LocalStorage e IndexedDB. Há cache para uso local, mas a disponibilidade de mapas e serviços externos depende da conexão. Os perfis na interface não constituem controle de acesso de servidor. Para operação institucional multiusuário, ainda faltam identidade autenticada, autorização no backend, sincronização, backup central e validação do fluxo completo com uma safra real. As rotinas de exclusão e salvamento atravessam armazenamentos locais distintos e não oferecem transação única entre eles.

## Próxima etapa técnica

Separar a entrada `app/page.tsx` em módulos de registro, calendário e administração. Centralizar mudanças de safra, planejamento e registros em um repositório transacional. Em seguida validar migração e recuperação em cópias de safras reais, medir o carregamento de croquis grandes e acrescentar testes de ponta a ponta dos fluxos que alteram dados.
