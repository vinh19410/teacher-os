// @vitest-environment jsdom
import { evidenceSpanId } from "@teacher-os/ui/lib/evidence-highlights";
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
