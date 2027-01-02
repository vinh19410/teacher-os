# Phase 02: Verification & POT

## Tasks

### Task 2.1 — Real-Chromium measurements & 21 POT screenshots
- **Goal:** Verify single-line amounts (`6.500.000đ`, `14.900.000đ`, `128.450.000đ`), zero horizontal overflow (including payable `PaymentQrPanel` and clicked `"Đã sao chép"` state at `320px`), symmetrical student tiles, `>= 640px` layout parity, keyboard focus rings, and capture 21 POT PNGs.
- **Target files and symbols:** Temporary spec `apps/e2e/specs/_tmp-1451-verify.spec.ts` (deleted immediately after run); outputs `plans/reports/1451-{teacher-invoice,student-tuition,student-invoice}-{1440,768,375}-{light,dark}.png` and `plans/reports/1451-{teacher-invoice,student-tuition,student-invoice}-320-light.png`.
- **Steps:**
  1. Pick 5 free ports outside `8000–8005` and any other worktree's active ports.
  2. Seed teacher bank account, student (onboarding complete), and invoices covering `6.500.000đ`, `14.900.000đ`, `128.450.000đ` (unpaid, partial, settled).
  3. Assert `document.documentElement.scrollWidth <= window.innerWidth`, `Range.getClientRects().length === 1` and `scrollWidth <= clientWidth + 1` on amount elements, equal tile widths, clicked `"Sao chép"` state at `320px`, single-row tiles at `640/768/1440`, and visible focus ring via Tab.
  4. Capture all 21 PNGs, delete `apps/e2e/specs/_tmp-1451-verify.spec.ts`, and inspect key screenshots via `read_file`.
- **Success criteria:** All Chromium assertions pass, 21 non-blank PNGs saved, temp spec deleted.
- **Verify:** Temp spec exits 0, `ls plans/reports/1451-*.png | wc -l` prints `21`, and temp spec file no longer exists.

### Task 2.2 — Run targeted E2E specs
- **Goal:** Confirm zero regressions in invoice detail and student bank transfer flows (never run full E2E).
- **Target files and symbols:** `apps/e2e/specs/invoice-detail.spec.ts`, `apps/e2e/specs/tuition-bank-transfer.spec.ts`.
- **Steps:**
  1. Run both specs with free port overrides (`E2E_API_PORT`, `E2E_WEB_PORT`, `E2E_STUDENT_PORT`, `E2E_ADMIN_PORT`, `E2E_PROFILE_PORT`).
- **Success criteria:** Both E2E spec files pass.
- **Verify:** Command exits 0 and prints `passed`.

### Task 2.3 — Run `pnpm design:compare`
- **Goal:** Satisfy `REVIEW.md` UI gate and inspect `t-invoice`, `t-tuition`, and `pay` for any `>= 640px` or `375px` visual regression.
- **Target files and symbols:** Read-only check; restore unrelated generated diffs under `plans/261020-1446-378-redesign-design-v2/` after run.
- **Steps:**
  1. Run `pnpm design:compare`.
  2. Inspect `git status` and restore unrelated `design-v2` outputs if modified.
  3. Inspect `pay` phone output if touched; if unexpected wrapping occurred at `375px`, evaluate scoping `<dl>` wrap to `max-[360px]:flex-wrap` per `kongming` note.
- **Success criteria:** `pnpm design:compare` exits 0 with zero regressions.
- **Verify:** `pnpm design:compare` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
