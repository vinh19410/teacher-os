import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { isAssignmentImageUrl } from "@teacher-os/api/contracts";
import { isLibraryImageBasedType } from "@teacher-os/api/library-contracts";
import {
	BackButtonIcon,
	backButtonVariants,
} from "@teacher-os/ui/components/back-button";
import { useState } from "react";
import { wordCount } from "@/components/assignments/assignment-presets";
import { PreviewQuizSimulation } from "@/components/assignments/preview-quiz-simulation";
import { StudentPreviewPaper } from "@/components/assignments/student-preview-paper";
import { BANK_SEARCH } from "@/components/homework-hub/homework-hub-search";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Textarea } from "@/components/ui/field";
import { PageHead } from "@/components/ui/page-head";
import { Tabs } from "@/components/ui/tabs";
import {
	type PreviewDraft,
	readPreviewDraft,
} from "@/lib/assignment-preview-draft";
import { buildQuizSim } from "@/lib/assignment-quiz-sim";
import { useCanEditContent } from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";
import type { AssignmentPrompt } from "@/lib/mock-data";
import {
	assignmentPromptAudioUrl,
	assignmentTempAudioUrl,
} from "@/lib/repos/assignment-audio";
import { useQuizSimulation } from "@/lib/use-quiz-simulation";

export const Route = createFileRoute("/_auth/assignments/preview")({
	validateSearch: (search: Record<string, unknown>): { id?: string } => ({
		id: typeof search.id === "string" ? search.id : undefined,
	}),
	component: PreviewAssignmentRoute,
});

/** Bank mode (?id=) — map a saved prompt onto the preview draft shape.
 * Field-for-field; `questions` doubles as `QuestionItem`
 * (assignment-presets aliases the contract type). */
function previewDraftFromPrompt(p: AssignmentPrompt): PreviewDraft {
	return {
		task: p.task,
		genre: p.genre,
		title: p.title,
		band: p.band,
		source: p.source,
		prompt: p.prompt,
		note: p.note ?? "",
		status: p.status,
		skill: p.skill,
		part: p.part,
		type: p.type,
		passage: p.passage,
		intro: p.intro,
		transcript: p.transcript,
		cueTopic: p.cueTopic,
		cuePoints: p.cuePoints,
		audioName: p.audioName,
		hasSavedAudio: Boolean(p.hasAudio || p.audioUrl?.trim()),
		savedPromptId: p.id,
		imageUrl: p.imageUrl,
		optionBank: p.optionBank,
		wordBank: p.wordBank ?? [],
		items: p.questions,
		writing: p.writing ?? null,
	};
}

/**
 * Đề reading thông thường giữ nguyên ảnh minh hoạ hợp lệ (`https://`,
 * `/public/library-images/...`, `/study-pack-images/...`); URL `https://` còn
 * sót khi giáo viên chuyển từ dạng `diagram`/`map` sang non-reading/non-image
 * phải bị lọc bỏ ở preview draft (#269).
 */
function sanitizeComposerDraftImageUrl(draft: PreviewDraft): PreviewDraft {
	const raw = draft.imageUrl?.trim() ?? "";
	if (!raw) return draft;
	const skillId = draft.skill ?? "writing";
	const typeId = draft.type ?? draft.genre ?? "discuss";
	const hasImageBasedType =
		isLibraryImageBasedType(skillId, typeId) ||
		(draft.items ?? []).some(
			(item) =>
				Boolean(item.type) && isLibraryImageBasedType(skillId, item.type ?? ""),
		);
	if (hasImageBasedType) return draft;
	if (skillId === "reading" && isAssignmentImageUrl(raw)) return draft;
	return { ...draft, imageUrl: "" };
}

