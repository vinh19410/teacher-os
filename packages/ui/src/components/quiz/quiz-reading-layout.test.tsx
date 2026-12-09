import { QuizReadingSplitLayout } from "@teacher-os/ui/components/quiz/quiz-reading-layout";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

describe("QuizReadingSplitLayout — reading split-pane (#286)", () => {
	function renderLayout(node?: React.ReactNode, fillParent?: boolean) {
		return renderToStaticMarkup(
			<QuizReadingSplitLayout
				passage="<p>Đoạn đọc bên trái.</p>"
				navigator={node ?? <footer data-testid="nav" />}
				fillParent={fillParent}
			>
				<p>paper</p>
			</QuizReadingSplitLayout>,
		);
	}

	it("render 2 section aria-label Bài đọc / Bài làm với passage ở pane trái", () => {
		const html = renderLayout();
		expect(html).toContain('aria-label="Bài đọc"');
		expect(html).toContain('aria-label="Bài làm"');
		expect(html.indexOf("Đoạn đọc bên trái.")).toBeLessThan(
			html.indexOf('aria-label="Bài làm"'),
		);
	});

	it("mỗi pane có thanh cuộn riêng ở lg (overflow-y-auto) + wrapper khoá chiều cao khớp header", () => {
		const html = renderLayout();
		expect(html).toMatch(/lg:overflow-y-auto/g);
		expect(html).toContain("lg:h-[calc(100svh-3.5rem)]");
		expect(html).toContain("lg:grid-cols-2");
	});

	it("giữ testid trên đúng phần tử cuộn của từng pane", () => {
		const html = renderLayout();
		const passageTag = html.match(
			/<section[^>]*reading-passage-pane[^>]*>/,
		)?.[0];
		const workTag = html.match(/<div[^>]*reading-work-pane[^>]*>/)?.[0];
		expect(passageTag).toContain("lg:overflow-y-auto");
		expect(workTag).toContain("lg:overflow-y-auto");
	});

	it("navigator nằm ngoài pane bài làm, là anh em của grid 2 pane (full-width)", () => {
		const html = renderLayout();
		const navIndex = html.indexOf('<footer data-testid="nav"');
		const lastSectionClose = html.lastIndexOf("</section>");
		// Sau section "Bài làm" chỉ còn đúng thẻ đóng grid rồi tới navigator.
		expect(html.slice(lastSectionClose, navIndex)).toBe("</section></div>");
		expect(navIndex).toBeGreaterThan(lastSectionClose);
		expect(html.endsWith("</footer></div>")).toBe(true);
	});

	it("dưới lg hai pane xếp chồng — không khoá chiều cao/overflow ở mobile", () => {
		const html = renderLayout();
		// overflow/height chỉ bật ở lg: — class cứng (không prefix) không tồn tại.
		expect(html).not.toMatch(/[^:]overflow-y-auto/);
		expect(html).not.toMatch(/[^:]h-\[calc/);
	});

	it("fillParent: wrapper chiếm h-full parent thay vì calc viewport (#433 RT13)", () => {
		const html = renderLayout(undefined, true);
		expect(html).toContain("lg:h-full");
		expect(html).toContain("lg:min-h-0");
		expect(html).not.toContain("lg:h-[calc(100svh-3.5rem)]");
		// fillParent không đụng pane/navigator — cấu trúc render như cũ.
		expect(html).toContain('aria-label="Bài đọc"');
		expect(html.endsWith("</footer></div>")).toBe(true);
	});

	it("annotations prop giữ nguyên cấu trúc split-pane, không phát sinh overflow-y-auto trần và giữ navigator ngoài grid", () => {
		const html = renderToStaticMarkup(
			<QuizReadingSplitLayout
				passage="<p>Đoạn đọc có công cụ tô sáng.</p>"
				navigator={<footer data-testid="nav" />}
				annotations={{
					mode: "edit",
					items: [{ id: "hl-1", start: 0, end: 8, note: "Lưu ý" }],
				}}
			>
				<p>paper</p>
			</QuizReadingSplitLayout>,
		);
		expect(html).toContain('aria-label="Bài đọc"');
		expect(html).toContain('data-testid="reading-passage-pane"');
		expect(html).toContain('data-highlight-id="hl-1"');
		expect(html).not.toMatch(/[^:]overflow-y-auto/);
		expect(html.endsWith("</footer></div>")).toBe(true);
	});

	it("khi không có annotations nhưng có evidenceHighlights vẫn giữ không phát sinh overflow-y-auto trần", () => {
		const html = renderToStaticMarkup(
			<QuizReadingSplitLayout
				passage="<p>Đoạn đọc fallback có dẫn chứng.</p>"
				navigator={<footer data-testid="nav" />}
				evidenceHighlights={[
					{
						id: "ev-passage-q0-r0",
						questionIndex: 0,
						questionNumber: 1,
						quote: "fallback có dẫn chứng",
						source: "passage",
					},
				]}
			>
				<p>paper</p>
			</QuizReadingSplitLayout>,
		);
		expect(html).not.toMatch(/[^:]overflow-y-auto/);
		expect(html.endsWith("</footer></div>")).toBe(true);
	});
});
