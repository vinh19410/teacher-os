# Runbook: Self Study Plan Built-in (`study_pack*`) & Audio R2 (#702, #814)

Tài liệu vận hành cho pipeline seed Self Study Plan hệ thống:
- `packages/db/seed-data/study-packs/foun-gt1-discipline.json` (**Course Foun/GT1** — 69 bài, audio external allowlist `listenaminute.com` / `lingua.com`)
- `packages/db/seed-data/study-packs/first-step-gt2.json` (**First Step/GT2** — 73 bài: 48 Reading từ `practicewithnews.com` + 25 Listening từ `parroto.app` gồm 13 bài luyện **Shadowing** `type: "shadowing"` và 12 bài nghe hiểu, dùng 14 file MP3 `parroto-<slug>.mp3` lưu trên R2 `library-audio`)

---

## 1. Đồng bộ lên Staging

### 1.1 D1 (`study_pack`, `study_pack_exercise`, `study_pack_item`)
`.github/workflows/deploy-staging.yml` **tự động** chạy bước `Seed built-in study packs (staging only)` mỗi khi merge/push lên `develop`:
```bash
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
  pnpm --filter @teacher-os/db exec tsx scripts/seed-study-packs.ts --d1 --d1-stage staging --if-needed --verify
```

### 1.2 R2 Audio (`library-audio` staging)
Upload 14 file MP3 Listening (tương ứng 25 bài Listening dùng chung theo video YouTube) của `first-step-gt2` lên R2 staging (đọc từ `--audio-dir` nếu đã có sẵn hoặc tự tải từ YouTube bằng `yt-dlp` + `ffmpeg` theo `first-step-gt2.audio-manifest.json`):
- **Qua GitHub Actions:** chạy manual workflow `.github/workflows/sync-study-pack-audio-staging.yml` (`mode=dry-run` để kiểm tra, `mode=apply` với `confirm_stage=staging` để tải MP3 & verify lên R2 staging).
- **Hoặc chạy CLI ở local** (dùng fallback này nếu YouTube chặn IP datacenter của GitHub Actions):
```bash
# Xem trước (không ghi):
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
  pnpm --filter @teacher-os/db exec tsx scripts/sync-study-pack-audio.ts --stage staging --dry-run

# Thực thi upload & verify toàn bộ 14/14 file:
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
  pnpm --filter @teacher-os/db exec tsx scripts/sync-study-pack-audio.ts --stage staging --verify
```

**Yêu cầu môi trường local khi tải từ YouTube:** Script truyền sẵn `--js-runtimes node --remote-components ejs:github` cho `yt-dlp`; máy chạy cần `yt-dlp` bản mới (`brew upgrade yt-dlp`), `ffmpeg` và Node 20+ (hoặc `deno`).

---

## 2. Promote có chọn lọc từ Staging lên Production (Thủ công sau khi Staging OK)

`.github/workflows/deploy.yml` **KHÔNG** tự động seed study packs lên production. Khi staging đã kiểm thử ổn định, promote đúng bộ đề cần chuyển (đọc trực tiếp dữ liệu live từ D1 staging và copy MP3 từ R2 staging sang R2 production):

### 2.1 Qua GitHub Actions (`.github/workflows/promote-study-packs-prod.yml`)
1. `mode=audit-staging` (trên nhánh `develop`, môi trường `staging`): liệt kê toàn bộ `study_pack` trên D1 staging và kiểm tra số MP3 hiện có trên R2 staging.
2. `mode=dry-run` (trên nhánh `main`, môi trường `production`): chỉ đọc, đối chiếu diff D1 (insert/update/unchanged), xung đột và trạng thái MP3 giữa R2 staging và R2 production cho `pack_titles` đã chọn.
3. `mode=apply` với `confirm_prod=prod` (trên nhánh `main`, môi trường `production`): chụp preimage JSON + rollback SQL trước khi ghi, copy MP3 còn thiếu từ R2 staging sang R2 production (fail-closed nếu R2 staging thiếu file), upsert D1 production và đối chiếu SHA-256 content parity.

