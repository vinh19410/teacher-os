# Runbook: Seed Từ điển Anh–Việt Wiktionary (`dictionary_vi_entry`)

Tài liệu hướng dẫn cập nhật và nạp bảng từ điển Anh–Việt nội bộ `dictionary_vi_entry` trên SQLite local và Cloudflare D1 (staging / production), sử dụng trích xuất mở từ **Kaikki.org / vi.wiktionary.org**.

---

## 1. Bản quyền & Phạm vi Dữ liệu

- **Nguồn dữ liệu:** `https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz` (trích xuất từ Wiktionary tiếng Việt).
- **Giấy phép:** **Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)**.
- **Hiển thị ghi nguồn:** Popover Quick Dictionary hiển thị `"Nguồn: Từ điển Anh–Việt (Wiktionary, CC BY-SA 4.0)"` cho mọi kết quả `source: "wiktionary_vi"`.
- **An toàn CSP & Bảo mật:** Bộ ETL chỉ giữ từ chuẩn hoá, IPA, nghĩa tiếng Việt và ví dụ song ngữ EN–VI; **tuyệt đối không lưu URL audio/media bên thứ 3**.

---

## 2. Chạy trên SQLite Local (Alchemy Dev Stack)

1. Tắt dev stack (`pnpm dev` / `pnpm dev:server`) trước khi ghi để tránh khóa file SQLite.
2. Xác định file SQLite của D1 local (đã chạy migration `0133_dictionary_vi_entries.sql`):
   ```bash
   SQLITE_FILE=$(find packages/infra/.alchemy/local -path "*d1/*" -name "*.sqlite" ! -name "metadata.sqlite" | head -n 1)
   ```
3. Nạp snapshot kèm kiểm chứng:
   ```bash
   pnpm --filter @teacher-os/db exec tsx scripts/seed-wiktionary-vi.ts --file "$SQLITE_FILE" --if-needed --verify
   ```

---

## 3. Staging & Production (Cloudflare D1 REST API)

- **Staging:** Tự động chạy ở cuối workflow `.github/workflows/deploy-staging.yml` (`--if-needed --verify --public-logs`).
- **Production:** Chạy thủ công qua GitHub Actions workflow **`.github/workflows/seed-wiktionary-vi.yml`** sau khi migration `0133` đã được deploy:
  1. Chạy thử chế độ `dry-run` (mặc định) với `stage=prod` để kiểm tra trạng thái DB.
  2. Chạy chế độ `apply` với `stage=prod`, `if_needed=true` và gõ xác nhận **`prod`** vào ô `confirm_prod`.
- **Tính chất idempotent:** CLI luôn dùng `INSERT ... ON CONFLICT(word) DO UPDATE`. Nếu mất mạng giữa chừng, chỉ cần chạy lại cùng lệnh cho tới khi `Verify: OK`.

---

## 4. Làm mới Snapshot từ Kaikki.org

Khi muốn cập nhật phiên bản dữ liệu mới hơn từ Kaikki:
```bash
pnpm --filter @teacher-os/db exec tsx scripts/build-wiktionary-vi-seed.ts
pnpm --filter @teacher-os/db test
```
Sau khi commit `entries.ndjson.gz` và `manifest.json` mới, `source_version` (`kaikki-vi-<sha256_prefix>`) thay đổi sẽ tự động kích hoạt upsert trên các lần chạy `--if-needed` tiếp theo (dùng thêm `--prune` khi muốn xóa các mục từ không còn trong bản snapshot mới).
