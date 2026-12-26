---
title: "Bound Zoom recording reupload runtime and surface multi-segment recordings (#1016)"
description: "Giới hạn runtime tải recording Zoom lên R2 (lease 3 phút, backoff, timeout 15s/60s, tick budget 90s), hiển thị cảnh báo + link bản gốc cho buổi nhiều đoạn phía giáo viên, và ghim Trash theo UUID phiên ghi hình."
status: completed
priority: P1
effort: "4h"
tags: [bugfix, zoom, r2, cron, workers]
created: 2026-11-30
issue: 1016
---

# Bound Zoom Recording Reupload Runtime & Surface Multi-Segment Recordings (#1016)

## Outcome

- Một file MP4 lớn hoặc bị runtime Cloudflare Workers Paid hủy giữa chừng không còn bị cron tải lại vô hạn: có lease 3 phút trước khi tải, timeout REST 15s, timeout tải+put 60s, ngân sách tick 90s (kèm ngưỡng headroom 60s), exponential backoff (`1h -> 3h`), và tối đa 3 lần cron thử tải trước khi tự chuyển fallback link Zoom.
- Buổi ghi nhiều đoạn (`hasMultipleSegments`) lưu bền vững `recording_partial = 1`, giữ nguyên `recordingUrl` + `recordingPassword` trong DB và hiển thị cho **chỉ giáo viên** (badge `Chỉ lưu đoạn chính`, cảnh báo, link mở bản gốc Zoom kèm mật khẩu) bất kể đồng bộ qua cron hay bấm tay; học viên tiếp tục chỉ xem video R2 trong app.
- Lệnh `DELETE /meetings/{id}/recordings?action=trash` ghim đúng `recording_zoom_meeting_uuid` (double-URL-encode khi chứa `/`) để không xóa nhầm phiên họp mới mở lại, đồng thời hành vi multi-instance và giới hạn Workers Paid được kiểm chứng và ghi nhận đầy đủ trong tài liệu.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - Hạ tầng **Cloudflare Workers Paid** (30s CPU mặc định, 10.000 subrequests, 128 MB RAM): giữ đường multipart 8 MiB và zero-copy single-PUT, giữ `MAX_CRON_REUP_PER_TICK = 2` kèm `CRON_TICK_BUDGET_MS = 90_000` và cổng headroom 60s.
  - Migration `0104` thuần `ALTER TABLE ADD COLUMN` (5 cột trên `class_session_meeting`).
  - Hiển thị buổi nhiều đoạn **chỉ phía giáo viên** (`SessionZoomPanel`, `ClassSessionsSection`), giữ nguyên ranh giới bảo mật phía học viên (`student-class.ts`).
  - Ghim Trash bằng `recording_zoom_meeting_uuid` tại cả 3 điểm gọi `tryTrashZoomRecording`, ghi nhận hành vi multi-instance và scope `cloud_recording:delete:meeting_recording:admin` vào docs.
- **Explicit Non-Goals:**
  - Không xử lý #1004 (backoff/cap retry cho Zoom Trash khi thiếu scope OAuth kéo dài) — giữ cooldown 1 giờ hiện tại.
  - Không ghép nối nhiều đoạn video MP4 phía server/Worker.
  - Không thay đổi `RecordingPlayerModal` dùng chung cho học viên.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: DB Schema, Migration 0104, and API Contracts](./phase-01-schema-and-contracts.md) | Done |
| 2 | [Phase 2: Zoom Client Timeouts, UUID Encoding, and Storage Abort](./phase-02-zoom-client-and-storage-abort.md) | Done |
| 3 | [Phase 3: Lease/CAS, Backoff, Tick Budget, Partial Persistence, and UUID Trash](./phase-03-lease-backoff-partial-and-uuid-trash.md) | Done |
| 4 | [Phase 4: Teacher UI for Multi-Segment Recordings](./phase-04-teacher-ui-multi-segment.md) | Done |
| 5 | [Phase 5: Docs Sync, Local Gates, E2E Spec, Review, and POT](./phase-05-tests-docs-e2e-and-pot.md) | Done |

## Acceptance Criteria

- [x] Một file lớn/lỗi không bị tải lại vô hạn: có lease 3 phút, timeout REST 15s / reup 60s / tick 90s, progressive backoff `pending` (9m/30m/2h/6h), reup backoff (1h→3h), và tối đa 3 lần cron trước khi fallback Zoom.
- [x] Giáo viên thấy rõ buổi nào chỉ lưu một phần (`Chỉ lưu đoạn chính` + cảnh báo + link `https://` mở bản gốc trên Zoom + mật khẩu) kể cả khi cron xử lý; học viên không bị lộ link/mật khẩu Zoom khi có R2.
- [x] Hành vi Zoom API với nhiều instance (`GET` chỉ trả instance mới nhất + `uuid`; `DELETE ?action=trash` theo numeric ID xóa instance mới nhất, ghim `recording_zoom_meeting_uuid` double-encoded để xóa đúng instance) được kiểm chứng bằng unit test và ghi tài liệu.
- [ ] `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, và `zoom-meeting.spec.ts` xanh; PR beta review, merge vào `develop`, CI staging xanh và POT đăng trên #1016.
