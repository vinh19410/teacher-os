# Journal: Redesign panel chấm bài kiểm tra đầu vào của giáo viên (#1081)

- **Date:** 2026-11-29 16:30 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#1081](https://github.com/vinh19410/teacher-os/issues/1081)
- **Branch:** `vinh19410/ak-vibe-pipeline-run` (tách từ `develop` @ `788e787e`)
- **Plan:** `plans/261129-1448-redesign-placement-grading-panel/plan.md` (4 phase đã đóng)
- **Component:** Leads Placement Panel (`apps/web/src/components/leads/*`, 5 spec E2E + `apps/e2e/specs/helpers.ts`, `DESIGN.md`)
- **Status:** Resolved

## Bối cảnh & Thay đổi đã giao

Redesign `PlacementSubmissionPanel` (nơi giáo viên chấm Writing & Speaking của bài kiểm tra đầu vào; render ở modal `/leads` và thẻ "Bài kiểm tra đầu vào" trên `/students/:id`) theo bản thiết kế `open-design/placement-panel-preview.html` trên hệ thống token design v2, tách panel 1598 dòng thành 3 module mới, giữ nguyên wire contract API/payload `PlacementTeacherGrade`, logic tính điểm, xuất PDF, copy Zalo, mọi `data-testid` và câu chữ đang bị unit test/E2E ghim.

- **Panel & module mới (`placement-submission-panel.tsx`, `placement-overview-section.tsx`, `placement-grading-fields.tsx`, `placement-grading-action-bar.tsx`):** "Tổng quan kết quả" 6 tile có thanh tiến độ + `<details>` đáp án lọc "Chỉ câu sai" (thead sticky, verdict ✓/✗); khối Writing/Speaking lưới 2 cột; "Kết quả & xếp lớp" có hero CEFR; nhận xét từng tiêu chí thu gọn sau "＋ Thêm nhận xét" (`aria-expanded`/`aria-controls`, tự mở khi đã có nhận xét lưu, không tự thu gọn khi giáo viên xóa chữ, đóng hoãn tới khi rỗng-sau-blur VÀ cú click/phím đang chờ kết thúc để không nhảy layout giữa mousedown–mouseup); thanh hành động sticky kèm checklist `Writing n/4 · Speaking n/4 · Khóa học` (`aria-live`); root là `@container` `<section aria-label>` mang `**:scroll-mb-80`; màu cứng `amber-500/*` đổi sang token `--warn`.
- **Test (`placement-submission-panel.test.tsx`, `placement-error-highlighter.test.tsx`, 5 spec E2E, `apps/e2e/specs/helpers.ts`):** thêm case redesign + 2 unit test sau code review (hủy đóng khi focus lại trước `pointerUp`, re-hydrate canonical sau lưu); `placement-ai-grading.spec.ts` và `student-placement-test.spec.ts` bấm toggle "Thêm nhận xét" trước khi điền; nhánh POT `CAPTURE_POT_ISSUE=1081`; assertion sticky/scroll-margin bound hai chiều ±2px chạy ở mọi lượt ở 1440×900, 375×812 và 320×568; `expectNoHorizontalOverflow` (chung trong `helpers.ts`) đo thêm dialog/overlay; helper `captureFullElement`.
- **Kiểm chứng:** `pnpm exec biome check .` exit 0; `pnpm --filter web check-types` exit 0; `pnpm --filter web test` 229 file / 2688 test pass (2686 → 2688 sau khi thêm 2 unit test); 5 spec E2E trên cổng 8100–8105 (`placement-ai-grading`, `student-placement-test`, `course-catalog-placement`, `profile-placement-test`, `placement-lead-org-drift`) pass; `pnpm design:compare --screens t-student-detail --side app --force` exit 0 (6 ảnh, 0 lỗi).
- **Tài liệu & Đối chiếu (`open-design/placement-panel-preview.html`, `DESIGN.md`, `plans/reports/1081-*.png`):** commit bản thiết kế, mục "Lệch có chủ đích so với design mẫu — panel chấm bài kiểm tra đầu vào" trong `DESIGN.md`, và 15 ảnh POT (leads/student × light/dark × desktop 1440×900, tablet 768×1024, mobile 375×812; `leads-graded` desktop light/dark; `leads-stickybar` desktop) chụp trọn phần tử panel.

## Quyết định kỹ thuật & Đánh đổi

1. **Thu gọn nhận xét tiêu chí sau "＋ Thêm nhận xét", cập nhật 2 unit test + 2 spec E2E trong cùng PR:** *Bác bỏ:* giữ 8 textarea luôn hiển thị. *Lý do:* cột rubric ngắn hơn đáng kể; đóng hoãn tới sau cú click/phím nên không nuốt click giữa mousedown–mouseup.
2. **Giữ `<audio>/<video controls>` native trong khung player của thiết kế:** *Bác bỏ:* custom player (~70 dòng JS, phải sửa E2E `profile-placement-test.spec.ts:888-895` ghim `<audio>` + `src` `blob:`). *Lý do:* native có sẵn play/seek/volume/a11y, nhánh video giữ nguyên.
3. **Ngưỡng chia 2 cột `@3xl` (48rem), cột rubric `20rem` → `24rem` từ `@4xl`:** *Bác bỏ:* giữ đúng 56rem của thiết kế. *Lý do:* content-box panel trong modal `/leads` (`max-w-4xl` + `p-6`) chỉ ≈ 796px nên 56rem không bao giờ đạt; ghi lệch có chủ đích vào `DESIGN.md`.

