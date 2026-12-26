// @vitest-environment jsdom
import {
	computeLastEvidenceEndById,
	evidenceSpanId,
} from "@teacher-os/ui/lib/evidence-highlights";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvidencePassageBody } from "./evidence-passage-body";

afterEach(() => {
	cleanup();
});

describe("EvidencePassageBody", () => {
	it("render highlight bắc qua thẻ inline <em> và đặt nút Câu N làm sibling ngoài </mark>", () => {
		const onSelect = vi.fn();
		const evId = evidenceSpanId("passage", 1, 0);
		const { container } = render(
			<EvidencePassageBody
				text="<p>In <em>Bringing Up Baby</em>, dialogue underscores key themes.</p>"
				showToggle
				evidenceHighlights={[
					{
						id: evId,
						questionIndex: 1,
						questionNumber: 2,
						quote: "Bringing Up Baby, dialogue underscores",
						source: "passage",
					},
				]}
				onSelectEvidenceQuestion={onSelect}
			/>,
		);

		const marks = container.querySelectorAll("mark.evidence-hl");
		expect(marks.length).toBe(2);
		for (const mark of marks) {
			expect(mark.getAttribute("data-evidence-ids")).toBe(evId);
			expect(
				mark.querySelector('[data-testid="evidence-question-badge"]'),
			).toBeNull();
		}

		const badges = screen.getAllByTestId("evidence-question-badge");
		expect(badges).toHaveLength(1);
		expect(badges[0]?.textContent).toBe("Câu 2");
		const firstBadge = badges[0];
		if (!firstBadge) throw new Error("Missing badge");
		fireEvent.click(firstBadge);
		expect(onSelect).toHaveBeenCalledWith(1);
	});

	it("tự bật lại toggle 'Dẫn chứng đáp án' khi bị tắt rồi cuộn tới mark khi activeEvidence đổi", () => {
		const evId = evidenceSpanId("passage", 0, 0);
		const scrollSpy = vi.fn();
		const origScroll = HTMLElement.prototype.scrollIntoView;
		HTMLElement.prototype.scrollIntoView = scrollSpy;
		try {
			const targets = [
				{
					id: evId,
					questionIndex: 0,
					questionNumber: 1,
					quote: "underscores key themes",
					source: "passage" as const,
				},
			];
			const { rerender, container } = render(
				<EvidencePassageBody
					text="<p>The dialogue underscores key themes in comedy.</p>"
					showToggle
					evidenceHighlights={targets}
					activeEvidence={null}
				/>,
			);

			const toggle = screen.getByTestId("toggle-evidence-highlights");
			fireEvent.click(toggle);
			expect(toggle.getAttribute("aria-pressed")).toBe("false");
			expect(container.querySelectorAll("mark.evidence-hl")).toHaveLength(0);

			rerender(
				<EvidencePassageBody
					text="<p>The dialogue underscores key themes in comedy.</p>"
					showToggle
					evidenceHighlights={targets}
					activeEvidence={{
						id: evId,
						source: "passage",
						questionIndex: 0,
						quote: "underscores key themes",
						scrollSeq: 1,
					}}
				/>,
			);

			expect(toggle.getAttribute("aria-pressed")).toBe("true");
			const activeMark = container.querySelector(
				'mark.evidence-hl[data-active="true"]',
			);
			expect(activeMark).not.toBeNull();
			expect(scrollSpy).toHaveBeenCalledTimes(1);
		} finally {
			HTMLElement.prototype.scrollIntoView = origScroll;
		}
	});

	it("fallback sạch sang RichTextBody khi chạy SSR không có DOMParser", () => {
		const origParser = globalThis.DOMParser;
		// @ts-expect-error test SSR fallback
		globalThis.DOMParser = undefined;
		try {
			const html = renderToStaticMarkup(
				<EvidencePassageBody
					text="<p>Safe <strong>fallback</strong> text.</p>"
					evidenceHighlights={[
						{
							id: "ev-passage-q0-r0",
							questionIndex: 0,
							questionNumber: 1,
							quote: "Safe fallback",
							source: "passage",
						},
					]}
				/>,
			);
			expect(html).toContain("<strong>fallback</strong>");
			expect(html).not.toContain("&lt;p&gt;");
		} finally {
			globalThis.DOMParser = origParser;
		}
	});

	it("giữ import computeLastEvidenceEndById nhất quán", () => {
		expect(typeof computeLastEvidenceEndById).toBe("function");
	});

	it("chặn điều hướng <a> cha khi bấm badge Câu N bên trong liên kết", () => {
		const onSelect = vi.fn();
		const parentReactClick = vi.fn();
		const docClickSpy = vi.fn();
		const evId = evidenceSpanId("passage", 0, 0);
		document.addEventListener("click", docClickSpy);
		try {
			const { container } = render(
				// biome-ignore lint/a11y/noStaticElementInteractions: test React event propagation wrapper
				<div onClick={parentReactClick} onKeyDown={vi.fn()}>
					<EvidencePassageBody
						text='<p><a href="https://example.com/resource" target="_blank" rel="noopener noreferrer">Read full notes here</a> now.</p>'
						evidenceHighlights={[
							{
								id: evId,
								questionIndex: 0,
								questionNumber: 1,
								quote: "full notes",
								source: "passage",
							},
						]}
						onSelectEvidenceQuestion={onSelect}
					/>
				</div>,
			);
			const anchor = container.querySelector("a");
			expect(anchor).not.toBeNull();
			expect(anchor?.querySelector("button")).toBeNull();

			const badge = screen.getByTestId("evidence-question-badge");
			expect(badge.tagName.toLowerCase()).toBe("span");
			const clickEv = new MouseEvent("click", {
				bubbles: true,
				cancelable: true,
			});
			expect(fireEvent(badge, clickEv)).toBe(false);
			expect(clickEv.defaultPrevented).toBe(true);
			expect(parentReactClick).not.toHaveBeenCalled();
			expect(docClickSpy).not.toHaveBeenCalled();
			expect(onSelect).toHaveBeenCalledWith(0);

			const enterEv = new KeyboardEvent("keydown", {
				key: "Enter",
				bubbles: true,
				cancelable: true,
			});
			expect(fireEvent(badge, enterEv)).toBe(false);
			expect(enterEv.defaultPrevented).toBe(true);
			expect(onSelect).toHaveBeenCalledTimes(2);
		} finally {
			document.removeEventListener("click", docClickSpy);
		}
	});
});
