/** Output shapes of the parent registration API. Money fields are integer cents. */

export interface StudentRef {
  studentId: number;
  englishName: string | null;
  chineseName: string | null;
}

export interface ClassTypeOption {
  type: string;
  full: boolean;
}

export interface StudentOption extends StudentRef {
  suggestedGradeId: number;
  suggestedGradeName: string;
  previousGradeId: number | null;
  gradeFull: boolean;
  classTypes: ClassTypeOption[];
  electiveClasses: Array<{ id: number; name: string }>;
}

export interface RegistrationOptionsView {
  schoolYear: { id: number; name: string | null };
  registered: StudentRef[];
  students: StudentOption[];
}

export interface PaymentStudentView extends StudentRef {
  registrationFee: number;
  tuition: number;
  bookCharge: number;
  electiveClassFee: number;
  total: number;
  flags: {
    earlyRegistration: boolean;
    preKDiscount: boolean;
    multipleChildDiscount: boolean;
    prorate75: boolean;
    staffDiscount: boolean;
    instructorDiscount: boolean;
  };
}

export interface PaymentView {
  id: number;
  schoolYearId: number | null;
  paid: boolean;
  requestInPerson: boolean;
  assignmentPending: boolean;
  pvaDue: number;
  cccaDue: number;
  grandTotal: number;
  students: PaymentStudentView[];
  gateway: { approvalStatus: string | null; creditCardType: string | null; creditCardLastDigits: string | null; referenceNumber: string | null } | null;
}
