---
title: "Đồng bộ tài liệu buổi học ngoài list với popup"
description: "Đồng bộ phần mở rộng chi tiết buổi học trong ClassSessionsSection theo đúng nguồn dữ liệu của SessionMaterialsModal (lesson_material + curriculumMaterials), tách ghi chú text giáo trình và đảm bảo invalidation sau mọi ghi kernel."
status: completed
priority: P1
branch: vinh19410/fix-materials-list-popup
mode: both
route: bugfix
created: 2026-12-05
---

# Plan — Đồng bộ tài liệu buổi học ngoài list với popup

## Outcome

Khi giáo viên mở rộng một buổi học ở tab **Buổi học & luyện tập** (`/classes/$classId`), dòng **Tài liệu:** hiển thị chính xác cùng danh sách tài liệu thực tế như khi mở popup **Tài liệu buổi …** (`SessionMaterialsModal`), bao gồm bài giảng đính kèm (`lesson_material` category `lecture` + badge cắt trang PDF nếu có), tài liệu từ giáo trình (`curriculumMaterials`), và tài liệu mở rộng (`lesson_material` category `homework`). Mọi thao tác gắn, tải lên, cắt từ sách gốc, chuyển mục, hoặc gỡ tài liệu trong popup cập nhật ngay lập tức cho dòng mở rộng ngoài list. Ghi chú text từ giáo trình (`syllabus_lesson.materials`, nếu có và khác `"—"`) được tách riêng thành dòng **Ghi chú giáo trình:** để giữ đủ thông tin mà không gây nhầm lẫn.

## Root Cause

1. Ngoài list (`apps/web/src/components/class-detail/class-sessions-section.tsx`), phần chi tiết mở rộng chỉ đọc `info.materials` — chuỗi text tĩnh `syllabus_lesson.materials` (mapped qua `mapSyllabi` trong `apps/web/src/lib/repos/syllabus.ts` với fallback `"—"`), hoàn toàn bỏ qua bảng `lesson_material` và `syllabus_lesson_material`.
2. Trong popup (`apps/web/src/components/class-detail/session-materials-modal.tsx`), `SessionMaterialsModal` truy vấn `GET /api/classes/:classId/sessions/:date/materials` qua `sessionMaterialsQueryKey(classId, dateISO)` để hiển thị `items` (`lecture` + `homework`) và `curriculumMaterials` đã dedupe.
3. `apps/web/src/lib/query-client.ts` cấu hình `staleTime: Number.POSITIVE_INFINITY`, nhưng `apps/web/src/lib/data-provider.tsx` chưa invalidate prefix `["materials", "session"]` sau các ghi kernel (`session-edit`/`moveDate`, `edit-lesson`, `move-lesson`, `sync-curriculum`, `remove-curriculum`, `holiday-shift`), khiến cache tài liệu buổi có thể bị cũ sau khi đổi lịch hoặc sửa giáo trình.

## Constraints & Non-Goals

- **Constraints:**
  - Không thay đổi cấu trúc trả về của `sessionLessonInfo` trong `apps/web/src/lib/class-sessions.ts` (được khoá bởi unit test).
  - Không gọi API `GET /api/classes/:classId/sessions/:date/materials` cho buổi dự kiến (`isProjected`) hoặc buổi holiday/shiftedAway (sẽ trả 404 trên server vì chưa có dòng `lesson`/`class_session` thật); buổi dự kiến dùng `sessionSyllabusBankMaterials(s, syllabus)` từ snapshot.
  - Chuẩn hoá `"—"` và chuỗi rỗng của `syllabus_lesson.materials` về `null` trước khi hiển thị **Ghi chú giáo trình:**.
  - Tuân thủ `DESIGN.md` và `REVIEW.md` (token v2, focus ring, responsive 320px/375px/768px/1440px, light + dark).
- **Non-Goals:**
  - Không sửa logic backend dời lịch/holiday/excused_shift hay chỉnh sửa trực tiếp dữ liệu DB có sẵn của ngày 13/12.
  - Không thay đổi API contract của endpoint `/api/classes/:classId/sessions/:date/materials`.

## Phases

