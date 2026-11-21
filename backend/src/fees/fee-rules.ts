import { Cents, cents } from '../common/cents';
import { PacificDate, comparePacific } from '../common/pacific-date';

/**
 * Pure fee and dues rules (BR-FEE-01..11, BR-PAY-01..03; legacy student_fee_payment.rb / registration_payment.rb).
 * No database, no framework, no system clock: "today" is a parameter.
 */

export interface FeeYear {
  registrationFee: Cents;
  tuition: Cents;
  earlyTuition: Cents;
  earlyEnd: PacificDate | null;
  late75Date: PacificDate | null;
  electiveClassFee: Cents;
  parentStudentFee: Cents;
  earlyParentStudentFee: Cents;
  preKDiscount: Cents;
  threeChildDiscount: Cents;
  instructorDiscount: Cents;
  pvaDue: Cents;
  cccaDue: Cents;
}

/** A fee row already paid or pending for the family, in the order they were created. */
export interface PriorFee {
  staffDiscount: boolean;
  instructorDiscount: boolean;
}

export interface StudentFeeInput {
  isPreK: boolean;
  hasElective: boolean;
  bookCharge: Cents;
  isParentAndStudentClass: boolean;
  familyHasStaff: boolean;
  familyHasInstructor: boolean;
  prior: readonly PriorFee[];
}

export interface StudentFee {
  registrationFee: Cents;
  tuition: Cents;
  bookCharge: Cents;
  electiveClassFee: Cents;
  total: Cents;
  flags: {
    earlyRegistration: boolean;
    preKDiscount: boolean;
    multipleChildDiscount: boolean;
    prorate75: boolean;
    staffDiscount: boolean;
    instructorDiscount: boolean;
  };
}

const MAX_INSTRUCTOR_DISCOUNTS = 2;

export function calculateStudentFee(year: FeeYear, input: StudentFeeInput, today: PacificDate): StudentFee {
  const flags = {
    earlyRegistration: false,
    preKDiscount: false,
    multipleChildDiscount: false,
    prorate75: false,
    staffDiscount: false,
    instructorDiscount: false,
  };
  const isEarly = year.earlyEnd !== null && comparePacific(today, year.earlyEnd) <= 0;

  // BR-FEE-04 base tuition
  let tuition: number = year.tuition;
  if (isEarly && year.earlyTuition > 0) {
    flags.earlyRegistration = true;
    tuition = year.earlyTuition;
  }
  // BR-FEE-05 parent-and-student class fee is added to tuition
  if (input.isParentAndStudentClass) tuition += isEarly ? year.earlyParentStudentFee : year.parentStudentFee;
  // BR-FEE-06 Pre-K discount
  if (input.isPreK && year.preKDiscount > 0) {
    flags.preKDiscount = true;
    tuition -= year.preKDiscount;
  }
  // BR-FEE-07 third and later children
  if (input.prior.length >= 2 && year.threeChildDiscount > 0) {
    flags.multipleChildDiscount = true;
    tuition -= year.threeChildDiscount;
  }
  // BR-FEE-09 late registration; BR-FEE-11 truncation toward zero (legacy `.to_i`)
  if (year.late75Date !== null && comparePacific(today, year.late75Date) > 0) {
    flags.prorate75 = true;
    tuition = Math.trunc((tuition * 3) / 4) + 0; // `+ 0` turns -0 into 0
  }
  // BR-FEE-08 staff and instructor discounts, after proration
  if (input.familyHasStaff) {
    if (!input.prior.some((p) => p.staffDiscount)) {
      flags.staffDiscount = true;
      tuition = 0;
    }
  } else if (input.familyHasInstructor) {
    const used = input.prior.filter((p) => p.instructorDiscount).length;
    if (used < MAX_INSTRUCTOR_DISCOUNTS && year.instructorDiscount > 0) {
      flags.instructorDiscount = true;
      tuition -= year.instructorDiscount;
    }
  }

  const electiveClassFee = cents(input.hasElective ? year.electiveClassFee : 0);
  return {
    registrationFee: year.registrationFee,
    tuition: cents(tuition),
    bookCharge: input.bookCharge,
    electiveClassFee,
    total: cents(year.registrationFee + tuition + input.bookCharge + electiveClassFee),
    flags,
  };
}

export function calculateDues(
  year: FeeYear,
  f: { completedRegistrationCount: number; payerFamilyIsCccaLifetime: boolean },
): { pva: Cents; ccca: Cents } {
  const alreadyRegistered = f.completedRegistrationCount > 0;
  return {
    pva: alreadyRegistered ? cents(0) : year.pvaDue,
    ccca: alreadyRegistered || f.payerFamilyIsCccaLifetime ? cents(0) : year.cccaDue,
  };
}

export function calculateGrandTotal(dues: { pva: Cents; ccca: Cents }, fees: readonly StudentFee[]): Cents {
  return cents(dues.pva + dues.ccca + fees.reduce((sum, f) => sum + f.total, 0));
}