### 2.2 Chạy CLI trực tiếp ở local (khi có Cloudflare credentials)
```bash
# Bước 1: Audit read-only trên staging (D1 + R2)
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
  pnpm --filter @teacher-os/db exec tsx scripts/promote-study-packs-prod.ts --d1 --mode audit-staging

# Bước 2: Dry-run đối chiếu staging -> production cho 1 bộ đề cụ thể (chỉ đọc)
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
  pnpm --filter @teacher-os/db exec tsx scripts/promote-study-packs-prod.ts --d1 --mode dry-run \
    --pack "First Step/GT2 — Self Study Plan (15 phút/ngày)"

# Bước 3: Apply lên production (kèm preimage backup, rollback SQL, copy R2 audio & verify SHA-256)
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
  pnpm --filter @teacher-os/db exec tsx scripts/promote-study-packs-prod.ts --d1 --mode apply \
    --allow-prod --confirm-prod prod \
    --pack "First Step/GT2 — Self Study Plan (15 phút/ngày)"
```

**Lưu ý:**
- Bộ đề hệ thống (`org_id IS NULL`) giữ nguyên `org_id = NULL` trên production để dùng chung trên `/assignments/packs` (#829).
- Nếu cần chỉ định tường minh bucket hoặc D1 UUID, dùng `STAGING_R2_LIBRARY_AUDIO_BUCKET`, `PROD_R2_LIBRARY_AUDIO_BUCKET`, `STAGING_D1_DATABASE_ID`, `PROD_D1_DATABASE_ID`.
- Có thể chạy lại lệnh Bước 3 nhiều lần an toàn (idempotent).
- Promote chỉ upsert `study_pack_exercise` (`library_exercise`), không ghi đè `assignment_prompt` của từng tổ chức; khi giáo viên giao lại bộ đề qua `materializePrompts` (`apps/server/src/lib/study-pack-clone.ts`), các prompt `library_exercise` đã materialize bị lệch so với nguồn sẽ tự động được làm mới tại chỗ nếu chưa có `class_assignment`/`assignment_test_part`/`study_pack_item(org_prompt)` tham chiếu, hoặc tách bản mới (gắn `<ref>@superseded:<promptId>` cho bản cũ) để giữ nguyên bài đã giao và bài làm cũ.
- Có thể chạy workflow audit read-only `.github/workflows/audit-1084.yml` (hoặc CLI `pnpm --filter @teacher-os/db exec tsx scripts/audit-1084-study-pack-prompts.ts --d1 --d1-stage <staging|prod> --public-logs`) để kiểm tra các dòng `assignment_prompt` đã materialize trên D1 staging/production (#1084 / TD-21).

---

## 3. Dạng bài Shadowing trong First Step/GT2 (#1091)

13 bài luyện nói đuổi (`sysex-first-step-gt2-b02`, `b04`, `b06`, `b09`, `b20`, `b22`, `b24`, `b26`, `b28`, `b39`, `b41`, `b43`, `b46`) dùng `skill: "listening"`, `part: "s1"`, `type: "shadowing"`:
- **Dữ liệu câu:** Mỗi câu lưu `{ stem, translation?, type: "shadowing", opts: null, answer: "PASS" }` (`<= 40` câu/bài).
- **Lưu tiến độ (`quiz_attempt.answers`):** Chuỗi JSON v1 nén gọn `<= 500` UTF-16 code units (`{ v: 1, s: "pass"|"retry", b: bestScore|null, n: attempts, l: { m: "speech"|"typed"|"self", p: boolean, sc?: number, t?: string } }`), giữ nguyên đường `PATCH /api/student/attempts/:attemptId/answer`; chuỗi `""` xóa tiến độ câu. Ghi âm giọng nói của học viên chỉ phát qua `Blob` URL cục bộ trên trình duyệt (không upload lên R2).
- **Ranh giới bảo mật:** `/teacher/*` dùng `Permissions-Policy: microphone=(self)` để phục vụ ghi âm nhận xét chấm bài (`/teacher/grading/$attemptId`), còn tab `"Làm thử"` trong `StudyPackItemViewer` mở `StudentTakePreview`, component này hiện nút ghi âm như học viên nhưng truyền `onRecordAttempt` nên không bao giờ mở micro; giáo viên dùng TTS + audio R2 toàn bài + kiểm tra gõ câu/tự đánh giá. Màn xem lại học viên và `/grading/$attemptId` nhận diện dạng bài theo `isShadowingQuiz(questions, promptType)` (ưu tiên snapshot câu hỏi).
- **Giới hạn phạm vi hiện tại:** shadowing mới dùng cho study pack (chưa thêm vào `ASSIGNMENT_PART_TYPES` hay form `/assignments/new`). Khi giáo viên giao lại bộ đề `first-step-gt2`, `materializePrompts` (#1084/#1089) tự động làm mới hoặc tách phiên bản `@superseded:` cho các `assignment_prompt` cũ, còn các bài đã giao và bài làm lịch sử giữ nguyên snapshot cũ.

---

## 4. Ảnh minh hoạ bài Reading (Self Study Plan) (#1241)

- **Giao diện & API:** Quản lý trên Admin Console `/admin/library/packs` (`SelfStudyIllustrationsPanel` trong `apps/admin/src/components/library/self-study-illustrations-panel.tsx`, mục `"Self Study Plan"` ở `AdminShell` trong `apps/admin/src/components/layout/admin-shell.tsx`) qua 3 route `/api/admin/library/exercises/:id/image` (`PATCH` chỉnh URL, `PUT` upload nhị phân) và `/api/admin/library/exercises/:id/image/generate` (`POST` tạo ảnh AI) trong `apps/server/src/routes/admin-library.ts`.
- **Phạm vi & lưu trữ:** Chỉ áp dụng cho bài `reading` không phải `diagram`/`pin` (kiểm tra fail-closed trên raw JSON `questions` qua `isStoredExerciseIllustrationEligible`). Cho phép tải ảnh `PNG/JPG/WebP ≤ 5 MB` hoặc tạo ảnh AI 16:9 (`1728x960` mặc định qua `GLM_API_KEY` trong `packages/api/src/lib/glm-reading-image.ts`, độc lập với `GLM_IMAGE_SIZE` `1280x1280` của từ vựng; `GLM_READING_IMAGE_SIZE` hiện chưa bind qua `packages/infra/alchemy.run.ts`). Ảnh quản lý lưu trên R2 `LIBRARY_AUDIO` dưới prefix `library-images/spex-<uuid>.<ext>` và phục vụ công khai qua `/public/library-images/:filename` (`apps/server/src/routes/public-library-images.ts`).
- **Đồng bộ & dọn rác:** Mọi cập nhật ảnh thực thi nguyên tử trong `db.batch` (CAS theo `image_url` cũ) để đồng bộ sang `assignment_prompt` (cả bản active `library_exercise:<id>` lẫn `@superseded:`, giữ nguyên ảnh giáo viên đã tự tuỳ biến) và tự xoá R2 object theo ref-count trên `library_exercise`, `assignment_prompt`, `library_test_part` chỉ cho các file `spex-*`.
- **Lưu ý vận hành Staging ↔ Production:** `packages/db/scripts/promote-study-packs-prod.ts` và `packages/db/scripts/seed-study-packs.ts` chỉ đồng bộ dữ liệu D1 và MP3 audio, **không** tự sao chép object `library-images/spex-*` trên R2 giữa Staging và Production — khi lên PROD cần tạo/upload trực tiếp trên Admin PROD hoặc sao chép R2 object tương ứng trước khi promote.
