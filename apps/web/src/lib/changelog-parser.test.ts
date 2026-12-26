import changelogRaw from "virtual:changelog-raw";
import { describe, expect, it } from "vitest";
import {
	CHANGELOG_CATEGORY_FILTERS,
	countChangelogByCategory,
	extractChangelogMonths,
	filterChangelogEntries,
	formatChangelogDate,
	formatChangelogMonth,
	type InlineToken,
	parseChangelog,
	tokenizeInlineMarkdown,
} from "./changelog-parser";

function flattenTokenText(tokens: InlineToken[]): string {
	return tokens
		.map((token) => {
			if (token.type === "bold" || token.type === "italic") {
				return flattenTokenText(token.children);
			}
			return token.value;
		})
		.join("");
}

describe("parseChangelog", () => {
	it("skips dev preamble, extra horizontal rules, and parses dates + 2-level bullets", () => {
		const sample = [
			"# Changelog",
			"",
			"Quy ước khi cập nhật:",
			"- Dòng hướng dẫn dev không được hiển thị",
			"",
			"---",
			"",
			"## 2026-12-05",
			"",
			"### Added",
			"- Tính năng A (#101)",
			"  - Chi tiết con 1",
			"  - Chi tiết con 2",
			"",
			"---",
			"",
			"## 2026-12-04",
			"",
			"### Fixed",
			"+- Sửa lỗi dấu cộng thừa (#99)",
		].join("\n");

		const entries = parseChangelog(sample);
		expect(entries).toHaveLength(2);
		expect(entries[0]).toMatchObject({
			date: "2026-12-05",
			month: "2026-12",
			itemCount: 1,
		});
		expect(entries[0]?.sections[0]).toMatchObject({
			category: "added",
			label: "Tính năng mới",
		});
		expect(entries[0]?.sections[0]?.items[0]).toMatchObject({
			text: "Tính năng A (#101)",
			subItems: ["Chi tiết con 1", "Chi tiết con 2"],
		});

		expect(entries[1]).toMatchObject({
			date: "2026-12-04",
			month: "2026-12",
			itemCount: 1,
		});
		expect(entries[1]?.sections[0]?.items[0]?.text).toBe(
			"Sửa lỗi dấu cộng thừa (#99)",
		);
	});

	it("normalizes all heading types and merges duplicate categories within the same day", () => {
		const sample = [
			"## 2026-09-25",
			"",
			"### Added",
			"- Mục thêm 1",
			"",
			"### Changed",
			"- Mục đổi 1",
			"",
			"### Added",
			"- Mục thêm 2",
			"",
			"### CI/Infra",
			"- CI pipeline",
			"",
			"### Docs",
			"- Tài liệu",
			"",
			"### Khác",
			"- Khác",
			"",
			"### Removed",
			"- Gỡ bỏ",
			"",
			"### Security",
			"- Bảo mật lạ",
		].join("\n");

		const [entry] = parseChangelog(sample);
		expect(entry).toBeDefined();
		const categories = entry?.sections.map((s) => s.category) ?? [];
		expect(new Set(categories).size).toBe(categories.length);
		expect(categories).toEqual(["added", "changed", "removed", "other"]);

		const added = entry?.sections.find((s) => s.category === "added");
		expect(added?.items.map((i) => i.text)).toEqual([
			"Mục thêm 1",
			"Mục thêm 2",
		]);

		const other = entry?.sections.find((s) => s.category === "other");
		expect(other?.label).toBe("Hạ tầng & khác");
		expect(other?.items.map((i) => i.text)).toEqual([
			"CI pipeline",
			"Tài liệu",
			"Khác",
			"Bảo mật lạ",
		]);
	});
});

describe("tokenizeInlineMarkdown", () => {
	it("handles CommonMark backslash inside code spans (line 91 regression)", () => {
		const tokens = tokenizeInlineMarkdown("escape `\\`/`%`/`_` xuống SQLite");
		const codeTokens = tokens
			.filter(
				(t): t is Extract<InlineToken, { type: "code" }> => t.type === "code",
			)
			.map((t) => t.value);
		expect(codeTokens).toEqual(["\\", "%", "_"]);
		expect(flattenTokenText(tokens)).toBe("escape \\/%/_ xuống SQLite");
	});

	it("handles escaped backticks and asterisks outside code spans (line 563 & 912)", () => {
		const tokens563 = tokenizeInlineMarkdown(
			"bổ sung class \\`grid gap-4\\` vào thẻ \\`<form>\\`",
		);
		expect(flattenTokenText(tokens563)).toBe(
			"bổ sung class `grid gap-4` vào thẻ `<form>`",
		);
		expect(tokens563.some((t) => t.type === "code")).toBe(false);

		const tokens912 = tokenizeInlineMarkdown(
			"theo cú pháp H5P *đáp án/alt* với escape \\*",
		);
		const italicToken = tokens912.find((t) => t.type === "italic");
		expect(italicToken).toBeDefined();
		expect(flattenTokenText(tokens912)).toBe(
			"theo cú pháp H5P đáp án/alt với escape *",
		);
	});

	it("parses bold titles containing nested inline code spans without leaking ** (lines 16 & 36)", () => {
		const line16 =
			"**Nút sao chép link (`apps/web`, `apps/e2e`):** bổ sung nút (#1154).";
		const tokens16 = tokenizeInlineMarkdown(line16);
		expect(tokens16[0]?.type).toBe("bold");
		if (tokens16[0]?.type === "bold") {
			expect(tokens16[0].children.some((c) => c.type === "code")).toBe(true);
		}
		expect(flattenTokenText(tokens16)).not.toContain("**");
		expect(
			tokens16.some((t) => t.type === "issueRef" && t.value === "(#1154)"),
		).toBe(true);

		const line36 =
			"**Index `due_at` và `due` trên `class_assignment`:** thêm index (#906, #1110).";
		const tokens36 = tokenizeInlineMarkdown(line36);
		expect(tokens36[0]?.type).toBe("bold");
		expect(flattenTokenText(tokens36)).not.toContain("**");
		expect(
			tokens36.some(
				(t) => t.type === "issueRef" && t.value === "(#906, #1110)",
			),
		).toBe(true);
	});

	it("does not turn cron expressions inside code spans into italics", () => {
		const tokens = tokenizeInlineMarkdown(
			"chạy cron `*/10 * * * *` mỗi 10 phút",
		);
		expect(tokens.some((t) => t.type === "italic")).toBe(false);
		expect(
			tokens.some((t) => t.type === "code" && t.value === "*/10 * * * *"),
		).toBe(true);
	});

	it("fails safe on unclosed markers and keeps HTML-like tags literal (XSS safe)", () => {
		const unclosed = tokenizeInlineMarkdown(
			"Văn bản `chưa đóng và **bold chưa đóng <script>alert(1)</script>",
		);
		const text = flattenTokenText(unclosed);
		expect(text).toContain("chưa đóng");
		expect(text).toContain("<script>alert(1)</script>");
	});
});

