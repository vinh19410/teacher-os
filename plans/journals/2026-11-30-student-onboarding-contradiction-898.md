# Journal — Chặn câu trả lời mâu thuẫn trong onboarding học viên (#898)

- **Ngày:** 2026-11-30
- **Issue:** #898 · **Nhánh:** `vinh19410/fix-student-onboarding-ch-p-nh-n-c-u-tr-l-i-m-u` · **Mục tiêu:** `develop` (beta)

## Bối cảnh & Nguyên nhân gốc

Wizard onboarding của cổng học viên (`apps/student`) và endpoint `POST /api/student/onboarding` (`apps/server`) trước đây chỉ kiểm tra tính hợp lệ từng trường đơn lẻ (`targetScore` thuộc tập lựa chọn của `examInterest`). Vì thiếu kiểm tra chéo giữa `currentLevel`, `entryScore` và `targetScore`, tổ hợp mâu thuẫn như chọn `"Mới bắt đầu"`, nhập điểm đầu vào `7`, và chọn mục tiêu `Band 5.0` vẫn được chấp nhận và lưu vào DB.

Ngoài ra, client gửi `entryScore: undefined` khi ô nhập rỗng và server chỉ cập nhật cột `entryScore` khi chuỗi khác rỗng, nên nếu giáo viên đã nhập sẵn `initialEntryScore = "7.0"` mà học viên xóa trắng để chọn trình độ thấp hơn thì giá trị `"7.0"` cũ vẫn còn trong DB.

## Quyết định kỹ thuật

1. **Module thuần dùng chung (`packages/api/src/onboarding-consistency.ts`):** gom toàn bộ logic `parseIeltsBand`, `parseCefrLevel`, `validateOnboardingConsistency` (3 quy tắc `LEVEL_ENTRY_SCORE_MISMATCH`, `TARGET_BELOW_ENTRY_SCORE`, `TARGET_BELOW_CURRENT_LEVEL`) và `getOnboardingTargetConstraint` vào một nguồn sự thật duy nhất cho cả client và server.
2. **Phân biệt CEFR `+` vs `"trở lên"` và fail-open an toàn:** `A2+`/`B2+` có cận trên `min(rank + 1, 6)` để không lọt tổ hợp mâu thuẫn như `A2+` + `C1 trở lên`, trong khi `"B1 trở lên"` mở tới `C2` (`rank = 6`); các chuỗi khác thang đo (`"B2"` trên IELTS, `"800 TOEIC"`) hoặc chuỗi ghép (`"A2+ / B1 thấp"`) fail-open để không chặn nhầm dữ liệu thật từ giáo viên hoặc placement test.
3. **Bảo toàn contract API & dữ liệu cũ:** tách `studentOnboardingStructureSchema` để giữ nguyên phản hồi `400 { error: "invalid body" }` cho lỗi cấu trúc, trả `400 { error, code: "STUDENT_ONBOARDING_CONTRADICTION", issues }` cho lỗi nhất quán trên `effectiveEntryScore`, và cho phép client gửi rõ `entryScore: ""` khi học viên chủ đích xóa `initialEntryScore`.
4. **UX & WCAG AA ở Step 1–2:** Step 1 cảnh báo `role="alert"` kèm gợi ý trình độ khớp; Step 2 khóa nút mục tiêu thấp hơn ngưỡng với `bg-muted text-muted-foreground` (không dùng `opacity-50`, không gắn `aria-pressed="false"` trên nút disabled chưa chọn) và giữ đánh dấu `border-destructive bg-destructive-soft` nếu người dùng quay lại làm mục tiêu cũ thành không hợp lệ.

## Kiểm chứng

- Toàn bộ gates (`biome check .`, `pnpm check-types`, `@teacher-os/api test`, `server/student.test.ts`, `student test`, `pnpm build`) và E2E `student-portal-onboarding.spec.ts` (kèm chụp 8 ảnh POT) đều đạt trước khi gửi PR.
