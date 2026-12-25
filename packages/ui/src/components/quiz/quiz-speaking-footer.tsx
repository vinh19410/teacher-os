import { SPEAKING_MEDIA_MAX_FILES } from "@teacher-os/api/contracts";
import type { ReactNode } from "react";

/**
 * Footer sticky của take screen Speaking (#305) — cùng khung + testid với
 * `QuizNavigator`/`QuizEssayFooter` (helper e2e `openPaper` chờ
 * `navigator-progress`), thay navigator số câu bằng trạng thái file bài nói.
 */
export function QuizSpeakingFooter({
	hasMedia,
	mediaCount,
	inFlightCount,
}: {
	hasMedia: boolean;
	mediaCount?: number;
	inFlightCount?: number;
}) {
	const savedCount = mediaCount ?? (hasMedia ? 1 : 0);
	const activeInFlight = Math.max(0, inFlightCount ?? 0);

	let content: ReactNode;
	if (activeInFlight > 0 && savedCount === 0) {
		content = (
			<span className="font-medium text-foreground">
				{`Đang tải lên ${activeInFlight} file…`}
			</span>
		);
	} else if (activeInFlight > 0 && savedCount > 0) {
		content = (
			<span className="font-medium text-foreground">
				{`Đang tải lên (${savedCount}/${SPEAKING_MEDIA_MAX_FILES} file đã xong)…`}
			</span>
		);
	} else if (savedCount > 0) {
		content = (
			<span className="font-medium text-foreground">
				{mediaCount === undefined
					? "Đã tải file bài nói"
					: `Đã tải file bài nói (${savedCount}/${SPEAKING_MEDIA_MAX_FILES})`}
			</span>
		);
	} else {
		content = "Chưa tải file bài nói";
	}

	return (
		<footer className="sticky bottom-0 z-20 border-border border-t bg-background/95 backdrop-blur">
			<div className="mx-auto w-full max-w-[720px] px-4 py-3">
				<p
					data-testid="navigator-progress"
					className="text-[13px] text-muted-foreground"
				>
					{content}
				</p>
			</div>
		</footer>
	);
}
