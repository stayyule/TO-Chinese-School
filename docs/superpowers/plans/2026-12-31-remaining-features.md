# Remaining Features Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (native, in-session). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Withdrawals and refunds, the gaps left by phases 1–2, and instruction / PDF / CSV features.

**Architecture:** Same layering as phase 2: NestJS modules (`withdrawals`, `instruction`, `reports`, `documents`), pure money rules with no DB, React pages per role. Each task ships backend, tests and page where it has one.

**Tech Stack:** NestJS 11, Prisma 6, PostgreSQL 16, React 19 + AntD 6, Jest / Vitest; new dependency `pdfmake` (backend).

**Spec:** [2026-12-31-remaining-features-design.md](../specs/2026-12-31-remaining-features-design.md). Values and rules live there; this plan only fixes names and order.

## Global Constraints

- Integer cents; Pacific `Clock` for "today"; migrations are additive only.
- Every route declares `@RequirePermission` or `@Public`; new codes go in `permission-codes.ts`, `prisma/seed.ts` and the pinned route list in `test/access.int-spec.ts`.
- Object-level checks in services; money and assignment writes are audited; PII exports are audited.
- Money-changing requests are re-computed server-side; a mismatch with what the user saw is 409.
- UI copy is English in `frontend/src/i18n/en.ts`.
- Verify per task: `npm run typecheck && npm run lint && npm test && npm run test:int` (backend), `npm run typecheck && npm run lint && npm test` (frontend). Baseline: int 461, unit 172, frontend 215, all passing.
- DB for tests: `wsl -d Ubuntu-22.04 -- docker start tocs-dev-postgres-1`, with a long-running `wsl ... sleep` kept open.

## Review Focus

1. Two parents (or two tabs) submitting a withdrawal for the same student at once: only one pending request.
2. A student with missing birth data, no family address or no phone: pages and PDFs show blanks, submit asks for the three check fields.
3. Chinese names and cells starting with `=` in CSV/PDF: readable, and never executed by Excel.
4. A class with no primary instructor or no students: lists, PDFs and mails still work.
5. No current or next school year: every new page shows an empty state, not a 500.

## Tasks

### Task 1: Refund rules
**Files:** `backend/src/withdrawals/refund-rules.ts`, `refund-rules.spec.ts`
**Produces:**
- `tuitionRefund(tuition: number, today: PacificDate, year: RefundDates): number`
- `detailRefund(input: { mode: 'FULL' | 'ELECTIVE_ONLY'; paid: PaidFees; electiveRefundable: boolean }, today, year): DetailAmounts`
- `membershipRefund(input: { schoolStarted: boolean; registeredCount: number; leavingCount: number; earliest: { pva: number; ccca: number } | null }): { pva: number; ccca: number }`
- [ ] Failing tests for each date boundary (day of and day after 90%/50%/end dates), floor rounding, elective-only, membership when 0 vs 1 student remain, school started.
- [ ] Implement; run; commit.

### Task 2: Parent withdrawal API
**Files:** `withdrawals.module.ts`, `withdrawal-parent.controller.ts`, `withdrawal-request.service.ts`, `dto/`; `test/withdrawals.int-spec.ts`
**Produces:** `GET /withdrawals/self/years`, `GET /withdrawals/self/options?schoolYearId`, `POST /withdrawals/self/preview`, `POST /withdrawals/self/requests` (body includes `expectedTotalInCents`, name, address, phone), `GET /withdrawals/self/requests`, `POST /withdrawals/self/requests/:id/cancel`; permission `withdrawals.self.manage` (Student Parent). Mails `withdrawal_submitted`, `withdrawal_staff`.
- [ ] Tests: eligibility (paid + registered, refund window, existing non-cancelled request, AP elective-only refused), IDOR on another family's student/request, 409 on changed total, concurrent submit (advisory lock on family).
- [ ] Implement; verify; commit.

### Task 3: Officer approval and side effects
**Files:** `withdrawal-office.controller.ts`, `withdrawal-approval.service.ts`; modify `enrollment/post-payment.service.ts` (retry skips withdrawn students), `payments/elective-payment.service.ts` (refuse while a full withdrawal is pending)
**Produces:** `GET /withdrawals/requests?schoolYearId`, `GET /withdrawals/requests/:id`, `POST .../approve`, `POST .../decline`; permissions `withdrawals.read` (Registration Officer, Accounting Officer, PVA), `withdrawals.decide` (Registration Officer).
- [ ] Tests: records written, flag and assignment changes (full and elective-only), request year not current year, only PENDING transitions, each precondition of spec 3.3 refuses, mails by timing, retry job does not re-register.
- [ ] Implement; verify; commit.

