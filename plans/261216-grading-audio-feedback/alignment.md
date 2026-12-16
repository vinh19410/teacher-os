# Alignment Document — Hợp nhất Đặc tả Ghi âm Nhận xét Song song Văn bản khi Chấm bài Speaking & Writing

- **Worktree:** `/data/projects/teacher-os-feat-grading-audio-feedback`
- **Nhánh:** `feat/grading-audio-feedback` (nền `origin/develop` @ `ab1efd30`)
- **Ngày chốt:** 2026-12-16
- **Tài liệu nguồn:**
  - `plans/261216-grading-audio-feedback/po-spec.md` (`AC-01`..`AC-27`, `EC-01`..`EC-20`, `BR-AUDIO-01`)
  - `plans/261216-grading-audio-feedback/ux-spec.md` (4 bề mặt giao diện, 9 trạng thái recorder, 5 trạng thái player, Light/Dark WCAG AA tokens, microcopy tiếng Việt, bảng `data-testid`)
  - `plans/261216-grading-audio-feedback/tech-spec.md` (ADR-001..005, schema + migration `0136`, 7 endpoints, 9 điểm dọn rác R2, kế hoạch kiểm thử)
- **Thứ tự ưu tiên khi triển khai (nếu có điểm khác biệt nhỏ giữa các tài liệu):**
  `alignment.md` > `tech-spec.md` (schema/API/types/error codes) + `ux-spec.md` (bố cục/microcopy/tokens/`data-testid`) + `po-spec.md` (phạm vi/AC/RBAC).

---

## 1. Bốn Quyết định Chốt Thống nhất Giữa Các Spec (R1–R4)

### R1 — Đường dẫn Endpoint Chuẩn hoá
Chốt dùng đường dẫn theo `tech-spec.md`:
- **Cổng giáo viên (`apps/server/src/routes/grading.ts`):**
  - `GET /api/grading/:attemptId/feedback-audio` (`?source=effective|draft|published`)
  - `PUT /api/grading/:attemptId/feedback-audio`
  - `DELETE /api/grading/:attemptId/feedback-audio` (`?scope=effective|draft`)
- **Cổng học viên (`apps/server/src/routes/student.ts`):**
  - `GET /api/student/attempts/:attemptId/feedback-audio` *(thay cho tên minh hoạ `/grade-feedback-audio` từng ghi trong `po-spec.md` AC-25)*.
- **Middleware & CORS (`apps/server/src/app.ts`):**
  - Đăng ký cả `"/api/grading/:attemptId/feedback-audio"` và `"/api/student/attempts/:attemptId/feedback-audio"` vào middleware gắn `Cross-Origin-Resource-Policy: same-site` + `Referrer-Policy: no-referrer` (trước `secureHeaders`).
  - Thêm `"X-Audio-Duration"` vào `corsMiddleware` `allowHeaders`.

### R2 — Kiểu dữ liệu & Tên trường Chuẩn hoá
Chốt dùng tên kiểu và field theo `tech-spec.md`:
- Kiểu chia sẻ tại `packages/api/src/contracts.ts`: **`GradingFeedbackAudio`** với các field `{ type: string, size: number, durationSec: number | null, uploadedAt: string }` *(thay cho tên minh hoạ `QuizAttemptGradeAudio` / `mimeType` / `name?` trong `ux-spec.md`)*.
- **Không** tạo cột `name` thừa trên DB; tên file khi fallback tải về suy diễn thuần từ `audio.type` qua helper `feedbackAudioDownloadFilename(audio.type)` trong `packages/api/src/lib/feedback-audio.ts` (ví dụ `nhan-xet-giao-vien.m4a`).
- Mọi trường mới thêm vào các schema `.strict()` (`QuizAttemptGrade.feedbackAudio`, `TeacherSubmission.feedbackAudioDraft`, `QuizGradeInput.feedbackAudioAction`, `QuizGradeInput.feedbackAudioVersion`) đều phải là `.optional()`, và server **chỉ serialize key** khi thực sự có dữ liệu nhằm bảo đảm 100% tương thích ngược khi rolling deploy.

