import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";

export function VocabSynonymsList({
	synonyms,
	align = "left",
	testId = "vocab-synonyms-list",
	className,
}: {
	synonyms?: readonly string[] | null;
	align?: "left" | "center";
	testId?: string;
	className?: string;
}) {
	if (!synonyms || synonyms.length === 0) {
		return null;
	}

	return (
		<div
			data-testid={testId}
			className={cn(
				"flex flex-wrap items-center gap-1.5",
				align === "center" ? "justify-center" : "justify-start",
				className,
			)}
		>
			<span className="font-mono text-[11px] text-muted-foreground uppercase tracking-[0.12em]">
				Đồng nghĩa:
			</span>
			{synonyms.map((syn) => (
				<Badge key={syn} variant="secondary" className="font-normal text-xs">
					{syn}
				</Badge>
			))}
		</div>
	);
}
