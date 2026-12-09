# AGENTS.md — Conventions cho AI collaborator

## Ngôn ngữ giao tiếp

- **Response, summary, completion report, giải thích: TIẾNG VIỆT** (mặc định cho mọi session/agent trong repo này).
- Giữ nguyên tiếng Anh cho: commit message (conventional commits), PR title, code identifier, tên test, thuật ngữ kỹ thuật đã tiếng Anh hoá trong codebase.
- PR body / issue comment / changelog theo precedent tiếng Việt của repo (xem PR #281, #284).

## Lưu ý vận hành

- CI quality (`ci.yml` gọi chung `.github/workflows/quality.yml` chạy các job song song) trigger cho push + PR vào `main` **và `develop`** (từ #409; bỏ qua thay đổi chỉ chạm `plans/**/*.md` hoặc `plans/reports/**/*.html`; PR từ `develop` bỏ qua lượt `pull_request` vì lượt `push` cùng commit đã kiểm tra, trong khi `deploy.yml` và `deploy-staging.yml` luôn chạy đầy đủ uncached quality). E2E chạy trên GitHub Actions qua `.github/workflows/e2e.yml` (6 shard, `--fully-parallel`) khi mở/cập nhật PR vào `main` và được `deploy.yml` gọi lại để gate deploy production (PR vào `develop` và `deploy-staging.yml` không chạy e2e) — E2E còn có thể chạy local theo từng spec khi cần (`pnpm --filter e2e e2e <spec>` với port 8100/8101/8103). Bộ lệnh local (`pnpm check`, `pnpm check-types`, test) **vẫn là gate chính** cho agent — CI develop chỉ là lưới an toàn sau merge, không phải lý do bỏ local gate. Develop CI đỏ vì lint/format → remedy: `pnpm check:fix` rồi commit lại.
- **Không chạy full E2E ở local khi code feature, sửa bug hay chạy `ak-ship`** (cả `official` lẫn `beta`, `ak-vibe`, `ak-atoz`, `--both`): full suite chỉ chạy trên GitHub Actions khi deploy production (`deploy.yml` gọi `e2e.yml`). Ở local, chỉ chạy spec E2E lẻ liên quan (`pnpm --filter e2e e2e <spec>` với port override bên dưới) khi người dùng yêu cầu hoặc khi sửa/viết E2E.
- Artifact report sinh tự động (HTML…) đặt trong `plans/reports/` — glob `plans/reports/**/*.html` bị biome exclude (từ #409), không commit artifact report ở chỗ khác. Caveat: file dưới glob exclude không được lint quét — không dán secret/token/log nhạy cảm vào report.
- Dev stack local chiếm port 8000/8001/8003/8004/8005 (8004 = admin, plan #413 phase 5; 8005 = profile, plan #506 phase 6) — e2e dùng override `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105`.
- Đăng ký tài khoản giáo viên ở `/login` (`apps/web`) bị ẩn bởi cờ build-time `VITE_TEACHER_SIGNUP_ENABLED` (#539, giai đoạn single-org): **mặc định tắt** khi deploy không đặt biến; e2e/verify tự bật (`playwright.config.ts`, `devserver-watchdog.mjs`, `launch.sh`). Bật lại ở môi trường thật: đặt biến `VITE_TEACHER_SIGNUP_ENABLED=true` rồi build lại web. Lớp UI này chỉ là bổ sung — server vẫn chặn theo allowlist `TEACHER_EMAILS` (packages/auth); nếu biến đó rỗng, Google OAuth vẫn tạo được tài khoản.
- Menu "Luyện tập" và "Lịch sử" ở ứng dụng học viên (`apps/student`) bị ẩn bởi cờ build-time `VITE_STUDENT_PRACTICE_ENABLED` (#852, #1054): **mặc định tắt trên PROD** (và bị chặn fail-closed qua `resolveStudentPracticeEnabled` trên `PROD_APP_DOMAIN`) vì nội dung tự luyện Reading/Listening/Writing/Speaking chưa hoàn thiện; **staging (`deploy-staging.yml`) bật sẵn** bằng `STUDENT_PRACTICE_ENABLED="true"` (được `packages/infra/alchemy.run.ts` ánh xạ sang `VITE_STUDENT_PRACTICE_ENABLED` của `lms` Worker, kiểm chứng hậu-build ở `assemble-dist.mjs` và smoke check live trên `/student/`); e2e tự bật (`playwright.config.ts`, `devserver-watchdog.mjs`, `harness-lib.mjs`). Khi cờ tắt trên PROD (#1054): sidebar hiển thị mục cấp 1 **"Từ vựng"** (`/practice/vocabulary`) để mở đầy đủ luồng từ vựng (`/practice/vocabulary/*`, `/vocab*` redirect), `/practice` redirect về `/practice/vocabulary`, còn `/practice/$skill` (reading/listening/writing/speaking), `/history` và `/learn/quizzes/practice/$testId` bị chặn ở `beforeLoad` (ném `notFound()` render `NotFoundPage`). Lưu ý trust boundary: cờ này vẫn là lớp kiểm soát UI/router phía client, không chặn API `/api/student/practice/*` và `/api/student/history/*` hay route xem bài làm `/learn/quizzes/attempt/$attemptId*`. Khi mở đầy đủ trên PROD về sau cần gỡ guard `PROD_APP_DOMAIN` trong `packages/infra/src/topology.ts`, đặt `STUDENT_PRACTICE_ENABLED="true"` khi deploy (hoặc `VITE_STUDENT_PRACTICE_ENABLED=true` khi build trực tiếp `apps/student`), đồng thời chuyển negative smoke check trên `/student/` trong `.github/workflows/deploy.yml` và cập nhật `scripts/topology-drift.test.mjs`.
- E2E có giới hạn fail-fast trong `apps/e2e/playwright.config.ts`: toàn run tối đa 30 phút, dừng sau 10 test fail. Máy chậm hoặc cần xem hết lỗi thì override bằng `--global-timeout=<ms>` / `--max-failures=0`.
- E2E chạy web/student/admin từ bản build bằng `vite preview` (build trước mỗi run, khoảng 20 giây) thay vì vite dev, và đăng ký tài khoản trong spec bằng API (`signUpViaApi` trong `apps/e2e/specs/helpers.ts`); full suite khoảng 21 phút trên máy đang tải. Cần HMR hoặc debug source thì đặt `E2E_VITE_MODE=dev`. Spec nào kiểm tra hành vi của form đăng ký (ví dụ `callbackURL`) phải dùng `signUpViaUi`.
- E2E có watchdog hạ tầng (#402, entry `dev-watchdog`): vite web/student chết giữa run được restart tối đa 1 lần; chết lần 2 hoặc api chết → watchdog dừng run ngay và run FAIL với message `[dev-watchdog] hạ tầng dev server bất ổn…` — đừng nhầm đây là lỗi test; `design:compare` thì hủy run ngay kèm log tail. Root cause death (nếu gặp lại): native abort trong rolldown-binding của vite 8 dưới memory pressure — xem crash report `.ips` trong `~/Library/Logs/DiagnosticReports/`.
- `design:compare` tự chịu máy chia sẻ (#546, #939): giữ chỗ `API_PORT` qua `reserveFreePort`, build tuần tự `lms`/`web`/`student` vào `.state/lms-dist` cô lập (không đụng `apps/*/dist`, tự dọn khi thoát) và chạy 2 cổng `api` + `lms` hợp nhất (`serve-lms.mjs`, bind `127.0.0.1`), design-v2 cấp port sát lúc boot + từ chối listener lạ (exit 3 → tự đổi port), dùng `--force` khi muốn chụp lại raw + ghép đè ảnh compose (không force thì ghép đè khi raw mới hơn ảnh trong git); ảnh trắng/rỗng bị pixel check xoá + fail-loud — gặp `Ảnh chụp trắng/rỗng` thì chạy lại, đừng xoá check. SIGTERM/timeout tự dọn process group, không còn orphan cần kill tay.
- **Thông báo changelog lên Discord sau khi `ak-ship` deploy thành công (#686):** `deploy-staging.yml` (`develop`) và `deploy.yml` (`main`) tự động chạy `node scripts/notify-discord-changelog.mjs --stage <staging|prod>` ở cuối job `deploy` sau khi toàn bộ smoke checks pass để gửi Discord Embed (`Beta Release v<version>-beta.<N>` hoặc `Official Release v<version> (#PR)`; `N` đếm commit first-parent trên `develop` kể từ commit đưa version hiện tại vào `package.json`, nên bump version thì về 1 — cần checkout `fetch-depth: 0`, thiếu lịch sử thì lùi về `GITHUB_RUN_NUMBER`) dùng secret `DISCORD_WEBHOOK_URL` trên GitHub (Repository Secret hoặc per-environment `staging` / `production`). Bước này fail-open (`::notice::` khi thiếu secret, `::warning::` khi Discord lỗi) để không làm đỏ bản deploy đã live; khi chạy `ak-ship` ở local không cần cấu hình secret này.
- **Tạo ảnh minh họa AI cho từ vựng tự tạo (#1171):** Tính năng tạo ảnh trong app (`POST /api/kernel/vocab/words/:wordId/image/generate`) và CLI/workflow backfill dùng **GLM Image API**, bật khi cấu hình secret `GLM_API_KEY` trên GitHub Environments (`staging` / `production`); các biến tuỳ chọn gồm `GLM_IMAGE_API_BASE_URL` (mặc định `https://api.z.ai/api/paas/v4`, đổi sang `https://open.bigmodel.cn/api/paas/v4` nếu dùng BigModel CN), `GLM_IMAGE_MODEL` (`glm-image`), `GLM_IMAGE_SIZE` (`1280x1280`), `GLM_IMAGE_QUALITY` (`hd`) và `GLM_IMAGE_WATERMARK_ENABLED` (chỉ đặt `"false"` nếu tài khoản GLM đã ký miễn trừ watermark). Ảnh sinh ra luôn được tải về ngay (SSRF + magic-byte guard ≤ 5 MB) và lưu vĩnh viễn trên R2 (`vocab-img/{orgId}/{wordId}/{uuid}`); E2E dùng `createFakeVocabImageGenerator` offline trong `apps/e2e/src/boot.ts`. Backfill dữ liệu tự tạo đang có trên Staging/Prod chạy thủ công qua `.github/workflows/backfill-vocab-images.yml` (`audit` → `dry-run` → `apply`, prod bắt buộc `--allow-prod --confirm-prod prod`).
- **Pool nhiều tài khoản Zoom Workspace Pro & tự xoay vòng (#1189):** Quản lý pool tài khoản Server-to-Server OAuth ngay trên `/admin/zoom` (`apps/admin`, lưu bảng `zoom_account` với `client_secret_encrypted` mã hóa AES-256-GCM bằng khóa HKDF-SHA256 từ `ZOOM_CREDENTIALS_ENCRYPTION_KEY` nếu đặt hoặc fallback `BETTER_AUTH_SECRET`). Khi bảng `zoom_account` có ≥ 1 bản ghi, tạo phòng chỉ dùng pool DB (né trùng khung giờ kèm buffer 15 phút → round-robin `lastUsedAt` → tự cooldown + failover khi 429/lỗi auth/5xx; tắt hết sẽ fail-closed `ZOOM_NOT_CONFIGURED`). Khi pool DB rỗng (0 bản ghi) hoặc với buổi học cũ (`zoom_account_id IS NULL`), hệ thống fallback về env `ZOOM_ACCOUNT_ID / ZOOM_CLIENT_ID / ZOOM_CLIENT_SECRET / ZOOM_HOST_USER`; mọi thao tác sửa/xóa lịch, sync recording về R2 và dọn Trash luôn gọi đúng `zoom_account_id` đã ghim (kể cả khi acc đang Tạm tắt). E2E giữ `getZoomClient` fake trong `apps/e2e/src/boot.ts` + mock `zoomFetch` cho nút Kiểm tra kết nối.
- **Quản lý & tạo ảnh minh họa AI cho bài Reading Self Study Plan (#1241):** Trang `/admin/library/packs` (`apps/admin`, kèm 3 route `PATCH`/`PUT`/`POST .../image/generate` tại `/api/admin/library/exercises/:id/image*`) cho phép Admin chỉnh sửa link ảnh, tải ảnh `PNG/JPG/WebP ≤ 5 MB` lên R2 (`LIBRARY_AUDIO` prefix `library-images/spex-<uuid>.<ext>`, phục vụ công khai qua `/public/library-images/:filename`) hoặc tạo/tạo lại ảnh AI 16:9 (`1728x960`) chỉ cho các bài `reading` không phải `diagram`/`pin` (kiểm fail-closed trên raw JSON `questions`). Tính năng AI tái dùng `GLM_API_KEY` (cùng `GLM_IMAGE_API_BASE_URL` / `GLM_IMAGE_MODEL` / `GLM_IMAGE_QUALITY` / `GLM_IMAGE_WATERMARK_ENABLED`) nhưng giữ kích thước cố định `1728x960` độc lập hoàn toàn với `GLM_IMAGE_SIZE` (`1280x1280`) của từ vựng (`GLM_READING_IMAGE_SIZE` hiện chưa bind qua `alchemy.run.ts`); khi Admin nhập gợi ý mô tả tuỳ chọn, fallback safety 1301 bị tắt để trả rõ lỗi `422 EXERCISE_IMAGE_GEN_CONTENT_BLOCKED`; E2E dùng `createFakeReadingIllustrationGenerator` offline trong `apps/e2e/src/boot.ts`. Mọi thay đổi đều đồng bộ nguyên tử trong `db.batch` sang `assignment_prompt` (active lẫn `@superseded:`, giữ nguyên ảnh giáo viên đã tuỳ biến) và tự dọn R2 theo ref-count trên cả 3 bảng chỉ cho `spex-*`. Lưu ý vận hành: `promote-study-packs` / `seed-study-packs` không tự sao chép object `spex-*` trên R2 giữa các môi trường Staging/Prod.

## Quy ước UI

- Đọc `DESIGN.md` trước khi sửa/thêm UI: token màu/type/motion lấy từ
  `packages/ui/src/styles/globals.css` (design v2 — shadcn neutral oklch, light mặc định,
  Be Vietnam Pro + Geist Mono), không hard-code giá trị lệch scale. Component shadcn trong
  `apps/web/src/components/ui/*`; shell dùng chung `sidebar-07`, search ⌘K.
- Trang list có bộ lọc: filter sống trong URL (search param), ô search debounce ~300ms mới đẩy
  lên URL; taxonomy hai cấp nhóm chip theo nhãn; badge đếm `aria-hidden`. Xem
  `apps/web/src/components/ui/chip-filter.tsx` và `/assignments` làm mẫu.
- Verify UI ở 3 viewport (1440×900, 768×1024, 375×812) + keyboard focus theo `REVIEW.md`; PR
  đụng hình ảnh kèm screenshot và chạy `pnpm design:compare`.

## GitHub Issues

- Khi tạo issue, **luôn gắn label `ai-handle`**: `gh issue create --label ai-handle …` (giữ thêm các label khác nếu có).
- Khi issue có phụ thuộc được đề cập (trong yêu cầu của người dùng, plan, hoặc nội dung issue — ví dụ "cần #X xong trước", "chặn #Y"), **luôn gắn quan hệ phụ thuộc tương ứng**: `--blocked-by <số|URL>` cho issue phải xong trước, `--blocking <số|URL>` cho issue đang chờ issue này (nhiều số phân cách bằng dấu phẩy, ví dụ `--blocked-by 200,201`). Issue đã tồn tại thì dùng `gh issue edit <N> --add-blocked-by …` / `--add-blocking …`. Không tự suy đoán phụ thuộc khi không được đề cập.

### POT (Proof of Test) sau `ak-vibe` / `ak-atoz`

- Sau khi `ak-vibe` hoặc `ak-atoz` chạy xong cho một issue, **bắt buộc** đăng một comment lên issue đó chứa POT. Không có POT thì chưa được coi là xong. Comment POT nêu từng acceptance criteria / Done-means và bằng chứng tương ứng.
- POT không bắt buộc là hình ảnh, nhưng phải đủ để người đọc tự tin công việc đúng yêu cầu mà không phải chạy lại. Chọn dạng hợp với loại việc:
  - **Thay đổi UI:** screenshot (3 viewport, light/dark theo `REVIEW.md`) đính kèm dạng ảnh.
  - **Logic/API/data:** tên lệnh + đoạn output kết quả (test pass, `curl` response, query result) trong khối code.
  - **CI/deploy/infra:** link run, SHA, kết quả smoke check.
  - Luôn kèm: PR/commit SHA và các gate đã chạy (`pnpm check`, `pnpm check-types`, test liên quan, spec E2E lẻ nếu có).
- **Không chạy full E2E khi chỉ code feature hoặc sửa bug** (kể cả để lấy bằng chứng cho POT). Full E2E chỉ chạy trên GitHub Actions khi deploy production (`deploy.yml` gọi `e2e.yml`). Cần bằng chứng E2E thì chỉ chạy spec lẻ liên quan (`pnpm --filter e2e e2e <spec>` với port override ở mục vận hành).
- **Đính kèm ảnh bằng `gh`:** `gh` (đang dùng 2.45) không có cờ upload ảnh cho `gh issue comment` (chỉ có `--body`/`--body-file`), và `gh issue comment` không nhận file đính kèm. Quy trình thay thế:
  1. Lưu ảnh vào `plans/reports/` (ví dụ `plans/reports/<issue>-<slug>-<viewport>.png`, theo precedent `542-select-chevron-*.png`), commit + push lên branch.
  2. Nhúng ảnh bằng permalink theo SHA (không dùng tên branch để ảnh không vỡ khi branch bị xoá/squash): `![mô tả](https://github.com/vinh19410/teacher-os/blob/<commit-sha>/plans/reports/<file>.png?raw=true)`. Repo private nên ảnh chỉ hiển thị với người đã đăng nhập có quyền — đủ cho nội bộ.
  3. Đăng comment: `gh issue comment <N> --body-file <file.md>` (dùng `--body-file` để giữ nguyên markdown nhiều dòng).
  4. Mở lại comment (`gh issue view <N> --comments`) kiểm tra link đã đúng SHA và đường dẫn; ảnh phải tồn tại trong commit đó trước khi đăng.
- Không dán secret/token/dữ liệu cá nhân vào ảnh hay log của POT; che hoặc chụp lại bằng dữ liệu seed/e2e.

## **Khi cần hỏi**

Nếu bạn cần hỏi tôi điều gì đó, vui lòng sử dụng công cụ AskUserQuestion cùng với các thông tin thực tế ngắn gọn và sự đánh đổi để hỗ trợ quá trình ra quyết định.

## Luồng ak-plan → ak-git cp

- Khi skill `ak-plan` hoàn tất (plan đã được duyệt/chốt), **luôn gọi tiếp skill `ak-git cp`** để commit và push các file đã tạo ra trong session (plan, journal, các file liên quan).
- Không tự viết lệnh git thủ công thay cho `ak-git cp` trừ khi skill đó lỗi.

## Cursor Cloud specific instructions

- `node -v` phải là **v24** (CI pin Node 24; repo không có `engines`). Binary `/exec-daemon/node` là v22 và đứng trước nvm trên `PATH`. Snapshot này symlink Node 24 + pnpm 10.33.1 vào `/usr/local/cargo/bin` (đứng đầu `PATH`). Nếu `node -v` ra v22, đừng chạy test/dev bằng binary đó.
- `pnpm dev` là `alchemy dev` và **không chạy được** khi thiếu credential Cloudflare. Process non-interactive báo `AuthError: No credentials configured for 'Cloudflare'`. Cần `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` (và `CI=1` để Alchemy đọc env thay vì `alchemy login`), cộng `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`. Không có các biến này trong VM.
- Không có credential Cloudflare thì stack đầy đủ (cùng app Hono + better-auth, libsql thay D1) là boot của e2e — đúng đường CI. Mở app bằng `http://localhost:8001`, không dùng `http://127.0.0.1:8001`: `CORS_ORIGIN` chỉ có `localhost`, sign-up từ `127.0.0.1` fail fetch.

```bash
pnpm --filter e2e run boot:api
VITE_SERVER_URL=http://localhost:8000 pnpm --filter web exec vite --port 8001 --strictPort
VITE_SERVER_URL=http://localhost:8000 pnpm --filter student exec vite --port 8003 --strictPort
pnpm run dev:landing
```

- `boot:api` xóa `apps/e2e/local.db` mỗi lần khởi động. Cổng 8000/8001/8003 phải trống trước `pnpm --filter e2e e2e` (override đã ghi ở mục vận hành). Chromium Playwright nằm trong cache VM; nếu lockfile đổi revision thì chạy lại `pnpm --filter e2e exec playwright install chromium`.
- Gate lint đọc-only là `pnpm exec biome check .`. `pnpm check` là `biome check --write` và sửa file. `pnpm test` và `pnpm check-types` là gate còn lại (xem `README.md` và `package.json`).
