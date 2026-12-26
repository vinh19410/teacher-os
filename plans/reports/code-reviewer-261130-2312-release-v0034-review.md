# Review trước release: develop → main (PR #1085–#1109)

Ngày: 2026-11-30 · Phạm vi: `git diff origin/main...HEAD` (apps/, packages/, scripts/, .github/, docs/; bỏ qua plans/, PNG, snapshot drizzle) · Chỉ đọc, không chạy test/build.

## Kết luận

**APPROVE có điều kiện.** Không có lỗi Critical/High. Cả 5 migration chạy được trên dữ liệu cũ. Rolling deploy giữ tương thích ở tầng DB: mọi cột NOT NULL mới đều có DEFAULT, và `/readyz` đi theo mẫu "tổng số cột khớp chính xác" đã có từ trước. Trước khi merge, operator phải làm các bước ở mục "Việc operator cần làm", nhất là backup D1 vì `0107` xoá dữ liệu và không lùi lại được. Ngoài ra cần chấp nhận rằng tính năng giải thích AI sẽ **tự bật trên production** ngay khi deploy.

## 1. Migrations 0104–0108

| Migration | Hình dạng | Tương thích Worker cũ | Đánh giá |
|---|---|---|---|
| 0104 | Tạo bảng `quiz_explanation_cache` + 2 index | Worker cũ không đọc bảng này | An toàn |
| 0105 | Thêm 5 cột vào `class_session_meeting` (cột NOT NULL có DEFAULT) | INSERT/SELECT của Worker cũ vẫn chạy | An toàn |
| 0106 | Thêm 2 cột + index `class_session_meeting_trash_retry_idx` | Như trên | An toàn |
| 0107 | `UPDATE class/syllabus SET level='' WHERE type='communication' AND level<>''` | Worker cũ có thể ghi lại `level` trong khoảng rolling. Chỉ ảnh hưởng hiển thị, code mới tự chuẩn hoá lại | **Xoá dữ liệu, không lùi được.** Xem M1 |
| 0108 | Thêm `notification_record.resend_epoch` DEFAULT 0 | Worker cũ không tăng epoch. Khoá idempotency ở epoch 0 vẫn là `recordId` như cũ | An toàn |

- `/readyz` (`apps/server/src/routes/readiness.ts:49,104`) so khớp chính xác tổng số cột. Sau khi D1 migrate, Worker cũ trả 503 cho tới khi Worker mới lên. Đây là hành vi đã biết, và `deploy.yml:113-128` chờ tối đa 10 phút. Đây cũng là lý do không rollback riêng Worker được: sau 0105/0106/0108 tổng số cột đã đổi.
- 0107 chỉ đụng bản ghi `type='communication'`, các bản ghi khác giữ nguyên. Test `apps/server/src/communication-class-level-migration.test.ts` có kiểm tra trường hợp chạy lại nhiều lần (idempotent). Các đường ghi `level` của lớp và giáo trình đều đi qua `normalizeClassLevel`: `kernel.ts:2678,3009`, `syllabus.ts:426`, `syllabus-curriculum.ts`. MCP chỉ ghi `level` của prompt, không ghi của lớp.

## Critical
Không có.

## High
Không có.

## Medium

**M1. Runbook thiếu mục cho 0104, 0106 và đặc biệt 0107 (UPDATE xoá dữ liệu)**
- Vị trí: `docs/production-release-runbook.md:1066-1078` chỉ có mục cho 0105 và 0108.
- Tình huống lỗi: 0107 ghi đè `level` thành rỗng cho mọi lớp/giáo trình Giao tiếp. Giá trị cũ là nhãn Band như "Band 6.0", chọn qua UI trước đây. Sau deploy không có đường forward-fix để lấy lại, và không được DROP hay sửa tay `d1_migrations`. Nếu chưa backup D1 thì mất hẳn. 0106 cũng làm đổi `REQUIRED_COLUMN_TOTAL` và `REQUIRED_OBJECTS` (thêm index) nhưng runbook không ghi.
- Khuyến nghị: trước khi merge, đặt bookmark D1 Time Travel hoặc export D1. Nên ghi lại số dòng bị ảnh hưởng bằng một câu SELECT count chỉ đọc. Sau đó bổ sung mục runbook cho 0104, 0106 và 0107, có thể làm forward sau release.

**M2. Giải thích AI tự bật trên production, không có cờ tắt riêng, và thử lại không giới hạn số lần**
- Vị trí:
  - `apps/server/src/index.ts:191-194`: bật khi có `OPENAI_API_KEY`. Secret này đã có sẵn trên prod từ #730 (`deploy.yml:89`).
  - `apps/server/src/lib/quiz-explanation/service.ts:534-539`: job `failed` được claim lại sau mỗi 2 phút, không có trần số lần.
  - `apps/server/src/lib/quiz-explanation/openai-generator.ts:285-300`: không đặt `max_output_tokens`.
