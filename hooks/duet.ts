// Modo Dueto: as notas que acompanham cada fase. Funções puras, usadas pela barra e pelos testes.

// Dueto, fase de plano: o modelo só investiga e termina com um plano que outro modelo
// consegue executar sem o contexto dele.
export const PLAN_MARK = '[Maestro: fase de plano]'
export const PLAN_DONE = 'PLANO PRONTO'
export const PLAN_NOTE = `${PLAN_MARK} Esta é a fase de planejamento de uma tarefa em duas fases; outro modelo vai executar o seu plano em seguida. Nesta fase não edite arquivos nem rode comandos que alterem estado: só investigue (ler, buscar, rodar comandos de leitura). Termine com um plano de execução completo e autocontido: (1) contexto e achados, com os arquivos e linhas relevantes e as decisões tomadas com o porquê; (2) passos numerados, cada um com os arquivos a alterar e o que muda; (3) como validar (testes, lint, build); (4) riscos e pontos de atenção. Se faltar uma decisão que só o usuário pode tomar, termine com um parágrafo que começa com "Pergunta para você:" em vez do plano. Com o plano completo, termine com uma última linha contendo só "${PLAN_DONE}".`
export const withPlan = (text: string) => `${text}\n\n${PLAN_NOTE}`
// Dueto, fase de execução na conversa: o plano e o contexto já estão acima.
export const EXEC_MARK = '[Maestro: fase de execução]'
export const EXEC_HEAD = 'Execução do plano: '
export const EXEC_NOTE = `${EXEC_MARK} Execute agora o plano que está logo acima nesta conversa, para a tarefa citada. Siga os passos na ordem, use os achados do plano em vez de reinvestigar tudo, valide como o plano indica e termine com um relatório curto: o que foi feito, como foi validado e o que ficou em aberto. Se algo do plano não se confirmar no código, ajuste e diga o que mudou.`
// Dueto, fase de execução num agente novo: ele não viu a investigação, então o plano vai inteiro.
export const execAgentPrompt = (task: string, plan: string) =>
  `${task}\n\n${EXEC_MARK} Um modelo de planejamento já investigou esta tarefa e escreveu o plano abaixo. Você não tem o contexto dele: o plano é o seu ponto de partida. Confira no código o que for crítico antes de alterar, execute os passos na ordem, valide como indicado e termine com um relatório curto. Se algo do plano não se confirmar, ajuste e diga o que mudou.\n\n--- PLANO ---\n${plan.slice(0, 30000)}`
