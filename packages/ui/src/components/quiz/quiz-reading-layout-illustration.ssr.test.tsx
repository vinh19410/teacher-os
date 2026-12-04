// @vitest-environment node
import { QuizReadingSplitLayout } from "@teacher-os/ui/components/quiz/quiz-reading-layout";
import { STUDY_PACK_IMAGE_REGISTRY } from "@teacher-os/ui/lib/study-pack-images";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

const BUNDLED_PATH =
	"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp";

describe("QuizReadingSplitLayout SSR with illustrationUrl", () => {
	it("renders illustration cleanly during server rendering without crashing", () => {
		const html = renderToString(
			<QuizReadingSplitLayout
				passage="<p>Disney on Yas Island.</p>"
				illustrationUrl={BUNDLED_PATH}
				illustrationAlt="Hình minh hoạ bài đọc Disney"
				navigator={<div>Nav</div>}
			>
				<div>Questions</div>
			</QuizReadingSplitLayout>,
		);

		expect(html).toContain("<img");
		expect(html).toContain('alt="Hình minh hoạ bài đọc Disney"');
		expect(html).toContain(STUDY_PACK_IMAGE_REGISTRY[BUNDLED_PATH] ?? "");
	});

	it("omits illustration figure when illustrationUrl is unregistered", () => {
		const html = renderToString(
			<QuizReadingSplitLayout
				passage="<p>Plain reading.</p>"
				illustrationUrl="/study-pack-images/non-existent/foo.webp"
				navigator={<div>Nav</div>}
			>
				<div>Questions</div>
			</QuizReadingSplitLayout>,
		);

		expect(html).not.toContain("<img");
	});
});