describe("changelog filtering, counts, months, and date formatting", () => {
	const md = [
		"## 2026-12-05",
		"### Added",
		"- Nút sao chép link từ vựng (#1148)",
		"### Fixed",
		"- Sửa lỗi Zoom API (#1031)",
		"## 2026-11-30",
		"### Changed",
		"- Cải tiến lịch dạy",
		"  - Hỗ trợ từ vựng theo lớp",
	].join("\n");
	const entries = parseChangelog(md);

	it("filters by Vietnamese accent-insensitive query (including subItems), category, and month", () => {
		expect(CHANGELOG_CATEGORY_FILTERS.map((f) => f.id)).toEqual([
			"all",
			"added",
			"changed",
			"fixed",
			"removed",
			"other",
		]);

		const byVocab = filterChangelogEntries(entries, { q: "tu vung" });
		expect(byVocab).toHaveLength(2);

		const byIssue = filterChangelogEntries(entries, { q: "#1031" });
		expect(byIssue).toHaveLength(1);
		expect(byIssue[0]?.date).toBe("2026-12-05");

		const combined = filterChangelogEntries(entries, {
			q: "tu vung",
			type: "added",
			month: "2026-12",
		});
		expect(combined).toHaveLength(1);
		expect(combined[0]?.sections[0]?.items).toHaveLength(1);
	});

	it("computes cross-filtered counts ignoring active type while respecting q and month", () => {
		const counts = countChangelogByCategory(entries, { month: "2026-12" });
		expect(counts).toEqual({
			all: 2,
			added: 1,
			changed: 0,
			fixed: 1,
			removed: 0,
			other: 0,
		});
	});

	it("extracts unique months and formats Vietnamese dates/months", () => {
		expect(extractChangelogMonths(entries)).toEqual(["2026-12", "2026-11"]);
		expect(formatChangelogDate("2026-12-05")).toBe("05/12/2026");
		expect(formatChangelogMonth("2026-12")).toBe("Tháng 12/2026");
	});
	it("skips empty date headings and merges duplicate date headings without duplicate keys", () => {
		const raw = [
			"## 2026-12-06",
			"",
			"### Added",
			"",
			"## 2026-12-05",
			"### Added",
			"- **Item one:** First entry.",
			"",
			"## 2026-12-05",
			"### Added",
			"- **Item two:** Duplicate date heading.",
			"### Fixed",
			"- **Fix one:** Same day fix.",
		].join("\n");

		const parsed = parseChangelog(raw);
		expect(parsed).toHaveLength(1);
		expect(parsed[0]?.date).toBe("2026-12-05");
		expect(parsed[0]?.itemCount).toBe(3);
		expect(parsed[0]?.sections.map((s) => s.category)).toEqual([
			"added",
			"fixed",
		]);
		expect(parsed[0]?.sections[0]?.items).toHaveLength(2);
	});
});

describe("real CHANGELOG.md smoke test", () => {
	it("parses all dates, sections, and edge-case lines cleanly", () => {
		const entries = parseChangelog(changelogRaw);
		expect(entries.length).toBeGreaterThanOrEqual(71);
		expect(entries[0]?.date >= "2026-12-05").toBe(true);
		expect(entries.at(-1)?.date).toBe("2026-08-15");

		const totalItems = entries.reduce((sum, e) => sum + e.itemCount, 0);
		expect(totalItems).toBeGreaterThanOrEqual(550);

		for (const entry of entries) {
			const cats = entry.sections.map((s) => s.category);
			expect(new Set(cats).size, `Duplicate category in ${entry.date}`).toBe(
				cats.length,
			);
			for (const sec of entry.sections) {
				for (const item of sec.items) {
					const tokens = tokenizeInlineMarkdown(item.text);
					expect(tokens.length).toBeGreaterThan(0);
					if (item.text.startsWith("**") && item.text.includes(":**")) {
						expect(
							tokens[0]?.type,
							`Expected bold lead in ${entry.date}: ${item.text.slice(0, 60)}`,
						).toBe("bold");
					}
					for (const sub of item.subItems) {
						expect(tokenizeInlineMarkdown(sub).length).toBeGreaterThan(0);
					}
				}
			}
		}

		const oct31 = entries.find((e) => e.date === "2026-10-31");
		expect(oct31).toBeDefined();
		const has524 = oct31?.sections.some((s) =>
			s.items.some((i) => i.text.includes("#524")),
		);
		expect(has524).toBe(true);
	});
});
