/** Pure refund rules (BR-REF-01/02). Money is integer cents; "today" is the Pacific date. */
import { PacificDate, comparePacific } from '../common/pacific-date';

export interface RefundDates {
  startDate: PacificDate | null;
  refund90PercentDate: PacificDate | null;
  refund50PercentDate: PacificDate | null;
  refundEndDate: PacificDate | null;
}

export interface PaidFees {
  tuition: number;
  bookCharge: number;
  electiveClassFee: number;
}

export interface DetailAmounts {
  registrationFee: number;
  tuition: number;
  bookCharge: number;
  electiveClassFee: number;
}

export interface Dues {
  pva: number;
  ccca: number;
}

export const schoolStarted = (today: PacificDate, year: Pick<RefundDates, 'startDate'>): boolean => year.startDate !== null && comparePacific(today, year.startDate) >= 0;

const after = (today: PacificDate, date: PacificDate | null): boolean => date !== null && comparePacific(today, date) > 0;

/** Checked in this order, first match wins; the legacy 25%/75% dates are no longer used. Truncates toward zero. */
export function tuitionRefund(tuition: number, today: PacificDate, year: RefundDates): number {
  if (!schoolStarted(today, year)) return tuition;
  if (after(today, year.refundEndDate)) return 0;
  if (after(today, year.refund50PercentDate)) return Math.trunc(tuition / 2);
  if (after(today, year.refund90PercentDate)) return Math.trunc((tuition * 90) / 100);
  return tuition;
}

/** The registration fee is never refunded; the elective fee is refunded in full whatever the date (BR-REF-02a). */
export function detailRefund(input: { mode: 'FULL' | 'ELECTIVE_ONLY'; paid: PaidFees; electiveRefundable: boolean }, today: PacificDate, year: RefundDates): DetailAmounts {
  const electiveClassFee = input.electiveRefundable ? input.paid.electiveClassFee : 0;
  if (input.mode === 'ELECTIVE_ONLY') return { registrationFee: 0, tuition: 0, bookCharge: 0, electiveClassFee };
  return {
    registrationFee: 0,
    tuition: tuitionRefund(input.paid.tuition, today, year),
    bookCharge: schoolStarted(today, year) ? 0 : input.paid.bookCharge,
    electiveClassFee,
  };
}

/** PVA and CCCA come back in full only before school starts and only when this request leaves the family with no registered student. */
export function membershipRefund(input: { schoolStarted: boolean; registeredCount: number; leavingCount: number; earliest: Dues | null }): Dues {
  if (input.schoolStarted || input.leavingCount <= 0 || input.registeredCount - input.leavingCount > 0 || !input.earliest) return { pva: 0, ccca: 0 };
  return { pva: input.earliest.pva, ccca: input.earliest.ccca };
}