### Task 4: Withdrawal pages
**Files:** `frontend/src/pages/parent/Withdraw*.tsx`, `pages/withdrawals/`, routes, menu, panels, en.ts; tests.
- [ ] Parent: choose year and students, preview, submit, list and cancel. Office: list, detail, approve, decline. Tests for preview→submit, 409 refresh, approve error shown.

### Task 5: Phase 2 open items
**Files:** `fees/fee-context.service.ts` (M3), `payments/pay.service.ts` + `dto/pay.dto.ts` (M4 `expectedTotalInCents`), migration `paid_at` + settlement + reports (M5), `jobs` (M6 delete idempotency keys older than 30 days), `enrollment/officer.service.ts` (M7, M8, `gradeId: null` unassigns), PayPage / ClassCountsPage / AssignmentPage, parent elective-only page.
- [ ] One failing test per item, implement, verify, commit.

### Task 6: Instructor assignments
**Files:** `enrollment/instructor-assignment.{service,controller}.ts`, `access/role-derivation.service.ts` (`adjustAll()`), `jobs`, PersonPage card.
**Produces:** `GET/POST /people/:personId/instructor-assignments`, `PATCH/DELETE /instructor-assignments/:id`; permissions `instructor_assignments.read|edit`.
- [ ] Tests: overlap per (year, class, role), date order, role granted and removed, daily re-derivation across a year change.

### Task 7: Read-only office pages and reports
**Produces:** staff assignments by year (`staff_assignments.read`, Principal); instructor discount (`reports.instructor_discount.view`, Accounting); grades page; registration integrity and sibling reports (`reports.registration.view`, RO); daily registration summary (`reports.daily_summary.view`, Principal, RO, Accounting); active classes list (`classes.active.read`); class counts for all roles of spec 4.2 (`classes.counts.read`).
- [ ] Tests for each report's grouping with a small world; pages.

### Task 8: History, public pages, grants
Person page transactions (RO) and payment / manual detail for accounting; parent's manual transactions; `/contact`, `/privacy`, `/consent-sample`; seed grants RO `payments.in_person.*`, `payments.manual.*`.

### Task 9: Instruction
**Files:** `backend/src/instruction/`, `frontend/src/pages/instruction/`
**Produces:** `GET /instruction/my-classes`, `GET /instruction/classes/:id/students`, `GET|PUT /instruction/classes/:id/room-parent`, `GET|PUT /instruction/classes/:id/final-marks`, `GET /instruction/final-marks/previous`; permissions `instruction.classes.read_own` (Instructor, Room Parent), `instruction.classes.read_all`, `instruction.room_parent.edit`, `instruction.marks.enter` (Instructor), `instruction.marks.manage` (Instruction Officer).
- [ ] Tests: access by assignment (TA and ended assignments refused), window boundaries, officer bypass, no rows created on GET, validation of top three and score.

### Task 10: PDFs
**Files:** `backend/src/documents/` (`pdf.ts` with `renderPdf(doc): Promise<Buffer>`, one builder per form, controller), font path env `PDF_FONT_PATH`, `deploy/Dockerfile.backend` copies the font.
**Produces:** `GET /documents/class-lists.pdf?elective=`, `students-by-name.pdf`, `picture-taking-form.pdf`, `fire-drill-form.pdf`; download buttons on a Documents page.
- [ ] Tests: builder content (rows, blank instructor), response is a PDF with an embedded font, permissions, audit row.

### Task 11: CSV reports
**Files:** `backend/src/reports/` (`csv.ts` `toCsv(header, rows): string`, one query per report, controller `GET /exports/:report`), Exports page listing only permitted reports.
- [ ] Tests: BOM and formula escaping; each report's selection rule against its legacy script; permissions; audit row.

### Task 12: Verify and document
- [ ] Full suites and builds; fresh-reviewer pass over the branch diff; browser walk-through per role; update `docs/demo/`; record open items.

Coverage: spec 3.x → Tasks 1–4; 4.1 → 6; 4.2 → 7–8; 4.3 → 8; 4.4 → 5; 5.1–5.2 → 9; 5.3 → 10; 5.4 → 11; 6 → 12.
