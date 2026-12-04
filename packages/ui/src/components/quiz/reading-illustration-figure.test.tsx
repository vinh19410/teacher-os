import { QuizReadingSplitLayout } from "@teacher-os/ui/components/quiz/quiz-reading-layout";
import { ReadingIllustrationFigure } from "@teacher-os/ui/components/quiz/reading-illustration-figure";
import { STUDY_PACK_IMAGE_REGISTRY } from "@teacher-os/ui/lib/study-pack-images";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(cleanup);

const BUNDLED_PATH =
	"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";

describe("ReadingIllustrationFigure", () => {
	it("renders bundled static study-pack image without external referrerPolicy", () => {
		render(
			<ReadingIllustrationFigure
				imageUrl={BUNDLED_PATH}
				alt="Hình minh hoạ bài đọc Disney"
			/>,
		);
		const img = screen.getByRole("img", {
			name: "Hình minh hoạ bài đọc Disney",
		});
		expect(img.getAttribute("src")).toBe(
			STUDY_PACK_IMAGE_REGISTRY[BUNDLED_PATH],
		);
		expect(img.getAttribute("referrerpolicy")).toBeNull();
	});

	it("renders external https:// image with referrerPolicy='no-referrer'", () => {
		const url = "https://cdn.example.com/disney-park.webp";
		render(
			<ReadingIllustrationFigure imageUrl={url} alt="Hình minh hoạ bài đọc" />,
		);
		const img = screen.getByRole("img", { name: "Hình minh hoạ bài đọc" });
		expect(img.getAttribute("src")).toBe(url);
		expect(img.getAttribute("referrerpolicy")).toBe("no-referrer");
	});

	it("returns null for unregistered, empty, or unsafe imageUrl", () => {
		const { container: emptyContainer } = render(
			<ReadingIllustrationFigure imageUrl="" />,
		);
		expect(emptyContainer.innerHTML).toBe("");

		const { container: badContainer } = render(
			<ReadingIllustrationFigure imageUrl="/study-pack-images/missing/x.webp" />,
		);
		expect(badContainer.innerHTML).toBe("");
	});

	it("hides cleanly on image load error and resets when imageUrl changes", () => {
		const { rerender, queryByRole } = render(
			<ReadingIllustrationFigure
				imageUrl="https://cdn.example.com/broken.webp"
				alt="Minh hoạ lỗi"
			/>,
		);
		const img = screen.getByRole("img", { name: "Minh hoạ lỗi" });
		fireEvent.error(img);
		expect(queryByRole("img")).toBeNull();

		rerender(
			<ReadingIllustrationFigure imageUrl={BUNDLED_PATH} alt="Minh hoạ mới" />,
		);
		expect(screen.getByRole("img", { name: "Minh hoạ mới" })).toBeTruthy();
	});
});

describe("QuizReadingSplitLayout with illustrationUrl", () => {
	it("places illustration above passage text and outside passage-content container", () => {
		const { container } = render(
			<QuizReadingSplitLayout
				passage="<p>The Walt Disney Company on Yas Island.</p>"
				illustrationUrl={BUNDLED_PATH}
				illustrationAlt="Hình minh hoạ Buổi 1 — Disney will open theme park in Middle East"
				navigator={<div>Nav</div>}
				annotations={{ mode: "readonly", items: [] }}
			>
				<div>Questions</div>
			</QuizReadingSplitLayout>,
		);

		const img = screen.getByRole("img", {
			name: "Hình minh hoạ Buổi 1 — Disney will open theme park in Middle East",
		});
		const passageContent = container.querySelector(
			'[data-testid="reading-passage-content"]',
		) as HTMLElement;
		expect(passageContent).toBeTruthy();
		expect(passageContent.contains(img)).toBe(false);
	});
});
