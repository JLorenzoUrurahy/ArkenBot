# Arken Bot 2.0: blueprint aprovado

Produto boutique: uma instalação exclusiva por cliente, instalada e configurada
por nós, personalizada pelo próprio usuário. A 2.0 não muda o funcionamento nem
o layout do app; ela acrescenta login sem código de pareamento, canais (e-mail,
Telegram, WhatsApp), cofres, painel inicial e um digestor.

## Módulos

### A. Login sem código de pareamento
- E-mail com código (OTP): SMTP (já existe) ou Resend
  (`POST https://api.resend.com/emails`), escolhido nas Configurações.
- App autenticador (TOTP, RFC 6238), opcional: segundo fator junto com o
  e-mail, ou única forma de login. QR code com `qrcode.react`, códigos de
  recuperação, segredo cifrado no servidor.
- O código de pareamento continua existindo para a instalação e como
  recuperação pelo terminal (`docker compose exec omb openarkenbot pair`).

### B. Central de canais
- Painel de configuração completo: canais e credenciais, contatos e
  permissões (quem dá ordens, quem só conversa), canais padrão de aviso,
  registro de tudo o que entrou e saiu (SQLite).
- Credenciais cifradas no servidor, nunca mostradas de novo nem passadas aos bots.
- Entrada por webhook com segredo; a mensagem vai ao bot principal, que
  responde, repassa ao bot certo ou pergunta para qual mandar.

### C. Ferramentas "notificar" e "enviar"
- Ferramentas MCP. O bot escolhe o canal se estiver configurado para isso;
  senão, usa os canais padrão das Configurações.

### D. WhatsApp pela Evolution API externa
- Endereço do servidor + token de API. API REST v2 com cabeçalho `apikey`:
  `POST /message/sendText/{instância}`, `POST /message/sendMedia/{instância}`,
  webhook por `POST /webhook/set/{instância}` com o evento `MESSAGES_UPSERT`.
- Link "Configurar número do seu assistente", por padrão
  `https://evo.hatidefense.com/manager/login`, editável na instalação.
- Notas de voz transcritas pela Fish Audio; prints e arquivos vão para os Cofres.
- Aviso nas Configurações de que o Arken usa a Evolution API (exigência da licença dela).

### E. Telegram
- Telegram Bot API: `setWebhook` com token secreto; `sendMessage`,
  `sendPhoto`, `sendDocument`, `sendVoice`. Primeiro canal de mensagens.

### F. Cofres
- Explorador de pastas e arquivos, como o do Windows: criar, renomear, mover
  (arrastar), copiar, apagar, enviar, prévia, busca.
- Pasta "Cofres" nos dados do Arken; cada cofre é uma pasta raiz compatível com
  o Obsidian. Notas e brainstorm em Markdown com cabeçalho de dados.
- Lixeira: 30 dias.
- Lembretes, to-do e projetos em SQLite, ligados às notas e aos arquivos.
- Ferramentas MCP para os bots, restritas à pasta Cofres.

### G. Cofre Secrets
- Senha própria, definida ao guardar o primeiro item; chave de recuperação.
- Itens cifrados com AES-256-GCM, chave derivada da senha por scrypt; o
  servidor não guarda a senha. Bloqueio automático configurável; registro de acesso.
- Bots: podem usar um item com aprovação a cada vez, pelos cartões seguros que
  o Arken já tem. O bot vê o conteúdo para usar, mas não pode divulgá-lo
  (nunca em mensagens, arquivos ou canais).

### H. Painel inicial estilo iCloud
- Janelas: tarefas dos bots, rotinas no calendário, arquivos, avisos,
  lembretes, to-do, projetos, brainstorm, Cofre Secrets (só atalho e estado).
- Ordem automática por importância do conteúdo, ou personalizada (arrastar,
  fixar, esconder), salva por usuário.

### I. Digestor (skill do bot principal)
- Captura (voz, print, link, e-mail, compromisso, tarefa, rotina, arquivo,
  aviso), entendimento (Fish Audio, leitura de imagem pelo Claude, navegador
  dos bots, Gmail e Google Calendar via Composio), arquivamento no Cofre certo,
  acompanhamento com "próxima revisão", resumo diário e perguntas pelos canais.
- Configurável: frequência, horário de silêncio, limite diário, fontes.

## Fases

