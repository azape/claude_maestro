# Changelog do Maestro

Mudanças de comportamento desde a 0.5.0. Ajustes só de layout e de texto ficam de fora (0.6.3, 0.6.5, 0.6.7 e 0.6.8 foram só isso).

## 0.7.10

- **Correção: mensagens com blocos do sistema anexados passavam sem o Maestro.** Ao abrir uma sessão nova ou voltar a uma sessão, o app anexa blocos como `<system-reminder>…</system-reminder>` no começo da mensagem (lembretes, memória). O Maestro tratava qualquer texto começando com `<` como aviso interno: a primeira mensagem da sessão nova seguia no modelo padrão sem contenção, e, ao voltar a uma sessão, o modelo escolhido à mão era ignorado porque o início do turno também descartava a escolha pendente. Agora o Maestro separa a parte escrita pela pessoa dos blocos anexados e decide só por ela: segura, sugere, casa a escolha manual com o turno e mostra na barra só o seu texto. O reenvio leva a mensagem inteira, com os blocos, para a conversa não perder o contexto. Um aviso puro (sem texto seu) continua passando direto.
- `/maestro status` marca os envios que chegaram com bloco do sistema anexado.

## 0.7.9

- **Correção: na primeira mensagem de uma sessão nova, a contagem corria sem você ver a barra.** Numa sessão nova a mensagem é digitada no app antes de a sessão existir; o Maestro a segurava e começava os 15 segundos assim que a Haiku respondia, enquanto o mod ainda carregava e a tela conectava. A barra aparecia com a contagem no fim, ou já enviada, e a tarefa seguia com o modelo sugerido sem tempo de ajuste. Agora a contagem só começa depois que a barra desenhou a mensagem na tela; até lá a mensagem fica segurada sem contar.
- **Tela que nunca aparece:** se a barra não aparecer em 90 segundos, a tarefa segue com o modelo sugerido e um aviso explica, para a mensagem não ficar presa.
- A espera pela tela ao segurar o primeiro envio subiu de 1,5 para 3 segundos.

## 0.7.8

Ajustes para o Claude Code 2.1.303 a 2.1.309 (a interface de mods não mudou; mudou o jeito de o app entregar mensagens).

- **Correção: a primeira mensagem de uma sessão nova passava sem contenção.** O Maestro só segurava um envio se a barra já tivesse sido desenhada ou se uma tela aparecesse em até 1,5 segundo. Numa sessão nova o app manda a primeira mensagem enquanto a tela ainda está conectando, e o envio seguia no modelo da sessão. Agora basta a sessão ser interativa (ou a tela ter conectado em algum momento) para o Maestro segurar; `claude -p` e scripts continuam sem contenção.
- **Correção: a mesma mensagem era analisada duas vezes.** O Maestro segura uma mensagem recusando a entrada dela e reenviando depois com o modelo escolhido. O app passou a reenviar mensagens que a sessão não aceitou, e essa cópia caía na contenção de novo. Agora uma mensagem igual à que está na barra, ou igual a uma enviada nos últimos 2 minutos, é descartada com um aviso, em vez de ser analisada de novo.
- `/maestro status` mostra se o Maestro pode segurar envios nesta sessão e guarda os últimos 30 envios com origem, se chegou durante um turno ou pela fila, e o que foi feito com cada um.

## 0.7.7

