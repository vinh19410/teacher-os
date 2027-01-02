# Runbook: Self Study Plan Built-in (`study_pack*`) & Audio R2 (#702, #814)

Tài liệu vận hành cho pipeline seed Self Study Plan hệ thống:
- `packages/db/seed-data/study-packs/foun-gt1-discipline.json` (**Course Foun/GT1** — 69 bài, audio external allowlist `listenaminute.com` / `lingua.com`)
- `packages/db/seed-data/study-packs/first-step-gt2.json` (**First Step/GT2** — 73 bài: 48 Reading từ `practicewithnews.com` + 25 Listening từ `parroto.app` gồm 13 bài luyện **Shadowing** `type: "shadowing"` và 12 bài nghe hiểu, dùng 14 file MP3 `parroto-<slug>.mp3` lưu trên R2 `library-audio`)
- `packages/db/seed-data/study-packs/shadowing-samples.json` (**Shadowing theo video — Bài mẫu** — 1 bài từ trailer *Kiki's Delivery Service*, chỉ phát qua trình nhúng YouTube, không có file trên R2)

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
- **Dữ liệu câu:** Mỗi câu lưu `{ stem, translation?, startMs?, endMs?, type: "shadowing", opts: null, answer: "PASS" }` (`<= 40` câu/bài).
- **Lưu tiến độ (`quiz_attempt.answers`):** Chuỗi JSON v1 nén gọn `<= 500` UTF-16 code units (`{ v: 1, s: "pass"|"retry", b: bestScore|null, n: attempts, l: { m: "speech"|"typed"|"self", p: boolean, sc?: number, t?: string } }`, cộng các khóa của cách chấm mới ở mục 3.3), giữ nguyên đường `PATCH /api/student/attempts/:attemptId/answer`; chuỗi `""` xóa tiến độ câu. Ghi âm giọng nói của học viên chỉ phát qua `Blob` URL cục bộ trên trình duyệt (không upload lên R2).
- **Ranh giới bảo mật:** `/teacher/*` dùng `Permissions-Policy: microphone=(self)` để phục vụ ghi âm nhận xét chấm bài (`/teacher/grading/$attemptId`), còn tab `"Làm thử"` trong `StudyPackItemViewer` mở `StudentTakePreview`, component này hiện nút ghi âm như học viên nhưng truyền `onRecordAttempt` nên không bao giờ mở micro; giáo viên dùng TTS + audio R2 toàn bài + kiểm tra gõ câu/tự đánh giá. Màn xem lại học viên và `/grading/$attemptId` nhận diện dạng bài theo `isShadowingQuiz(questions, promptType)` (ưu tiên snapshot câu hỏi).
- **Giới hạn phạm vi hiện tại:** shadowing mới dùng cho study pack (chưa thêm vào `ASSIGNMENT_PART_TYPES` hay form `/assignments/new`). Khi giáo viên giao lại bộ đề `first-step-gt2`, `materializePrompts` (#1084/#1089) tự động làm mới hoặc tách phiên bản `@superseded:` cho các `assignment_prompt` cũ, còn các bài đã giao và bài làm lịch sử giữ nguyên snapshot cũ.

### 3.1 Video gốc theo từng câu (#1433)

- **Dữ liệu:** mã video 11 ký tự nằm ở cột `youtube_video` của `study_pack_exercise` và `assignment_prompt` (trong code là `youtubeId`). Mốc của câu là `startMs`/`endMs`, số nguyên mili giây, có cả hai hoặc không có. Hai câu được phép chồng mốc. Một bài chỉ phát video khi có ít nhất một câu có mốc.
- **Thứ tự nguồn của một câu:** video có mốc, rồi MP3 của bài với cùng mốc, rồi giọng máy. Video bị gỡ, bị chặn nhúng hoặc mất mạng thì trang báo ngắn và tự chuyển nguồn; học viên vẫn nộp được bài.
- **Mốc dùng chung cho MP3:** manifest ghi mỗi MP3 cùng mã video với bài, và `yt-dlp` trích nguyên video. Chưa ai đo file thật trên R2, nên trước khi promote lên production hãy so thời lượng MP3 với video của 13 bài (trên staging, xem `duration` của thẻ `<audio>`), rồi tắt video và nghe câu cuối của bài dài nhất. Lệch quá 300 ms thì upload lại MP3 từ video bằng `sync-study-pack-audio.ts --force`. MP3 ngắn hơn mốc của câu thì trang tự bỏ qua và dùng giọng máy.
- **Câu sau phút đầu tiên phải thử bằng tay:** trên máy chủ và trình duyệt tự động, YouTube ngừng gửi dữ liệu video sau khoảng 60 giây đầu, kể cả với trình nhúng trần. Vì vậy số đo tự động trên trình nhúng chỉ phủ các câu kết thúc trước giây 58. Trước khi promote, mở staging bằng Chrome thường và Safari trên iPhone, với mỗi bài thử một câu sau phút đầu tiên và câu cuối của bài dài nhất (b06). Nếu học viên báo «Không phát được video» dồn vào các câu sau phút đầu, trình duyệt của họ gặp đúng giới hạn này và bài đã chuyển sang MP3.
- **Sửa mốc:** trong Admin, mở bài ở `/platform/library/packs`, dán link YouTube, bấm «Lấy mốc hiện tại» khi video tới đúng chỗ, rồi «Nghe thử đoạn». Với bài có sẵn (`sysex-*` trong các file JSON ở trên), phải sửa cả trong JSON: lần deploy staging kế tiếp ghi đè mốc sửa tay.
- **Bài đã giao:** seed và promote chỉ đổi thư viện, không đụng bản sao mà lớp đã được giao, nên các lớp đó chưa có giọng gốc. Khi thử trên staging, hãy giao bộ đề cho lớp mới hoặc dùng «Làm thử». Lưu bài trong Admin thì mốc mới tới cả bài đã giao. Lượt làm đang dở dùng mốc mới nếu lúc bắt đầu câu đó đã có mốc và chữ không đổi; bài bắt đầu khi chưa có mốc thì giữ nguyên như cũ.
- **CSP:** chỉ `/student`, `/teacher` và `/platform` được nhúng `https://www.youtube-nocookie.com` (`apps/lms/src/security-headers.ts`). Khu `/admin` của chủ trung tâm không nhúng, xem thử ở đó dùng MP3 hoặc giọng máy. Chạy ở máy local không có CSP, nên thay đổi header phải thử lại trên staging.
- **Lần đầu lên production:** chạy migration và deploy trước, rồi mới promote bộ đề. Trước khi production có cột `youtube_video`, các công cụ chạy từ `develop` vào production (`promote-study-packs-prod`, `seed-study-packs --d1`, `repair-missing-option-banks`, `audit-1084-study-pack-prompts`) sẽ dừng vì thiếu cột. Cách xử lý là deploy trước, không phải bỏ bước kiểm cột.

### 3.2 Phiên âm và tra từ (#1434)

- **Nguồn:** `packages/ui/src/data/english-ipa.txt` sinh từ CMUdict (giấy phép BSD 2 điều kiện, nằm ở đầu tệp và đi cùng bản build). Phiên âm là giọng Mỹ. Trình duyệt chỉ tải tệp này (khoảng 0,9 MB nén) khi mở bài shadowing.
- **Không sửa tay tệp dữ liệu.** Muốn đổi cách đọc của một từ, sửa bảng `PREFERRED` (chọn một cách đọc) hoặc `TWO_READINGS` (hiện cả hai, như `read`) trong `packages/ui/scripts/build-english-ipa.mjs`, rồi sinh lại:

```bash
C=https://raw.githubusercontent.com/cmusphinx/cmudict/74790861f652b15e4ac49015a90074ad62a27690
mkdir -p /tmp/cmudict && for f in cmudict.dict LICENSE; do curl -fsSo "/tmp/cmudict/$f" "$C/$f"; done
node packages/ui/scripts/build-english-ipa.mjs /tmp/cmudict
```

- **Từ không có phiên âm để trống**, không suy âm từ chữ viết. Script dừng nếu tệp nguồn không đúng mã băm đã ghi.
- **Bài mới phải đạt 95%:** `packages/ui/src/lib/english-ipa.test.ts` đọc mọi tệp JSON trong `packages/db/seed-data/study-packs/` và báo các từ còn thiếu của từng bài shadowing. Bài soạn trong Admin không đi qua test này.
- **Giọng máy và nhận diện giọng nói** của bài shadowing xin giọng `en-US` để khớp phiên âm. Máy chỉ có giọng Anh chất lượng cao thì vẫn có thể dùng giọng đó.
- **Nghĩa tiếng Việt:** từ điển nhanh tra kho từ vựng và Wiktionary trên D1 trước, rồi bảng nghĩa tự soạn và từ gốc của `'s`, `-s` (`apps/server/src/lib/dictionary/english-word-forms.ts`), sau cùng mới tới từ điển ngoài. Từ thường gặp nào chưa có nghĩa Việt, hoặc dạng `-s` bị giải thích sai bằng từ gốc, thì thêm vào bảng đó. Bước này áp dụng cho cả ô tra từ ở bài Reading và Listening.
- **Bài tính giờ:** phiên âm vẫn hiện, từ không bấm được và có huy hiệu «Từ điển đã khóa».

### 3.3 Chấm theo phiên âm và nhận diện dự phòng (#1435)

- **Cách chấm:** ghép từng từ của câu mẫu với từ nghe được theo khoảng cách phiên âm. Khoảng cách 0 là đúng, tới 0,34 là gần đúng, xa hơn là chưa đúng. Điểm là `(đúng + 0,5 × gần đúng) / tổng số từ`, làm tròn; từ thừa không trừ điểm. Từ không có phiên âm thì so theo chữ. Lượt mới đạt từ 80%.
- **Tiến độ:** `v` vẫn là 1. Lượt mới có `k: 2` (cách chấm) và `l.w` (chuỗi `c`/`s`/`m`, mỗi từ một chữ); `bp` giữ trạng thái đạt của bài cũ từ 75%. Bản ghi không có `k` là bài cũ và được tô màu bằng cách chấm cũ.
- **Khi nào dùng nhận diện dự phòng:** trình duyệt không có `SpeechRecognition`, hoặc từ chối nó. Lỗi mạng hay nhận dạng bị treo thì chỉ mời tải, không tự tải. Trình duyệt nhận dạng được thì không có yêu cầu nào tới `/public/speech-models/`.
- **Mô hình:** máy tính dùng `whisper-base.en` (khoảng 80 MB), máy cảm ứng hoặc ít bộ nhớ dùng `whisper-tiny.en` (khoảng 44 MB), giấy phép Apache-2.0. Trình duyệt giữ bản đã tải. Máy không chạy được, bản ghi im lặng hoặc quá 60 giây không có kết quả thì học viên gõ câu hoặc tự đánh giá.
- **Đổi mô hình:** sửa `packages/api/src/lib/speech-models.ts` (revision, kích thước, sha256, tên thư mục mới), rồi chạy `Sync Speech Models`. Tên thư mục phải đổi theo revision vì tệp được cache vĩnh viễn.
- **Kiểm thử trên Firefox:** dùng bản Firefox chính thức. Từ bản 160, Firefox desktop có `SpeechRecognition` nhưng nhận dạng im lặng cho tới khi gói ngôn ngữ được cài; ứng dụng nhận ra việc này sau lượt ghi đầu (không có sự kiện `start` và `SpeechRecognition.available()` trả `unavailable`) rồi chuyển sang Whisper. Nếu sau này Firefox chuyển từ tự tải sang mời tải thì xem lại hai dấu hiệu đó. Bản Firefox đi kèm Playwright thiếu bộ biên dịch WebAssembly tối ưu nên chậm hơn khoảng mười lần.
