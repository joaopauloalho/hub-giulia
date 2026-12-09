import { describe, expect, it } from 'vitest';
import {
  classifyReturnOperation,
  classifyReturnWindow,
  returnNeedsAttention,
  isArchivedReturn,
  supersededReturnIds,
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

describe('superseded clinical suggestions', () => {
  const first = { id: 'old', patientId: 'p', serviceId: 's', returnType: 'clinical_return', procedureDate: '2026-11-13' };
  const latest = { ...first, id: 'new', procedureDate: '2026-11-19' };
  it('keeps only the newer automatic suggestion even when it is not yet due', () => {
    expect([...supersededReturnIds([latest, first])]).toEqual(['old']);
    expect([...supersededReturnIds([first, { ...latest, completedAt: '2026-12-08' }])]).toEqual(['old']);
  });
  it('preserves explicit contact, appointments, same-day and unrelated services/patients', () => {
    expect(supersededReturnIds([{ ...first, contactedAt: '2026-11-20' }, latest]).size).toBe(0);
    expect(supersededReturnIds([{ ...first, appointmentId: 'a' }, latest]).size).toBe(0);
    expect(supersededReturnIds([first, { ...latest, procedureDate: first.procedureDate }]).size).toBe(0);
    expect(supersededReturnIds([first, { ...latest, serviceId: 'other' }]).size).toBe(0);
    expect(supersededReturnIds([first, { ...latest, patientId: 'other' }]).size).toBe(0);
    expect(supersededReturnIds([first, { ...latest, returnType: 'next_session' }]).size).toBe(0);
  });
});