- Tình huống lỗi:
  - (a) Sau deploy, mỗi lần học viên mở màn xem lại của **bất kỳ bài tự chấm nào, kể cả bài nộp từ trước**, server sinh giải thích cho từng part chưa có cache. Tức là có một đợt chi phí backfill ban đầu.
  - (b) Một part khiến model luôn trả thiếu index sẽ thất bại mãi theo cách cố định: `normalizeGeneratedExplanations` ném lỗi FAILED, hoặc response `incomplete`. Part đó bị gọi lại có trả phí sau mỗi ≥2 phút, chừng nào còn người xem. Mỗi part tối đa khoảng 30 lần/giờ, và không bao giờ dừng.
  - (c) Khi có sự cố chi phí, cách duy nhất để tắt là gỡ `OPENAI_API_KEY`, nhưng làm vậy cũng tắt luôn chấm nháp AI cho placement.
- Khuyến nghị: đặt trần chi phí ở phía OpenAI trước khi release. Sau release, forward-fix bằng 3 việc: thêm trần số lần thử (ví dụ đếm attempts trong cache, hoặc backoff luỹ tiến), thêm `max_output_tokens`, và thêm biến tắt riêng (ví dụ `OPENAI_EXPLANATION_MODEL=off` hoặc một cờ env).

**M3. Khoá cache giải thích dùng chung chưa bao phủ hết đầu vào của bước sinh**
- Vị trí: `apps/server/src/lib/quiz-explanation/service.ts`, `openai-generator.ts`.
- Vấn đề: nội dung cache dùng chung nên được khoá theo toàn bộ đầu vào của bước sinh. Mức ảnh hưởng có giới hạn: hệ thống hiện chạy single-org và HTML hiển thị được sanitize.
- Khuyến nghị: forward-fix để khoá cache và đầu vào của bước sinh khớp nhau. Chi tiết trao đổi ngoài repo public.

## Low

**L1. Tab trình duyệt mở từ trước deploy bị lỗi parse ở màn xem lại trong lúc đang sinh giải thích**
- Vị trí: `quizAttemptDetailSchema` và `teacherAutoSubmissionSchema` đều `.strict()` (`packages/api/src/contracts.ts:3661-3668`, `3727-3751`). Bundle cũ parse bằng `.parse` (`apps/student/src/lib/repos/quiz.ts:349` trên main).
- Tình huống lỗi: server mới trả thêm `explanationStatus: "generating"` (`student.ts:3801`). Học viên giữ tab cũ, nộp bài, rồi mở màn xem lại thì nhận ZodError khoảng vài chục giây, cho tới khi job xong và field biến mất. Màn chấm của giáo viên trên bundle cũ cũng vậy. Bài shadowing (`translation`, `type`) gặp lỗi tương tự nhưng chỉ khi bundle cũ mở nội dung mới. Lỗi tự hết khi người dùng tải lại trang.

**L2. Cấp lại Zoom meeting không reset các trường của #1016**
- Vị trí: `apps/server/src/lib/zoom/session-zoom-service.ts:817-830`. `saveClaimedMeeting` reset các trường trash của #1004 nhưng giữ nguyên `recording_reup_attempts`, `recording_next_retry_at`, `recording_reup_lease_until`, `recording_zoom_meeting_uuid` và `recording_partial`.
- Tình huống lỗi: một dòng đã hết 3 lần reup với meeting cũ, sau đó được gắn meeting mới cùng ngày (hủy rồi khôi phục buổi, hoặc dời lịch). Cron bỏ qua reup cho meeting mới và chỉ dùng link Zoom. Trường hợp này hiếm. Chỉ cần forward-fix: reset các trường đó khi `zoomMeetingId` thay đổi.

**L3. Shadowing dùng Web Speech API nhưng tài liệu không nói rõ âm thanh đi đâu**
- Vị trí: `packages/ui/src/components/quiz/use-shadowing-speech.ts`.
- Vấn đề: trên Chrome, `SpeechRecognition` gửi âm thanh lên máy chủ nhận dạng của Google. Runbook chỉ ghi "không upload lên R2", dễ khiến người đọc hiểu là âm thanh không rời trình duyệt. Nên bổ sung vào tài liệu và chính sách quyền riêng tư. Việc học viên tự đánh giá "pass" do client quyết định, với bài luyện tập thì chấp nhận được.