- **Correção: passos de acabamento rebaixavam a tarefa na sugestão local.** A heurística somava pistas do texto inteiro, inclusive as que puxam para baixo (listar, resumir, explicar, verificar, encontrar). Um "depois liste os arquivos e faça um resumo" no fim tirava até 22 pontos e mandava uma implementação para a Haiku. Agora essas pistas só contam quando estão no pedido principal (a primeira frase); as que puxam para cima continuam valendo em qualquer parte.
- **Correção: falsos positivos na heurística.** "login" era lido como "logs" (Diagnóstico a partir de logs), o campo "email" como ferramenta externa (e como motivo para o Apoio Haiku), e "formatada" como tarefa de formatação.
- **Nova pista:** interface e comportamento visual (layout, responsividade, animação, tela, mobile) puxa para Sonnet.
- **Haiku:** o pedido diz para avaliar a tarefa inteira e escolher pelo passo mais difícil, sem se guiar pelas instruções de acabamento do fim; tarefas acima de 10 mil caracteres vão com o começo e o fim. O tempo para ela responder subiu de 9 para 15 segundos, e quando ela não responde um aviso diz que valeu a sugestão local.
- **Calibração:** três tarefas novas com passos de acabamento no fim (endpoint com resumo, bug com verificação, mascote na tela de login).

## 0.7.6

- Validado com o Claude Code 2.1.302 (a versão mais nova, que acompanha as atualizações recentes do app desktop): a interface de mods é idêntica à da 2.1.301, o mod carrega e os 25 testes passam.
- `/maestro status` passa a mostrar a versão do Claude Code em uso, para conferir de cara qual motor o app está rodando.

## 0.7.5

Ajustes para o Claude Code 2.1.299 a 2.1.302.

- **Correção: tarefas passando sem contenção.** Uma sugestão vista enquanto você digitava contava como confirmação, e o envio seguia direto. Com o campo de mensagem do app desktop agora visível ao mod em algumas situações, isso fazia tarefas cruzarem sem a contagem. Agora só uma escolha manual na barra (modelo, esforço, Ultracode, Apoio Haiku) dispensa a contagem.
- **Correção: mensagens de origem não atestada.** O Claude Code marca como `unclassified` o que chega por um canal que ele não consegue atestar, como um socket local do mesmo usuário. Essas mensagens passavam direto; agora são tratadas como suas, exceto os avisos internos do motor.
- **Comandos e skills ignorados de propósito:** a partir do 2.1.299 o `prompt.submit` também chega para comandos de barra e skills, marcados como `command`; o Maestro deixa esses passarem como antes, agora pela marca e não só pela barra inicial.
- **Mensagens com anexo:** continuam sem a contagem (o reenvio perderia o anexo), mas agora seguem com o modelo e o esforço sugeridos, com um aviso, em vez de usar o modelo da sessão.
- **Diagnóstico:** `/maestro status` lista os últimos 8 envios, a origem de cada um e o que o Maestro fez (contida, direto por escolha manual, curta, com anexo, comando, origem de outra fonte).

## 0.7.4

- **Correção: Ultracode rodava em xhigh.** O Maestro tratava o Ultracode como "xhigh com fluxos de trabalho" e trocava o esforço da tarefa para xhigh. No Claude Code o Ultracode não mexe no esforço ("Effort stays"): ele só liga os fluxos de trabalho. Agora o Ultracode é ligado junto com o nível escolhido (Fable em high com Ultracode roda em high), o botão marca ✓ e trocar o nível não o desliga. O selo mostra "Fable · high + ultra".
- **Agente paralelo com Ultracode:** antes virava xhigh em silêncio. Agora roda no esforço escolhido, sem Ultracode, com um aviso dizendo que o Ultracode só roda na conversa principal. Isso vale também para o Worktree, que manda a tarefa para um agente paralelo.
- **Ultracode indisponível para o modelo da sessão:** a resposta "isn't available on <modelo>" do `/effort` passa a ser reconhecida, com um aviso que nomeia o modelo.

## 0.7.3

- **Worktree sempre disponível:** o botão (que volta a se chamar Worktree) aparecia só quando a próxima tarefa já ia para um agente paralelo; com a conversa livre no modo Automático, ele sumia. Agora fica sempre visível. Ligado, a tarefa vai como agente paralelo numa cópia do repositório (git worktree) em qualquer modo, porque a conversa principal não roda em worktree.
- O Worktree vale por tarefa: depois do envio, desliga, para a próxima não ir em paralelo sem você pedir.