### R3 — Mã HTTP Status & Error Codes Chuẩn hoá
Chốt theo `tech-spec.md` Mục 3.2 & 4.2:
- `411`: thiếu hoặc sai cú pháp `Content-Length`.
- `400`: `empty audio` (`0` bytes), `AUDIO_TOO_SHORT` (`duration < 1s`), `AUDIO_TOO_LONG` (`duration > 300s`), `INVALID_AUDIO_DURATION`, `SIZE_MISMATCH`, `SKILL_NOT_GRADABLE`.
- `413`: `AUDIO_TOO_LARGE` (`> 15_728_640` bytes).
- `415`: `UNSUPPORTED_AUDIO_TYPE` (từ chối tuyệt đối `video/*`, `text/html`, `image/svg+xml`, `application/octet-stream`, MIME rỗng hoặc magic bytes không khớp `matchesLibraryAudioMagic`).
- `403`: `GRADE_REVIEW_FORBIDDEN`, `GRADE_PUBLISH_FORBIDDEN` (chặn cứng `ta` sửa/xoá audio khi `gradedAt !== null` và chặn `POST /grade`), hoặc `Origin` không hợp lệ.
- `404`: attempt không tồn tại / sai `orgId` / sai `studentId` / chưa công bố ở cổng học viên (`BR-AUDIO-01`) / lớp Giao tiếp chấm legacy IELTS / object R2 không tồn tại.
- `409`: `NOT_SUBMITTED`, `FEEDBACK_AUDIO_CONFLICT`, `FEEDBACK_AUDIO_LOCKED_PUBLISHED` (và giữ nguyên `409 E-selfomy-alignment-011` riêng cho `ai_grading_draft.version`).
- `503`: `MEDIA_STORAGE_UNAVAILABLE`.

### R4 — Vòng đời Pre-Publish vs Post-Publish (ADR-002 + AC-17/18/19)
- **Pre-publish (`isPublished === false`, tức `grade === null`):**
  - Dừng ghi hợp lệ (`>= 1s`, `<= 15 MB`, client chuẩn hoá MIME từ 64 byte đầu qua `resolveFeedbackAudioUploadMeta`) → tự động upload ngay qua `PUT /api/grading/:attemptId/feedback-audio` (`uploading` → `ready` với `syncState = "draft"`).
  - Bền vững qua tải lại trang (`F5`) và chia sẻ giữa nhân sự có quyền `canReviewGrade` (GV & TA), đồng thời cô lập tuyệt đối khỏi cổng học viên (`BR-AUDIO-01`: `student.ts` tuyệt đối không import hay query `grading_feedback_audio_draft`).
  - Khi GV bấm **"Gửi điểm"** (`POST /api/grading/:attemptId/grade`), server promote nguyên tử staging → 5 cột `quiz_attempt.feedback_audio_*` và xoá dòng `grading_feedback_audio_draft` trong 1 `db.batch`.
- **Post-publish (`isPublished === true`, tức `grade !== null`):**
  - Chỉ `canPublishGrade` được thao tác (`ta` bị ẩn nút trên UI & trả `403 GRADE_PUBLISH_FORBIDDEN` trên API).
  - Khi GV ghi `Audio v2` hoặc xác nhận Xoá (`pending_delete`), thay đổi giữ ở **state cục bộ trình duyệt** (`postPublishAudioChange`), preview qua `localUrl`, recorder ở `ready` (`syncState = "staged"`) hoặc `pending_delete` — **chưa gọi `PUT`/`DELETE` lên server** → nếu bấm Huỷ hoặc `F5` rời trang thì **0 rác R2** và reload hiển thị đúng bản `Audio v1` đang công bố với học viên.
  - Chỉ khi GV bấm **"Xác nhận cập nhật"** trong `PublishGradeConfirmModal`:
    - Nhánh thêm mới / thay `Audio v2`: chạy tuần tự **(Bước 1)** `PUT /api/grading/:attemptId/feedback-audio` (lưu `stagedDraft` vào state để retry nếu Bước 2 lỗi mà không cần upload lại) → **(Bước 2)** `POST /api/grading/:attemptId/grade` (`feedbackAudioAction: "commit_draft"`, `feedbackAudioVersion`). Nếu Bước 1 lỗi → modal hiện lỗi và giữ nguyên `Blob` cục bộ để thử lại hoặc huỷ. Nếu Bước 2 lỗi và GV huỷ/hoàn tác sau đó → gọi best-effort `DELETE /api/grading/:attemptId/feedback-audio?scope=draft` (kết hợp lazy sweep `> 24h` ở `GET /api/grading`).
    - Nhánh xoá (`pending_delete`): 1 request `POST /api/grading/:attemptId/grade` (`feedbackAudioAction: "delete"`).
    - Nhánh giữ nguyên: `POST /api/grading/:attemptId/grade` (`feedbackAudioAction: "keep"`).

---

## 2. Ràng buộc Cứng & Bất biến Không Được Phá Vỡ