| Phase | Name | Status |
|---|---|---|
| 1 | [Shared Helpers, Cache Key & Kernel Invalidation (TDD)](./phase-01-shared-helpers-and-invalidation.md) | pending |
| 2 | [SessionExpandedDetails & Sync with SessionMaterialsModal (TDD)](./phase-02-expanded-details-sync-ui.md) | pending |
| 3 | [Verification Gates, POT Screenshots & Dual-Stage Ship](./phase-03-verify-e2e-and-pot.md) | pending |

## Acceptance Criteria

- [x] Mở rộng một buổi v2 đang hoạt động (có `showMaterialsLink`) hiển thị đúng danh sách tài liệu như trong popup `SessionMaterialsModal` (bài giảng kèm badge trang cắt nếu có, tài liệu từ giáo trình `Từ giáo trình`, tài liệu mở rộng `Tài liệu mở rộng`), hoặc `"Chưa có tài liệu"` nếu popup trống.
- [x] Thêm/gỡ/chuyển mục/cắt sách trong popup cập nhật tức thì nội dung **Tài liệu:** khi mở rộng ngoài list (dùng chung `sessionMaterialsQueryKey`).
- [x] Ghi chú text giáo trình (`syllabus_lesson.materials`) nếu khác rỗng và khác `"—"` hiển thị tách biệt tại dòng **Ghi chú giáo trình:**; ngược lại ẩn dòng này.
- [x] Dòng **Mục tiêu:** giữ nguyên hành vi khi buổi gắn bài học giáo trình (`hasCurriculumLesson || objectives`).
- [x] Buổi dự kiến (`isProjected`) không gọi API session materials, hiển thị `bankMaterials` từ giáo trình (hoặc `"Chưa có tài liệu"`) kèm **Ghi chú giáo trình:** và **Mục tiêu:**.
- [x] Buổi manual không có giáo trình vẫn có nút mở rộng nếu có `showMaterialsLink`, hiển thị tài liệu đính kèm và không render dòng **Mục tiêu:** trống.
- [x] `DataProvider` invalidate `sessionMaterialsAllQueryKey` sau mỗi ghi kernel thành công để tránh cache cũ khi `staleTime: Infinity`.
- [x] Đổi lớp (`cls.id`) reset `expandedDetails`.
- [x] Pass toàn bộ gates: `pnpm --filter web test`, `pnpm check`, `pnpm check-types`, targeted visual/Playwright check (3 viewport Light/Dark) và có POT comment kèm ảnh trên GitHub issue.

## Files to Create / Modify

1. `apps/web/src/lib/repos/materials.ts` — export `sessionMaterialsAllQueryKey` prefix.
2. `apps/web/src/lib/data-provider.tsx` — invalidate `sessionMaterialsAllQueryKey` trong `refetch` của command bus.
3. `apps/web/src/lib/session-materials-display.ts` (new) — `formatMaterialSliceBadge`, `partitionSessionMaterials`, `normalizeSyllabusMaterialNote`.
4. `apps/web/src/lib/class-sessions.ts` — thêm helper `sessionSyllabusBankMaterials`.
5. `apps/web/src/components/class-detail/session-materials-modal.tsx` — tái sử dụng `formatMaterialSliceBadge` và `partitionSessionMaterials`.
6. `apps/web/src/components/class-detail/session-expanded-details.tsx` (new) — component `SessionExpandedDetails`.
7. `apps/web/src/components/class-detail/class-sessions-section.tsx` — dùng `SessionExpandedDetails`, cập nhật `hasDetails`, reset `expandedDetails` khi đổi `cls.id`.
8. Tests:
   - `apps/web/src/lib/session-materials-display.test.ts` (new)
   - `apps/web/src/lib/class-sessions.test.ts`
   - `apps/web/src/lib/data-provider.test.tsx`
   - `apps/web/src/components/class-detail/session-expanded-details.test.tsx` (new)
   - `apps/web/src/routes/_auth/classes/$classId.test.tsx`
   - `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx`

## Verification & Rollback

- **Verification:** `pnpm --filter web test`, `pnpm check`, `pnpm check-types`, Playwright targeted visual check (1440×900 light/dark, 768×1024 light, 375×812 light, 320px overflow check), single E2E spec `apps/e2e/specs/material-bank.spec.ts` (không chạy full E2E ở local).
- **Rollback:** Revert PR/commit; thay đổi thuần frontend không đụng DB schema hay migration.