## 0.7.2

- **Perguntas dos agentes paralelos:** um agente em segundo plano não tem quem responda o diálogo de perguntas, então ele passou a terminar o turno com um parágrafo "Pergunta para você: ..." (o Maestro pede isso na instrução dos agentes e tira deles a ferramenta de diálogo). A barra reconhece a pergunta (também quando o último parágrafo termina em interrogação) e deixa a tarefa como **aguardando você**, em vez de concluída:
  - aviso "Agente precisa de você" com a pergunta, por 15 segundos;
  - a tarefa sobe para o topo da barra com "?" em amarelo, a pergunta no lugar do passo atual e o botão **Responder**;
  - nos detalhes, a pergunta aparece inteira (até 3 linhas) e o campo vira "Responder ao agente", já com o cursor nele; ao enviar, o agente continua de onde parou;
  - o rodapé e a contagem mostram quantos agentes aguardam você.
- A tarefa que aguarda resposta só entra no relatório e ganha resumo quando de fato termina.

## 0.7.1

- **Correção:** os agentes paralelos apareciam com "0 ferramentas" e sem nada acontecendo, mesmo trabalhando. As ferramentas de um agente que o próprio Maestro lança não passam pelos hooks do Maestro. Agora a barra lê a conversa de cada agente a cada 3 segundos: ferramentas com estado (concluída, com erro ou em andamento), o último texto que ele escreveu e a contagem real de ferramentas.
- **Saída do agente:** os detalhes de um agente paralelo têm duas abas, Atividade e Saída. A Saída mostra o último texto do agente, quebrado na largura, com ↑ e ↓ para rolar quando não cabe.
- **Travado ou trabalhando:** a Atividade termina com uma linha de estado. Mostra a ferramenta em andamento e há quanto tempo; sem nenhuma mudança por 2 minutos, avisa em amarelo que o agente pode estar pensando ou travado. O mesmo aviso aparece na linha da tarefa na barra e na lista.
- **Conclusão garantida:** se o motor diz que o agente terminou e o aviso de fim não chega em 6 segundos, a barra conclui a tarefa sozinha, com o resumo e o registro no relatório.
- As suas mensagens ao agente ficam na posição em que foram enviadas, entre as ferramentas.
- O custo estimado foi para o cabeçalho dos detalhes, ao lado do tempo e dos tokens.

## 0.7.0

**Apoio Haiku**
- Nova opção por tarefa: com Sonnet, Opus ou Fable, o modelo principal delega a leitura em volume (varrer código, ler muitos arquivos ou logs, consultar Jira, Slack, banco ou documentação, resumir) a um ajudante Haiku 5.5 e fica com o raciocínio, as decisões e as edições.
- Novo tipo de agente `maestro:apoio`: Haiku 5.5, esforço low, sem permissão para editar arquivos (Edit, Write, NotebookEdit e Agent bloqueados). É o único tipo `maestro:*` oferecido ao modelo principal.
- A tarefa com apoio leva uma nota ao modelo pedindo a delegação. A nota não aparece na linha da mensagem na conversa.
- Em agente paralelo, a nota vai junto; se o agente não puder chamar outros agentes, ele segue sozinho.
- Teste real: com o apoio ligado, o modelo principal delegou a leitura dos logs à Haiku sem precisar ser forçado.

**Sugestão**
- A sugestão passa a decidir também o apoio. A heurística procura pistas de volume de leitura (logs, tickets, "todos os", vários serviços, investigar, revisar, muitos arquivos citados); a Haiku responde um campo `apoio` junto com modelo e esforço.
- Duas pistas novas na heurística: "causa" conta como análise, e logs, stack traces e erros 5xx contam como diagnóstico.
- Trocar de modelo à mão mantém o apoio coerente: some com a Haiku e segue a sugestão para o modelo escolhido.

