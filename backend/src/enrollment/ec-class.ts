/**
 * Everyday Chinese (type "EC") classes are not tied to a grade: the legacy system picks Primary, Middle or Advanced from how
 * many EC classes the student has been in before. It hard-codes the production class ids (student_class_assignment.rb),
 * so they are kept here in one place. If production class ids ever change, change them here.
 */
export const EC_CLASS_IDS = { primary: 108, middle: 113, advanced: 125 } as const;

/** Class ids that count as "an earlier EC class" (legacy find_previous_ec_class_count). */
export const EC_HISTORY_CLASS_IDS: readonly number[] = [108, 109, 113, 120, 125];

export function ecClassIdFor(previousEcCount: number): number {
  if (previousEcCount >= 4) return EC_CLASS_IDS.advanced;
  if (previousEcCount >= 2) return EC_CLASS_IDS.middle;
  return EC_CLASS_IDS.primary;
}
