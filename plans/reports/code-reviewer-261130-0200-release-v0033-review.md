# Review trước release develop → main (9 squash commit, 59cbdc16..60517e51)

## Phạm vi
- Diff: `git diff origin/main...HEAD` (bỏ `plans/**`, `*.png`, snapshot, `open-design/**`; seed-data chỉ spot check).
- Commit: #1076 (study pack), #1069 (lms wrong-role/alias), #1070, #1068 (web UX + speculative kernel fetch), #1077 (yt-dlp), #1078 (quiz mirror), #1079 (index 0103), #1080 (payments), #1082 (placement panel).
- Gate đã chạy: `biome check` đọc-only trên 9 file trọng điểm (0 lỗi). Không chạy test/build/tsc theo ràng buộc. CI + Deploy Staging của 59cbdc16 xanh (`gh run list`).

## Đánh giá chung
Code an toàn để deploy. Không có lỗi Critical. Có một rủi ro High về **dữ liệu** của #1075: nó không làm hỏng bước deploy, nhưng làm nội dung bộ đề bị lẫn cũ/mới với tổ chức đã từng giao First Step/GT2. Cần kiểm tra thủ công.

## Critical
Không có.

## High

### H1. #1075 thay nội dung tại chỗ nhưng giữ nguyên ID, trong khi prompt đã materialize thì không bao giờ được làm mới. Giao lại bộ đề sẽ ra tiêu đề mới đi với nội dung cũ (lỗi do release này kích hoạt; cơ chế gây lỗi đã có từ trước)
- Kiểm chứng: so `first-step-gt2.json` giữa origin/main và HEAD bằng script. Cả 62 ID exercise/item cũ (`sysex-first-step-gt2-b01..b62`, `syspackitem-…-d01..d62`) được giữ lại và gán nội dung khác hẳn. 27 bài trong số đó đổi cả `skill` (reading ↔ listening). Có thêm 11 ID mới.
- Cơ chế:
  - `apps/server/src/lib/study-pack-clone.ts:687-860` (`materializePrompts`) chèn `assignment_prompt` với `.onConflictDoNothing()`.
  - Unique index nằm trên `(org_id, library_ref)` (`packages/db/src/schema/assignment-prompt.ts:68`).
  - Promote/seed chỉ upsert `library_exercise`. Grep không thấy `library_ref` trong `promote-study-packs.ts` hay `study-packs.ts`.
- Kịch bản lỗi trên production: một tổ chức đã giao First Step/GT2 trước đây (bản 62 bài đã promote 11-27) đã có prompt `library_exercise:sysex-first-step-gt2-bNN` mang nội dung mini-ielts. Sau khi promote dữ liệu mới, giáo viên giao bộ đề cho một lớp mới:
  - `study-pack-assign.ts:396-406` lấy `title: meta.title` từ `library_exercise` mới, nhưng `promptId` trỏ về prompt cũ.
  - Kết quả: 62/73 ngày có tiêu đề mới đi với bài cũ (sai cả kỹ năng ở 27 ngày). Chỉ 11 ngày mới đúng.
- Không mất dữ liệu: lượt giao và attempt hiện có vẫn giữ bản copy prompt cũ cùng `questionsSnapshot`, nên bài học viên đã làm không bị ảnh hưởng.
- Việc deploy Worker không chạm dữ liệu bộ đề (`deploy.yml` không seed). Rủi ro chỉ phát sinh khi chạy `promote-study-packs-prod` ở mode apply. Workflow này đã chạy thành công 4 lần trên `main` ngày 2026-11-29 (10:20–10:23Z). Tôi không đọc được log để biết đó là dry-run hay apply.
- Cách xử lý (chọn một):
  - Chạy query đọc-only trên D1 prod: `SELECT org_id, COUNT(*) FROM assignment_prompt WHERE library_ref LIKE 'library_exercise:sysex-first-step-gt2-%' GROUP BY org_id;`. Nếu ra 0 dòng thì không có vấn đề.
  - Nếu có dòng: forward-fix để `materializePrompts` refresh những prompt có `library_ref` mà chưa có `class_assignment`/attempt nào tham chiếu. Hoặc dùng ID mới cho nội dung mới thay vì dùng lại ID cũ.
  - Staging có cùng rủi ro nếu QA đã giao bộ đề này trước #1076.

