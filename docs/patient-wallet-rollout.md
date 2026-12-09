# Créditos monetários de pacientes — implantação incremental

Esta etapa introduz o livro-caixa de créditos, isolado dos protocolos. Não habilitar em produção até integrar e testar o consumo no atendimento.

## Requisitos para a entrega completa
- Financeiro: botão discreto, busca pelo nome já cadastrado, lançamento por data real, valor, forma e observação; múltiplos Pix acumulam.
- Ficha: saldo somente quando positivo e histórico na aba Financeiro.
- Atendimento: opção somente com saldo positivo, escolha de valor, restante nas formas existentes. Não alterar o fluxo convencional.
- A operação de consumo deve ser atômica com a criação do atendimento, bloquear a mesma carteira e ser idempotente. Não usar permuta, desconto, pacote ou Pix fictício.
- Cancelamento e edição devem restaurar/reconciliar o consumo sem estornar o depósito original. Estorno de dinheiro é movimento distinto.
- Diferenciar dinheiro recebido na data do crédito de receita de serviço realizado. Revisar Financeiro, PDF, A receber, indicadores por paciente/serviço e RPCs de resumo, evitando dupla contagem.
- Vinculação promocional opcional: se houver procedimento contratado, guardar serviço, preço e saldo reservado sem misturar com crédito livre.
- Métodos com taxas/cartão precisam conciliação explícita; a primeira etapa aceita Pix e dinheiro.
- Validar concorrência, isolamento RLS, duplicidade, estorno, datas entre meses, cancelamento/edição, créditos livres e específicos, atendimento sem crédito e protocolos existentes.
