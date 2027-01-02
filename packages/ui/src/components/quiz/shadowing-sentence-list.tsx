import type { ShadowingSentenceProgress } from "@teacher-os/api/lib/shadowing";
import { Button } from "@teacher-os/ui/components/button";
import { useSentenceListScroll } from "@teacher-os/ui/components/quiz/use-sentence-list-scroll";
import { cn } from "@teacher-os/ui/lib/utils";
import { Languages } from "lucide-react";
import { useRef } from "react";

export interface ShadowingSentenceListProps {
	sentences: ReadonlyArray<{ stem: string; translation?: string | null }>;
	progressByIndex: Readonly<
		Record<number, ShadowingSentenceProgress | undefined>
	>;
	practicedCount: number;
	activeIndex: number;
	onSelect: (index: number) => void;
	translationShown: boolean;
	onTranslationShownChange: (next: boolean) => void;
}

function progressBadge(progress?: ShadowingSentenceProgress): string | null {
	if (!progress) return null;
	if (progress.best !== null) return `${progress.best}%`;
	if (progress.status === "pass") return "Đạt";
	return progress.status === "retry" ? "Luyện" : null;
}

/** Danh sách câu của bài shadowing và nút bật/tắt bản dịch cho cả bài. */
export function ShadowingSentenceList({
	sentences,
	progressByIndex,
	practicedCount,
	activeIndex,
	onSelect,
	translationShown,
	onTranslationShownChange,
}: ShadowingSentenceListProps) {
	const listRef = useRef<HTMLOListElement>(null);
	const { beforeToggle } = useSentenceListScroll(
		listRef,
		activeIndex,
		translationShown,
	);
	const hasTranslation = sentences.some((item) => item.translation?.trim());

	return (
		<aside
			aria-label="Danh sách câu shadowing"
			className="rounded-xl border border-border bg-card p-4 shadow-xs lg:sticky lg:top-20"
		>
			<div className="mb-3 flex min-h-7 items-center justify-between gap-2">
				<div className="flex items-baseline gap-2">
					<h2 className="font-semibold text-foreground text-sm">
						Danh sách câu
					</h2>
					<span className="font-mono text-muted-foreground text-xs tabular-nums">
						{practicedCount}/{sentences.length}
					</span>
				</div>
				{hasTranslation ? (
					<Button
						type="button"
						variant="outline"
						size="xs"
						aria-pressed={translationShown}
						onClick={(event) => {
							beforeToggle(event.currentTarget);
							onTranslationShownChange(!translationShown);
						}}
						className={cn(
							translationShown
								? "border-primary bg-primary/5 dark:border-primary dark:bg-primary/15"
								: "text-muted-foreground",
						)}
					>
						<Languages aria-hidden="true" />
						Bản dịch
					</Button>
				) : null}
			</div>
			<ol
				ref={listRef}
				className="max-h-[clamp(16rem,55dvh,36rem)] space-y-1.5 overflow-y-auto pr-1 [overflow-anchor:none]"
			>
				{sentences.map((item, idx) => {
					const progress = progressByIndex[idx];
					const active = idx === activeIndex;
					const badge = progressBadge(progress);
					const translation = translationShown ? item.translation?.trim() : "";

					return (
						<li key={`${idx}-${item.stem.slice(0, 20)}`}>
							<button
								type="button"
								onClick={() => onSelect(idx)}
								aria-current={active ? "step" : undefined}
								className={cn(
									"flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left text-sm transition-colors",
									active
										? "border-primary bg-primary/5 font-medium text-foreground"
										: "border-transparent text-foreground/90 hover:border-border hover:bg-muted/50",
								)}
							>
								<span
									className={cn(
										"inline-flex size-5 shrink-0 items-center justify-center rounded font-mono text-[11px] tabular-nums",
										progress?.status === "pass"
											? "bg-verdict-correct-soft text-verdict-correct"
											: progress?.status === "retry"
												? "bg-warn-soft text-foreground"
												: "bg-muted text-muted-foreground",
									)}
								>
									{String(idx + 1).padStart(2, "0")}
								</span>
								<span className="min-w-0 flex-1 break-words">
									<span lang="en" className="block">
										{item.stem}
									</span>
									{translation ? (
										<span
											lang="vi"
											className="mt-0.5 block font-normal text-muted-foreground text-xs leading-relaxed"
										>
											{translation}
										</span>
									) : null}
								</span>
								{badge ? (
									<span className="shrink-0 font-mono text-[11px] text-muted-foreground tabular-nums leading-5">
										{badge}
									</span>
								) : null}
							</button>
						</li>
					);
				})}
			</ol>
		</aside>
	);
}
