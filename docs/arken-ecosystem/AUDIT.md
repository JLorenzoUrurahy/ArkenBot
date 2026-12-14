# ARKEN Ecosystem — auditoria contra o Guia Visual v2.1

Etapa 01 do roteiro do guia. Leitura do código em `main` (`6dd382b`), sem nenhuma mudança no
sistema. Cada "existe" aponta para código; caminhos relativos à raiz do repositório.

Legenda: **existe** · **parcial** · **falta**.

## Decisões já tomadas

- **ARKEN Message** é uma segunda página do mesmo frontend, sempre em layout de celular e
  instalável como PWA à parte. Mesmo servidor, mesmas APIs, mesmas conversas, mesmo banco. Nada de
  backend ou banco novo.
- **ARKEN Bot** (o app atual) continua sendo o lugar de configurar e orquestrar no computador.
- **Integrações atuais** (WhatsApp, conectores, MCPs, geração de mídia) ficam como estão.
- **Push no iPhone** fica como está; app nativo é para depois.
- Os repositórios citados no guia (OpenBSP UI, ChatCN, Assistant UI, Chatwoot, Zulip) servem só de
  referência visual. O `DESIGN.md` pede o visual do próprio produto: a organização lembra o
  WhatsApp, a aparência é a do ARKEN.

## 1. Arquitetura (guia p. 2)

| Item do guia | Estado | Onde |
|---|---|---|
| Um único Core para os dois apps | existe | `server/index.ts` serve API e páginas |
| Segunda página no mesmo frontend | existe o molde | `rail.html` → `src/rail.tsx`; `vite.config.ts` (`input`), `server/static-files.ts` (`PAGES`) |
| PWA instalável | existe (só a principal) | `public/manifest.webmanifest`, ligado só em `index.html` |
| Sessão compartilhada entre as páginas | existe | cookie `Path=/` de `POST /api/auth/pair` (`server/request-auth.ts`) |
| Mesma ordem nunca roda duas vezes | existe | `sendId` (`server/send-idempotency.ts`), `command_receipts` (`server/commands.ts`), deduplicação de delegações (`server/runtime/runtime.ts`) |
| Eventos compartilhados em tempo real | existe | `GET /api/events` com replay por cursor (`src/lib/live-events.ts`) |

Observação: no iPhone, um app instalado na tela inicial pode ter armazenamento próprio e pedir um
novo pareamento uma vez.

## 2. ARKEN Bot — workspace (guia p. 3)

| Módulo | Estado | Observação |
|---|---|---|
| Chat original, grupos, salas | existe | preservar |
| Agent / Model Manager | existe | modelo por bot e por conversa, reservas (`fallback`), sigiloso |
| Skills / MCP / conexões | existe | por bot; ver seção 6 |
| Mission Control | falta como tela | peças existem: jobs (`server/job-view.ts`), Hoje (`server/today.ts`), uso e traces (`src/components/usage/`), limites de gasto, quadro de tarefas |
| Flow Studio e Copilot | falta | ver seções 5 e 7 |

## 3. ARKEN Message (guia p. 4)

| Recurso | Estado | Onde / observação |
|---|---|---|
| Conversas individuais e grupos | existe | `server/store.ts`, `server/message-db.ts` (SQLite) |
| Voz e transcrição | existe | ditado `POST /api/tts/transcribe`; áudio do WhatsApp transcrito (`server/channels/hub.ts`) |
| Fotos, vídeos, PDFs, arquivos | existe | anexos até 100 MB (`server/attachments.ts`) |
| Respostas/citação, menções, reações | existe | `replyToId`, `@bot`/`@everyone`, `server/routes/reactions.ts` |
| Encaminhar mensagem | falta | |
| Não lidas | existe | por conversa (`unread`, `lastReadMessageId`) |
| Fixadas, arquivadas, adiadas | existe | `pinned`, `archivedAt`, `snoozedUntil` |
| Silenciar conversa | parcial | só por bot e por telefone, não por conversa |
| Favoritas | falta | |
| Push | existe | web push (`server/web-push.ts`) e app nativo (`server/phone-push.ts`) |
| Busca global | existe | FTS5 (`GET /api/search`) |
| Aprovações no chat | existe | `ApprovalCard`, `PendingApproval` |
| Mesma conversa em qualquer aparelho | existe | mesmo store e eventos |

Peças reaproveitáveis do frontend: `StoreProvider`/`useStore` (`src/state/store.tsx`), cliente `api`
(`src/state/api.ts`), `Composer` (já tem modo de uma linha no celular), `ChatMarkdown`,
`RichMessageRow`, `AttachmentGallery`, `VoiceNoteBubble`, `ApprovalCard`, `useComposerDictation`,
`Avatar`, `SidebarConversationRow`.

Ajustes necessários fora do layout:
- `public/web-push-worker.js` abre sempre `/` ao tocar na notificação; precisa abrir a página de
  onde a inscrição veio.
- Uma rota nova em `PAGES` e uma entrada nova no Vite.

## 4. Repositórios de referência (guia p. 5)

Não serão instalados nem copiados. Licença de cada um precisa ser conferida antes de aproveitar
qualquer trecho; por ora servem de referência de organização da tela.

## 5. Flow Studio e motor de fluxos (guia p. 6, 7, 9, 11, 12)

