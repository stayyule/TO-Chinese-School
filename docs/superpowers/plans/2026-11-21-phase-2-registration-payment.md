# Phase 2 (Registration & Payment) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Parents register students and pay online (fake gateway); payment success assigns classes and queues notification mail; accounting records in-person payments and manual transactions and reads daily reports; the registration officer adjusts and auto-assigns classes.

**Architecture:** New NestJS domain modules `fees` (pure rules + context loader), `payments` (checkout, pay state machine, idempotency, gateway interface + fake, accounting), `enrollment` (assignment, auto-assignment, officer endpoints), plus a DB-backed mail outbox in `mail`. All on existing legacy tables with additive migrations only. React pages under `/parent`, `/accounting`, `/registration`.

**Tech Stack:** As phase 1 (NestJS, Prisma, PostgreSQL, Jest + supertest int-specs, React + Vite + AntD, Vitest + MSW).

**Spec:** `docs/superpowers/specs/2026-11-21-phase-2-registration-payment-design.md` (read it first, including §8 and §9). Parent: `docs/superpowers/specs/2026-11-02-system-architecture-design.md`. Requirements: `docs/requirements/REQUIREMENTS.en.md` (3.2–3.4, 3.9, 4.1, 4.2). Legacy behaviour (read-only): `chineseschool/app/models/{student_fee_payment,registration_payment,grade,person,student_class_assignment,manual_transaction}.rb`, `chineseschool/app/controllers/{student/registration_controller,accounting/*}.rb`, `chineseschool/app/mailers/`, `chineseschool/lib/contacts.rb`.

## Global Constraints

