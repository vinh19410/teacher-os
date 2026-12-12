import {
	createFileRoute,
	Link,
	Outlet,
	useChildMatches,
} from "@tanstack/react-router";
import { formatInterval } from "@teacher-os/api/srs/format";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { buttonVariants } from "@teacher-os/ui/components/button";
import { StudentShell } from "@/components/layout/student-shell";
import Loader from "@/components/loader";
import { Badge } from "@/components/ui/badge";
import { formatVocabExample } from "@/components/vocab/vocab-example";
import { parseSafeVocabEntityId } from "@/components/vocab/vocab-overview-helpers";
import { VocabParaphrasePairsList } from "@/components/vocab/vocab-paraphrase-pairs-list";
import { VocabWordAudioControl } from "@/components/vocab/vocab-pronunciation-buttons";
import { VocabSynonymsList } from "@/components/vocab/vocab-synonyms-list";
import { VocabWordImage } from "@/components/vocab/vocab-word-image";
import { useStudentMe } from "@/lib/repos/student";
import { useVocabSessionData } from "@/lib/repos/vocab";

export const Route = createFileRoute("/_auth/practice/vocabulary/$deckId")({
	validateSearch: (input: {
		course?: unknown;
		group?: unknown;
	}): { course?: string; group?: string } => ({
		course: parseSafeVocabEntityId(input.course),
		group: parseSafeVocabEntityId(input.group),
	}),
	component: VocabDeckRouteView,
});

function VocabDeckRouteView() {
	const hasChildMatch = useChildMatches().length > 0;
	if (hasChildMatch) return <Outlet />;
	return <VocabDeckDetailPage />;
}

function formatPos(pos?: string | null): string | null {
	const trimmed = pos?.trim();
	if (!trimmed) return null;
	return trimmed.startsWith("(") && trimmed.endsWith(")")
		? trimmed
		: `(${trimmed})`;
}

