// @vitest-environment jsdom
import { StudyAnnotationProvider } from "@teacher-os/ui/components/quiz/study-annotation-context";
import {
	type ActiveEvidenceFocus,
	evidenceSpanId,
} from "@teacher-os/ui/lib/evidence-highlights";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TranscriptBody } from "./transcript-body";

afterEach(() => {
	cleanup();
});

describe("TranscriptBody evidence highlighting", () => {
	it("khớp trích dẫn có prefix Speaker 1: Agent: và bắc qua đoạn monologue bị split", () => {
		const longSentence1 =
			"Welcome to the student housing office where we help new arrivals settle in cleanly and review every accommodation form before orientation begins in autumn.";
		const longSentence2 =
			"After submitting the deposit slip you will receive two sets of mailbox keys alongside the laundry card.";
		const longSentence3 =
			"Remember that bicycle storage permits are issued separately at the security desk near Gate B.";
		const longSentence4 =
			"All utilities including fiber internet are bundled inside the monthly rent without seasonal surcharges.";
		const longSentence5 =
			"Quiet hours begin at ten o clock every weeknight across the entire courtyard building.";
		const longSentence6 =
			"Maintenance requests submitted online before noon are usually completed on the very same afternoon.";

		const raw = [
			"Speaker 1: Agent: Good morning. How can I help today?",
			`Speaker 2: Student: ${[longSentence1, longSentence2, longSentence3, longSentence4, longSentence5, longSentence6].join(" ")}`,
		].join("\n");

		const onSelect = vi.fn();
		const { container } = render(
			<TranscriptBody
				text={raw}
				onSelectEvidenceQuestion={onSelect}
				evidenceHighlights={[
					{
						id: evidenceSpanId("transcript", 0, 0),
						questionIndex: 0,
						questionNumber: 1,
						quote: "Speaker 1: Agent: Good morning.",
						source: "transcript",
					},
					{
						id: evidenceSpanId("transcript", 1, 0),
						questionIndex: 1,
						questionNumber: 2,
						quote:
							"All utilities including fiber internet are bundled inside the monthly rent without seasonal surcharges. Quiet hours begin at ten o clock",
						source: "transcript",
					},
				]}
			/>,
		);

		const marks = container.querySelectorAll("mark.evidence-hl");
		expect(marks.length).toBeGreaterThanOrEqual(2);
		expect(marks[0]?.textContent).toBe("Good morning.");

		const badges = screen.getAllByTestId("evidence-question-badge");
		expect(badges.map((b) => b.textContent)).toEqual(["Câu 1", "Câu 2"]);
		const secondBadge = badges[1];
		expect(secondBadge).toBeDefined();
		if (secondBadge) {
			fireEvent.click(secondBadge);
		}
		expect(onSelect).toHaveBeenCalledWith(1);
	});

	it("nhánh HTML ủy quyền sang EvidencePassageBody có speaker prefix strip", () => {
		const { container } = render(
			<TranscriptBody
				text="<p><strong>Speaker 1:</strong> You can borrow up to six reference books.</p>"
				evidenceHighlights={[
					{
						id: evidenceSpanId("transcript", 0, 0),
						questionIndex: 0,
						questionNumber: 1,
						quote: "You can borrow up to six reference books.",
						source: "transcript",
					},
				]}
			/>,
		);
		const mark = container.querySelector("mark.evidence-hl");
		expect(mark?.textContent).toBe("You can borrow up to six reference books.");
	});
});