- Phase 1 constraints still apply: money is integer `Cents` only; "today" is `Clock.today()` (Pacific `PacificDate`), passed into rules as a parameter; migrations additive only (no DROP/TRUNCATE/column removal; `node scripts/check-migrations.mjs backend/prisma/migrations` must pass); the app DB account is `tocs_app`, DML only.
- Every controller method declares `@RequirePermission(...)` or `@Public()`; every non-GET needs the CSRF header; API under `/api/v1`; error body `{ code, message, details, requestId }`; 404 for "not yours", 403 no permission, 422 validation, 409 conflict.
- Every money-moving POST (`pay`, elective payment) requires an `Idempotency-Key` header (missing → 422 `IDEMPOTENCY_KEY_REQUIRED`).
- The server computes every amount; it never reads an amount from a request body.
- Card numbers never reach the server or logs; only a gateway token is accepted. Stored per gateway row: card type, last four digits, approval code, reference number, outcome.
- Gateway outcomes persist as `gateway_transactions.approval_status`: `APPROVED`, `DECLINED`, `ERROR` (legacy values). Outcome "held for review" is an interface-level value `HELD` stored as `ERROR` with `error_message = 'HELD_FOR_REVIEW'`. Only `APPROVED` makes a payment paid; `ERROR` also sends the ops alert mail.
- Mail From `engineering@to-cs.org`; subjects as legacy; recipients: receipt → the payer's address email (same lookup `AccountService.personalEmailAddress` uses); textbook `academic-book@to-cs.org`; staff notice `registration@to-cs.org`; ops alert `engineering@to-cs.org`.
- Every money- or assignment-changing write records an `AuditService` event inside the same transaction.
- Every commit message ends with the line `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Plan Decisions (this plan's calls; veto to change)

- **P1** "Prior fee rows" for BR-FEE-07/08 = fee rows of the payer family's registered students this year, plus earlier students in the same checkout (order of the submitted items), plus fee rows of the family's other *unpaid in-person-requested* payments this year (spec §8: in-person requests count as pending; avoids a second staff discount).
- **P2** One open online checkout per payer per year, enforced in code (creating a checkout deletes the payer's earlier unpaid, no-gateway-row, not-in-person payments), **not** by a unique index: production rows may already violate one.
- **P3** Elective-only registration (student already registered, adds an elective class) is one-shot: `POST /registration/elective-payments` charges `electiveClassFeeInCents` per item against the student's existing paid payment, as legacy does; it creates no new `registration_payments` row.
- **P4** Class full (assigned head count ≥ `maxSize`) → student stays unassigned, appears in the officer's unassigned queue (spec §9.2). Applies to single-class and multi-class cases.
- **P5** EC ("Everyday Chinese", `schoolClassType = 'EC'`) classes are assigned by the student's count of prior EC assignments: ≥4 → Advanced, ≥2 → Middle, else Primary. Legacy hard-codes class ids 125/113/108; keep them in one constant `EC_CLASS_IDS` in `enrollment/ec-class.ts` and flag it in the ledger.

## Review Focus

- Null school-year dates (`earlyRegistrationEndDate`, `registration75PercentDate`): treat as "not early" / "not late"; never throw. Pinned in Task 2.
- Double-click / retry on Pay while the first request is in flight: one charge, second gets 409 `IDEMPOTENCY_IN_PROGRESS`. Pinned in Task 7.
- Process dies after the gateway approved but before local state is written: the reconcile job marks it paid. Pinned in Task 7.
- Parent pays another family's payment, or one with a student of another family: 404. Pinned in Tasks 5, 7.
- Fee changed between viewing and paying (date boundary, a sibling paid meanwhile): 409 `AMOUNT_CHANGED` with the new breakdown, no charge. Pinned in Task 7.
- Chinese student names in receipt and notice mail round-trip intact. Pinned in Task 10.

---

## Slice 1 — Foundation and fee engine

### Task 1: Scope audit, permission codes, role grants, migration, schema

**Files:**
- Create: `docs/superpowers/plans/phase-2-scope-audit.md`, `backend/prisma/migrations/20261121000000_phase2_payments/migration.sql`
- Modify: `backend/prisma/schema.prisma`, `backend/src/access/permission-codes.ts`, `backend/prisma/seed.ts`
- Test: `backend/test/phase2-schema.int-spec.ts`, `backend/test/access.int-spec.ts` (extend the grants assertions)

**Interfaces:**
- Produces permission codes: `registration.self.checkout`, `payments.in_person.read`, `payments.in_person.record`, `payments.in_person.remove`, `payments.manual.read`, `payments.manual.create`, `reports.payments.view`, `registration.assignments.read`, `registration.assignments.edit`, `registration.assignments.auto`.
- Grants: Student Parent → `registration.self.checkout`; Accounting Officer → all `payments.*` and `reports.payments.view`; Registration Officer → all `registration.assignments.*`.
- Produces tables: `idempotency_keys(id bigserial pk, user_id int, key text, request_hash text, status text, response_status int null, response_body jsonb null, created_at timestamptz default now(), unique(user_id, key))`; `mail_outbox(id bigserial pk, template text, to_address text, vars jsonb, attempts int default 0, last_error text null, next_attempt_at timestamptz default now(), sent_at timestamptz null, created_at timestamptz default now())`; column `registration_payments.assignment_pending boolean not null default false`. Prisma models `IdempotencyKey`, `MailOutbox`, field `RegistrationPayment.assignmentPending`.

- [ ] **Step 1: Scope audit.** Read phase 1 code and write `phase-2-scope-audit.md`: for FR-STU-01, FR-REG-01, FR-REG-03, FR-ACC-04 say covered / not covered and by which file. Expected: FR-STU-01 and FR-REG-01 covered (`people/self-service.controller.ts`, `people/staff.controller.ts`); FR-REG-03 and FR-ACC-04 not covered and out of scope (instructor/staff assignment data is read from existing rows). Any other gap is added to the file and ledgered as a Ruling.
- [ ] **Step 2: Failing tests.** `phase2-schema.int-spec.ts`: tables `idempotency_keys` and `mail_outbox` exist; `tocs_app` can insert and update both; inserting a duplicate `(user_id, key)` fails with unique violation; `registration_payments.assignment_pending` defaults to false for an inserted legacy-style row. In `access.int-spec.ts`: the three roles hold exactly the grants above after `seed`; `PERMISSION_CODES` has a description for every code.
- [ ] **Step 3: Run** `npm run test:int -- phase2-schema access` in `backend/`. Expected: FAIL (tables/codes missing).
- [ ] **Step 4: Implement** the migration SQL (additive, `IF NOT EXISTS`), Prisma models, the ten codes with descriptions, and `ROLE_GRANTS` additions.
- [ ] **Step 5: Run** the same command plus `node scripts/check-migrations.mjs backend/prisma/migrations` and `node scripts/check-schema-drift.mjs` (from repo root). Expected: PASS.
- [ ] **Step 6: Commit** `feat(phase2): permission codes, grants, idempotency and outbox tables`.

### Task 2: Fee rules (pure) with golden fixtures

**Files:**
- Create: `backend/src/fees/fee-rules.ts`, `backend/src/fees/fee-rules.spec.ts`, `backend/test/fixtures/fee-golden.json`
- Test: `backend/src/fees/fee-rules.spec.ts`

**Interfaces:**
- Produces (all in `fee-rules.ts`):
  - `interface FeeYear { registrationFee: Cents; tuition: Cents; earlyTuition: Cents; earlyEnd: PacificDate | null; late75Date: PacificDate | null; electiveClassFee: Cents; parentStudentFee: Cents; earlyParentStudentFee: Cents; preKDiscount: Cents; threeChildDiscount: Cents; instructorDiscount: Cents; pvaDue: Cents; cccaDue: Cents }`
  - `interface PriorFee { staffDiscount: boolean; instructorDiscount: boolean }`
  - `interface StudentFeeInput { isPreK: boolean; hasElective: boolean; bookCharge: Cents; isParentAndStudentClass: boolean; familyHasStaff: boolean; familyHasInstructor: boolean; prior: readonly PriorFee[] }`
  - `interface StudentFee { registrationFee: Cents; tuition: Cents; bookCharge: Cents; electiveClassFee: Cents; total: Cents; flags: { earlyRegistration: boolean; preKDiscount: boolean; multipleChildDiscount: boolean; prorate75: boolean; staffDiscount: boolean; instructorDiscount: boolean } }`
  - `calculateStudentFee(year: FeeYear, input: StudentFeeInput, today: PacificDate): StudentFee`
  - `calculateDues(year: FeeYear, f: { completedRegistrationCount: number; payerFamilyIsCccaLifetime: boolean }): { pva: Cents; ccca: Cents }`
  - `calculateGrandTotal(dues: { pva: Cents; ccca: Cents }, fees: readonly StudentFee[]): Cents`

- [ ] **Step 1: Write the failing spec** reading `fee-golden.json` (each case: `year`, `today`, `input`, `expected`) plus targeted tests. Use year `{registrationFee 2000, tuition 38000, earlyTuition 36000, earlyEnd 2027-04-01, late75Date 2027-07-01, electiveClassFee 5000, parentStudentFee 3000, earlyParentStudentFee 2800, preKDiscount 4000, threeChildDiscount 3800, instructorDiscount 10000, pvaDue 1500, cccaDue 2000}`, bookCharge 2000, prior `[]` unless stated. Golden cases (tuition → total; all hand-calculated, mark the file's top-level `"source": "hand-calculated from REQUIREMENTS BR-FEE; not verified against the legacy system"`):
  1. today 2027-04-01 (boundary, early): tuition 36000, flag earlyRegistration → total 40000.
  2. today 2027-05-01: tuition 38000 → 42000.
  3. today 2027-07-01 (boundary, not late): 38000; today 2027-07-02: 28500, prorate75 → 32500.
  4. Pre-K early: 32000, preKDiscount.
  5. prior length 1 → no multiple-child; prior length 2 regular: 34200, multipleChildDiscount.
  6. Late + instructor (known intentional order, BR-FEE-11 note): 38000 → 28500 → 18500, instructorDiscount → total 22500.
  7. Staff, prior without staff discount: tuition 0, staffDiscount; staff with `prior` containing a staffDiscount: normal tuition, no flag; staff and instructor family: only staff applies.
  8. Instructor with 2 prior instructorDiscount: no discount; with 1: discount applies.
  9. Negative tuition kept: Pre-K + instructor discount 50000 regular → tuition −16000, total −12000.
  10. Parent-and-student class: early 36000+2800 = 38800; regular 38000+3000 = 41000.
  11. Truncation: tuition 38001 late → 28500; discount-driven tuition −1 late → 0 (toward zero).
  12. `hasElective` adds 5000 elective fee; none adds 0.
  13. Null `earlyEnd` → never early; null `late75Date` → never late (no throw).
  Dues: completed 0 → {1500, 2000}; completed ≥1 → {0, 0}; lifetime → {1500, 0}; grand total = dues + Σ totals (include the negative case).
- [ ] **Step 2: Run** `npx jest -c jest.config.ts src/fees` in `backend/`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the three functions as specified by BR-FEE-01…11 / BR-PAY-01…03 (order: base → parent-and-student → Pre-K → multiple-child → proration → staff/instructor; proration `Math.trunc(t * 3 / 4)`; branch coverage must be 100%: add `fees/**` to the coverage threshold in `jest.config.ts`).
- [ ] **Step 4: Run** the same command with `--coverage`. Expected: PASS, 100% branches for `fee-rules.ts`.
- [ ] **Step 5: Commit** `feat(fees): fee and dues rules with hand-calculated golden cases`.

### Task 3: Fee context loader

**Files:**
- Create: `backend/src/fees/fee-context.service.ts`, `backend/src/fees/fees.module.ts`
- Modify: `backend/src/app.module.ts`
- Test: `backend/test/fee-context.int-spec.ts`

**Interfaces:**
- Consumes: Task 2 types; `Clock`, `PrismaService`.
- Produces: `FeeContextService.loadYear(schoolYearId: number): Promise<FeeYear>` (maps `SchoolYear` row; 404 `SCHOOL_YEAR_NOT_FOUND`); `FeeContextService.loadFamily(payerPersonId: number, schoolYearId: number, excludePaymentId?: number): Promise<{ studentIds: number[]; registeredStudentIds: number[]; priorFees: PriorFee[]; completedRegistrationCount: number; payerFamilyIsCccaLifetime: boolean }>`; `FeeContextService.studentFlags(studentId: number, schoolYearId: number, today: PacificDate): Promise<{ familyHasStaff: boolean; familyHasInstructor: boolean }>`; `FeeContextService.bookCharge(schoolYearId: number, gradeId: number): Promise<Cents>` (0 when no row).
- Rules: "payer's students" = children of every family where the payer is parent one or two. Registered = `student_status_flags.registered` for the year. `priorFees` per decision P1. `completedRegistrationCount` = registered students of those families. Staff/instructor = a `staff_assignments` / `instructor_assignments` row of the year for a parent or child of any family of the student, with `startDate <= today <= endDate` when those dates are set; instructor role must be an instructor role (read legacy `instructor_assignment.rb#role_is_an_instructor?`).

- [ ] **Step 1: Failing int-spec** (pattern: `test/book-charges.int-spec.ts`): seed a family with 3 children; assert `loadFamily` returns the right registered ids, `completedRegistrationCount`, `priorFees` from paid rows, and that an unpaid in-person-requested payment's rows are included while an unpaid online payment's rows are not and `excludePaymentId` removes that payment's rows; assert `studentFlags` is true only inside the assignment date window; `bookCharge` returns 0 for a missing row.
- [ ] **Step 2: Run** `npm run test:int -- fee-context`. Expected: FAIL.
- [ ] **Step 3: Implement** the service and module (`exports: [FeeContextService]`), register in `AppModule`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(fees): fee context loader`.

## Slice 2 — Parent registration and online payment

### Task 4: Registration options

**Files:**
- Create: `backend/src/payments/registration-options.service.ts`, `backend/src/payments/registration.controller.ts`, `backend/src/payments/payments.module.ts`, `backend/src/payments/dto/views.ts`
- Modify: `backend/src/app.module.ts`
- Test: `backend/test/registration-options.int-spec.ts`

**Interfaces:**
- Consumes: `FeeContextService`, `FamilyAccessPolicy`-style ownership (user's `personId` from `req.user`), `school-year.lookup` helpers.
- Produces: `GET /registration/options?schoolYearId=` (permission `registration.self.checkout`) → `{ schoolYear: { id, name, registrationOpen: boolean }, registered: StudentRef[], students: Array<{ studentId, name, suggestedGradeId: number | null, previousGradeId: number | null, classTypes: string[], electiveClasses: Array<{ id, name }> }> }`. Suggested grade = previous year's assignment grade → `nextGrade`, snapped down to the first grade with an active class that year (legacy `snap_down_to_first_active_grade`); with no previous assignment, age-based (`schoolAge = startYear − birthYear`, minus 1 when `ageCutoffMonth <= birthMonth`; grade = Pre-K + (age − 4); age < 4 or no grade → student omitted). Class types per legacy `find_available_school_class_types` (EC listed last, added when any active EC class exists). Not enforced: age against class `minAge/maxAge`.
- A year not open (`registrationStart/earlyRegistrationStart` ≤ today ≤ `registrationEnd`, BR-MISC-01) → 422 `REGISTRATION_CLOSED` on this and on Task 5's create.

- [ ] **Step 1: Failing int-spec:** parent sees only own family's students; registered students are listed separately; previous-grade promotion and snap-down; age-based fallback with the cutoff month (child born 2020-08 vs 2020-10 with cutoff 9 differ by one grade); too-young child omitted; closed window → 422; another user's `schoolYearId` irrelevant but a user without `registration.self.checkout` → 403; unauthenticated → 401.
- [ ] **Step 2: Run** `npm run test:int -- registration-options`. Expected: FAIL.
- [ ] **Step 3: Implement** service, controller (`@Controller('registration')`), module; register `PaymentsModule` in `AppModule`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(payments): registration options`.

### Task 5: Checkout (create, view, remove, in-person request)

**Files:**
- Create: `backend/src/payments/checkout.service.ts`, `backend/src/payments/dto/create-checkout.dto.ts`
- Modify: `backend/src/payments/registration.controller.ts`, `backend/src/payments/dto/views.ts`
- Test: `backend/test/checkout.int-spec.ts`

**Interfaces:**
- Consumes: Tasks 2–4.
- Produces: `PaymentView = { id, schoolYearId, paid: boolean, requestInPerson: boolean, assignmentPending: boolean, pvaDue, cccaDue, grandTotal, students: Array<{ studentId, name, registrationFee, tuition, bookCharge, electiveClassFee, total, flags: StudentFee['flags'] }>, gateway: { approvalStatus, creditCardType, creditCardLastDigits, referenceNumber } | null }` (all amounts integer cents).
- `CheckoutService.create(user, dto: { schoolYearId: number; items: Array<{ studentId: number; gradeId: number; schoolClassType: string; electiveClassId: number | null }> }): Promise<PaymentView>` → `POST /registration/checkouts` (201). In one transaction: validates every student belongs to the payer's families and is not registered (else 404 / 422 `STUDENT_ALREADY_REGISTERED`); upserts `registration_preferences` per student (entered by payer; stores `gradeId`, `schoolClassType`, `electiveClassId`, `previousGradeId`); deletes the payer's earlier unpaid no-gateway-row not-in-person payments for the year (P2); computes fees in item order with `calculateStudentFee` and dues with `calculateDues`; writes `registration_payments` + `student_fee_payments`; audit `payments.checkout_created`.
- `CheckoutService.get(user, id): Promise<PaymentView>` → `GET /registration/payments/:id` (own payments only, else 404). `remove(user, id)` → `DELETE /registration/payments/:id` (204; only unpaid with no gateway rows, else 409 `PAYMENT_PROCESSED`). `requestInPerson(user, id)` → `POST /registration/payments/:id/request-in-person` (200; sets `request_in_person`; unpaid only). `history(user)` → `GET /registration/payments` newest-first paid payments of the payer (FR-STU-08).

- [ ] **Step 1: Failing int-spec:** amounts for a 3-child family match the Task 2 rules (assert the stored rows and `grandTotal`); preferences stored per year and re-posting updates, not duplicates; second `create` by the same payer deletes the first unpaid one; a student of another family → 404; registered student → 422; `GET`/`DELETE`/`request-in-person` on another parent's payment → 404; delete of a payment with a gateway row → 409; history excludes unpaid and other parents' payments, ordered newest first; request body containing `grandTotal` or `tuition` is rejected/dropped (unknown fields).
- [ ] **Step 2: Run** `npm run test:int -- checkout`. Expected: FAIL.
- [ ] **Step 3: Implement** service and controller routes.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(payments): checkout, view, remove, in-person request`.

### Task 6: Idempotency service

**Files:**
- Create: `backend/src/payments/idempotency.service.ts`
- Test: `backend/test/idempotency.int-spec.ts`

**Interfaces:**
- Produces: `IdempotencyService.run<T>(userId: number, key: string, requestHash: string, fn: () => Promise<{ status: number; body: T }>): Promise<{ status: number; body: T; replayed: boolean }>`; `static hash(parts: unknown): string` (sha-256 hex of canonical JSON).
- Semantics: new `(userId, key)` → insert `in_progress`, run `fn`, store `done` + status + body; same key + same hash and `done` → return stored with `replayed: true` without running `fn`; `in_progress` → 409 `IDEMPOTENCY_IN_PROGRESS`; same key different hash → 409 `IDEMPOTENCY_KEY_REUSED`; if `fn` throws, the row is deleted so the client can retry.

- [ ] **Step 1: Failing int-spec:** replay returns identical body and `fn` called once; two concurrent calls (`Promise.all`) → exactly one runs, the other 409 `IDEMPOTENCY_IN_PROGRESS`; reused key with other hash → 409; throwing `fn` frees the key; keys are scoped per user.
- [ ] **Step 2: Run** `npm run test:int -- idempotency`. Expected: FAIL.
- [ ] **Step 3: Implement** with the unique `(user_id, key)` insert as the lock.
- [ ] **Step 4: Run** same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(payments): idempotency service`.

### Task 7: Gateway interface, fake gateway, pay state machine, reconcile

**Files:**
- Create: `backend/src/payments/gateway/payment-gateway.ts`, `backend/src/payments/gateway/fake-gateway.ts`, `backend/src/payments/pay.service.ts`, `backend/src/payments/reconcile.service.ts`, `backend/src/payments/dto/pay.dto.ts`
- Modify: `backend/src/payments/registration.controller.ts`, `backend/src/payments/payments.module.ts`, `backend/src/config/env.ts` (add `PAYMENT_GATEWAY=fake`; any other value fails startup until a real adapter exists)
- Test: `backend/src/payments/gateway/fake-gateway.spec.ts`, `backend/test/pay.int-spec.ts`

**Interfaces:**
- Produces in `payment-gateway.ts`: `type GatewayOutcome = 'APPROVED' | 'DECLINED' | 'ERROR' | 'HELD'`; `interface ChargeResult { outcome: GatewayOutcome; approvalCode: string | null; referenceNumber: string | null; message: string | null; cardType: string | null; lastDigits: string | null; raw: string }`; `abstract class PaymentGateway { abstract charge(req: { token: string; amountInCents: Cents; orderId: number }): Promise<ChargeResult>; abstract lookup(orderId: number): Promise<ChargeResult | null> }` (Nest token = the abstract class).
- `FakeGateway`: tokens `tok_approve` → APPROVED (Visa, 4242), `tok_decline` → DECLINED, `tok_error` → ERROR, `tok_held` → HELD, `tok_throw` → throws, anything else → ERROR; remembers results by `orderId` for `lookup`; a test hook `dropResult(orderId)` makes `lookup` return null.
- `PayService.pay(user, paymentId: number, dto: { token: string }, idempotencyKey: string): Promise<{ status: number; body: PayResultView }>` → `POST /registration/payments/:id/pay` (`registration.self.checkout`). `PayResultView = { result: 'PAID' | 'DECLINED' | 'ERROR' | 'AMOUNT_CHANGED' | 'NO_CHARGE', payment: PaymentView, message: string | null }`.
- Flow (inside `IdempotencyService.run`): (1) load payment, own else 404; already paid → return `PAID` view; any student registered → 422 `STUDENT_ALREADY_REGISTERED`. (2) Recompute fees and dues with the Task 3 context (excluding this payment's own rows); if the recomputed grand total differs from stored → rewrite the stored rows and return status 409 with body `result: 'AMOUNT_CHANGED'` and the new view; no gateway call. (The stored 409 is replayed for the same key, so the client must use a new key to confirm the new amount.) (3) Total 0 → no gateway: mark paid, run post-payment (Task 9) , `result: 'NO_CHARGE'`. Total < 0 → 422 `NEGATIVE_TOTAL` and enqueue the ops alert (Task 10). (4) Insert `gateway_transactions` row (amount, `approval_status` null) and commit; `order_id` = its id. (5) `gateway.charge`. A throw → set `error_message`, leave `approval_status` null, return `ERROR` result. (6) Record the result on the row; `APPROVED` → in one transaction set `paid = true`, run the assignment (Task 9) and enqueue mails; if that transaction throws, run a second transaction that records the result and `paid = true` with `assignment_pending = true` plus audit and ops alert; `DECLINED` → `DECLINED` view; `ERROR`/`HELD` → `ERROR` view and ops alert. Audit `payments.paid` / `payments.declined` / `payments.error` with ids and amount only.
- `ReconcileService.run(): Promise<{ resolved: number }>`: for gateway rows with `approval_status` null older than 5 minutes (injected `Clock`), call `gateway.lookup(orderId)`; APPROVED → same paid transaction as step 6; DECLINED/ERROR → record; `null` result → record `ERROR` with `error_message = 'NO_GATEWAY_RECORD'`.

- [ ] **Step 1: Failing unit spec** `fake-gateway.spec.ts` for the token table and `lookup`.
- [ ] **Step 2: Failing int-spec** `pay.int-spec.ts` (pattern `book-charges.int-spec.ts`, `FakeGateway` overridden as provider): approve → paid, one gateway row with approval code and last four, `order_id` equals row id; decline → unpaid, retry with another token succeeds; `tok_held` → unpaid, `ERROR` row with `HELD_FOR_REVIEW`; same `Idempotency-Key` twice → one gateway row, identical responses; concurrent double submit → one charge, other 409 `IDEMPOTENCY_IN_PROGRESS`; missing header → 422; another parent's payment → 404; fee change between view and pay (advance `FixedClock` across the early deadline) → 409 `AMOUNT_CHANGED`, new amount in body, zero gateway rows; total 0 → `NO_CHARGE`, paid, no gateway row; negative total → 422; crash window: charge with `tok_approve`, simulate a process death by inserting the row and calling `gateway.charge` directly then running `ReconcileService.run()` after advancing the clock 6 minutes → payment paid exactly once; `lookup` null → `ERROR` row; running reconcile twice is a no-op; `pay` on an already-paid payment returns the paid view with no new row; response body and logs contain no token (assert via `redact`).
- [ ] **Step 3: Run** `npx jest -c jest.config.ts src/payments` and `npm run test:int -- pay`. Expected: FAIL.
- [ ] **Step 4: Implement** gateway files, services, controller route (read `Idempotency-Key` via `@Headers`), env validation.
- [ ] **Step 5: Run** the same commands. Expected: PASS (post-payment calls are stubbed behind `PostPaymentService.run(tx, paymentId)` returning void until Tasks 9–10; create that interface file now and give it a no-op implementation that Task 9 replaces).
- [ ] **Step 6: Commit** `feat(payments): gateway interface, fake gateway, pay flow, reconciliation`.

### Task 8: Elective-only payment

**Files:**
- Create: `backend/src/payments/elective-payment.service.ts`, `backend/src/payments/dto/elective-payment.dto.ts`
- Modify: `backend/src/payments/registration.controller.ts`, `backend/src/payments/payments.module.ts`
- Test: `backend/test/elective-payment.int-spec.ts`

**Interfaces:**
- Consumes: `PaymentGateway`, `IdempotencyService`, Task 5 ownership checks.
- Produces: `POST /registration/elective-payments` body `{ schoolYearId, token, items: Array<{ studentId: number; electiveClassId: number }> }` with `Idempotency-Key` → `{ result: 'PAID' | 'DECLINED' | 'ERROR', paid: Array<{ studentId, amount }> }`. Per decision P3: each item must be a registered student of the payer's family with a paid fee payment this year (else 422 `STUDENT_NOT_REGISTERED`); elective class must be an active elective class that year; amount = `electiveClassFee` from the year; gateway row attached to the student's existing registration payment; on APPROVED add the fee to that payment's `elective_class_fee_in_cents` and `grand_total_in_cents`, store `re_register_elective_class_id`, set the preference's and the assignment's elective class (legacy order), enqueue the receipt mail with the elective template flag. A failing item stops the batch and reports which student; earlier approved items stay approved.

- [ ] **Step 1: Failing int-spec:** approved item updates fee row, grand total, preference and assignment; unregistered student → 422; inactive class → 422; replay with same key → one charge; decline leaves everything unchanged; another family's student → 404.
- [ ] **Step 2: Run** `npm run test:int -- elective-payment`. Expected: FAIL.
- [ ] **Step 3: Implement** service and route.
- [ ] **Step 4: Run** same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(payments): elective-only payment`.

## Slice 3 — After payment: assignment and mail

### Task 9: Assignment service and post-payment hook

**Files:**
- Create: `backend/src/enrollment/assignment.service.ts`, `backend/src/enrollment/ec-class.ts`, `backend/src/enrollment/enrollment.module.ts`, `backend/src/enrollment/post-payment.service.ts`
- Modify: `backend/src/payments/payments.module.ts`, `backend/src/payments/pay.service.ts` (swap the no-op `PostPaymentService`), `backend/src/app.module.ts`
- Test: `backend/test/assignment.int-spec.ts`

**Interfaces:**
- Consumes: Task 5 rows, `Prisma.TransactionClient`.
- Produces: `AssignmentService.assignFromPreference(tx, studentId: number, schoolYearId: number, today: PacificDate): Promise<{ schoolClassId: number | null; reason: 'ASSIGNED' | 'FULL' | 'NEEDS_OFFICER' | 'NO_CLASS' }>`; `AssignmentService.retryPending(): Promise<{ fixed: number }>` (payments with `assignment_pending = true`: rerun for every student of the payment, clear the flag on success); `PostPaymentService.run(tx, paymentId: number): Promise<void>` (for each student fee row: `assignFromPreference`, upsert `student_status_flags` registered = true with `lastStatusChangeDate = today`; skip students already registered).
- Rules (legacy `person.rb#create_student_class_assignment_based_on_registration_preference`, `grade.rb#find_next_assignable_school_class`): `assignment` row gets grade, elective class from the preference; type `EC` → P5; else the grade's active classes of the preferred type: none → `NO_CLASS` (unassigned); exactly one → that class; several → only when the year's `autoClassAssignment` is on pick the lowest head count (gender-balanced before school starts, total after, legacy `pick_school_class_with_lowest_head_count_from`), otherwise `NEEDS_OFFICER`; a chosen class with head count ≥ `maxSize` → `FULL` (P4). Unassigned rows keep `schoolClassId = null`. Audit `enrollment.assigned` per student.

- [ ] **Step 1: Failing int-spec:** single active class → assigned; two classes with flag off → unassigned `NEEDS_OFFICER`; flag on → lowest head count wins, tie → first by id; before school start picks by gender count, after start by total; full class → unassigned `FULL` and payment still paid; EC counts 4/2/0 prior EC assignments map to the three EC constants; inactive class ignored; registered flag set with today's date; already-registered student skipped; `retryPending` fixes a payment flagged `assignment_pending`; a thrown error inside the post-payment step makes `pay` end with `paid = true`, `assignmentPending = true` (inject a failing `AssignmentService` in `pay.int-spec`).
- [ ] **Step 2: Run** `npm run test:int -- assignment pay`. Expected: FAIL.
- [ ] **Step 3: Implement** services and wire the hook.
- [ ] **Step 4: Run** same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(enrollment): class assignment after payment`.

### Task 10: Mail outbox, templates, worker

**Files:**
- Create: `backend/src/mail/outbox.service.ts`, `backend/src/mail/outbox.worker.ts`, `backend/src/mail/templates/{payment_confirmation,text_book_notification,registration_staff_notification,card_error_alert}.txt`
- Modify: `backend/src/mail/mail.service.ts` (extend `MailTemplate`, `SUBJECTS`; templates without a `token`), `backend/src/mail/mail.module.ts`, `backend/src/config/env.ts` (`BACKGROUND_JOBS=on|off`, default on; off in the test config), `backend/src/enrollment/post-payment.service.ts`, `backend/src/payments/pay.service.ts`, `backend/src/payments/reconcile.service.ts`
- Test: `backend/src/mail/mail.service.spec.ts` (extend), `backend/test/outbox.int-spec.ts`

**Interfaces:**
- Produces: `OutboxService.enqueue(tx, template: MailTemplate, to: string, vars: Record<string, string>): Promise<void>`; `OutboxService.drain(limit?: number): Promise<{ sent: number; failed: number }>` (selects due unsent rows with `FOR UPDATE SKIP LOCKED`, sends via `MailService.send`, sets `sent_at`; failure → `attempts+1`, `last_error`, `next_attempt_at` backoff `min(2^attempts minutes, 60)`; after 10 attempts stop retrying and audit `mail.outbox_dead`); `OutboxWorker` runs `drain`, `ReconcileService.run` and `AssignmentService.retryPending` every 30 s on application bootstrap when `BACKGROUND_JOBS=on`.
- Mail content (copy field set from legacy views): receipt = student names (Chinese names intact), per-student fee lines, dues, grand total, card type + last four, reference number; textbook and staff notices list students. Enqueue rules (legacy `registration_payment.rb#send_email_notification`): receipt always on success; textbook notice only when `tomorrow >= school start date` and not elective-only; staff notice additionally only when `today > start date`. Ops alert on `ERROR`/`HELD`, negative total, assignment failure. Subjects: `Thousand Oaks Chinese School - Payment Confirmation`, `TOCS - text books for new students`, `TOCS - new students registered`, `Thousand Oaks Chinese School - Credit Card Processing Error`.

- [ ] **Step 1: Failing tests:** mail spec renders each new template with a Chinese name and rejects a missing variable; outbox int-spec: enqueue inside a rolled-back transaction leaves no row; drain sends and marks; a failing transport retries with backoff and the clock-based `next_attempt_at`; 10th failure stops; two concurrent drains never double-send; pay int-spec asserts the exact set of outbox rows for: early-season payment (receipt only), payment 1 day before start (receipt + textbook), payment after start (all three), decline (none), ERROR (ops alert).
- [ ] **Step 2: Run** `npx jest -c jest.config.ts src/mail` and `npm run test:int -- outbox pay`. Expected: FAIL.
- [ ] **Step 3: Implement** outbox, worker, templates, enqueue calls.
- [ ] **Step 4: Run** same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(mail): outbox, payment and ops templates, background worker`.

## Slice 4 — Accounting and registration officer

### Task 11: In-person payments

**Files:**
- Create: `backend/src/payments/accounting.controller.ts`, `backend/src/payments/in-person.service.ts`, `backend/src/payments/dto/record-in-person.dto.ts`
- Modify: `backend/src/payments/payments.module.ts`
- Test: `backend/test/in-person.int-spec.ts`

**Interfaces:**
- Produces: `GET /accounting/in-person-payments` (`payments.in_person.read`) → pending (unpaid, `request_in_person`) payments of the *current* school year, excluding those with any registered student; `POST /accounting/in-person-payments/:id/record` (`payments.in_person.record`) body `{ paymentMethod: 'Check' | 'Cash'; checkNumber?: string; note?: string }` → `PaymentView`: check number required for Check; inserts `in_person_registration_transactions` (recorded by the user's person), sets `paid = true`, runs `PostPaymentService` and enqueues the receipt in one transaction (receipt without gateway fields); already paid → 409 `PAYMENT_ALREADY_PAID`; `DELETE /accounting/in-person-payments/:id` (`payments.in_person.remove`) only unpaid with no gateway rows else 409. Audit `payments.in_person_recorded`.

- [ ] **Step 1: Failing int-spec:** list filtering; record marks paid, assigns classes, enqueues receipt, audit row; Check without number → 422; double record → 409; parent role → 403; remove rules.
- [ ] **Step 2: Run** `npm run test:int -- in-person`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(payments): in-person payment recording`.

### Task 12: Manual transactions and payment reports

**Files:**
- Create: `backend/src/payments/manual-transactions.service.ts`, `backend/src/payments/payment-reports.service.ts`, `backend/src/payments/dto/manual-transaction.dto.ts`
- Modify: `backend/src/payments/accounting.controller.ts`, `backend/src/payments/payments.module.ts`
- Test: `backend/test/manual-transactions.int-spec.ts`, `backend/test/payment-reports.int-spec.ts`

**Interfaces:**
- Produces: `GET /accounting/manual-transactions` (`payments.manual.read`; those updated after the previous year's `earlyRegistrationStartDate`, newest first), `GET /accounting/manual-transactions/:id`, `POST /accounting/manual-transactions` (`payments.manual.create`) body `{ studentId, transactionById?, transactionType: 'Textbook Purchase' | 'Other Payment' | 'Other Refund', transactionDate: PacificDate, paymentMethod: 'Check' | 'Cash', checkNumber?, amountInCents: number >= 0, note? }`; append-only (no update/delete routes); audit `payments.manual_recorded`; `Withdrawal` type is not accepted in this phase.
- `GET /accounting/reports/payments-by-date?date=YYYY-MM-DD` (`reports.payments.view`) → paid payments whose `updated_at` falls in the Pacific day mapped to UTC `[start, next day start)`; `GET /accounting/reports/charges-collected?schoolYearId=` → `{ registrationFee, tuition, electiveClassFee, bookCharge, pvaDue, cccaDue }` sums over paid payments of the year. Manual transactions are not included in either report (they are listed on their own page).

- [ ] **Step 1: Failing int-spec:** create/list/view with validation (negative amount 422, Check without number 422, unknown type 422, unknown student 404); parent → 403; payments-by-date at boundaries: payment at `2027-03-01T07:59:59Z` and `08:00:00Z` land on different Pacific days in winter and the DST-shift dates (`2027-03-14`, `2027-11-07`) still split correctly; charges-collected sums equal stored rows and ignore unpaid.
- [ ] **Step 2: Run** `npm run test:int -- manual-transactions payment-reports`. Expected: FAIL.
- [ ] **Step 3: Implement** (use `pacific-date.ts` helpers for the UTC bounds).
- [ ] **Step 4: Run** same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(payments): manual transactions and payment reports`.

### Task 13: Registration officer — adjust, counts, auto-assign, unassigned queue

**Files:**
- Create: `backend/src/enrollment/officer.controller.ts`, `backend/src/enrollment/officer.service.ts`, `backend/src/enrollment/dto/assignment-input.dto.ts`
- Modify: `backend/src/enrollment/enrollment.module.ts`, `backend/src/enrollment/assignment.service.ts`
- Test: `backend/test/officer-assignment.int-spec.ts`

**Interfaces:**
- Produces (prefix `/registration-office`): `GET /class-counts?schoolYearId=` (`registration.assignments.read`) → counts per grade class / elective class / grade, only students with an assignment that year; `GET /unassigned?schoolYearId=` → registered students with `schoolClassId = null` and the `reason` hint; `PUT /students/:studentId/assignment` (`registration.assignments.edit`) body `{ schoolYearId, gradeId, schoolClassId: number | null, electiveClassId: number | null }` → saved assignment (class must belong to the grade and be active that year; elective must be an elective class; over capacity allowed with `warning: 'OVER_CAPACITY'` in the response since an officer decides); `POST /auto-assign` (`registration.assignments.auto`) body `{ schoolYearId }` → `{ assigned: number, left: number }` runs per grade the legacy `random_assign_grade_class`: siblings (same family, same grade) go to the same class — the first sibling picks by lowest head count, others copy; remaining unassigned students pick by `assign_class_for_single_student`; refuses with 409 `AUTO_ASSIGN_DISABLED` when the year's flag is off. Audit `enrollment.adjusted` / `enrollment.auto_assigned`.

- [ ] **Step 1: Failing int-spec:** counts exclude unassigned and other years; unassigned list contains `FULL` and `NEEDS_OFFICER` students from Task 9; PUT validates grade/class/elective/active rules, writes audit, parent → 403; auto-assign with flag off → 409; with flag on siblings land together and head counts end balanced within one; students without a preferred class type stay unassigned; run twice is idempotent.
- [ ] **Step 2: Run** `npm run test:int -- officer-assignment`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(enrollment): officer assignment tools and auto-assignment`.

## Slice 5 — Front end

Pattern for all pages: follow `frontend/src/pages/parent/*` and `pages/admin/*` (AntD, `useFormSubmit`, `QueryBoundary`, MSW tests via `test/render.tsx` and `test/server.ts`; strings in `i18n/en.ts`; money via `lib/money.ts`). Run `node scripts/gen-api.mjs` after each backend change that alters the OpenAPI document; CI checks it is current.

### Task 14: Parent registration flow

**Files:**
- Create: `frontend/src/pages/parent/RegistrationOptionsPage.tsx`, `ReviewFeesPage.tsx`, `PayPage.tsx`, `ConfirmationPage.tsx`, `HistoryPage.tsx`, `FakeCardForm.tsx`, `registration.ts` (query hooks), `registration.test.tsx`
- Modify: `frontend/src/routes/index.tsx`, `frontend/src/layout/menu.ts`, `frontend/src/pages/home/panels.ts`, `frontend/src/i18n/en.ts`, `frontend/src/api/generated/schema.d.ts` (regenerated)
- Test: `frontend/src/pages/parent/registration.test.tsx`

**Interfaces:**
- Consumes the Task 4–8 endpoints. Produces routes `parent/registration`, `parent/registration/review/:paymentId`, `parent/registration/pay/:paymentId`, `parent/registration/confirmation/:paymentId`, `parent/payments` (history), all guarded by `registration.self.checkout`; the home panel lists the current year's assignments (student, grade class, elective class — add `GET /registration/my-assignments?schoolYearId=` returning that, in Task 5's controller, with its int-spec case).
- Pay page: `FakeCardForm` (a select of the five fake tokens, shown only while `PAYMENT_GATEWAY=fake`, exposed to the front end by `GET /registration/gateway-config` → `{ gateway: 'fake' }`) produces the token; the page generates one `Idempotency-Key` (`crypto.randomUUID()`) per attempt that is kept across retries of the *same* click and renewed after a DECLINED, ERROR or AMOUNT_CHANGED result; renders the four outcomes distinctly (paid → confirmation page; declined → "use a different card"; error → "try again or contact support", safe retry; amount changed → shows the new breakdown and asks to confirm again); a second click while pending is disabled.

- [ ] **Step 1: Failing tests (MSW):** options page lists students with suggested grade preselected and submits to `POST /registration/checkouts`; review page shows each fee line and total from the API, a "pay in person" button posts `request-in-person`, a "remove" button deletes and returns to options; pay page: approve token → confirmation page shows amount, students and reference; decline shows the decline message and allows retry with a new key; 409 `AMOUNT_CHANGED` shows the new total and does not navigate; double click sends one request; history lists newest first; user without the permission sees Forbidden.
- [ ] **Step 2: Run** `npm test -- registration` in `frontend/`. Expected: FAIL.
- [ ] **Step 3: Implement** pages, routes, menu entry (`nav.parent` group), i18n strings; add `my-assignments` and `gateway-config` endpoints and regenerate the API types.
- [ ] **Step 4: Run** `npm test`, `npm run lint`, `npm run build` in `frontend/`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): parent registration and payment flow`.

### Task 15: Accounting and registration-officer pages

**Files:**
- Create: `frontend/src/pages/accounting/InPersonPaymentsPage.tsx`, `ManualTransactionsPage.tsx`, `ManualTransactionFormPage.tsx`, `ManualTransactionPage.tsx`, `PaymentsByDatePage.tsx`, `ChargesCollectedPage.tsx`, `accounting.test.tsx`; `frontend/src/pages/registration/ClassCountsPage.tsx`, `UnassignedPage.tsx`, `AssignmentPage.tsx`, `assignments.test.tsx`
- Modify: `frontend/src/routes/index.tsx` (replace the `accounting/*` placeholder), `frontend/src/layout/menu.ts`, `frontend/src/i18n/en.ts`, `frontend/src/api/generated/schema.d.ts`
- Test: the two test files above

**Interfaces:**
- Consumes Tasks 11–13. Routes: `accounting/in-person`, `accounting/manual-transactions[/new|/:id]`, `accounting/reports/payments-by-date`, `accounting/reports/charges-collected`, `registration/class-counts`, `registration/unassigned`, `registration/students/:studentId/assignment`; each guarded by its own permission code; menu entries appear only with the code.
- Date inputs send `PacificDate` strings; money shown via `formatCents` equivalent from `lib/money.ts`.

- [ ] **Step 1: Failing tests (MSW):** in-person page lists pending payments and recording posts method/check number (Check without number shows the field error from a 422); manual transaction form maps 422 field errors to fields and shows the created record; payments-by-date shows rows for the chosen date; charges-collected shows the six sums; class counts table; unassigned list shows the reason and links to the assignment page; assignment page saves and shows the `OVER_CAPACITY` warning; auto-assign button shows the 409 `AUTO_ASSIGN_DISABLED` message; each page guarded (403 for a user without the code).
- [ ] **Step 2: Run** `npm test -- accounting assignments`. Expected: FAIL.
- [ ] **Step 3: Implement** pages, routes, menu, i18n.
- [ ] **Step 4: Run** `npm test`, `npm run lint`, `npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(frontend): accounting and registration officer pages`.

### Task 16: End-to-end flow, permission matrix, docs

**Files:**
- Create: `backend/test/phase2-flow.int-spec.ts`
- Modify: `backend/test/access.int-spec.ts` or the route-coverage test that exists (`src/access/route-coverage.ts` consumers) so every new route appears in the permission matrix; `README` section for phase 2 demo steps in `docs/demo/` (update the existing demo flow guide and the demo seeder `Fake gateway` card tokens)
- Test: `backend/test/phase2-flow.int-spec.ts`

**Interfaces:**
- Consumes everything above.

- [ ] **Step 1: Failing flow test (HTTP, supertest, fake gateway, frozen clock):** parent with three children and a staff/instructor mix → options → checkout → review → pay (`tok_decline`, then `tok_approve` with a new key) → paid, three assignments created, outbox holds receipt (and textbook/staff per clock), accounting sees report rows for the Pacific date and the charges-collected sums equal the fee rows; second family chooses in-person, accounting records it, classes assigned; officer lists the unassigned queue and fixes one; replaying the first family's `pay` key returns the stored response with no new gateway row.
- [ ] **Step 2: Add the permission-matrix assertions:** each new route × each seeded role returns allow/deny per the grants in Task 1 (generated from the route table, as phase 1 does), and every parent-facing route has an IDOR case (another family's id → 404) already covered by Tasks 4–8, 11; list them in the test name so a missing one is visible.
- [ ] **Step 3: Run** `npm run test:int` (whole suite) and `npm test`, `npm run lint`, `npm run typecheck` in `backend/`; `npm test`, `npm run lint`, `npm run build` in `frontend/`; `node scripts/check-migrations.mjs backend/prisma/migrations`; `node scripts/check-schema-drift.mjs`; `node scripts/gen-api.mjs` and confirm `git diff --exit-code frontend/src/api/generated`. Expected: all PASS.
- [ ] **Step 4: Commit** `test(phase2): end-to-end flow and permission matrix; docs`.

---

## Self-review notes

- **Spec coverage:** §2 goals → FR-STU-02/03/04/05/06/08/09 (Tasks 4, 5, 7, 14), fee engine (2, 3), post-payment (9, 10), FR-REG-02/04/05 (13), FR-ACC-01/02/03 (11, 12), FR-MAIL-02/03/04 (10). §5 and §8 decisions: atomicity and crash recovery (7, 9), idempotency (6, 7), code 4 (7), pending口径 (3, P1), registration window (4), audit (every write), fee snapshot (stored rows used by receipt/history/reports; no recompute outside `pay`), scope audit (1). §9 confirmed items: hand-calculated golden cases (2), full class (9), zero/negative total (7). Spec §5 says "分班失败不回滚已付款": Task 7 step 6 + Task 9 test.
- **Spec correction to carry:** spec §8 says "允许给现有表加可空新列"; the only column added is `assignment_pending` (not null default false, still additive and old-Rails-safe).
- **Open for the executor to ledger:** the hard-coded EC class ids (P5); FR-STU-09 endpoint `my-assignments` and `gateway-config` are added inside Task 14 because only the front end consumes them.
