import type { VocabParaphrasePair } from "@teacher-os/api/contracts";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";

export function VocabParaphrasePairsList({
	paraphrasePairs,
	align = "left",
	testId = "vocab-paraphrase-pairs-list",
	className,
}: {
	paraphrasePairs?: readonly VocabParaphrasePair[] | null;
	align?: "left" | "center";
	testId?: string;
	className?: string;
}) {
	if (!paraphrasePairs || paraphrasePairs.length === 0) {
		return null;
	}

	return (
		<div
			data-testid={testId}
			className={cn(
				"flex min-w-0 flex-col gap-1.5",
				align === "center" ? "items-center" : "items-start",
				className,
			)}
		>
			<span className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.12em]">
				Paraphrase:
			</span>
			<ul
				className={cn(
					"flex max-w-full flex-wrap items-center gap-1.5",
					align === "center" ? "justify-center" : "justify-start",
				)}
			>
				{paraphrasePairs.map((pair) => (
					<li
						key={`${pair.source}\u0000${pair.target}`}
						aria-label={`${pair.source} tương đương ${pair.target}`}
						className="inline-flex max-w-full flex-wrap items-center gap-1.5 rounded-md border border-border bg-muted/60 px-2 py-1 text-left text-foreground text-xs leading-snug"
					>
						<span className="inline-flex max-w-full flex-wrap items-center gap-1 break-words">
							<span className="font-medium text-foreground">{pair.source}</span>
							<span aria-hidden="true" className="font-semibold text-primary">
								⇄
							</span>
							<span className="font-medium text-foreground">{pair.target}</span>
						</span>
						{pair.note ? (
							<Badge
								variant="secondary"
								className="px-1.5 py-0 font-normal text-[11px] text-secondary-foreground"
							>
								{pair.note}
							</Badge>
						) : null}
					</li>
				))}
			</ul>
		</div>
	);
}
