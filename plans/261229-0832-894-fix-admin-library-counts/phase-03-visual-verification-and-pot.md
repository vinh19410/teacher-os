# Phase 3: Visual Verification & POT Evidence

## Goal
Capture real browser screenshots of `/platform/library/tests` at all 3 required viewports (`1440×900`, `768×1024`, `375×812`) in both light and dark themes, verify `320px` horizontal reflow and keyboard focus/Enter on `"Làm mới"`, and visually inspect every generated image before shipping.

## Files to Create or Modify
- `plans/reports/894-admin-library-tests-1440x900-light.png`
- `plans/reports/894-admin-library-tests-1440x900-dark.png`
- `plans/reports/894-admin-library-tests-768x1024-light.png`
- `plans/reports/894-admin-library-tests-768x1024-dark.png`
- `plans/reports/894-admin-library-tests-375x812-light.png`
- `plans/reports/894-admin-library-tests-375x812-dark.png`
- Temporary capture script in artifact `scratch/` directory (not committed to git)

## Tasks & Steps

### Task 3.1 — Capture 6 screenshots and run 320px + keyboard checks
- **Goal:** Run the unified LMS preview + e2e API server on ports `8100`/`8101`, seed realistic Reading/Listening ready & draft tests via real admin APIs, capture 6 screenshots, and assert 320px reflow and keyboard activation of `"Làm mới"`.
- **Target files and symbols:**
  - `/Users/vinhtran/.gemini/antigravity/brain/a851134f-7ef1-466c-aceb-0f20a8dd33a5/scratch/capture-894.mjs`
  - `plans/reports/894-admin-library-tests-*.png`
- **Steps:**
  1. First, explicitly rebuild the LMS composite dist with fresh `/platform/` portal assets pointing at `http://localhost:8100`:
     `VITE_SERVER_URL=http://localhost:8100 LMS_REBUILD_PORTALS=1 pnpm --filter lms run build`
     (Do NOT rely on `buildServices` — it only starts `serve-lms.mjs`, and `assemble-dist.mjs` does not detect `.tsx` edits without `LMS_REBUILD_PORTALS=1`.)
  2. Write `capture-894.mjs` modeled on `apps/e2e/scripts/admin-screenshots.mjs` pointing at the worktree root, with env `E2E_API_PORT=8100 E2E_LMS_PORT=8101 E2E_WEB_PORT=8101` passed to BOTH `boot:api` and `serve-lms.mjs`. Spawn every child with `detached: true` so teardown can kill the full process group (`process.kill(-child.pid, "SIGTERM")` with `SIGKILL` fallback) and always `await browser?.close()` inside `finally`.
  3. Wait for `http://localhost:8100/readyz` and `services.lms.pollUrl`, seed admin via `/__e2e/seed-user`, and sign in through `/login` to `/platform/library/tests`.
  4. Seed via real admin API (sending CSRF headers `{ Origin: "http://localhost:8101", "Content-Type": "application/json" }`): 1 ready Reading test (with 1 valid `p1` part), 1 draft Reading test, 1 draft Listening test so the summary shows `Tìm thấy 3 bộ đề (1 đã xuất bản · 2 nháp).` and chip counts show `Reading 2`, `Listening 1`, `Nháp 2`, `Đã xuất bản 1`.
  5. Assert the live page renders `"Làm mới"`, the new subtitle copy, and `"Tìm thấy 3 bộ đề (1 đã xuất bản · 2 nháp)."` (proves the script is NOT capturing a stale dist bundle and guards against blank frames).
  6. Capture full-page screenshots at `1440×900`, `768×1024`, `375×812` for both light (`localStorage.theme = "light"`) and dark (`localStorage.theme = "dark"`), reloading between theme switches to confirm `/theme-init.js` behavior and checking `document.body.innerText.includes("Thư viện đề")` + PNG size > 20 KB.
  7. At `320×812`, verify `document.documentElement.scrollWidth <= window.innerWidth`.
  8. Verify keyboard focus (`Tab` loop until focused element text includes `"Làm mới"`, press `Enter`, confirm a fresh `GET /api/admin/library/tests?...` response status `200` and confirm `document.activeElement` stays on `"Làm mới"`).
  9. Kill all spawned process groups cleanly in `finally` (verify ports `8100`/`8101` are released).
- **Success criteria:** Script exits 0, all 6 PNG files exist and are non-empty, `320px` has zero horizontal overflow, keyboard `Enter` triggers a fresh API fetch.
- **Verify:** `ls -lh plans/reports/894-admin-library-tests-*.png` shows 6 PNG files (> 20 KB each), and `lsof -i :8100 -i :8101` shows no leftover listeners.

### Task 3.2 — Visually inspect screenshots and re-run Biome check
- **Goal:** Confirm layout, contrast, wrapping, light/dark polarity, and absence of clipping across all 6 images.
- **Target files and symbols:** `plans/reports/894-admin-library-tests-*.png`
- **Steps:**
  1. Inspect all 6 PNGs with `read_file`.
  2. Verify: header wraps cleanly at `375px`, `"Làm mới"` button aligns cleanly next to `Self Study Plan` / `Tạo bộ đề`, subtitle is legible in both themes, status line shows ready/draft breakdown cleanly, no overlapping or truncated controls.
  3. Run `pnpm exec biome check .` to confirm repo lint cleanliness.
- **Success criteria:** All 6 screenshots pass visual review per `DESIGN.md` / `REVIEW.md` and `biome check` exits 0.
- **Verify:** `pnpm exec biome check .` exits 0.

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
