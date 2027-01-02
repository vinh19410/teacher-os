import {
	createFileRoute,
	useLocation,
	useNavigate,
	useRouter,
} from "@tanstack/react-router";
import { useState } from "react";
import { StudentTakePreview } from "@/components/assignments/student-take-preview";
import { BANK_SEARCH } from "@/components/homework-hub/homework-hub-search";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHead } from "@/components/ui/page-head";
import { readPreviewDraft } from "@/lib/assignment-preview-draft";
import { useCanEditContent } from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";
import {
	previewAudioUrl,
	previewDraftFromPrompt,
	previewFromDraft,
	sanitizeComposerDraftImageUrl,
} from "@/lib/student-preview";
import { usePreviewAudio } from "@/lib/use-preview-audio";

declare module "@tanstack/react-router" {
	interface HistoryState {
		/** Mở từ ngân hàng bài tập: nút quay lại lùi lịch sử để giữ bộ lọc. */
		previewFromBank?: boolean;
	}
}

export const Route = createFileRoute("/_auth/assignments/preview")({
	validateSearch: (
		search: Record<string, unknown>,
	): { id?: string; classId?: string } => ({
		id: typeof search.id === "string" ? search.id : undefined,
		classId: typeof search.classId === "string" ? search.classId : undefined,
	}),
	component: PreviewAssignmentRoute,
});

function PreviewAssignmentRoute() {
	const navigate = useNavigate();
	const router = useRouter();
	const fromBank = useLocation({
		select: (location) => location.state.previewFromBank === true,
	});
	const { id, classId } = Route.useSearch();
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
	const audio = usePreviewAudio(draft ? previewAudioUrl(draft) : null);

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

	const classType =
		data.classes.find((item) => item.id === (classId ?? draft.classId))?.type ??
		null;

	return (
		<StudentTakePreview
			preview={previewFromDraft(draft, classType)}
			audio={audio}
			onClose={() => {
				if (!bankPrompt) {
					navigate({
						to: "/assignments/new",
						search: draft.promptId ? { promptId: draft.promptId } : undefined,
					});
					return;
				}
				// Quay lại đúng bộ lọc đang mở; vào bằng link trực tiếp thì về danh sách.
				if (fromBank) router.history.back();
				else navigate({ to: "/assignments", search: BANK_SEARCH });
			}}
			closeLabel={bankPrompt ? "Quay lại danh sách" : "Quay lại soạn đề"}
			actions={
				bankPrompt && canEditContent(bankPrompt) ? (
					<Button
						size="sm"
						onClick={() =>
							navigate({
								to: "/assignments/new",
								search: { promptId: bankPrompt.id },
							})
						}
					>
						Chỉnh sửa
					</Button>
				) : undefined
			}
		/>
	);
}
