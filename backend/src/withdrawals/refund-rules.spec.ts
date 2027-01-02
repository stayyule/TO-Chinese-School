import { pacificDate as d } from '../common/pacific-date';
import { detailRefund, membershipRefund, tuitionRefund, type RefundDates } from './refund-rules';

const year: RefundDates = {
  startDate: d('2026-09-06'),
  refund90PercentDate: d('2026-09-20'),
  refund50PercentDate: d('2026-10-20'),
  refundEndDate: d('2026-11-20'),
};
const paid = { tuition: 38001, bookCharge: 2000, electiveClassFee: 5000 };

describe('tuitionRefund (BR-REF-01)', () => {
  it.each([
    ['2026-09-05', 38001],
    ['2026-09-06', 38001],
    ['2026-09-20', 38001],
    ['2026-09-21', 34200], // 90%, truncated
    ['2026-10-20', 34200],
    ['2026-10-21', 19000], // 50%, truncated
    ['2026-11-20', 19000],
    ['2026-11-21', 0],
  ])('on %s refunds %d', (today, expected) => {
    expect(tuitionRefund(38001, d(today), year)).toBe(expected);
  });

  it('refunds everything before school starts even past the percentage dates', () => {
    expect(tuitionRefund(38001, d('2026-09-01'), { ...year, refund90PercentDate: d('2026-08-01'), refundEndDate: d('2026-08-02') })).toBe(38001);
  });

  it('skips a missing percentage date', () => {
    expect(tuitionRefund(1000, d('2026-10-01'), { ...year, refund90PercentDate: null, refund50PercentDate: null })).toBe(1000);
  });

  it('truncates toward zero for a negative paid tuition', () => {
    expect(tuitionRefund(-1001, d('2026-10-21'), year)).toBe(-500);
  });
});

describe('detailRefund', () => {
  it('full withdrawal before school: tuition, book and elective, never the registration fee', () => {
    expect(detailRefund({ mode: 'FULL', paid, electiveRefundable: true }, d('2026-09-01'), year)).toEqual({ registrationFee: 0, tuition: 38001, bookCharge: 2000, electiveClassFee: 5000 });
  });

  it('after school starts the book charge is kept and the elective fee still comes back in full (any month)', () => {
    expect(detailRefund({ mode: 'FULL', paid, electiveRefundable: true }, d('2026-10-21'), year)).toEqual({ registrationFee: 0, tuition: 19000, bookCharge: 0, electiveClassFee: 5000 });
  });

  it('elective only refunds just the elective fee', () => {
    expect(detailRefund({ mode: 'ELECTIVE_ONLY', paid, electiveRefundable: true }, d('2026-10-21'), year)).toEqual({ registrationFee: 0, tuition: 0, bookCharge: 0, electiveClassFee: 5000 });
  });

  it('does not refund an elective fee that was already refunded or claimed', () => {
    expect(detailRefund({ mode: 'FULL', paid, electiveRefundable: false }, d('2026-09-01'), year).electiveClassFee).toBe(0);
  });
});

describe('membershipRefund (BR-REF-02)', () => {
  const earliest = { pva: 1500, ccca: 2000 };
  const base = { schoolStarted: false, registeredCount: 2, leavingCount: 2, earliest };

  it('refunds both dues when no registered student is left and school has not started', () => {
    expect(membershipRefund(base)).toEqual({ pva: 1500, ccca: 2000 });
  });

  it.each([
    ['one student stays', { ...base, leavingCount: 1 }],
    ['school has started', { ...base, schoolStarted: true }],
    ['nobody leaves (elective only)', { ...base, registeredCount: 0, leavingCount: 0 }],
    ['there is no payment with dues', { ...base, earliest: null }],
  ])('refunds nothing when %s', (_name, input) => {
    expect(membershipRefund(input)).toEqual({ pva: 0, ccca: 0 });
  });
});
