# Phase 2 scope audit (against phase 1 code, 2026-11-21)

| Requirement | Status | Where |
|---|---|---|
| FR-STU-01 parent maintains own family, parents, children, address | covered | `backend/src/people/self-service.controller.ts` (`/me/families…`, `/me/people…`), policies in `people/policies.ts` |
| FR-REG-01 search/view/create people and families | covered | `backend/src/people/staff.controller.ts` |
| FR-REG-03 instructor assignment (class, dates, role) | not covered; out of scope for phase 2 | no endpoint; phase 2 only reads existing `instructor_assignments` / `staff_assignments` rows (fee context, Task 3) |
| FR-ACC-04 view/set instructor discount | not covered; out of scope | discount value is `school_years.tuition_discount_for_instructor_in_cents`, editable through the phase 1 school-year form |

No other gap found: grades, school classes and active flags (`curriculum`), school years with every fee field (`school-year`), book charges (`school_years.book_charges.edit`), the auto-class-assignment toggle (`school_years.auto_class_assignment.toggle`) and the mail module exist.
