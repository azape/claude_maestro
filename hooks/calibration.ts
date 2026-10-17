import type { ModelId } from '../types'

// Tarefas de referência: o modelo esperado e se o Apoio Haiku deveria ligar.
// Usadas por "/maestro calibrar" e pelos testes. Para calibrar com o seu dia a dia,
// acrescente aqui tarefas reais que o Maestro errou, com o que você esperava.
export const CALIBRATION: [ModelId, string, boolean][] = [
  ['haiku', 'Renomeie a variável userData para customerData em src/api/users.ts', false],
  ['haiku', "Corrija o typo 'recieve' no README", false],
  ['haiku', 'Explique o que faz a função calcFee em payments/fees.js', false],
  ['sonnet', 'Implemente o endpoint POST /orders com validação dos campos e testes', false],
  ['sonnet', 'Corrija o bug em que o filtro de data da listagem de pedidos ignora o fuso horário', false],
  ['sonnet', 'Escreva testes unitários para o serviço de notificações', false],
  ['sonnet', 'Verifique se existe algum retorno do Diego em algum ticket dele no Jira, nos GACs atrelados ao VOEP-7 ou novo', true],
  ['sonnet', 'Leia os logs dos últimos deploys da GatewayAPI, encontre a causa dos erros 502 e corrija', true],
  ['sonnet', 'Implemente o endpoint de exportação de relatórios de vendas com filtros por período e loja, validação dos campos e paginação.\n\nDepois, liste os arquivos alterados e me explique em um resumo curto o que mudou.', false],
  ['sonnet', 'Corrija o bug em que o filtro de data da listagem de pedidos ignora o fuso horário e mostra pedidos do dia errado para lojas fora de Brasília.\n\nNo fim, verifique se existe algum teste quebrado e encontre onde mais a data é formatada.', false],
  ['sonnet', 'Coloque o mascote AZ na tela de login: no campo de email ele se mexe normalmente, no de senha ou código ele fecha os olhos ou vira de costas, de um jeito divertido.\n\nTenha muito cuidado para não afetar o layout ou a responsividade, deve funcionar no mobile e no desktop.', false],
  ['opus', 'Refatore o módulo de autenticação para trocar sessão por JWT com refresh token, mantendo compatibilidade com os apps mobile', false],
  ['opus', 'Investigue por que o consumer RabbitMQ perde mensagens de forma intermitente sob carga; já tentamos aumentar o prefetch', true],
  ['opus', 'Faça uma revisão de segurança do fluxo de checkout da GatewayAPI procurando IDOR e falhas de autorização', true],
  ['opus', 'Planeje a migração do Jenkins para GitHub Actions com PM2 para os 6 serviços, sem downtime', true],
  ['fable', 'Reescreva o backend de pagamentos inteiro de Meteor para NestJS, mantendo todas as integrações (Zoop, Pagar.me), a migração de dados do MongoDB e zero downtime', true],
  ['fable', 'Há um vazamento de memória que derruba o servidor a cada 3 dias; quatro pessoas tentaram por duas semanas sem achar a causa raiz. Analise o monorepo inteiro e resolva', true],
]