## Thách thức & Giải pháp

- **Lượt chạy E2E đầu tiên fail dù redesign không đụng tới chỗ đó:** fragility có sẵn từ #506 — link Zalo trong ô SĐT có `stopPropagation` (`leads/index.tsx:409-418`) nuốt click tâm dòng nên modal `/leads` không mở; E2E không chạy cho PR vào `develop` nên chưa ai bắt (`kongming` fallback cùng model xác nhận tại checkpoint failed-verification). *Xử lý:* đổi 4 chỗ click sang ô đầu `.locator("td").first().click()` ở 4 spec trong phạm vi chạy; `profile-lead-intake.spec.ts:152` cùng bệnh nhưng ngoài phạm vi, để lại.
- **`panel.screenshot()` bị clip với panel cao hơn viewport trong modal:** *Xử lý:* thêm helper `captureFullElement` tạm nâng chiều cao viewport rồi trả lại trong `try/finally`, ngưỡng 8000px fail-loud; ảnh `1081-leads-stickybar-desktop-1440x900.png` (viewport thật) mới là bằng chứng thanh đang bám.
- **Assertion sticky sai ngưỡng, hai lần:** hằng `890` bỏ qua `py-8` của overlay modal (đáy thanh = 900 − 32 − 8 = 860) → tính từ `paddingBottom` của scroll container; vòng code review (fresh-context `code-reviewer`: 0 Critical / 2 Important / 5 Minor, sửa toàn bộ) tiếp tục bắt assertion một chiều và check tràn ngang "mù" modal → bound chặt ±2px, chạy mọi lượt (không chỉ POT) kèm lượt 375×812, `expectNoHorizontalOverflow` đo thêm dialog/overlay. Advisory `--advice` GO ở cả 4 checkpoint (plan gates, failed-verification, implementation, code review).
- **`scroll-mb-40` không đủ ở màn hẹp (thanh cao ≈190px ở 375px, ≈216px ở 320px; cần ≥ 32px padding overlay + 8px `bottom-2` + chiều cao thanh) → `scroll-mb-80` sau khi lượt 320×568 của E2E đo được đúng ranh giới; Chromium không cuộn khi focus lại phần tử đang focus → assertion blur trước khi focus; jsdom không đo được container query/sticky → bù bằng ảnh POT + assertion hình học E2E, build `apps/web` sinh đủ rule `@container (width>=32rem|48rem|56rem)` và `scroll-margin-bottom`.**
- **`div role="region"` ở root bị Biome `useSemanticElements` chặn:** *Xử lý:* chuyển sang `<section aria-label>` (đồng thời đạt a11y parity với thiết kế: `aria-describedby` nút lưu, `aria-live` checklist).
- **`CAPTURE_POT_ISSUE=1081` làm các nhánh `if (potIssue)` khác sinh ảnh thừa cùng tiền tố và ghi đè ảnh lịch sử:** *Xử lý:* 31 ảnh lịch sử khôi phục bằng `git checkout --`, 9 ảnh thừa xoá, gating `if (!potIssue)` quanh ảnh #800/#863. Lệch nhỏ khác: test id header rubric dùng tiền tố `placement-` (`placement-writing-rubric-filled`); `code-simplifier` gom `OPTION_LETTERS`/`criterionId` không đổi hành vi.

## Bài học rút ra

1. Assertion hình học (sticky, scroll-margin) phải là bound hai chiều chặt (±2px) và đo từ kích thước thật của scroll container (`paddingBottom`), không dùng hằng số suy từ viewport: overlay modal `py-8` làm lệch 30px, và assertion "≥" một chiều vẫn pass khi thanh trôi lên giữa màn hình.
2. Overlay của modal mới là scroll container: tràn ngang bên trong dialog không đẩy `scrollWidth` của document, nên helper kiểm tràn phải đo cả dialog/overlay.
3. Chromium không cuộn khi focus lại phần tử đã đang focus — assertion "control vừa focus không bị thanh che" phải blur trước rồi focus lại, nếu không là pass giả.
4. Assertion chỉ chạy dưới cờ POT vẫn phải chạy trong CI: lỗi `scroll-mb-40` chỉ lộ ở 375px, nên phải always-run và có cả lượt mobile.
5. jsdom không đo được container query/sticky: đừng viết unit test giả hình học — dùng ảnh POT + E2E hình học; panel cao hơn viewport thì chụp trọn phần tử bằng cách tạm nâng viewport trong `try/finally` thay vì `panel.screenshot()` mặc định.