**L4. Đọc snapshot lấy kết quả theo vị trí**
- Vị trí: `apps/server/src/routes/snapshot.ts:390` dùng `batchResult[30]`.
- Vấn đề: chỉ số này dễ vỡ khi thêm query mới. Hiện tại đúng: đã đếm 30 phần tử destructure. Phần này đã có test.

## Tương tác giữa các PR (đã kiểm tra)

- **Zoom #1016 + #1004:**
  - Đường trash dùng `recording_zoom_meeting_uuid ?? zoomMeetingId` và CAS theo `recordingStorageKey` + `attempts` (`session-zoom-service.ts:325-460`, `2282-2300`).
  - Commit reup set `uuid`, `attempts=0`, `trash pending` hoặc `none` (khi có nhiều đoạn) trong cùng một UPDATE có CAS theo lease.
  - Các đường hủy buổi/nghỉ lễ/dời lịch đều reset `recording_zoom_trash_next_retry_at`.
  - SQL chọn ứng viên khớp với `isTrashRetryDue`, nên không có head-of-line starvation.
  - Còn lại L2.
- **Resend epoch (#904):** epoch 0 giữ khoá cũ, nên Worker cũ và mới dùng chung khoá idempotency trong lúc rolling. `requeue` tăng epoch nguyên tử và lấy giá trị mới qua `RETURNING`. Bước deliver bỏ qua dòng có epoch không khớp và CAS cả nhánh sent/failed (`kernel.ts:419-447`).
- **Level lớp Giao tiếp (#1102) + sửa lịch trước khai giảng (#1088):** hai PR độc lập. Chỉ còn hai đường ghi `class.level` (tạo và sửa lớp), cả hai đã được chuẩn hoá.
- **#967:** API học viên không còn select `user.email`. Field `email: ""` được giữ lại để tab cũ không lỗi.
- **#1034:** `assumeEmailVerified` truyền xuống `/mcp` vẫn bị chặn ngay lúc build trên prod bởi `resolveAssumeEmailVerified` (`packages/infra/src/topology.ts:184-191`).
- **LMS edge cache:** chỉ cache response 200 của asset có hash, với `notFoundHandling: "none"` (`packages/infra/alchemy.run.ts:371`). Asset thiếu trả 404 nên không bị cache thành HTML.
- **`audit-1084.yml`:** chỉ chạy tay, input là choice, log chỉ có số đếm, `org_id` bị che.

## Việc operator cần làm TRƯỚC khi merge vào `main`

1. **Backup D1 production:** đặt bookmark D1 Time Travel hoặc `wrangler d1 export … --remote`. Bắt buộc vì 0107 xoá dữ liệu không lùi được.
2. Tùy chọn nhưng nên làm: ghi lại số lớp và giáo trình `type='communication'` có `level<>''` bằng truy vấn chỉ đọc, làm bằng chứng phạm vi dữ liệu bị xoá.
3. **Chấp nhận việc bật giải thích AI trên prod:**
   - Xác nhận secret `OPENAI_API_KEY` của environment `production` vẫn hợp lệ và key đó dùng được model `gpt-6-luna`.
   - Đặt trần chi tiêu (budget/usage limit) cho project OpenAI.
   - Nếu muốn dùng model khác thì đặt biến `vars.OPENAI_EXPLANATION_MODEL`. Để trống thì dùng mặc định `gpt-6-luna`.
4. **Zoom:** xác nhận app Server-to-Server OAuth đã có scope `cloud_recording:delete:meeting_recording:admin` (runbook dòng 1069).

## Sau deploy

- `/readyz` phải trả 200 `{"ok":true}`. `deploy.yml` đã tự kiểm tra bước này.
- Chạy workflow `audit-1084.yml` với `stage=prod` để chốt Done-means #1084 (`docs/tech-debt.md:200`).
- Theo dõi log `[quiz-explanation] start failed` / `poll failed` và chi phí OpenAI trong 24 giờ đầu.
- Kiểm tra log cron `*/10` của Worker `server`: trash retry và reup trong giới hạn thời gian của mỗi lượt.

## Đề xuất forward-fix (không chặn release)
1. M2: trần số lần thử, `max_output_tokens`, cờ tắt riêng.
2. M3: làm cho khoá cache khớp với đầu vào của bước sinh.
3. M1: bổ sung mục runbook cho 0104, 0106 và 0107.
4. L2: reset các trường reup khi `zoomMeetingId` đổi.
5. L1: khi thêm field mới vào schema strict của học viên/giáo viên, chỉ gửi field đó khi thật sự cần, như đã làm với `type`.

## Câu hỏi còn mở
- Đội có chủ động muốn sinh giải thích cho cả các bài nộp từ trước release không? Nếu không, cần thêm điều kiện chỉ sinh cho attempt nộp sau mốc deploy.
