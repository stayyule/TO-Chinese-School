import { readFileSync } from 'fs';
import * as path from 'path';
import { cents } from '../common/cents';
import { pacificDate } from '../common/pacific-date';
import { calculateDues, calculateGrandTotal, calculateStudentFee, type FeeYear, type StudentFeeInput } from './fee-rules';

type Raw = Record<string, number | string | null>;
interface Case {
  name: string;
  today: string;
  year?: Raw;
  input?: Record<string, unknown>;
  tuition: number;
  total: number;
  flags: string[];
}
interface Golden {
  year: Raw;
  baseInput: Record<string, unknown>;
  cases: Case[];
}
const golden = JSON.parse(readFileSync(path.resolve(__dirname, '../../test/fixtures/fee-golden.json'), 'utf8')) as Golden;

const MONEY_KEYS = ['registrationFee', 'tuition', 'earlyTuition', 'electiveClassFee', 'parentStudentFee', 'earlyParentStudentFee', 'preKDiscount', 'threeChildDiscount', 'instructorDiscount', 'pvaDue', 'cccaDue'];
function toYear(raw: Raw): FeeYear {
  const y: Record<string, unknown> = { ...raw };
  for (const k of MONEY_KEYS) y[k] = cents(raw[k] as number);
  for (const k of ['earlyEnd', 'late75Date']) y[k] = raw[k] === null ? null : pacificDate(raw[k] as string);
  return y as unknown as FeeYear;
}
function toInput(raw: Record<string, unknown>): StudentFeeInput {
  return { ...raw, bookCharge: cents(raw.bookCharge as number) } as unknown as StudentFeeInput;
}
const FLAG_KEYS = ['earlyRegistration', 'preKDiscount', 'multipleChildDiscount', 'prorate75', 'staffDiscount', 'instructorDiscount'] as const;
const feeFor = (c: Case) => calculateStudentFee(toYear({ ...golden.year, ...c.year }), toInput({ ...golden.baseInput, ...c.input }), pacificDate(c.today));

describe('calculateStudentFee golden cases', () => {
  it.each(golden.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const fee = feeFor(c);
    expect(fee.tuition).toBe(c.tuition);
    expect(fee.total).toBe(c.total);
    expect(FLAG_KEYS.filter((k) => fee.flags[k])).toEqual(c.flags);
    expect(Object.is(fee.tuition, -0)).toBe(false);
  });

  it('reports every component of a regular fee', () => {
    const fee = calculateStudentFee(toYear(golden.year), toInput({ ...golden.baseInput, hasElective: true }), pacificDate('2027-05-01'));
    expect(fee).toMatchObject({ registrationFee: 2000, tuition: 38000, bookCharge: 2000, electiveClassFee: 5000, total: 47000 });
  });
});

describe('calculateDues', () => {
  const year = toYear(golden.year);
  it('charges both dues when the family has no completed registration', () => {
    expect(calculateDues(year, { completedRegistrationCount: 0, payerFamilyIsCccaLifetime: false })).toEqual({ pva: 1500, ccca: 2000 });
  });
  it('charges nothing once the family has a completed registration', () => {
    expect(calculateDues(year, { completedRegistrationCount: 1, payerFamilyIsCccaLifetime: false })).toEqual({ pva: 0, ccca: 0 });
    expect(calculateDues(year, { completedRegistrationCount: 3, payerFamilyIsCccaLifetime: true })).toEqual({ pva: 0, ccca: 0 });
  });
  it('waives CCCA but not PVA for a lifetime CCCA family', () => {
    expect(calculateDues(year, { completedRegistrationCount: 0, payerFamilyIsCccaLifetime: true })).toEqual({ pva: 1500, ccca: 0 });
  });
});

describe('calculateGrandTotal', () => {
  it('adds dues and every student total, negative totals included', () => {
    const regular = feeFor(golden.cases[1]); // 42000
    const negative = feeFor(golden.cases.find((c) => c.total === -12000) as Case);
    expect(calculateGrandTotal({ pva: cents(1500), ccca: cents(2000) }, [regular, negative])).toBe(1500 + 2000 + 42000 - 12000);
    expect(calculateGrandTotal({ pva: cents(1500), ccca: cents(0) }, [])).toBe(1500);
  });
});