export function VocabDeckDetailPage() {
	const { deckId } = Route.useParams();
	const { course, group } = Route.useSearch();
	const meQuery = useStudentMe();
	const sessionQuery = useVocabSessionData(deckId);

	if (meQuery.isLoading || sessionQuery.isLoading) {
		return <Loader />;
	}

	const me = meQuery.data;
	const data = sessionQuery.data;

	if (!data) {
		return (
			<StudentShell userName={me?.student.name} userEmail={me?.user.email}>
				<div
					data-testid="vocab-deck-not-found"
					className="space-y-4 rounded-md rounded-xl border bg-card p-6 text-center shadow-sm"
				>
					<p className="font-semibold text-foreground">
						Không tìm thấy bộ từ vựng
					</p>
					{course ? (
						<Link
							to="/practice/vocabulary/courses/$courseId"
							params={{ courseId: course }}
							data-testid="vocab-deck-back-link"
							className={backButtonVariants()}
						>
							<BackButtonIcon />
							Quay lại bài học trong khóa
						</Link>
					) : group ? (
						<Link
							to="/practice/vocabulary/groups/$groupId"
							params={{ groupId: group }}
							data-testid="vocab-deck-back-link"
							className={backButtonVariants()}
						>
							<BackButtonIcon />
							Quay lại nhóm từ vựng
						</Link>
					) : (
						<Link
							to="/practice/vocabulary"
							data-testid="vocab-deck-back-link"
							className={backButtonVariants()}
						>
							<BackButtonIcon />
							Quay lại danh sách bộ từ
						</Link>
					)}
				</div>
			</StudentShell>
		);
	}

	const now = Date.now();
	const newCount = data.cards.filter((c) => c.state === "new").length;
	const reviewCards = data.cards.filter((c) => c.state === "review");
	const dueCount = reviewCards.filter((c) => c.dueAt <= now).length;

	const futureDueAts = reviewCards
		.filter((c) => c.dueAt > now)
		.map((c) => c.dueAt);
	const earliestFutureDueAt =
		futureDueAts.length > 0 ? Math.min(...futureDueAts) : null;
	const nextReviewIntervalLabel =
		earliestFutureDueAt !== null
			? formatInterval(
					Math.max(1, Math.round((earliestFutureDueAt - now) / 60_000)),
				)
			: null;

	const sessionSearch = (mode: "learn" | "review") =>
		course ? { course, mode } : group ? { group, mode } : { mode };

	const lessonLabel =
		typeof data.deck.lessonNumber === "number"
			? `Buổi ${String(data.deck.lessonNumber).padStart(2, "0")}`
			: null;
	const topicLabel = data.deck.topic?.trim() ? data.deck.topic.trim() : null;
	const deckMetaLine = [lessonLabel, topicLabel]
		.filter((part): part is string => Boolean(part))
		.join(" · ");

	return (
		<StudentShell userName={me?.student.name} userEmail={me?.user.email}>
			<div data-testid="vocab-deck-detail" className="space-y-8">
				<div className="flex flex-wrap items-end justify-between gap-4">
					<div>
						{course ? (
							<Link
								to="/practice/vocabulary/courses/$courseId"
								params={{ courseId: course }}
								data-testid="vocab-deck-back-link"
								className={backButtonVariants({ className: "mb-3" })}
							>
								<BackButtonIcon />
								Bài học trong khóa
							</Link>
						) : group ? (
							<Link
								to="/practice/vocabulary/groups/$groupId"
								params={{ groupId: group }}
								data-testid="vocab-deck-back-link"
								className={backButtonVariants({ className: "mb-3" })}
							>
								<BackButtonIcon />
								Nhóm từ vựng
							</Link>
						) : (
							<Link
								to="/practice/vocabulary"
								data-testid="vocab-deck-back-link"
								className={backButtonVariants({ className: "mb-3" })}
							>
								<BackButtonIcon />
								Danh sách bộ từ
							</Link>
						)}
						<h1
							data-testid="vocab-deck-title"
							className="mt-2 font-extrabold text-3xl text-foreground leading-[0.95] tracking-[-0.045em]"
						>
							{data.deck.title}
						</h1>
						{deckMetaLine ? (
							<p
								data-testid="vocab-deck-meta"
								className="mt-2 font-mono text-muted-foreground text-xs"
							>
								{deckMetaLine}
							</p>
						) : null}
						{nextReviewIntervalLabel ? (
							<p
								data-testid="vocab-next-review-hint"
								className="mt-2 font-mono text-muted-foreground text-xs"
							>
								Đợt ôn tiếp theo sau {nextReviewIntervalLabel}
							</p>
						) : null}
					</div>

					{data.cards.length > 0 ? (
						<div className="flex flex-wrap gap-2">
							{reviewCards.length > 0 ? (
								<Link
									to="/practice/vocabulary/$deckId/session"
									params={{ deckId }}
									search={sessionSearch("review")}
									data-testid="vocab-start-review-btn"
									className={buttonVariants({ variant: "outline" })}
								>
									{dueCount > 0 ? `Ôn tập (${dueCount})` : "Ôn tập"}
								</Link>
							) : (
								<button
									type="button"
									disabled
									title="Chưa có từ nào để ôn"
									aria-label="Ôn tập — Chưa có từ nào để ôn"
									data-testid="vocab-start-review-btn"
									className={buttonVariants({ variant: "outline" })}
								>
									Ôn tập
								</button>
							)}
							{newCount > 0 ? (
								<Link
									to="/practice/vocabulary/$deckId/session"
									params={{ deckId }}
									search={sessionSearch("learn")}
									data-testid="vocab-start-learn-btn"
									className={buttonVariants({ variant: "default" })}
								>
									Bắt đầu học ({newCount})
								</Link>
							) : (
								<button
									type="button"
									disabled
									title="Đã học hết từ mới"
									aria-label="Bắt đầu học — Đã học hết từ mới"
									data-testid="vocab-start-learn-btn"
									className={buttonVariants({ variant: "default" })}
								>
									Bắt đầu học
								</button>
							)}
						</div>
					) : null}
				</div>

				{/* Word table */}
				<section className="overflow-hidden rounded-md rounded-xl border bg-card shadow-sm">
					<div className="border-border border-b px-5 py-3 font-mono text-[11px] text-muted-foreground uppercase tracking-[0.15em]">
						Danh sách từ ({data.cards.length})
					</div>
					{data.cards.length === 0 ? (
						<p className="p-6 text-center text-muted-foreground text-sm">
							Bộ từ này chưa có từ vựng nào.
						</p>
					) : (
						<div className="divide-y divide-border">
							{data.cards.map((card) => {
								const formattedPos = formatPos(card.pos);
								const displayExample = formatVocabExample(card.example);
								return (
									<div
										key={card.id}
										data-testid="vocab-deck-word-row"
										className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5 text-sm"
									>
										<div className="flex min-w-0 flex-1 items-start gap-3">
											{card.hasImage ? (
												<VocabWordImage
													wordId={card.wordId}
													alt={card.word}
													hasImage={card.hasImage}
													size="thumb"
													lazy
													testId={`vocab-deck-word-image-${card.wordId}`}
												/>
											) : null}
											<div className="min-w-0 flex-1">
												<div className="flex flex-wrap items-center gap-2">
													<span className="font-semibold text-foreground">
														{card.word}
													</span>
													<VocabWordAudioControl
														wordId={card.wordId}
														word={card.word}
														lang={data.deck.lang}
														hasAudio={card.hasAudio === true}
														testIdPrefix={`vocab-deck-word-audio-${card.wordId}`}
														variant="compact"
														autoFetch={false}
													/>
													{card.entryType === "chunk" ? (
														<Badge
															variant="secondary"
															data-testid="vocab-card-entry-type"
														>
															Chunk
														</Badge>
													) : card.entryType === "word" ? (
														<Badge
															variant="outline"
															data-testid="vocab-card-entry-type"
														>
															Word
														</Badge>
													) : null}
													{formattedPos ? (
														<span
															data-testid="vocab-card-pos"
															className="font-mono text-muted-foreground text-xs"
														>
															{formattedPos}
														</span>
													) : null}
													{card.ipa ? (
														<span className="font-mono text-muted-foreground text-xs">
															{card.ipa}
														</span>
													) : null}
												</div>
												<p className="mt-0.5 text-muted-foreground">
													{card.translation}
												</p>
												{displayExample ? (
													<p
														data-testid="vocab-card-example"
														className="mt-1 text-muted-foreground text-xs italic"
													>
														{displayExample}
													</p>
												) : null}
												<VocabSynonymsList
													synonyms={card.synonyms}
													align="left"
													testId={`vocab-deck-word-synonyms-${card.wordId}`}
													className="mt-1.5"
												/>
												<VocabParaphrasePairsList
													paraphrasePairs={card.paraphrasePairs}
													align="left"
													testId={`vocab-deck-word-paraphrase-pairs-${card.wordId}`}
													className="mt-1.5"
												/>
											</div>
										</div>
										<span className="shrink-0 rounded-full rounded-md bg-muted px-2.5 py-0.5 font-mono text-[10px] text-muted-foreground uppercase">
											{card.state === "new" ? "Mới" : `Level ${card.level}`}
										</span>
									</div>
								);
							})}
						</div>
					)}
				</section>
			</div>
		</StudentShell>
	);
}
