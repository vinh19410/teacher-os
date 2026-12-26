# Sổ nợ kỹ thuật

Danh sách nợ kỹ thuật đang mở của Cô Mỹ Dạy Tiếng Anh (Teacher OS), kèm bằng chứng trong repo và những thông tin cần chủ dự án quyết định.

**Cập nhật lần cuối:** 2026-11-04, trên `develop` @ `00c1ae64`.

## Tóm tắt

- Việc gấp nhất là đưa bản nâng `better-auth` (1.6.27 lên 1.7.16, xử lý advisory critical về đăng nhập) lên staging rồi production. Code đã nâng trên nhánh `fix/better-auth-1.7-upgrade`, còn chờ kiểm tra thật trên D1 (TD-01).
- Lỗi SePay (#329) chưa gây hại vì tính năng đang tắt, nhưng phải sửa xong trước khi bật ở bất kỳ môi trường nào.
- Phần còn lại chủ yếu là file quá lớn, repo nặng và tài liệu lệch trạng thái. Các mục này không khẩn cấp, chỉ làm việc phát triển chậm dần.
- Kỷ luật code khá tốt: mã nguồn không có TODO/FIXME thật sự, không có `@ts-ignore`, và 62/62 migration đều có snapshot. Tuy vậy, code vẫn mang nhiều nhánh tương thích dữ liệu cũ (TD-19).

## Thông tin cần bạn cung cấp

Bạn điền vào cột "Trả lời" hoặc trả lời trong chat, mình sẽ cập nhật lại sổ. **Đừng dán secret hay token vào file này**, vì nó được commit lên git.

| # | Câu hỏi | Liên quan | Trả lời |
|---|---------|-----------|---------|
| Q1 | Có được nâng `better-auth` lên ≥1.7.7 ngay, trước khi làm #578 không? | TD-01 | Có, nâng ngay (2026-11-04) |
| Q3 | Có cần bật E2E trên CI cho PR vào `develop` hoặc staging không? Hiện `e2e.yml` đã chạy cho PR vào `main` và `deploy.yml` prod, còn PR vào `develop` và staging chưa chạy E2E. | TD-06 | Đã bật smoke E2E gate độc lập (`.github/workflows/e2e-smoke.yml`, 7 specs / 19 tests, 1 runner) cho PR vào `develop` trong Đợt 4 (`STORY-4.3`); giữ `deploy-staging.yml` không chạy E2E để deploy nhanh. |
| Q4 | Mỗi tuần hoặc mỗi đợt release, bạn muốn dành bao nhiêu thời gian trả nợ (ví dụ 20%, hay một đợt riêng)? | TD-07, TD-08 | |
| Q5 | Với repo nặng: chỉ dừng thêm file nặng từ nay, hay chấp nhận viết lại lịch sử git để giảm dung lượng? Viết lại lịch sử sẽ làm đổi hash và ảnh hưởng mọi clone. | TD-12 | |
| Q6 | Có cần giữ ảnh trong `plans/` và `dogfood-output/` trên git không, hay chuyển ra kho ngoài được? | TD-12 | |
| Q7 | Có được xóa 59 nhánh remote đã merge vào `develop` không? | TD-13 | |
| Q8 | Issue release #494 còn hiệu lực không? Lần cập nhật cuối là 2026-10-29, trong khi `main` đã nhận merge mới (#557, 2026-11-03). | TD-14 | |
| Q9 | Có nợ nào chỉ bạn biết mà repo không thể hiện không (sự cố production, thao tác tay lặp lại, chi phí Cloudflare, phản hồi của người dùng, phần code bạn ngại sửa)? | Thêm mục mới | |
| Q10 | Production còn lớp hoặc hoá đơn tạo từ trước khi có lịch dạng JSON không? Nếu đã hết hoặc migrate được thì có thể gỡ nhánh legacy. | TD-19 | |

## Danh sách nợ đang mở

Mức ưu tiên:

- **P0:** xử lý ngay.
- **P1:** xử lý trước mốc liên quan.
- **P2:** nên trả khi đụng tới vùng code đó.
- **P3:** dọn khi rảnh.

| ID | Mức | Hạng mục | Vùng | Trạng thái |
|----|-----|----------|------|------------|
| TD-01 | P0 | `better-auth` nằm trong dải advisory critical | Bảo mật | Đã nâng trên nhánh, chờ staging |
| TD-02 | P1 | `dompurify` có advisory, nâng bản dễ | Bảo mật | Mở |
| TD-03 | P1 | Một số secret không được redact trong cấu hình deploy | Bảo mật | Mở |
| TD-04 | P1 | Lỗi thanh toán SePay phải sửa trước khi bật (#329) | Thanh toán | Còn H6 |
| TD-05 | P2 | Chưa thấy test IDOR cho media bài nộp | Test | Cần xác minh |
| TD-06 | P2 | E2E trên CI chỉ chạy ở PR `main` và deploy prod | Quy trình | Đã xử lý (smoke E2E PR `develop`) |
| TD-07 | P2 | File nguồn quá lớn | Kiến trúc | Chờ Q4 |
| TD-08 | P2 | Lớp map sang "legacy UI shape" ở web | Kiến trúc | Chờ Q4 |
| TD-09 | P2 | Tính ngày kết thúc lớp bỏ qua buổi bù | Nghiệp vụ | Cần xác minh |
| TD-10 | P2 | Không có job đối soát object R2 mồ côi | Vận hành | Mở |
| TD-11 | P3 | CLI `shadcn` nằm trong `dependencies`, làm nhiễu audit | Phụ thuộc | Mở |
| TD-12 | P3 | Repo nặng do media được commit | Repo | Chờ Q5, Q6 |
| TD-13 | P3 | Nhiều nhánh remote đã merge chưa xóa | Repo | Chờ Q7 |
| TD-14 | P3 | Trạng thái plan và issue lệch thực tế | Tài liệu | Chờ Q8 |
| TD-15 | P3 | Dependency tụt major, thiếu `engines` | Phụ thuộc | Mở |
| TD-16 | P3 | Lint hook để mức info, còn comment `eslint-disable` thừa | Chất lượng | Mở |
| TD-17 | P3 | Runbook dài hơn giới hạn tài liệu | Tài liệu | Mở |
| TD-18 | P3 | Vite 8 có thể crash native khi thiếu bộ nhớ | Dev tooling | Đã giảm nhẹ |
| TD-19 | P2 | Nhiều nhánh tương thích dữ liệu legacy | Kiến trúc | Chờ Q10 |
| TD-20 | P3 | Module dùng thật nhưng tên là `mock-data.ts` | Kiến trúc | Mở |
| TD-21 | P1 | Prompt đã materialize không được làm mới khi nội dung `library_exercise` đổi mà giữ ID | Nghiệp vụ | Đã sửa trên develop (chờ audit prod trên main) |
| TD-22 | P2 | Workflow sync audio chạy `yt-dlp` không pin, kế thừa Cloudflare token | Bảo mật | Mở |
| TD-23 | P2 | Job sinh giải thích AI thử lại không giới hạn, không trần token, không cờ tắt riêng | Vận hành | Mở |
| TD-24 | P2 | Khoá cache giải thích dùng chung chưa bao phủ hết đầu vào của bước sinh | Kiến trúc | Mở |
| TD-25 | P3 | Cấp lại Zoom meeting không reset các trường reup recording | Nghiệp vụ | Mở |

## Chi tiết

### TD-01: `better-auth` nằm trong dải advisory critical

- **Bằng chứng:** catalog ghim `better-auth: 1.6.27` (`pnpm-workspace.yaml`). `pnpm audit --prod` báo GHSA-965c-763c-88jm (critical, OAuth state dùng như magic link để đăng nhập thành người khác) và GHSA-r4xp-prcw-77qf (high, OAuth Proxy). Cả hai được vá ở ≥1.7.7.
- **Mức độ thực tế:** chưa xác nhận khai thác được. `packages/auth/src/index.ts` không khai báo `plugins:`, nên có thể chưa bật magic link hay OAuth Proxy, nhưng app có dùng Google OAuth và `getOAuthState`. Cần đọc kỹ advisory để kết luận.
- **Rủi ro tăng thêm:** #578 sẽ thêm đăng nhập bằng link hoặc mã qua email, tức là đi đúng vào vùng của advisory.
- **Đã làm:** nâng catalog lên 1.7.16 trên nhánh `fix/better-auth-1.7-upgrade`. Cấu hình email/password + Google + Drizzle của repo không cần đổi schema, vì cột `account.issuer` của 1.7.0-1.7.2 đã bị bỏ từ 1.7.3. Khóa OAuth state trong bảng `verification` đổi thành `auth-state:<state>`.
- **Trước khi deploy:** kiểm tra `(provider_id, account_id)` trùng trên D1 thật theo hướng dẫn nâng cấp 1.7. Nếu có dòng trùng, better-auth sẽ từ chối lookup tài khoản đó:

```sql
SELECT provider_id, account_id, count(*) FROM account GROUP BY 1, 2 HAVING count(*) > 1;
```

- **Sau khi deploy lên staging:** thử đăng nhập email/password, Google, xác thực email và đặt lại mật khẩu. Test và E2E chạy libsql nên chưa chứng minh được hành vi trên D1; phần này mới chỉ được kiểm tra bằng cách đọc mã adapter.
- **Tác động lúc deploy:** người dùng đang dở luồng Google có thể phải đăng nhập lại, vì state cũ không còn đọc được (state chỉ sống 10 phút).

### TD-02: `dompurify` có advisory

- **Bằng chứng:** đang dùng 3.4.16. Audit báo GHSA-cg2g-xh64-v4q7 (critical) và GHSA-mrv2-3pqr-j5jr (high), vá ở ≥3.4.17.
- **Mức độ thực tế:** repo không dùng `SAFE_FOR_TEMPLATES`, `IN_PLACE` hay `RETURN_DOM`, nên có vẻ không dính trực tiếp. Tuy vậy, `packages/ui/src/lib/rich-text-sanitize.ts` có `addHook` và đây là lớp chống XSS cho rich text.
- **Hướng xử lý:** nâng bản patch, chạy test rich text.

### TD-03: Secret không được redact trong cấu hình deploy

- **Bằng chứng:** `packages/infra/alchemy.run.ts` dùng `Config.String(...).pipe(Config.withDefault(""))` cho `RESEND_API_KEY`, và các secret `SEPAY_WEBHOOK_SECRET`, `SEPAY_API_TOKEN` đi theo cùng pattern, vì `redacted` không kết hợp được với `withDefault`. Nợ này đã được ghi từ release 0.0.7 (`plans/journals/2026-10-01-ship-release-0011-mail-env-deploy-fix.md`).
- **Hướng xử lý:** bỏ `withDefault` với secret, dùng `Config.redacted` kèm `Config.option` hoặc cách tương đương, rồi xử lý giá trị rỗng trong code. Cần kiểm tra phía Cloudflare để biết biến đang là secret hay plain text.

### TD-04: Lỗi thanh toán SePay phải sửa trước khi bật (#329)

- **Trạng thái:** release v0.0.32 bật SePay chuẩn ở production (environment `production` đã có `SEPAY_WEBHOOK_SECRET`). Để rỗng secret thì route trả 503 `SEPAY_DISABLED`. #329 được viết cho SePay Bank Hub; tích hợp đã chuyển sang SePay chuẩn (`my.sepay.vn`).
- **Đã kiểm tra lại trong code hiện tại:**
  - H1, H3, H5: không còn áp dụng. Toàn bộ modal, webhook lifecycle và bước tạo company của Bank Hub đã bị gỡ, và `deploy.yml` / `deploy-staging.yml` đã truyền các biến `SEPAY_*`.
  - H4: không còn áp dụng. `ingest-transaction.ts` không còn gọi API ngoài cho từng giao dịch.
  - H2: đã sửa. Lệnh gán trong `apps/server/src/routes/payment-transactions.ts` chỉ nhận dòng còn `unmatched`, lệnh gán đồng thời thứ hai nhận 404.
- **Còn lại:** H6 cần một giao dịch thật để đối chiếu field giữa webhook và API v2 (chống trùng dựa trên `referenceCode`, số tiền và `transactionDate`). Các mục Medium chưa kiểm tra lại, xem #329 và #1067.

### TD-05: Chưa thấy test IDOR cho media bài nộp

- **Bằng chứng:** journal release 0.0.13 ghi test này là follow-up. Danh sách test trong `apps/server/src/routes/student-quiz-media.test.ts` không có test nào đặt tên cho kịch bản học viên khác truy cập media.
- **Mức độ thực tế:** code có guard `ownedAttempt` (`apps/server/src/routes/student.ts:809`), nên đây là thiếu test bảo vệ, chưa phải lỗ hổng đã xác nhận.
- **Hướng xử lý:** soát toàn bộ test server rồi thêm test GET và DELETE bằng tài khoản học viên khác.

### TD-06: E2E trên CI chỉ chạy ở PR `main` và deploy production

- **Trạng thái:** Đã xử lý phần smoke gate ở Đợt 4 (`STORY-4.3`).
- **Đã triển khai:** Thêm workflow độc lập `.github/workflows/e2e-smoke.yml` kích hoạt duy nhất trên `pull_request` vào `develop` (`paths-ignore: ["plans/**/*.md", "plans/reports/**/*.html"]`, 1 runner `ubuntu-latest`, `timeout-minutes: 12`, `permissions: contents: read`, không dùng secrets, chia sẻ cache `~/.cache/ms-playwright` cùng `e2e.yml`), chạy script single-source `pnpm --filter e2e run e2e:smoke` (7 specs / 19 tests: `login.smoke.spec.ts`, `signup-ui-smoke.spec.ts`, `no-service-worker.spec.ts`, `student-portal-provisioning.spec.ts`, `student-wrong-role-redirect.spec.ts`, `student-auth-resilience.spec.ts`, `vocab-srs.spec.ts`) và được bảo vệ bằng contract test trong `scripts/ci-workflow.test.mjs`.
- **Giữ nguyên ranh giới:** `.github/workflows/e2e.yml` (full 6 shard, `--fully-parallel`) vẫn chỉ chạy ở PR vào `main` và `deploy.yml` prod; `deploy-staging.yml` (push vào `develop`) không chạy E2E để giữ tốc độ deploy staging.

### TD-07: File nguồn quá lớn

| File | Số dòng |
|------|---------|
| `packages/api/src/contracts.ts` | 4559 |
| `apps/server/src/routes/student.ts` | 2203 |
| `apps/server/src/routes/kernel.ts` | 2148 |
| `apps/server/src/routes/grading.ts` | 1431 |
| `apps/server/src/routes/vocab.ts` | 1245 |
| `apps/server/src/routes/admin-library.ts` | 1198 |

- **Hướng xử lý:** tách dần theo domain khi đụng tới, ưu tiên `contracts.ts` vì mọi app đều phụ thuộc vào nó. Không nên làm một PR refactor lớn cùng lúc.

### TD-08: Lớp map sang "legacy UI shape"

- **Bằng chứng:** `docs/system-architecture.md` mô tả `apps/web/src/lib/repos/kernel.ts` (795 dòng) map snapshot của kernel sang "legacy UI shape".
- **Tác động:** mỗi field mới phải đi qua thêm một lớp chuyển đổi. Cần đánh giá thêm chi phí thực tế trước khi quyết định gỡ.

### TD-09: Tính ngày kết thúc lớp bỏ qua buổi bù

- **Bằng chứng:** `apps/web/src/lib/schedule-conflicts.ts:100-104` tính `classEnd` từ lịch và tổng số buổi, không tính buổi bù. Plan TOS-11 ghi đây là nợ (M2) và chuyển sang TOS-14. #447 đã đóng nhưng code này vẫn không xử lý buổi bù.
- **Tác động:** lớp có buổi bù sau ngày kết thúc lý thuyết có thể không bị phát hiện trùng lịch.
- **Cần xác minh:** nợ M3 (`moveDate` chọn được ngày trong kỳ nghỉ). Hiện đã có guard 409 `holiday-locked` cho nhóm có dòng holiday, nhưng chưa rõ guard này có bao phủ hết trường hợp không.

### TD-10: Không có job đối soát object R2 mồ côi

- **Bằng chứng:** `apps/server/src/routes/admin-library.ts:602` ghi object mồ côi "dọn tay" và dòng 819 chấp nhận orphan khi xoá nền lỗi. Journal release 0.0.13 có follow-up về job đối soát, nhưng tìm trong code chưa thấy job nào.
- **Tác động:** chủ yếu là chi phí lưu trữ tăng dần, không ảnh hưởng tính đúng đắn của dữ liệu.

### TD-11: CLI `shadcn` nằm trong `dependencies`

- **Bằng chứng:** `packages/ui/package.json` khai `shadcn` ở `dependencies`. Nhiều advisory mức high trong audit (`fast-uri`, `undici`, `js-yaml`, `body-parser`, `@modelcontextprotocol/sdk`) và critical `proxy-addr` đi qua đường này.
- **Hướng xử lý:** chuyển sang `devDependencies` nếu xác nhận runtime không import, audit `--prod` sẽ bớt nhiễu đáng kể.
- **Số liệu audit sau khi nâng `better-auth` (`pnpm audit --prod`):** 2 critical, 31 high, 50 moderate, 10 low.

### TD-12: Repo nặng do media được commit

- **Bằng chứng:** `.git` nặng 277 MB. `assets/videos` khoảng 140 MB (179 file), ảnh trong `plans/` khoảng 89 MB (709 file), `dogfood-output/` có 83 file được track. File `bgm.flac` (11 MB) có hai bản giống hệt nhau ở `teacher-os-intro` và `teacher-os-intro-9x16`.
- **Tác dụng phụ:** chạy full E2E local làm thay đổi 92 ảnh PNG đang được track trong `plans/`, nên dễ commit nhầm và phải dọn tay sau mỗi lần chạy.
- **Hướng xử lý:** tuỳ Q5 và Q6. Bước an toàn nhất là thêm `.gitignore` và chuyển media mới ra ngoài. Viết lại lịch sử phải có quyết định riêng của bạn.

### TD-13: Nhánh remote đã merge chưa xóa

- **Bằng chứng:** có 121 ref remote, trong đó 59 nhánh đã merge vào `origin/develop`.

### TD-14: Trạng thái plan và issue lệch thực tế

- **Bằng chứng:** 17 `plan.md` còn `pending` hoặc `in-progress`, nhiều plan từ tháng 9 (ví dụ `260918-0700-fix-176-invoice-code-type`) có thể đã xong. Giá trị status cũng chưa thống nhất: `completed`, `done`, `complete`, `released`.
- **Ví dụ issue:** #554 đã merge vào `develop` nhưng còn mở vì chờ lên beta (hợp lý), còn #494 thì cần bạn xác nhận (Q8).

### TD-15: Dependency tụt major, thiếu `engines`

- **Bằng chứng:** `pnpm outdated -r` báo 50 gói cũ, trong đó 6 gói tụt major: `typescript` 6→7, `vitest` 4→5, `jsdom` 26→30, `@types/node` 22→26, `dotenv` 17→18, `unpdf` 1→2.
- **Chi tiết khác:** `@types/node` đang là 22 trong khi CI pin Node 24. `package.json` gốc không có `engines`, nên chạy nhầm Node vẫn không bị cảnh báo.
- **Đã gây lỗi thật:** trên Node 26, 4 test ở `apps/web/src/routes/login-signup-gate.test.tsx` hỏng vì `localStorage` là `undefined`, kể cả trên `develop`; trên Node 24 thì qua hết. Shell trên máy dev có lúc mặc định Node 26, nên dễ gặp lỗi giả kiểu này.

### TD-16: Lint hook để mức info, còn `eslint-disable` thừa

- **Bằng chứng:** `biome.json` đặt `useExhaustiveDependencies` ở mức `info`, nên lỗi dependency của hook không chặn CI. Có 7 `biome-ignore` cho rule này, và 5 comment `eslint-disable` trong 3 file, dù repo không có cấu hình ESLint nên các comment đó không có tác dụng.

### TD-17: Runbook dài hơn giới hạn tài liệu

- **Bằng chứng:** `docs/production-release-runbook.md` dài 962 dòng, vượt giới hạn 800 dòng của `docs.maxLoc`.

### TD-18: Vite 8 có thể crash native khi thiếu bộ nhớ

- **Bằng chứng:** `AGENTS.md` ghi nguyên nhân là native abort trong rolldown-binding. Watchdog (#402) đã giảm tác động lên E2E nhưng chưa xử lý nguyên nhân gốc. Có thể thử lại khi nâng Vite.

### TD-19: Nhiều nhánh tương thích dữ liệu legacy

- **Bằng chứng:** có 194 dòng nhắc `legacy`, `deprecated`, `workaround` hoặc `tạm thời` trong code ngoài test, trong đó 120 dòng ở `apps/web`. Tập trung nhất là `apps/web/src/lib/class-sessions.ts` (18 dòng, có cả đường "legacy walk" được đóng băng làm fallback) và `packages/api/src/contracts.ts` (14 dòng). Ví dụ: lịch lớp vừa nhận JSON `{days,start,end}` vừa nhận free text cũ.
- **Tác động:** logic lịch và học phí phải giữ hai đường xử lý, nên khó sửa và dễ lệch nhau. Một số dòng có thể chỉ là chú thích, nên con số này chỉ phản ánh độ lan rộng.
- **Hướng xử lý:** đếm số row legacy trên production (Q10). Nếu còn ít thì viết migration, sau đó gỡ fallback.

### TD-20: Module dùng thật nhưng tên là `mock-data.ts`

- **Bằng chứng:** `apps/web/src/lib/mock-data.ts` (328 dòng) được 75 file không phải test import, và phần đầu file khai báo type của domain.
- **Tác động:** tên file gây hiểu nhầm là dữ liệu giả. Cần xem còn dữ liệu giả nào trong file không trước khi đổi tên.

### TD-21: Prompt đã materialize không được làm mới khi nội dung `library_exercise` đổi mà giữ ID

- `materializePrompts` (`apps/server/src/lib/study-pack-clone.ts`) chèn `assignment_prompt` bằng `.onConflictDoNothing()`, với unique index `assignment_prompt_org_library_ref_uq` trên `(org_id, library_ref)` (`packages/db/src/schema/assignment-prompt.ts`). Seed và promote (`packages/db/src/seed/study-packs.ts`, `promote-study-packs.ts`) chỉ upsert `library_exercise`, không đụng prompt đã materialize.
- Khi giao lại bộ đề, `apps/server/src/lib/study-pack-assign.ts` lấy `title` từ `library_exercise` mới nhưng `promptId` vẫn trỏ về prompt cũ của tổ chức. Kết quả là tiêu đề mới đi với nội dung cũ.
- Đang bị kích hoạt bởi First Step/GT2: bản 73 bài dùng lại cả 62 ID `sysex-first-step-gt2-*` cũ với nội dung khác (27 bài đổi cả kỹ năng). So `packages/db/seed-data/study-packs/first-step-gt2.json` với bản trước để kiểm.
- Lượt giao và attempt đã có không bị ảnh hưởng vì giữ bản copy prompt và `questionsSnapshot`.
- Bản 73 bài đã được apply lên prod ngày 2026-11-29 (run `46251962133`). Trước lượt đó pack cũ trên prod đã hiện dưới tên `IELTS Bridge` (62 bài, 1 lớp active); repo không ghi lại prompt đã materialize có được trỏ sang ID mới hay chưa.
- Kiểm tra (đọc-only trên D1 prod): `SELECT org_id, COUNT(*) FROM assignment_prompt WHERE library_ref LIKE 'library_exercise:sysex-first-step-gt2-%' GROUP BY org_id;`. Có dòng được tạo trước lượt apply trên thì cần forward-fix trước khi giao lại bộ đề.
- **Đã sửa trên `develop` (#1084):** `materializePrompts` (`apps/server/src/lib/study-pack-clone.ts`) giữ nguyên bất biến INF-03 cho `library_test_part`, đồng thời tự động đồng bộ `library_exercise` bị lệch khi giao lại: prompt chưa bị tham chiếu (`class_assignment`, `assignment_test_part`, `study_pack_item(org_prompt)`) được cập nhật tại chỗ nguyên tử qua `UPDATE ... WHERE NOT EXISTS ... RETURNING id`; prompt đang bị tham chiếu được giữ nguyên nội dung cũ, retire `library_ref` sang `<canonicalRef>@superseded:<promptId>` và chèn bản mới trong cùng `db.batch`. Đã có bộ test unit + tái gán trong `study-pack-clone.test.ts` và `study-pack-assign.test.ts`.
- **Audit read-only D1 (#1084):** bổ sung `packages/db/src/audit/study-pack-materialized-prompts.ts`, CLI `packages/db/scripts/audit-1084-study-pack-prompts.ts`, và workflow `.github/workflows/audit-1084.yml` (`--public-logs` ẩn `org_id`). Cần chạy `audit-1084.yml` với `stage=prod` sau khi promote lên `main` để chốt Done-means #1 của #1084 trước khi chuyển TD-21 xuống "Đã trả".

### TD-22: Workflow sync audio chạy `yt-dlp` không pin, kế thừa Cloudflare token

- `.github/workflows/sync-study-pack-audio-staging.yml` cài `yt-dlp[default]` bằng `pip install --upgrade` không pin phiên bản, và đặt `CLOUDFLARE_ACCOUNT_ID`/`CLOUDFLARE_API_TOKEN` của Environment `staging` cho cùng bước chạy.
- `packages/db/src/seed/r2-audio.ts` gọi `spawnSync` với `--remote-components ejs:github` (tải JS từ GitHub rồi chạy bằng node) và không truyền `env`, nên process con thừa hưởng token.
- Giảm nhẹ hiện có: chỉ chạy bằng `workflow_dispatch`, mặc định dry-run, apply phải gõ `staging`; argv dạng mảng nên không có shell injection.
- Hướng trả: truyền `env` tối thiểu cho `spawnSync`, pin phiên bản `yt-dlp`, giới hạn token staging trong quyền R2 `library-audio`. Phạm vi quyền thật của token staging chưa được xác minh.

### TD-23: Job sinh giải thích AI thử lại không giới hạn, không trần token, không cờ tắt riêng

- Cache `failed` được claim lại mỗi khi có người mở màn xem lại và đã qua `EXPLANATION_FAILED_RETRY_COOLDOWN_MS` (`apps/server/src/lib/quiz-explanation/service.ts`); không có bộ đếm hay trần số lần thử. Một part luôn thất bại sẽ bị gọi lại có trả phí chừng nào còn người xem.
- Request tạo job trong `apps/server/src/lib/quiz-explanation/openai-generator.ts` không đặt `max_output_tokens`.
- Tính năng chỉ phụ thuộc `OPENAI_API_KEY` (`createQuizExplanationGenerator`). Tắt khẩn cấp phải gỡ key đó, kéo theo tắt chấm nháp AI bài test đầu vào. Quy trình vận hành hiện tại: `docs/production-release-runbook.md`, mục "Giải thích AI tự bật trên production".
- Hướng trả: thêm trần số lần thử hoặc backoff luỹ tiến, đặt `max_output_tokens`, và thêm cờ tắt riêng cho giải thích.

### TD-24: Khoá cache giải thích dùng chung chưa bao phủ hết đầu vào của bước sinh

- Cache dùng chung được khoá theo `resolveExplanationScopeKey` và `computePartContentHash` (`apps/server/src/lib/quiz-explanation/service.ts`), nhưng hai khoá này chưa gồm toàn bộ dữ liệu mà generator (`openai-generator.ts`) đưa vào prompt.
- Mức ảnh hưởng có giới hạn: hệ thống đang chạy single-org và HTML giải thích được sanitize khi hiển thị.
- Hướng trả: làm cho khoá cache và đầu vào của bước sinh khớp nhau. Chi tiết trao đổi ngoài repo.

### TD-25: Cấp lại Zoom meeting không reset các trường reup recording

- `saveClaimedMeeting` trong `apps/server/src/lib/zoom/session-zoom-service.ts` reset các trường Trash khi gắn meeting mới, nhưng giữ nguyên `recording_reup_attempts`, `recording_next_retry_at`, `recording_reup_lease_until`, `recording_zoom_meeting_uuid` và `recording_partial` (thêm ở migration `0105`).
- Tác động: một buổi đã dùng hết lượt reup với meeting cũ rồi được gắn meeting mới (ví dụ hủy rồi khôi phục, hoặc dời lịch) sẽ không được reup recording mới lên R2, chỉ còn link Zoom. Trường hợp hiếm.
- Hướng trả: reset các trường trên khi `zoomMeetingId` thay đổi.

## Đã kiểm tra, không xếp vào nợ

- Tìm `TODO`, `FIXME`, `HACK`, `XXX` trong `apps/`, `packages/`, `scripts/` chỉ ra 1 kết quả, là chuỗi mẫu trong `scripts/design-compare/capture.mjs:918`, không phải ghi chú nợ.
- Không có `@ts-ignore`, `@ts-expect-error`. Chỉ có 1 `test.skip`, ở `apps/e2e/specs/profile.spec.ts:143`, có điều kiện vì cần Google OAuth thật.
- Chỉ có 9 chỗ `any` hoặc `as unknown as` ngoài test và file sinh tự động, trong đó 3 chỗ ở `apps/server/src/index.ts` để nối DB.
- 62/62 migration có snapshot, tức là lỗi thiếu snapshot 0060 của #554 đã được xử lý.
- `TEACHER_EMAILS` rỗng bị chặn trên production (`packages/infra/src/topology.ts:168`).

## Chưa rà soát

Sổ này được lập từ phân tích tĩnh repo, issue và journal. Các phần sau chưa được đánh giá: hiệu năng runtime, chi phí Cloudflare, log production, độ phủ test theo số liệu, và chất lượng dữ liệu thật.

## Cách cập nhật sổ này

- Mỗi mục phải có bằng chứng kiểm tra được (`file:dòng`, issue, hoặc lệnh và kết quả).
- ID giữ nguyên, không dùng lại ID cũ. Khi trả xong, chuyển dòng xuống "Đã trả" kèm số PR.
- Các lỗi tính năng thông thường đi theo GitHub Issues. Chỉ ghi vào đây những gì làm chậm hoặc làm rủi ro hơn cho việc phát triển về sau.
- Lệnh tái kiểm tra nhanh:

```bash
pnpm audit --prod
```

```bash
pnpm outdated -r
```

## Đã trả

| ID | Hạng mục | PR | Ngày |
|----|----------|----|------|
| | Chưa có mục nào | | |
