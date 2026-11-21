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
