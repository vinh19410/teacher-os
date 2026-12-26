import { tokenizeSpeakingChunk } from "@teacher-os/api/lib/speaking-word-bank";
import { cn } from "@teacher-os/ui/lib/utils";
import { useId } from "react";

export interface SpeakingWordBankCardProps {
	chunks: readonly string[];
	title?: string;
	subtitle?: string;
	countUnit?: string;
	testId?: string;
	className?: string;
}

/**
 * Displays suggested chunks or words in distinct amber highlight chips so
 * students can scan phrases immediately without confusing them with prose
 * instructions or teacher grading notes.
 */
export function SpeakingWordBankCard({
	chunks,
	title = "Chunks gợi ý",
	subtitle,
	countUnit = "cụm",
	testId = "speaking-word-bank",
	className,
}: SpeakingWordBankCardProps) {
	const headingId = useId();

	if (chunks.length === 0) return null;

	const showSubtitle =
		Boolean(subtitle?.trim()) &&
		subtitle?.trim().toLowerCase() !== title.trim().toLowerCase();

	return (
		<section
			aria-labelledby={headingId}
			data-testid={testId}
			className={cn(
				"rounded-lg border border-reading-highlight-border bg-warn-soft p-3.5 sm:p-4",
				className,
			)}
		>
			<div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
				<div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
					<p
						id={headingId}
						className="font-semibold text-foreground text-sm leading-snug"
					>
						{title}
					</p>
					{showSubtitle ? (
						<span className="text-muted-foreground text-xs dark:text-foreground/80">
							{subtitle}
						</span>
					) : null}
				</div>
				<span
					aria-hidden="true"
					className="text-muted-foreground text-xs tabular-nums dark:text-foreground/80"
				>
					{chunks.length} {countUnit}
				</span>
			</div>
			<ul className="mt-2.5 flex flex-wrap gap-2">
				{chunks.map((chunk, index) => (
					<li
						key={`${index}-${chunk}`}
						className="inline-block max-w-full break-words rounded-md border border-reading-highlight-border bg-reading-highlight px-2.5 py-1.5 text-foreground text-sm leading-snug"
					>
						{tokenizeSpeakingChunk(chunk).map((token, tokenIdx) =>
							token.kind === "placeholder" ? (
								<span
									key={`${tokenIdx}-${token.text}`}
									className="font-normal text-muted-foreground italic dark:text-foreground/80"
								>
									{token.text}
								</span>
							) : (
								<span
									key={`${tokenIdx}-${token.text}`}
									className="font-semibold text-foreground"
								>
									{token.text}
								</span>
							),
						)}
					</li>
				))}
			</ul>
		</section>
	);
}

/**
 * Displays extracted inline Word Bank items (Vocabulary, Grammar, Reading,
 * Listening, Writing) as distinct highlight chips with automatic word/phrase
 * count unit.
 */
export function WordBankCard({
	chunks,
	title = "Ngân hàng từ",
	subtitle = "Word Bank",
	countUnit,
	testId = "word-bank-card",
	className,
}: SpeakingWordBankCardProps) {
	const resolvedUnit =
		countUnit ??
		(chunks.length > 0 && chunks.every((item) => !/\s/.test(item.trim()))
			? "từ"
			: "cụm");
	return (
		<SpeakingWordBankCard
			chunks={chunks}
			title={title}
			subtitle={subtitle}
			countUnit={resolvedUnit}
			testId={testId}
			className={className}
		/>
	);
}
