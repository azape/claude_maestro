import type { ModelId } from '../types'

// Tarefas com o modelo esperado. Usadas por "/maestro calibrar" e pelos testes.
export const CALIBRATION: [ModelId, string][] = [
  ['haiku', 'Renomeie a variável userData para customerData em src/api/users.ts'],
  ['haiku', "Corrija o typo 'recieve' no README"],
  ['haiku', 'Explique o que faz a função calcFee em payments/fees.js'],
  ['sonnet', 'Implemente o endpoint POST /orders com validação dos campos e testes'],
  ['sonnet', 'Corrija o bug em que o filtro de data da listagem de pedidos ignora o fuso horário'],
  ['sonnet', 'Escreva testes unitários para o serviço de notificações'],
  ['sonnet', 'Verifique se existe algum retorno do Diego em algum ticket dele no Jira, nos GACs atrelados ao VOEP-7 ou novo'],
  ['opus', 'Refatore o módulo de autenticação para trocar sessão por JWT com refresh token, mantendo compatibilidade com os apps mobile'],
  ['opus', 'Investigue por que o consumer RabbitMQ perde mensagens de forma intermitente sob carga; já tentamos aumentar o prefetch'],
  ['opus', 'Faça uma revisão de segurança do fluxo de checkout da GatewayAPI procurando IDOR e falhas de autorização'],
  ['opus', 'Planeje a migração do Jenkins para GitHub Actions com PM2 para os 6 serviços, sem downtime'],
  ['fable', 'Reescreva o backend de pagamentos inteiro de Meteor para NestJS, mantendo todas as integrações (Zoop, Pagar.me), a migração de dados do MongoDB e zero downtime'],
  ['fable', 'Há um vazamento de memória que derruba o servidor a cada 3 dias; quatro pessoas tentaram por duas semanas sem achar a causa raiz. Analise o monorepo inteiro e resolva'],
]