function PreviewAssignmentRoute() {
	const navigate = useNavigate();
	const { id } = Route.useSearch();
	const { data } = useData();
	const canEditContent = useCanEditContent();
	// Bank mode (?id=) resolves a saved prompt from the snapshot; an explicit
	// id must win over a stale composer draft still in sessionStorage.
	const bankPrompt = id
		? (data.assignmentPrompts.find((p) => p.id === id) ?? null)
		: null;
	// Read without clearing: reloading the preview keeps working; the create
	// page consumes (takes) the snapshot on its own mount.
	const [storageDraft] = useState(() => readPreviewDraft());
	const draft = bankPrompt
		? previewDraftFromPrompt(bankPrompt)
		: storageDraft
			? sanitizeComposerDraftImageUrl(storageDraft)
			: null;
	const savedAudioPromptId =
		bankPrompt?.id ?? draft?.savedPromptId ?? draft?.promptId;
	const previewAudioSrc = draft
		? typeof draft.audioFileId === "string" &&
			draft.audioFileId.trim().length > 0
			? assignmentTempAudioUrl(draft.audioFileId.trim())
			: draft.audioFileId !== null && draft.hasSavedAudio && savedAudioPromptId
				? assignmentPromptAudioUrl(savedAudioPromptId)
				: null
		: null;
	const previewHasAudio = Boolean(
		previewAudioSrc || (draft?.hasSavedAudio && draft?.audioFileId !== null),
	);
	const [answer, setAnswer] = useState("");
	// Simulation chỉ tồn tại với đề auto-graded (reading/listening) có items —
	// resolver/gating khớp khối isAuto của StudentPreviewPaper. simKey là
	// fingerprint NỘI DUNG (mặc định của buildQuizSim) cho cả bank lẫn draft:
	// draft map tạo object mới mỗi render nên không dùng object identity, và
	// đề bank bị sửa ở nơi khác rồi kernel refresh về cùng ?id vẫn phải reset
	// simulation cũ. useQuizSimulation reset bài làm khi key đổi
	// (search-only navigation ?id=A → ?id=B không remount route).
	const sim = draft ? buildQuizSim(draft) : null;
	const [tab, setTab] = useState<"paper" | "sim">("paper");
	const quiz = useQuizSimulation(sim);

	if (id && !bankPrompt) {
		return (
			<div>
				<PageHead
					title="Xem trước bài tập"
					lead="Trang này mô phỏng đề bài đúng như học viên sẽ đọc khi làm. Bài làm ở đây không được lưu."
				/>
				<Card variant="white" className="mx-auto max-w-xl p-8 text-center">
					<h2 className="font-semibold text-lg">Không tìm thấy đề này.</h2>
					<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
						Đề có thể đã bị xóa khỏi ngân hàng. Quay lại danh sách để chọn đề
						khác.
					</p>
					<div className="mt-6 flex justify-center">
						<Button
							variant="secondary"
							onClick={() =>
								navigate({ to: "/assignments", search: BANK_SEARCH })
							}
						>
							Quay lại danh sách
						</Button>
					</div>
				</Card>
			</div>
		);
	}

	if (!draft) {
		return (
			<div>
				<PageHead
					title="Xem trước bài tập"
					lead="Trang này mô phỏng đề bài đúng như học viên sẽ đọc khi làm. Bài làm ở đây không được lưu."
				/>
				<Card variant="white" className="mx-auto max-w-xl p-8 text-center">
					<h2 className="font-semibold text-lg">
						Chưa có bản nháp nào để xem trước.
					</h2>
					<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
						Soạn đề ở trang tạo bài tập rồi bấm Xem trước.
					</p>
					<div className="mt-6 flex justify-center">
						<Button
							variant="secondary"
							onClick={() => navigate({ to: "/assignments/new" })}
						>
							Mở trang tạo bài tập
						</Button>
					</div>
				</Card>
			</div>
		);
	}

	return (
		<div className="max-w-3xl">
			<nav
				aria-label="Breadcrumb"
				className="mb-4 flex flex-wrap items-center gap-2 text-muted-foreground text-sm"
			>
				<Link
					to="/assignments"
					search={BANK_SEARCH}
					className={backButtonVariants()}
				>
					<BackButtonIcon />
					Bài tập
				</Link>
				{!bankPrompt && (
					<>
						<span aria-hidden="true">›</span>
						<button
							type="button"
							onClick={() =>
								navigate({
									to: "/assignments/new",
									search: draft.promptId
										? { promptId: draft.promptId }
										: undefined,
								})
							}
							className="inline-flex min-h-10 items-center rounded-md px-2.5 text-foreground text-sm underline-offset-4 transition-colors hover:bg-accent hover:underline focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
						>
							{draft.promptId ? "Chỉnh sửa" : "Tạo mới"}
						</button>
					</>
				)}
				<span aria-hidden="true">›</span>
				<span>Xem trước</span>
			</nav>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<PageHead
					title="Xem trước bài tập"
					lead={
						sim
							? "Xem trước đề bài đúng như học viên sẽ đọc, hoặc làm thử rồi soi bài như học viên. Bài làm ở đây không được lưu."
							: "Trang này mô phỏng đề bài đúng như học viên sẽ đọc khi làm. Bài làm ở đây không được lưu."
					}
				/>
				{bankPrompt ? (
					<div className="flex items-center gap-2">
						<Button
							variant="secondary"
							onClick={() =>
								navigate({ to: "/assignments", search: BANK_SEARCH })
							}
						>
							Quay lại danh sách
						</Button>
						{canEditContent(bankPrompt) && (
							<Button
								onClick={() =>
									navigate({
										to: "/assignments/new",
										search: { promptId: bankPrompt.id },
									})
								}
							>
								Chỉnh sửa
							</Button>
						)}
					</div>
				) : (
					<Button
						variant="secondary"
						onClick={() =>
							navigate({
								to: "/assignments/new",
								search: draft.promptId
									? { promptId: draft.promptId }
									: undefined,
							})
						}
					>
						Quay lại soạn đề
					</Button>
				)}
			</div>

			<div className="mt-5 flex flex-col gap-5">
				{sim && (
					<Tabs
						tabs={[
							{ id: "paper", label: "Đề bài" },
							{ id: "sim", label: "Làm thử & Soi bài" },
						]}
						active={tab}
						onChange={(id) => setTab(id === "sim" ? "sim" : "paper")}
					/>
				)}

				{sim && tab === "sim" ? (
					<PreviewQuizSimulation
						sim={sim}
						answers={quiz.answers}
						grade={quiz.grade}
						onAnswer={quiz.onAnswer}
						essay={quiz.essay}
						onEssayChange={quiz.onEssayChange}
						onSubmit={quiz.submit}
						onReset={quiz.reset}
						resetCount={quiz.resetCount}
						audioSrc={previewAudioSrc}
					/>
				) : (
					<StudentPreviewPaper
						promptId={bankPrompt?.id ?? draft.promptId}
						task={draft.task}
						genre={draft.genre}
						skill={draft.skill}
						part={draft.part}
						type={draft.type}
						title={draft.title}
						band={draft.band}
						source={draft.source}
						prompt={draft.prompt}
						note={draft.note}
						status={draft.status}
						passage={draft.passage}
						intro={draft.intro}
						cueTopic={draft.cueTopic}
						cuePoints={draft.cuePoints}
						audioName={draft.audioName}
						audioSrc={previewAudioSrc}
						hasAudio={previewHasAudio}
						imageUrl={draft.imageUrl}
						optionBank={draft.optionBank}
						wordBank={draft.wordBank}
						items={draft.items}
						writing={draft.writing ?? null}
					/>
				)}

				{!sim && (
					<Card className="flex flex-col gap-3">
						<h2 className="font-extrabold text-[17px] tracking-[-0.03em]">
							Bài làm của học viên (mô phỏng)
						</h2>
						<Textarea
							value={answer}
							onChange={(e) => setAnswer(e.target.value)}
							className="min-h-42"
							placeholder="Học viên sẽ viết bài ở đây…"
						/>
						<div className="flex items-center justify-between">
							<span className="text-muted-foreground text-xs">
								Bản xem trước — bài làm không được lưu.
							</span>
							<span className="text-muted-foreground text-xs">
								{wordCount(answer)} từ
							</span>
						</div>
					</Card>
				)}
			</div>
		</div>
	);
}
