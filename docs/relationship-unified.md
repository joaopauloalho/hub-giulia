# Relacionamento unificado

- Reativação, Vouchers, Contatos e Análise. /retencao redireciona para análise; deep links legados de categoria/calendário permanecem disponíveis.
- Reativação e voucher usam uma leitura dedicada, sem mudar fontes compartilhadas nem os fluxos de Minha rotina, retornos, CRM, agenda e financeiro.
- Voucher usa a heurística existente de primeiro atendimento sem valor após 21 dias, excluindo pagamentos positivos, pacientes agendadas, contatos recentes e opt-out. Não equivale a comprovação de voucher individual.
- WhatsApp na nova lista só fica disponível com autorização registrada; não há envio automático. O contato usa o RPC manual existente.
- Contatos personalizados têm tabela independente, RLS por usuário e paciente, conclusão, reabertura, edição e exclusão; não criam eventos clínicos ou tarefas CRM.
- Análise usa get_retention_panel_v1: base de pagantes, porcentagem por origem, valores realmente recebidos, histórico por mês, ranking por paciente. Nenhuma receita nova é gravada.
- Referências: https://jane.app/guide/referral-report ; https://jane.app/guide/patient-retention-report ; https://help.cliniko.com/en/articles/8410284-set-up-patient-recalls
