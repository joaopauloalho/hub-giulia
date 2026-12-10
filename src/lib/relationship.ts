import type { CommunicationTemplateKey } from './communications';

export type RelationshipPersonType = 'patient' | 'contact';
export type RelationshipOpportunityType = 'return' | 'proposal' | 'credit' | 'reactivation' | 'reschedule' | 'birthday' | 'voucher_conversion' | 'maintenance_due' | 'followup' | 'payment';
export type RelationshipCreditBalance = { package_item_id: string; service_name: string; balance: number | string; unit_label: string };
export type RelationshipOpportunity = {
  key: string; type: RelationshipOpportunityType; priority_class: string;
  source_type: 'procedure_return' | 'proposal_version' | 'package' | 'relationship_patient' | 'appointment' | 'procedure' | 'service' | 'crm_followup' | 'relationship_deal';
  source_id: string; status: string; label: string; due_date: string | null; age_days: number | null; amount: number | string | null;
  remaining: RelationshipCreditBalance[] | null; expires_on: string | null; route: string; communication_item_key: string; template_key: CommunicationTemplateKey; context: Record<string, unknown>;
};
export type RelationshipPerson = { person_type: RelationshipPersonType; person_id: string; patient_id: string | null; contact_id: string | null; display_name: string; phone: string | null; last_visit_at: string | null; next_appointment_at: string | null; last_contact_at: string | null; opportunity_count: number; highest_priority_type: RelationshipOpportunityType; opportunities: RelationshipOpportunity[]; snoozed_until: string | null; target_route: string };
export type RelationshipCounts = { total: number; return: number; proposal: number; credit: number; reactivation: number; reschedule: number; birthday: number; birthday_today: number; voucher_conversion?: number; maintenance_due?: number; followup?: number; payment?: number; snoozed: number };
export type RelationshipPreferences = { returns_enabled: boolean; proposals_enabled: boolean; credits_enabled: boolean; reactivation_enabled: boolean; reactivation_after_days: number; recent_contact_cooldown_days: number };
export const DEFAULT_REACTIVATION_DAYS = 45; // legacy operational threshold
export const DEFAULT_FOCUS_REACTIVATION_DAYS = 150;
export const FOCUS_REACTIVATION_PRESETS = [90, 120, 150, 180] as const;
export function validReactivationDays(days:number):boolean{return Number.isInteger(days)&&days>=30&&days<=1460;}
export const DEFAULT_RELATIONSHIP_PREFERENCES: RelationshipPreferences = { returns_enabled:true, proposals_enabled:true, credits_enabled:true, reactivation_enabled:true, reactivation_after_days:DEFAULT_REACTIVATION_DAYS, recent_contact_cooldown_days:7 };
export const EMPTY_RELATIONSHIP_COUNTS: RelationshipCounts = { total:0, return:0, proposal:0, credit:0, reactivation:0, reschedule:0, birthday:0, birthday_today:0, voucher_conversion:0, maintenance_due:0, followup:0, payment:0, snoozed:0 };
export const RELATIONSHIP_TYPE_LABEL: Record<RelationshipOpportunityType,string> = { return:'Retorno', proposal:'Proposta', credit:'Crédito', reactivation:'Reativação', reschedule:'Reagendar', birthday:'Aniversário', voucher_conversion:'Voucher', maintenance_due:'Manutenção', followup:'Contato CRM', payment:'Pagamento' };
const PRIORITY_ORDER: Record<string,number> = { return_overdue:60, birthday_today:55, return_due:50, appointment_no_show_recovery:45, appointment_cancel_recovery:44, credit_expiry:40, return_upcoming:35, proposal_followup:30, birthday_upcoming:25, voucher_conversion:32, maintenance_overdue:42, maintenance_upcoming:28, crm_followup_overdue:34, payment_overdue:31, payment_pending:22, credit_available:25, reactivation:10 };
export function relationshipPersonStateKey(personType:RelationshipPersonType,personId:string):string{return `relationship:${personType}:${personId}`;}
export function relationshipCreditSummary(items:RelationshipCreditBalance[]|null|undefined):string{if(!items?.length)return'';return items.map(item=>{const value=Number(item.balance);const amount=Number.isFinite(value)?value.toLocaleString('pt-BR',{maximumFractionDigits:3}):String(item.balance);return `${amount} ${item.unit_label}`.trim();}).join(' + ');}
export function sortRelationshipOpportunities(items:RelationshipOpportunity[]):RelationshipOpportunity[]{return[...items].sort((a,b)=>(PRIORITY_ORDER[b.priority_class]??0)-(PRIORITY_ORDER[a.priority_class]??0)||a.key.localeCompare(b.key));}
export function relationshipDate(value:string|null|undefined):string{if(!value)return'Nenhum';const date=/^\d{4}-\d{2}-\d{2}$/.test(value)?new Date(`${value}T12:00:00-03:00`):new Date(value);return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric'}).format(date);}
export function relationshipDateTime(value:string|null|undefined):string{if(!value)return'Nenhum';return new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));}
export function normalizeRelationshipPerson(value:RelationshipPerson):RelationshipPerson{return{...value,opportunity_count:Number(value.opportunity_count??value.opportunities?.length??0),opportunities:sortRelationshipOpportunities(value.opportunities??[])};}
