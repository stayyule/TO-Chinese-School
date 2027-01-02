import { formatCents, cents } from '../common/cents';

/** Pure text building for the payment mails (the legacy ReceiptMailer / OpsMailer views). Money arrives as integer cents. */

export const TEXT_BOOK_MANAGER = 'academic-book@to-cs.org';
export const REGISTRATION_CONTACT = 'registration@to-cs.org';
export const WEB_SITE_SUPPORT = 'engineering@to-cs.org';

const money = (n: number): string => formatCents(cents(n));

export function displayName(p: { englishFirstName: string | null; englishLastName: string | null; chineseName: string | null }): string {
  const english = [p.englishFirstName, p.englishLastName].filter(Boolean).join(' ');
  if (p.chineseName && english) return `${p.chineseName} (${english})`;
  return p.chineseName || english || 'Student';
}

export type PaymentMethodText =
  | { kind: 'gateway'; cardType: string | null; lastDigits: string | null; referenceNumber: string | null }
  | { kind: 'in_person'; method: string | null; checkNumber: string | null; recordedBy: string | null }
  | { kind: 'none' };

export interface ReceiptInput {
  payerName: string;
  date: string;
  students: Array<{ name: string; totalInCents: number }>;
  pvaInCents: number;
  cccaInCents: number;
  totalInCents: number;
  payment: PaymentMethodText;
}

function paymentLine(p: PaymentMethodText): string {
  if (p.kind === 'gateway') {
    const card = [p.cardType, p.lastDigits ? `card ending ${p.lastDigits}` : null].filter(Boolean).join(' ');
    return `${card ? `Charged to ${card}.` : 'Charged.'}${p.referenceNumber ? ` Reference number: ${p.referenceNumber}` : ''}`;
  }
  if (p.kind === 'in_person') {
    const how = p.method === 'Cash' ? 'in CASH' : `with CHECK # ${p.checkNumber ?? ''}`.trim();
    return `Payment was processed in person${p.recordedBy ? ` with ${p.recordedBy}` : ''}, paid ${how}.`;
  }
  return 'No charge was required.';
}

export function receiptVars(i: ReceiptInput): Record<string, string> {
  const dues = [i.pvaInCents > 0 ? `PVA membership: ${money(i.pvaInCents)}` : '', i.cccaInCents > 0 ? `CCCA membership: ${money(i.cccaInCents)}` : ''].filter(Boolean);
  return {
    name: i.payerName,
    date: i.date,
    payment: paymentLine(i.payment),
    students: i.students.map((s) => `${s.name}: ${money(s.totalInCents)}`).join('\n'),
    dues: dues.length > 0 ? `${dues.join('\n')}\n` : '',
    total: money(i.totalInCents),
  };
}

export function classNoticeVars(date: string, students: Array<{ name: string; className: string | null }>): Record<string, string> {
  return { date, students: students.map((s) => `Student Name: ${s.name}\nClass Registered: ${s.className ?? ''}\n`).join('\n') };
}

/** card_error_alert for gateway problems, ops_alert for everything else. */
export function opsAlert(reason: string, context: Record<string, string | number>): { template: 'card_error_alert' | 'ops_alert'; vars: Record<string, string> } {
  const details = Object.entries(context).map(([k, v]) => `${k}: ${v}`).join('\n');
  if (reason === 'gateway_error') return { template: 'card_error_alert', vars: { details: `reason: ${reason}\n${details}` } };
  return { template: 'ops_alert', vars: { reason, details } };
}
