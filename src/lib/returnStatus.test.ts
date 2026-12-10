import { describe, expect, it } from 'vitest';
import {
  classifyReturnOperation,
  classifyReturnWindow,
  returnNeedsAttention,
  isArchivedReturn,
  isActiveReturnSuggestion,
  returnStateFromItem,
} from './returnStatus';

describe('returnStatus', () => {
  it('classifica data antes da janela como aguardando', () => {
    expect(classifyReturnWindow('2026-08-15', '2026-08-22', '2026-08-13')).toBe('waiting');
  });

  it('classifica data dentro da janela como disponível', () => {
    expect(classifyReturnWindow('2026-08-15', '2026-08-22', '2026-08-16')).toBe('available');
  });

  it('destaca os últimos três dias da janela', () => {
    expect(classifyReturnWindow('2026-08-15', '2026-08-22', '2026-08-20')).toBe('due_soon');
  });

  it('classifica data após a janela como atrasada', () => {
    expect(classifyReturnWindow('2026-08-15', '2026-08-22', '2026-08-23')).toBe('overdue');
  });

  it('considera appointment ativo como agendado', () => {
    expect(classifyReturnOperation({
      windowStart: '2026-08-15',
      windowEnd: '2026-08-22',
      appointmentId: 'appointment-1',
      appointmentStatus: 'confirmado',
    })).toBe('scheduled');
  });

  it('appointment cancelado volta para a fila temporal', () => {
    const input = {
      windowStart: '2026-08-15',
      windowEnd: '2026-08-22',
      appointmentId: 'appointment-1',
      appointmentStatus: 'cancelado',
    };
    expect(classifyReturnOperation(input)).toBe('open');
    expect(returnNeedsAttention(input, '2026-08-16')).toBe(true);
  });

  it('contato não remove retorno da fila que precisa de atenção', () => {
    const input = {
      windowStart: '2026-08-15',
      windowEnd: '2026-08-22',
      contactedAt: '2026-08-16T12:00:00Z',
    };
    expect(classifyReturnOperation(input)).toBe('contacted');
    expect(returnNeedsAttention(input, '2026-08-16')).toBe(true);
  });

  it('concluído e dispensado saem da fila ativa', () => {
    expect(returnNeedsAttention({
      windowStart: '2026-08-15',
      windowEnd: '2026-08-22',
      completedAt: '2026-08-16T12:00:00Z',
    }, '2026-08-16')).toBe(false);
    expect(returnNeedsAttention({
      windowStart: '2026-08-15',
      windowEnd: '2026-08-22',
      dismissedAt: '2026-08-16T12:00:00Z',
    }, '2026-08-16')).toBe(false);
  });
});

describe('daily clinical suggestions', () => {
  const old = { windowStart: '2026-06-01', windowEnd: '2026-06-05' };
  it('archives stale suggestions after 30 days without marking them clinically complete', () => {
    expect(isArchivedReturn(old, '2026-07-05')).toBe(false);
    expect(isArchivedReturn(old, '2026-07-06')).toBe(true);
    expect(isArchivedReturn(old, '2026-12-07')).toBe(true);
  });
  it('preserves long interval suggestions before their due date and scheduled returns', () => {
    expect(isArchivedReturn({ windowStart: '2027-03-07', windowEnd: '2027-03-07' }, '2026-12-07')).toBe(false);
    expect(isArchivedReturn({ ...old, appointmentId: 'a', appointmentStatus: 'confirmado' }, '2026-12-07')).toBe(false);
  });
  it('keeps completed and dismissed returns in their own history and recognizes no-show', () => {
    expect(isArchivedReturn({ ...old, completedAt: '2026-06-05' }, '2026-12-07')).toBe(false);
    expect(isArchivedReturn({ ...old, dismissedAt: '2026-06-05' }, '2026-12-07')).toBe(false);
    expect(classifyReturnOperation({ ...old, appointmentId: 'a', appointmentStatus: 'nao_compareceu' })).toBe('open');
  });
});

describe('shared clinical active queue', () => {
  const today = '2026-12-10';
  const recent = { windowStartIso: '2026-11-01', windowEndIso: '2026-11-10' };
  const active = (item: Parameters<typeof returnStateFromItem>[0]) => isActiveReturnSuggestion(returnStateFromItem(item), today);
  it('keeps the exact 30-day boundary and excludes historical October returns', () => {
    expect(active(recent)).toBe(true);
    expect(active({ ...recent, windowEndIso: '2026-11-09' })).toBe(false);
    expect(active({ windowStartIso: '2026-09-18', windowEndIso: '2026-10-18' })).toBe(false);
    expect(active({ windowStartIso: '2026-10-06', windowEndIso: '2026-10-12' })).toBe(false);
  });
  it('excludes resolved, dispensed and scheduled items; keeps contacted items awaiting resolution', () => {
    expect(active({ ...recent, completedAt: today })).toBe(false);
    expect(active({ ...recent, dismissedAt: today })).toBe(false);
    expect(active({ ...recent, appointmentId: 'a', appointmentStatus: 'confirmado' })).toBe(false);
    expect(active({ ...recent, contactedAt: today })).toBe(true);
    expect(active({ ...recent, appointmentId: 'a', appointmentStatus: 'cancelado' })).toBe(true);
  });
  it('preserves future suggestions for the calendar and excludes old contacted items', () => {
    expect(active({ windowStartIso: '2027-03-10', windowEndIso: '2027-03-10' })).toBe(true);
    expect(active({ ...recent, windowEndIso: '2026-10-18', contactedAt: '2026-10-18' })).toBe(false);
  });
});