describe("TranscriptBody evidence highlighting inside StudyAnnotationProvider (DEFECT-W3-01)", () => {
	it("(a) giữ khớp dẫn chứng bắc qua 2 đoạn monologue và sinh đúng 1 badge Câu N", () => {
		const longSentence1 =
			"Welcome to the student housing office where we help new arrivals settle in cleanly and review every accommodation form before orientation begins in autumn.";
		const longSentence2 =
			"After submitting the deposit slip you will receive two sets of mailbox keys alongside the laundry card.";
		const longSentence3 =
			"Remember that bicycle storage permits are issued separately at the security desk near Gate B.";
		const longSentence4 =
			"All utilities including fiber internet are bundled inside the monthly rent without seasonal surcharges.";
		const longSentence5 =
			"Quiet hours begin at ten o clock every weeknight across the entire courtyard building.";
		const longSentence6 =
			"Maintenance requests submitted online before noon are usually completed on the very same afternoon.";

		const raw = [
			"Speaker 1: Agent: Good morning. How can I help today?",
			`Speaker 2: Student: ${[longSentence1, longSentence2, longSentence3, longSentence4, longSentence5, longSentence6].join(" ")}`,
		].join("\n");

		const onSelect = vi.fn();
		const spanId = evidenceSpanId("transcript", 1, 0);
		const { container } = render(
			<StudyAnnotationProvider mode="readonly">
				<TranscriptBody
					text={raw}
					onSelectEvidenceQuestion={onSelect}
					evidenceHighlights={[
						{
							id: evidenceSpanId("transcript", 0, 0),
							questionIndex: 0,
							questionNumber: 1,
							quote: "Speaker 1: Agent: Good morning.",
							source: "transcript",
						},
						{
							id: spanId,
							questionIndex: 1,
							questionNumber: 2,
							quote:
								"All utilities including fiber internet are bundled inside the monthly rent without seasonal surcharges. Quiet hours begin at ten o clock",
							source: "transcript",
						},
					]}
				/>
			</StudyAnnotationProvider>,
		);

		// Monologue của Speaker 2 bị tách thành >= 2 đoạn <p>, và dẫn chứng Câu 2 trải qua cả 2 đoạn.
		const turns = screen.getAllByTestId("transcript-turn");
		expect(turns).toHaveLength(2);
		const studentParagraphs = turns[1]?.querySelectorAll("p") ?? [];
		expect(studentParagraphs.length).toBeGreaterThanOrEqual(2);

		const crossMarks = container.querySelectorAll(
			`mark.evidence-hl[data-evidence-ids="${spanId}"]`,
		);
		expect(crossMarks.length).toBe(2);
		const joinedCrossText = Array.from(crossMarks)
			.map((m) => m.textContent ?? "")
			.join(" ");
		expect(joinedCrossText).toContain("All utilities including fiber internet");
		expect(joinedCrossText).toContain("Quiet hours begin at ten o clock");

		const badges = screen.getAllByTestId("evidence-question-badge");
		expect(badges.map((b) => b.textContent)).toEqual(["Câu 1", "Câu 2"]);

		const secondBadge = badges[1];
		expect(secondBadge).toBeDefined();
		if (secondBadge) {
			fireEvent.click(secondBadge);
		}
		expect(onSelect).toHaveBeenCalledWith(1);
	});

	it("(b) cụm từ lặp ở 2 lượt thoại chỉ highlight và sinh đúng 1 badge tại vị trí khớp ngữ cảnh", () => {
		const raw = [
			"Speaker 1: Receptionist: The library opens at nine o clock for visitors.",
			"Speaker 2: Guide: Our robotics workshop starts after lunch, and the library opens at nine o clock for members.",
		].join("\n");

		const { container } = render(
			<StudyAnnotationProvider mode="readonly">
				<TranscriptBody
					text={raw}
					evidenceHighlights={[
						{
							id: evidenceSpanId("transcript", 0, 0),
							questionIndex: 0,
							questionNumber: 1,
							quote: "the library opens at nine o clock",
							source: "transcript",
							contextText: "robotics workshop members after lunch",
						},
					]}
				/>
			</StudyAnnotationProvider>,
		);

		const marks = container.querySelectorAll("mark.evidence-hl");
		expect(marks).toHaveLength(1);
		expect(marks[0]?.textContent?.toLowerCase()).toBe(
			"the library opens at nine o clock",
		);

		const turns = screen.getAllByTestId("transcript-turn");
		expect(turns).toHaveLength(2);
		expect(turns[0]?.querySelectorAll("mark.evidence-hl")).toHaveLength(0);
		expect(turns[1]?.querySelectorAll("mark.evidence-hl")).toHaveLength(1);

		const badges = screen.getAllByTestId("evidence-question-badge");
		expect(badges).toHaveLength(1);
		expect(badges[0]?.textContent).toBe("Câu 1");
		expect(turns[1]?.contains(badges[0] as Node)).toBe(true);
	});

	it("(c) nhánh HTML transcript có nút toggle 'Dẫn chứng đáp án' và gọi scrollIntoView khi focus activeEvidence", () => {
		const origScroll = HTMLElement.prototype.scrollIntoView;
		const scrollSpy = vi.fn();
		HTMLElement.prototype.scrollIntoView = scrollSpy;

		const evId = evidenceSpanId("transcript", 0, 0);
		const highlights = [
			{
				id: evId,
				questionIndex: 0,
				questionNumber: 1,
				quote: "You can borrow up to six reference books.",
				source: "transcript" as const,
			},
		];
		const htmlTranscript =
			"<p><strong>Speaker 1:</strong> You can borrow up to six reference books.</p>";

		try {
			const { container, rerender } = render(
				<StudyAnnotationProvider mode="readonly">
					<TranscriptBody
						text={htmlTranscript}
						evidenceHighlights={highlights}
						transcriptOpen={false}
						activeEvidence={null}
					/>
				</StudyAnnotationProvider>,
			);

			const toggleBtn = screen.getByTestId("toggle-evidence-highlights");
			expect(toggleBtn.textContent).toContain("Dẫn chứng đáp án");
			expect(toggleBtn.getAttribute("aria-pressed")).toBe("true");
			expect(container.querySelectorAll("mark.evidence-hl")).toHaveLength(1);

			// Tắt dẫn chứng bằng nút toggle -> ẩn highlight & badge
			fireEvent.click(toggleBtn);
			expect(toggleBtn.getAttribute("aria-pressed")).toBe("false");
			expect(container.querySelectorAll("mark.evidence-hl")).toHaveLength(0);

			// Focus activeEvidence khi <details> transcript vẫn đang đóng -> tự bật lại dẫn chứng nhưng chờ transcriptOpen=true mới cuộn
			const focus: ActiveEvidenceFocus = {
				id: evId,
				source: "transcript",
				questionIndex: 0,
				quote: "You can borrow up to six reference books.",
				scrollSeq: 1,
			};
			rerender(
				<StudyAnnotationProvider mode="readonly">
					<TranscriptBody
						text={htmlTranscript}
						evidenceHighlights={highlights}
						transcriptOpen={false}
						activeEvidence={focus}
					/>
				</StudyAnnotationProvider>,
			);
			expect(toggleBtn.getAttribute("aria-pressed")).toBe("true");
			expect(container.querySelectorAll("mark.evidence-hl")).toHaveLength(1);
			expect(scrollSpy).not.toHaveBeenCalled();

			// Khi <details> transcript mở (transcriptOpen=true) -> cuộn ngay tới dẫn chứng
			rerender(
				<StudyAnnotationProvider mode="readonly">
					<TranscriptBody
						text={htmlTranscript}
						evidenceHighlights={highlights}
						transcriptOpen
						activeEvidence={focus}
					/>
				</StudyAnnotationProvider>,
			);
			expect(scrollSpy).toHaveBeenCalledTimes(1);
			expect(scrollSpy).toHaveBeenCalledWith({
				behavior: "smooth",
				block: "center",
			});
		} finally {
			HTMLElement.prototype.scrollIntoView = origScroll;
		}
	});
});