### 2.1. Phạm vi & Thông số Mặc định
- **Phạm vi v1:** Mọi bài Writing & Speaking đã nộp (`assignment`, `practice`, hybrid Writing; thang `ielts` 0–9 & `communication_100` 0–100) tại `/grading/$attemptId` và đủ **3 bề mặt cổng học viên** (`AttemptGradeCard` bản thường & `scrollable` trên `$attemptId.tsx`, `AttemptGradeCard` trên `$attemptId.detail.tsx`, và `WritingReview` trong `/history`). Không gồm Placement Test, bài tự chấm (`kind: "auto"`), hay upload file từ máy.
- **Giới hạn ghi âm:** Thời lượng `1s .. 300s` (nhắc từ `>= 270s` / `04:30`, tự động dừng và **giữ nguyên bản ghi** ở `300s` / `05:00`), dung lượng trần `15 MB` (`15_728_640` bytes), tối đa `1` bản ghi âm nhận xét mỗi attempt.

### 2.2. Ma trận 4 Tổ hợp Hiển thị Bắt buộc (Cả 4 Bề mặt)
Với `hasAudio = có bản ghi âm hiệu lực (không ở pending_delete)` và `hasText = feedback.trim().length > 0`:
1. **(a) Chỉ text:** Giữ nguyên giao diện văn bản hiện hành (không render khối audio, không gắn nhãn thừa).
2. **(b) Chỉ ghi âm:**
   - `PublishGradeConfirmModal`: hiện khối audio + thời lượng (`confirm-publish-audio-feedback`), **tuyệt đối không** hiện `"Chưa có nhận xét tổng cho học viên."`.
   - `AttemptGradeCard` & `WritingReview`: chỉ hiện `FeedbackAudioPlayer`; **tuyệt đối không** hiện `<p>` trống hay dấu ngoặc kép rỗng `“”`.
3. **(c) Cả ghi âm và text (Cốt lõi):**
   - **Bắt buộc hiển thị đồng thời cả 2 rõ ràng, tách bạch** trên cả 4 bề mặt (`GradeForm`, `PublishGradeConfirmModal`, `AttemptGradeCard`, `WritingReview`).
   - Thứ tự chuẩn: **Nhận xét ghi âm (`FeedbackAudioPlayer`) đặt TRÊN** → **Nhận xét văn bản** (kèm nhãn phụ `Nhận xét văn bản` với `data-testid="student-text-feedback-label"` ở cổng học viên) **đặt DƯỚI**.
4. **(d) Không có cả 2:** Giữ nguyên hành vi hiện tại (`"Chưa có nhận xét tổng cho học viên."` trong modal khi không ở case gỡ audio; ẩn heading `"Nhận xét"` trên cổng học viên).

### 2.3. Chín (9) Bất biến Zero-Regression & Pitfalls Tuyệt đối Tránh
1. **Bảo toàn `<Field label="Nhận xét cho học viên">` + `#grade-feedback`:** Giữ nguyên label `"Nhận xét cho học viên"` trong `apps/web/src/components/grading/grade-form.tsx` để không làm gãy `grade-form.test.tsx`.
2. **Bảo toàn chuỗi trống modal tổ hợp `(d)`:** Giữ nguyên `"Chưa có nhận xét tổng cho học viên."` trong `apps/web/src/components/grading/publish-grade-confirm-modal.tsx` để không làm gãy `publish-grade-confirm-modal.test.tsx`.
3. **Bất biến `formKey` & `ai_grading_draft.version`:** Tuyệt đối **không** đưa `feedbackAudioDraft` vào `formKey` ở `apps/web/src/routes/_auth/grading/$attemptId.tsx` (tránh remount làm mất điểm/text đang gõ) và **không** tăng `ai_grading_draft.version` khi upload/xoá audio nháp (tránh `409 E-selfomy-alignment-011` với `useGradingAutoSave`). Không lưu binary audio vào `localStorage`.
4. **Thứ tự `changes()` trong `POST /grade` `db.batch` khi `draft === null`:** Lệnh `DELETE FROM grading_feedback_audio_draft WHERE ... AND (SELECT changes() = 1)` **BẮT BUỘC** đặt ngay **SAU** `UPDATE quiz_attempt` và **TRƯỚC** statement catch-up `UPDATE ai_grading_draft` (vì statement catch-up có thể trả `0` rows affected làm reset `changes()` về `0`).
5. **Cô lập tuyệt đối (`BR-AUDIO-01`):** `apps/server/src/routes/student.ts` **tuyệt đối không** import hay query `grading_feedback_audio_draft`.
6. **Không revoke `localUrl` mượn:** `PublishGradeConfirmModal` **tuyệt đối không** gọi `URL.revokeObjectURL` lên `localUrl` truyền từ `GradeForm`; chỉ revoke URL do chính modal tự fetch qua `onFetchAudioUrl`.
7. **Sinh Migration `0136` bằng Drizzle Kit:** Chạy `pnpm --filter @teacher-os/db db:generate` sau khi cập nhật schema, đối chiếu SQL sinh ra + `meta/_journal.json` + `meta/0136_snapshot.json` khớp với `tech-spec.md` Mục 1.3 và kiểm chứng `/readyz` (`readiness.test.ts` + `grading-feedback-audio-migration.test.ts`).
8. **Đủ 9 điểm dọn rác R2 (Zero-Orphan):** Thực thi đầy đủ 9 điểm trong `tech-spec.md` Mục 2.3 (upload fail/mismatch/CAS lose, ghi đè staging, xoá staging, `POST /grade` commit/delete, `POST`/`DELETE /api/grading/demo-sample`, gỡ enrollment tại `kernel.ts`, thu hồi bài giao tại `class-assignment-service.ts`, và lazy sweep `> 24h` trong `GET /api/grading`).
9. **Đủ 4 điểm gọi `AttemptGradeCard` & chống phát chồng:** Truyền `attemptId` (và `onAudioPlayStart` cho màn Speaking) tại cả 4 vị trí gọi `AttemptGradeCard` (`$attemptId.tsx` × 3 + `$attemptId.detail.tsx` × 1), và gắn `pauseOtherMediaElements` cho `QuizMediaPlayer`, `FeedbackAudioPlayer`, và `FeedbackAudioRecorder`.