## Medium

### M1. Workflow sync audio chạy mã JS tải từ xa trong cùng tiến trình đang giữ Cloudflare token (lỗi do release này)
- Vị trí: `.github/workflows/sync-study-pack-audio-staging.yml:85-106` và `packages/db/src/seed/r2-audio.ts:246-263`.
- `pip install --upgrade "yt-dlp[default]"` không pin phiên bản. `--remote-components ejs:github` tải JS từ GitHub rồi chạy bằng node.
- `spawnSync` không truyền `env`, nên process con thừa hưởng `CLOUDFLARE_API_TOKEN` và `CLOUDFLARE_ACCOUNT_ID` của Environment `staging`. `gh secret list --env staging` xác nhận token riêng của staging. Phạm vi quyền của token thì tôi chưa xác minh được.
- Không có shell injection: dùng argv array, và `youtubeId` được kiểm bằng regex `^[A-Za-z0-9_-]{6,20}$`.
- Đánh giá: chỉ chạy bằng workflow_dispatch, mặc định dry-run, có gate xác nhận. Không chặn release.
- Đề xuất: gọi `spawnSync(..., { env: { PATH, HOME } })`, pin phiên bản yt-dlp, và giới hạn token staging trong quyền R2 `library-audio`.

### M2. Mirror v2 lặng lẽ bỏ bản nháp ngoại tuyến khi server đã đổi từ thiết bị khác (lỗi do release này, là trade-off có chủ đích của #1065)
- Vị trí: `apps/student/src/lib/quiz-attempt-store.ts`, `reconcile`, đoạn kiểm `baseMatches`/`sentMatches`.
- Kịch bản: thiết bị A gõ khi mất mạng (base=S0), thiết bị B lưu S1. Khi A tải lại, mirror bị prune, chữ của A mất vĩnh viễn và không có thông báo nào.
- Cách làm này đúng với mục tiêu "không PATCH đè server". Nên cân nhắc giữ lại một bản copy (key phụ) hoặc hiện toast cho học viên.
- Giai đoạn chuyển tiếp: mirror v1 do bundle cũ ghi chứa toàn bộ answers, và chỉ được lọc theo heuristic "ngắn hơn server". Vì vậy lần resume đầu tiên sau deploy vẫn có thể đè bằng bản v1 cũ nhưng dài hơn. Đây là trường hợp hiếm, chỉ xảy ra một lần.

## Low / Informational
- **Payments, `packages/api/src/lib/vietqr.ts:51`:** lookahead mới bắt buộc phải có ký tự không-chữ-số sau mã.
  - Nội dung dạng `TKPMMYMSMY7K2M9QXAHOCPHI` (dính liền chữ phía sau) trước đây vẫn gán được org và vào hàng đợi `unmatched/no_code`. Nay giao dịch này bị `skipped`, tức là không hiện ở hàng đợi.
  - Trước và sau đều không gạch nợ, chỉ mất khả năng nhìn thấy giao dịch. Nên thêm test.
- **Payments (đã kiểm, không có lỗi):**
  - `payment_code` unique toàn cục (`invoice_payment_code_uq`).
  - Fallback thiếu TKP chỉ trả org sở hữu hóa đơn khi org đó đang link VA trên đúng STK gốc (`ingest-transaction.ts:131-154`).
  - Reconcile ép `orgId: ctx.orgId` và lọc mã thuộc chính org (`bank-link.ts:43-66`, `:494-497`).
  - Idempotency 2 tầng và batch nguyên tử không đổi.
  - `matchStatus` lấy từ `RETURNING` nên hết báo sai `matched` với hóa đơn đã thu đủ.
  - Lọc STK cũ đang bị org khác link (`ingest-transaction.ts:156-171`, `bank-link.ts:399-416`) giúp giảm nguy cơ ghi chéo sổ.
  - Không thấy đường nào dẫn tới ghi có hai lần hay ghi nhầm org.