**Custo e acompanhamento**
- Custo estimado por tarefa pelos preços oficiais da API (US$ por milhão de tokens: Haiku 5.5 0,10/0,50, Sonnet 5.5 2/10, Opus 5.5 4/20, Fable 5.1 10/50). Leituras de cache passam a ser contadas à parte, com o preço próprio.
- Com apoio, cada tarefa calcula também quanto teria custado sem ele e a parte dos tokens que foi para a Haiku.
- Chamadas ao ajudante e as ferramentas que ele usa entram nas ações da tarefa principal; os tokens dele somam na conta dela.
- Histórico das últimas 300 tarefas encerradas (concluídas, paradas ou com erro), guardado entre sessões.
- Novo comando `/maestro relatorio`: tarefas, conclusão, tempo médio, custo médio e economia do apoio, por modelo, com e sem apoio.

**Resumos**
- Toda tarefa concluída ganha um resumo de uma linha feito pela Haiku.
- O aviso de agente concluído espera o resumo por até 6 segundos; sem ele, mostra o título.

**Calibração**
- As tarefas de referência passam a ter o apoio esperado, e entra uma nova (leitura de logs de deploy).
- `/maestro calibrar` mostra modelo e apoio, com placar separado para cada um.

## 0.6.4

- **Correção:** o modelo escolhido à mão era ignorado em três situações, que levavam a tarefa para outro modelo (o Fable escolhido rodava como Opus).
  - Mensagens curtas e com anexo passavam direto, no modelo da sessão. Agora uma escolha manual vale para a próxima mensagem, mesmo curta.
  - A escolha expirava em 60 segundos. Uma mensagem na fila atrás de outra tarefa perdia a escolha. Agora as escolhas ficam numa fila, casadas pelo texto da mensagem, e valem por até 30 minutos.
  - Avisos de agentes abriam turnos que consumiam a escolha pendente. Agora esses turnos não a consomem.
- Trocar de modelo à mão não sobe mais o esforço sozinho: Opus e Fable entram em medium.

## 0.6.2

- Nas sugestões automáticas, Opus e Fable ficam no máximo em medium, onde esses modelos já rendem o melhor. Vale para a heurística e para a Haiku (que recebe a regra no pedido). High, xhigh, max e Ultracode só por escolha manual.

## 0.6.1

- **Correção:** em modo sem tela (`claude -p`, scripts, orquestradores), o Maestro segurava o envio esperando uma confirmação que nunca vinha. Agora só segura onde existe barra; no app desktop espera até 1,5 segundo pela conexão do app.
- As barras de aderência acompanham a escolha da Haiku, inclusive quando ela sobe para Opus ou Fable. Antes ficavam com os números da heurística.
- A resposta da Haiku é lida com mais tolerância: aceita o nome do modelo com maiúsculas ou o id completo (por exemplo `claude-opus-5-5`).
- Novo comando `/maestro calibrar`: roda 13 tarefas de referência pela heurística e pela Haiku e mostra uma tabela com o modelo esperado e o sugerido.

## 0.6.0

- **Ultracode por tarefa**, como sexto degrau do esforço: escolhido para uma tarefa, ela roda em xhigh com fluxos de trabalho orquestrados. Antes era uma chave da sessão ligada e desligada à mão.
- O Maestro liga ou desliga o Ultracode (via `/effort`) antes de cada tarefa na conversa, só quando o estado precisa mudar. As linhas desse `/effort` não aparecem na conversa.
- Agentes em paralelo não usam fluxos de trabalho: lá o Ultracode vira xhigh.
- Se o Ultracode não estiver disponível (exige "dynamic workflows" em /config), a tarefa segue em xhigh e um aviso explica, sem travar o envio.
- Rodapé e avisos em frases ("Respondendo com Opus 5.5, esforço high", "Agente concluiu (Sonnet 5.5): título").
