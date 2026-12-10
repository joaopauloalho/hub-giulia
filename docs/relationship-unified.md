# Relacionamento unificado

- Reativação, Vouchers e Análise. /retencao redireciona para análise; deep links legados de categoria/calendário permanecem disponíveis.
- Reativação e voucher usam uma leitura dedicada, sem mudar fontes compartilhadas nem os fluxos de Minha rotina, retornos, CRM, agenda e financeiro.
- Reativação exige pagamento monetário positivo liquidado em procedimento ou pacote, incluindo saldo monetário aplicado em procedimento. Mantém o prazo configurado e as exclusões clínicas existentes.
- Voucher usa primeiro atendimento gratuito após 21 dias (cortesia ou resgate de pacote de origem voucher), sem histórico de venda positiva, inclusive pendente, pacote comercial ou depósito monetário. Descartar encerra a oportunidade de voucher da paciente sem apagar cadastro, histórico ou CRM; adiar continua temporário. Cortesia não prova emissão individual de voucher. As duas filas são mutuamente exclusivas; pessoas nunca atendidas não entram nelas. Não cria nem move negociações do CRM automaticamente.
- WhatsApp na nova lista só fica disponível com autorização registrada; não há envio automático. O contato usa o RPC manual existente.
- Lembretes manuais são centralizados em CRM → Próximo contato e aparecem na data escolhida em Minha rotina → Pendências do CRM, inclusive quando registrados após fechamento de uma negociação. Concluir em Minha rotina atualiza o mesmo registro do CRM. O link antigo /relacionamento?view=contacts redireciona ao CRM. A tabela antiga de lembretes personalizados é preservada para histórico e rollback; a interface não cria novos registros.
- Análise usa get_retention_panel_v1: base de pagantes, porcentagem por origem, valores realmente recebidos, histórico por mês, ranking por paciente. Nenhuma receita nova é gravada.
- Referências: https://jane.app/guide/referral-report ; https://jane.app/guide/patient-retention-report ; https://help.cliniko.com/en/articles/8410284-set-up-patient-recalls

- Prazo comercial independente: 150 dias (aproximadamente cinco meses), alterável para 90, 120, 180 ou número personalizado de 30 a 1460 dias. A escolha é persistida por profissional. O prazo legado de outros fluxos permanece inalterado.

- Prioridade para Minha rotina: reconvocações de procedimento pendentes entre 7 dias antes e 7 dias depois de hoje ocultam temporariamente a reativação; contatos de reconvocação confirmados respeitam a pausa configurada de contato recente. A consulta usa o calendário canônico e não altera suas tarefas. Lembretes antigos não bloqueiam a reativação indefinidamente.