---

## 3. Thứ tự Triển khai & Gate Xác minh Bắt buộc

### Thứ tự 6 bước triển khai
1. **DB & Migration `0136`:** `packages/db/src/schema/quiz-attempt.ts`, `grading-feedback-audio-draft.ts`, `schema/index.ts`, sinh migration `0136`, viết `grading-feedback-audio-migration.test.ts` & cập nhật `readiness.test.ts`.
2. **Shared API (`packages/api`):** `src/lib/feedback-audio.ts` + test, `src/contracts.ts` + test.
3. **Server (`apps/server`):** `src/lib/feedback-audio-response.ts` + test, `src/lib/quiz-grade.ts`, `src/app.ts` (CORP + `X-Audio-Duration`), `src/routes/grading.ts`, `src/routes/student.ts`, `src/routes/kernel.ts`, `src/lib/assignments/class-assignment-service.ts`, `src/routes/grading-feedback-audio.test.ts` + cập nhật `media-response.test.ts`, `class-assignment-recall.test.ts`, `enrollment-removal.test.ts`.
4. **Cổng Giáo viên (`apps/web`):** `src/lib/repos/grading.ts`, `src/components/grading/feedback-audio-recorder.tsx` + test, `grade-form.tsx` + test, `publish-grade-confirm-modal.tsx` + test, `src/routes/_auth/grading/$attemptId.tsx`.
5. **Cổng Học viên (`apps/student`):** `src/lib/repos/quiz.ts`, `src/components/quiz/feedback-audio-player.tsx` + test, `src/components/quiz/quiz-media-player.tsx`, `src/components/quiz/attempt-grade-card.tsx` + test, `src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`, `$attemptId.detail.tsx`, `src/components/history/writing-review.tsx` + test.
6. **Focused E2E Spec:** `apps/e2e/specs/grading-audio-feedback.spec.ts` (dùng synthetic `MediaRecorder` tương tự `profile-placement-test.spec.ts`).

### Verification Gates trên VPS (chạy tuần tự, tiết kiệm RAM)
1. `pnpm exec biome check .` → 0 lỗi.
2. `pnpm exec turbo run check-types --concurrency=1` → pass toàn bộ các gói.
3. `pnpm test` (`turbo run test --concurrency=1` + các script test repo) → pass 100%, không skip/nới assertion.
4. Chạy **duy nhất** spec E2E lẻ `apps/e2e/specs/grading-audio-feedback.spec.ts` (không chạy full E2E suite ở local) với bộ cổng riêng (`E2E_API_PORT=8200 E2E_WEB_PORT=8201 E2E_STUDENT_PORT=8203 E2E_ADMIN_PORT=8204 E2E_PROFILE_PORT=8205`) để tránh xung đột với worktree khác.
