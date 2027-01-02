# 剩余需求实现:裁定与遗留项

分支 `feat/remaining-features`,2027-01-01。设计与计划见同名 spec / plan。下面是实现中代为做出的决定(原文,含做错的代价)和延后处理的小问题。

- Task 2: Ruling: any pending request blocks a new one for that student (stricter than spec) — keeps one open request per student — cost: parent cancels an elective-only request before a full one
- Task 2: Ruling: membership counts as already refunded for payments created at/before the latest pending/approved request with dues by either parent — no link column — cost: a later dues payment in an edge case not refunded automatically
- Task 2: Ruling: approval judges "school started" for dues as of submission date — amounts fixed at submit — cost: none expected
- Task 3: Ruling: PVA role granted withdrawals.read (legacy grants none but links the page) — cost: PVA can see refund requests
- Task 4: complete (tests: frontend 221/221, withdrawals int 20/20); added GET /withdrawals/requests/years (Ruling: PVA lacks school_years.read — own year list — cost: none)
- Task 5: Ruling: elective payment also takes expectedTotalInCents and is refused after the school year end_date — same M4 rule; no elective for a finished year — cost: none expected
- Task 5: Ruling: added GET /registration/elective-options for the elective-only page (plan named only the page) — cost: none
- Task 7: Ruling: added GET /school-years/names (any signed-in user) for year pickers; daily summary dates rows without paid_at by created_at (legacy), not updated_at which a later elective purchase moves; sibling report groups by family+grade (legacy compared only adjacent rows) — cost: none expected
- Task 9: complete. Ruling: room parents see the roster but not final marks; officers with marks.manage may also change a room parent; final-marks CSV moved to the exports page (task 11)
- Task 10: complete (backend; download page is built with task 11 on one /downloads page - ruling; full int 514/514 before task 10)
- Task 11: complete. Ruling: forms and CSV lists share one /downloads page (replaces the empty Communication menu entry); five exports routes by office, one permission each
- Final review: fresh reviewer (fable) over ff50e45..4944d69 — 0 critical, 1 important, 7 minor. Re-graded by effect: 1-5 fixed (money or wrong records), 6-8 deferred.
- Final: Ruling: spec line 62 (officer declines, parent resubmits) contradicts line 39 (a declined full withdrawal is final) — message now asks the parent to cancel and resubmit — if wrong, one message to change
- Final: Ruling: a request carrying the dues must wait for the sibling requests — no dues can leak — costs the office one extra ordering step
- Final: Ruling: no second elective after an approved elective-only withdrawal — fee refunded once per spec — a family wanting another elective must ask the office
- Final: Ruling: a re-registered student cannot withdraw a second time — legacy rule, spec 3.1 — such a refund is done by manual transaction
- Final: Ruling: a spouse cannot see or cancel the other parent's request — spec says own requests — the other parent must phone the office
- Final: Ruling: class access uses end date only, not start date — spec wording — a teacher assigned ahead sees the class early
- Final: Ruling: read_all roles may read final marks — they are school officers — narrow the permission if not wanted
- Final: Ruling: by-name lists select by class assignment — follows legacy scripts — an unregistered but placed student appears
- Final: Ruling: data-export equivalence spot-checked only — needs comparison with the old output on real data — a column or filter may differ
- Final: Ruling: bundled ArialUnicode font licence accepted per spec — replace the font if the licence forbids server use
- Final: Ruling: phone numbers starting + show a leading apostrophe in CSV — spec asks for escaping — cosmetic
- Final: Ruling: daily role adjustment runs once per process — deployment out of scope — several API instances repeat the same idempotent work
- Final: Ruling: crash after an elective charge and the real gateway are excluded by spec — money stays recorded, ops resolves by hand
- Final: minor (deferred): approved elective-only request shows the classes of a later full withdrawal
- Final: minor (deferred): a download link saves the error body as report.csv on 403/404
- Final: minor (deferred): previous-marks page would fail on a mark row without a student