- **Migrations 0102/0103:** chỉ `CREATE INDEX`, không đụng bảng, cột hay dữ liệu, chạy được trên D1.
  - `/readyz` lấy tên index trực tiếp từ schema (`readiness.ts:29`), nên cả 3 index mới đều bắt buộc. DB chưa migrate sẽ trả 503.
  - Rollback riêng Worker về bản cũ vẫn trả 200 vì bản cũ yêu cầu ít object hơn và số cột không đổi.
  - Không được `DROP INDEX` bằng tay (runbook đã ghi rõ).
- **Deploy skew:** `loadSnapshot` chỉ dời query header sang batch 1 và chạy song song targets với attempts. Shape JSON không đổi, bất biến #208 (header đọc trước target) vẫn giữ, nên tab giáo viên cũ không vỡ.
  - Speculative kernel fetch (`kernel.ts:779-843`, `_auth/route.tsx:28-106`) bị discard ở mọi nhánh thoát sớm (lỗi session, không có session, sai vai trò). Chỉ được handoff sau khi xác nhận đúng vai trò teacher.
- **LMS:** `signupAliasLocation` (`worker.ts:42-52`) dựng URL đích từ chính `url.href`, nên luôn cùng origin, không có open redirect. Query được giữ nguyên, chỉ GET/HEAD, trả 302 kèm `no-store`.
  - Cờ wrong-role chỉ là `sessionStorage` "1" và không ghi khi preload.
  - Phần return-URL lần này chỉ thêm test, không đổi source.
  - `boot-status` dùng inline `style` và được CSP `style-src 'unsafe-inline'` cho phép.
- **Student API:** `Cache-Control: no-store` và `Vary: Cookie, x-student-org-id` trên quiz detail là thay đổi tích cực, giúp tránh cache chéo người dùng.
- **Test gap:** chưa có test cho kịch bản H1 (giao lại pack sau khi đổi nội dung library_exercise) và cho M2 (cảnh báo hoặc giữ bản nháp bị prune).
- **Magic number:** `MAX_UNCONFIRMED_SENT_PER_KEY = 3` và `INVOICE_CODE_QUERY_CHUNK = 50` có tên và hợp lý. `PACKAGE_ENDING_SOON_REMAINING = 4` đã được hằng số hóa.

## Phân loại
- Lỗi do release này: H1 (do đổi dữ liệu kiểu tái dùng ID), M1, M2, vietqr lookahead.
- Có từ trước: materialize không refresh (`onConflictDoNothing`), mirror đa tab, chưa có cảnh báo khi rollback Worker.

## Bước thủ công
- **Trước merge:**
  1. Export D1 hoặc ghi bookmark Time Travel (theo runbook vì có 0102/0103).
  2. Chạy query đọc-only ở H1 trên D1 prod, đồng thời xác nhận các lần chạy `promote-study-packs-prod` ngày 11-29 là dry-run hay apply.
- **Sau deploy:** kiểm `/readyz` = 200 và smoke webhook SePay hoặc nút Đối soát với một giao dịch thiếu TKP.
- **Trước khi promote First Step/GT2 mới lên prod:** nếu query H1 có dòng thì hoãn promote, hoặc forward-fix refresh prompt trước.

## Kết luận
**Approve** cho phần code và deploy Worker. Không có điểm nào chặn release ở tầng code. Điều kiện: không promote, hoặc kiểm chứng lại, dữ liệu First Step/GT2 trên prod cho tới khi xử lý xong H1.

## Câu hỏi chưa giải quyết
- 4 lần chạy `promote-study-packs-prod` ngày 2026-11-29 trên `main` là mode gì? Log không đọc được qua `gh`.
- Token Cloudflare của Environment `staging` có quyền gì: chỉ R2, hay cả Workers/D1 của prod trong cùng account?