| Item | Estado | Observação |
|---|---|---|
| React Flow (`@xyflow/react`) | falta | não está no `package.json` |
| Definição declarativa de fluxo (grafo) | falta | hoje a orquestração é decidida pelo bot via `coordinate_bots` |
| Delegação persistente entre bots | existe | `server/runtime/` (`runtime.db`): ids, origem, brief, `doneWhen`, resultado, evidências, estados `queued → running → needs_input → completed/failed/cancelled` |
| Paralelo, condição, loop, merge, wait | falta | |
| Retries | parcial | por driver e por fila do quadro; não por etapa de fluxo |
| Limites de profundidade e execuções | existe | `server/runtime/types.ts`, `server/handoff-limits.ts` |
| Limite de custo por execução | falta | há limites diários/mensais por bot e geral (`server/usage-caps.ts`) |
| Timeouts | existe | runtime, turnos, rotinas, salas |
| Aprovação que pausa e retoma | parcial | o pedido de permissão vive na memória do turno (15 min, perde-se num reinício); o `needs_input` do runtime persiste |
| Registro de execução | existe | `assignment_events`, eventos por conversa, `server/decision-log.ts` |
| Rotinas agendadas | existe | `server/routines.ts` (cron, intervalo, webhook) — base do template "Scheduled Monitoring" |
| Duplicar, exportar, versionar fluxos | falta | |

Direção técnica: o motor de fluxos deve se apoiar no runtime de delegações que já existe, que já
persiste estado, eventos e limites. O fluxo vira uma definição salva no diretório de dados atual
(como as rotinas), e cada etapa vira uma delegação. A pausa de aprovação do fluxo precisa ser
persistida e retomada uma única vez, sem manter um modelo rodando.

## 6. Capability Manager (guia p. 8)

| Estado do guia | Estado no código | Onde |
|---|---|---|
| Permitida / Bloqueada | existe por bot | `toolScope` (`packages/phone-protocol/src/tool-scope.ts`), aplicado em `server/mcp-gate.ts` e nos drivers |
| Somente leitura | parcial | conectores e apps do telefone por verbo (`connector-scopes.ts`, `phone-apps.ts`); MCP depende das anotações do servidor; não há "MCP X só leitura" por bot |
| Sob aprovação | parcial | por bot (`approvalMode`: ask/edits/auto/full/custom) e envios (`outbound`), não por ferramenta |
| Obrigatória | falta | |
| Fallback de ferramenta | falta | só fallback de modelo |
| Política global | existe | `server/managed-policy.ts` |
| Camada por fluxo e por etapa | falta | |
| Camada por usuário | falta | |
| Credenciais fora do contexto do modelo | existe | cofre (`server/vault-store.ts`, `server/secret-vault.ts`), ambiente limpo (`server/credential-env.ts`), redação (`shared/redact.ts`) |
| Auditoria de chamadas, bloqueios, aprovações | parcial | decisões em `server/decision-log.ts`; chamadas permitidas só nos eventos da conversa |

Limite conhecido: restringir ferramentas nativas não é aplicável nos engines Claude, Codex e na
maioria dos ACP (`shared/tool-scope-support.ts`); lá só a lista de MCPs é aplicável.

Inventário para a biblioteca de nodes (guia p. 7) já tem endpoints: `GET /api/bots`,
`/api/instances`, `/api/mcp/servers`, `/api/connectors`, `/api/connectors/tools`,
`/api/skills-library`, `/api/bots/:id/skills`. Falta um endpoint único com a lista efetiva de
ferramentas de cada bot.

## 7. Flow Copilot (guia p. 10)

Falta por completo. Depende do motor e do formato de fluxo (seção 5) e do inventário (seção 6).

## 8. Message × Flow (guia p. 11)

| Item | Estado |
|---|---|
| Pedir tarefa pelo chat | existe (qualquer bot) |
| Disparar um fluxo nomeado pelo chat | falta |
| Aprovar / pedir alterações / rejeitar | parcial: aprovar e recusar existem; "pedir alterações" que volta ao agente com observações não existe como ação |
| Consultar execuções, pausar, reexecutar | parcial: parar e pausar bots existe; por fluxo falta |

## Ordem proposta

1. **ARKEN Message** (etapa 03 do guia). O núcleo de mensagens (etapa 02) já existe; falta o layout.
   - entrada `message.html` + `src/message.tsx`, rota `/message`, manifesto próprio;
   - layout de celular: lista de conversas, conversa, aprovações, arquivos;
   - notificação abre o app de origem.
2. **Motor de fluxos** (etapa 06) sobre o runtime de delegações: formato do fluxo, execução,
   pausa de aprovação persistida, limites de custo por execução.
3. **Flow Studio** (etapa 04): editor com React Flow que lê e grava esse formato.
4. **Capability Manager** (etapa 05): camadas por fluxo e por etapa, obrigatória, fallback e
   somente leitura por MCP.
5. **Flow Copilot** (etapa 07).
6. **Message ↔ Flow** (etapa 08) e **Mission Control**.
7. **Testes e otimização** (etapa 09) acompanham cada etapa.

Cada etapa: código, testes, verificação em instância isolada, CI verde, e deploy só com
autorização e snapshot.