| Fase | Entrega | Situação |
|---|---|---|
| 0 | Retirar a Evolution no mesmo VPS; este documento | Feita |
| 1 | Login: Resend + app autenticador | Feita |
| 2 | Central de canais + painel + "notificar"/"enviar" (navegador e e-mail) | Feita (commit 45964ce) |
| 3 | Telegram | Feita (commit 9fc9274) |
| 4 | WhatsApp pela Evolution externa | Feita (commit 039a3a1) |
| 5 | Cofres | Feita (commit ad623d5) |
| 6 | Cofre Secrets | Feita (commit df286d5) |
| 7 | Painel inicial | Feita (commit 697fe19) |
| 8 | Digestor + Gmail e Google Calendar via Composio | Feita (commit 180c6ea) |

Antes de cada fase ir para a VPS: snapshot pelo painel da Hostinger e cópia do
volume de dados.

## Antes da primeira venda
- Marcar os arquivos modificados, como a licença do projeto original pede.
- Trocar o mascote e os ícones.

## Lista da 3.0
Evolution API no mesmo VPS, calendário da Apple, Mailchimp, passkey, SMS.

## Para o manual e a landing page
O que o Arken faz; como instalar o app no celular (Tela de Início no iPhone);
por que não dá para ler notificações de outros apps no iPhone.

## Para avaliar
Propostas que esperam o "sim" ou "não" do dono antes de virar código.

- **`propose_team_memory` sempre carregada para o Chief of Staff.** Hoje ela fica
  atrás do ToolSearch do Claude Code, e o bot às vezes a chama antes de
  carregá-la: a primeira tentativa falha e a segunda funciona. Mudança: incluir
  o nome em `CLAUDE_CHIEF_ALWAYS_LOADED_TOOL_NAMES`
  (`server/drivers/agents-claude-defer.ts`). Custo: alguns tokens a mais em
  cada mensagem do Chief.
- **Botão "Substituir" no cartão do Postiz.** Quando já existe uma entrada
  `postiz` criada à mão em Apps → Servidores MCP, o cartão recusa a chave com
  uma mensagem em inglês. Mudança: o cartão oferece substituir essa entrada e a
  recusa passa a ser traduzida. Até lá: apagar a entrada `postiz` em Servidores
  MCP e colar a chave de novo.

## Multimodelo (Groq + Claude + Codex)
Decisão do dono: Groq gratuito só nos bots leves (Agenda, Inbox, Organizador de Arquivos), com perfil enxuto. O ARKEN
Master fica no Claude, com Codex como reserva.

- Feito: contagem da franquia do Groq, alertas em 50/75/90/100%, espera no limite por minuto, troca para a reserva no
  limite diário e volta automática, lista enxuta de ferramentas com `find_tools`. Ver `docs/groq-allowance.md`.
- Regra do sistema: bot em Groq pode ter Claude ou Codex como reserva; bot em Claude ou Codex não pode ter Groq como
  reserva, porque perderia arquivos e terminal.
- Feito: instruções curtas na franquia pequena. As orientações de cada ferramenta só entram quando ela é listada.
- Medido: o primeiro pedido de um bot em Groq caiu de 20.183 para 9.117 bytes (cerca de 2,3 mil tokens). Com 8 mil por
  minuto e 200 mil por dia, são perto de 3 pedidos por minuto e 85 por dia por modelo.
- Feito: `find_tools` usa o mesmo ordenador da busca nativa e lista três resultados.
- Feito: bot **Sigiloso** (Acesso do bot, modo avançado) nunca roda no Groq, nem como reserva nem em sala.
- Feito: quadro **Modelos por bot** em Configurações → Gastos (modelo, reservas em ordem, sigilo).
- Já era nativo, sem código novo: roteador por complexidade (bot com estilo de resposta Conversacional manda mensagem
  simples para o modelo rápido do mesmo provedor, `server/turn-route.ts`); execução sem modelo (passos salvos do
  navegador e a espera de `wait_until`, que confere uma condição sem chamar modelo); limites de uso por dia e por mês.
- Não feito, de propósito: modos globais (Free Only, Economy, Balanced, Performance). Claude e Codex são assinatura
  fixa e o Groq é gratuito, então não há custo por token para um modo economizar. O que um modo faria já se escolhe por
  bot: com ou sem reserva paga, estilo Conversacional ligado ou não.
- A fazer: o modelo auxiliar (títulos e sugestões) é da instalação inteira e não respeita o Sigiloso; instruções curtas
  também em salas.
