import { useQuery } from "@tanstack/react-query";
import type {
	LibraryExerciseSkill,
	LibraryExerciseView,
} from "@teacher-os/api/contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Loader2, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { adminLibraryExerciseDetailQueryOptions } from "@/lib/repos/library";
import { libraryErrorMessage } from "./library-error";
import { LibraryExerciseEditor } from "./library-exercise-editor";

export function LibraryExerciseEditorDialog({
	open,
	mode,
	exerciseId,
	initialExercise = null,
	skillLocked = false,
	defaultSkill = "reading",
	onClose,
	onSaved,
}: {
	open: boolean;
	mode: "create" | "edit";
	exerciseId?: string;
	initialExercise?: LibraryExerciseView | null;
	skillLocked?: boolean;
	defaultSkill?: LibraryExerciseSkill;
	onClose: () => void;
	onSaved?: (res: {
		exercise: LibraryExerciseView;
		propagatedCount?: number;
	}) => void;
}) {
	const [dirty, setDirty] = useState(false);

	const detailQuery = useQuery({
		...adminLibraryExerciseDetailQueryOptions(exerciseId ?? ""),
		enabled: open && mode === "edit" && Boolean(exerciseId),
		initialData: initialExercise ? { exercise: initialExercise } : undefined,
		initialDataUpdatedAt: 0,
	});

	const handleRequestClose = useCallback(() => {
		if (
			dirty &&
			typeof window !== "undefined" &&
			!window.confirm("Bạn có thay đổi chưa lưu. Bạn chắc chắn muốn đóng?")
		) {
			return;
		}
		onClose();
	}, [dirty, onClose]);

	useEffect(() => {
		if (!open) {
			setDirty(false);
			return;
		}
		const onKeyDown = (event: globalThis.KeyboardEvent) => {
			if (event.key === "Escape") {
				handleRequestClose();
			}
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [open, handleRequestClose]);

	if (!open) return null;

	const resolvedExercise =
		detailQuery.data?.exercise ?? initialExercise ?? null;
	const dialogTitle =
		mode === "create"
			? "Tạo bài tập Self Study mới"
			: `Chỉnh sửa bài tập${resolvedExercise ? `: ${resolvedExercise.title}` : ""}`;

	return (
		<div className="fixed inset-0 z-50 flex items-center justify-center p-4">
			<button
				type="button"
				aria-label="Đóng hộp thoại"
				tabIndex={-1}
				className="absolute inset-0 cursor-default bg-black/50"
				onClick={handleRequestClose}
			/>
			<div
				role="dialog"
				aria-modal="true"
				aria-labelledby="library-exercise-dialog-title"
				className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border bg-background shadow-xl"
			>
				<div className="flex items-center justify-between gap-3 border-b bg-card px-5 py-4">
					<h2
						id="library-exercise-dialog-title"
						className="truncate font-semibold text-base"
					>
						{dialogTitle}
					</h2>
					<Button
						type="button"
						size="sm"
						variant="ghost"
						aria-label="Đóng hộp thoại"
						onClick={handleRequestClose}
					>
						<X aria-hidden="true" className="size-4" />
					</Button>
				</div>

				<div className="flex-1 overflow-y-auto p-5">
					{mode === "edit" && detailQuery.isLoading && !resolvedExercise ? (
						<div className="flex items-center justify-center gap-2 py-12 text-muted-foreground text-sm">
							<Loader2 aria-hidden="true" className="size-4 animate-spin" />
							<span>Đang tải chi tiết bài tập…</span>
						</div>
					) : mode === "edit" && detailQuery.isError && !resolvedExercise ? (
						<p role="alert" className="text-destructive text-sm">
							{libraryErrorMessage(detailQuery.error)}
						</p>
					) : (
						<LibraryExerciseEditor
							key={mode === "create" ? `create-${defaultSkill}` : exerciseId}
							mode={mode}
							exerciseId={exerciseId}
							initialExercise={resolvedExercise}
							skillLocked={skillLocked}
							defaultSkill={defaultSkill}
							onDirtyChange={setDirty}
							onCancel={handleRequestClose}
							onSaved={(res) => {
								setDirty(false);
								onSaved?.(res);
							}}
						/>
					)}
				</div>
			</div>
		</div>
	);
}
