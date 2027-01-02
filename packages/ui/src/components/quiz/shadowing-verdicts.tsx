import type { ShadowingWordToken } from "@teacher-os/api/lib/shadowing";
import type {
	ShadowingVerdictView,
	ShadowingWordVerdict,
} from "@teacher-os/api/lib/shadowing-phonetic";
import { cn } from "@teacher-os/ui/lib/utils";

/** Màu của từng trạng thái; gần đúng và chưa đúng còn khác nhau ở kiểu gạch chân. */
export const SHADOWING_VERDICT_CLASS: Record<ShadowingWordVerdict, string> = {
	correct: "bg-verdict-correct-soft text-verdict-correct",
	similar:
		"bg-warn-soft text-foreground underline decoration-2 decoration-dashed decoration-warn underline-offset-4",
	missing:
		"bg-verdict-wrong-soft text-verdict-wrong underline decoration-verdict-wrong/40 underline-offset-4",
};

const VERDICT_LABEL: Record<ShadowingWordVerdict, string> = {
	correct: "Đúng",
	similar: "Gần đúng (nửa điểm)",
	missing: "Chưa đúng",
};

/** Trạng thái đọc cho trình đọc màn hình; từ đúng không cần nói gì thêm. */
export function ShadowingVerdictHint({
	verdict,
}: {
	verdict: ShadowingWordVerdict | undefined;
}) {
	if (!verdict || verdict === "correct") return null;
	return (
		<span className="sr-only">
			{verdict === "similar" ? " (gần đúng)" : " (chưa đúng)"}
		</span>
	);
}

export interface ShadowingVerdictNotesProps {
	tokens: readonly ShadowingWordToken[];
	view: ShadowingVerdictView;
	className?: string;
}

const EDGE_PUNCTUATION = /^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu;

/** Chú giải màu và phần giải thích các từ lệch, dùng chung cho học viên và giáo viên. */
export function ShadowingVerdictNotes({
	tokens,
	view,
	className,
}: ShadowingVerdictNotesProps) {
	const wordsWith = (verdict: ShadowingWordVerdict) =>
		tokens.filter((token) => view.byIndex.get(token.index) === verdict);
	const similar = wordsWith("similar");
	const missing = wordsWith("missing");
	const shown = (["correct", "similar", "missing"] as const).filter(
		(verdict) => wordsWith(verdict).length > 0,
	);
	const display = (token: ShadowingWordToken) =>
		token.raw.replace(EDGE_PUNCTUATION, "");

	return (
		<div
			data-slot="shadowing-verdict-notes"
			className={cn("space-y-2 text-muted-foreground text-xs", className)}
		>
			<ul
				aria-label="Chú giải màu"
				className="flex flex-wrap items-center gap-x-3 gap-y-1.5"
			>
				{shown.map((verdict) => (
					<li
						key={verdict}
						className={cn(
							"rounded px-1 py-0.5",
							SHADOWING_VERDICT_CLASS[verdict],
						)}
					>
						{VERDICT_LABEL[verdict]}
					</li>
				))}
			</ul>

			{similar.length > 0 ? (
				<div>
					<p className="font-medium text-foreground">Từ gần đúng</p>
					<ul className="mt-1 space-y-1">
						{similar.map((token) => {
							const detail = view.details.find(
								(item) => item.index === token.index,
							);
							return (
								<li key={token.index} data-slot="similar-word">
									<span lang="en" className="font-medium text-foreground">
										{display(token)}
									</span>
									{detail ? (
										<>
											{": cần "}
											<span className="text-foreground">
												/{detail.expectedIpa}/
											</span>
											{", nghe được "}
											<span lang="en">«{detail.heard}»</span>{" "}
											<span className="text-foreground">
												/{detail.heardIpa}/
											</span>
											{detail.reason === "vowel" ? ", lệch nguyên âm" : null}
											{detail.reason === "consonant" ? ", lệch phụ âm" : null}
										</>
									) : null}
								</li>
							);
						})}
					</ul>
				</div>
			) : null}

			{missing.length > 0 ? (
				<p>
					Từ cần chú ý:{" "}
					<span lang="en" className="font-medium text-verdict-wrong">
						{missing.map(display).join(", ")}
					</span>
				</p>
			) : null}

			{view.extras.length > 0 ? (
				<p>
					Từ thừa so với câu mẫu (không trừ điểm):{" "}
					<span lang="en" className="text-foreground">
						{view.extras.join(", ")}
					</span>
				</p>
			) : null}
		</div>
	);
}
