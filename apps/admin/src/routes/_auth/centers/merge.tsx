import { createFileRoute } from "@tanstack/react-router";
import type { OrgMergeState } from "@teacher-os/api/org-merge-contracts";
import { Button } from "@teacher-os/ui/components/web-kit/button";
import { Card } from "@teacher-os/ui/components/web-kit/card";
import { ArrowLeft, Merge, Plus } from "lucide-react";
import { type Ref, useEffect, useRef, useState } from "react";
import { QuerySection } from "@/components/centers/center-ui";
import { MergeCard } from "@/components/org-merge/merge-card";
import {
	isPastMerge,
	phaseView,
	teacherLabel,
} from "@/components/org-merge/merge-phase";
import { ProblemPanel } from "@/components/org-merge/merge-problem";
import { NewMerge } from "@/components/org-merge/new-merge";
import { useKeptFocus } from "@/components/org-merge/use-kept-focus";
import { useMergeControl } from "@/components/org-merge/use-merge-control";

/** Địa chỉ không mang mã nào: lần gộp đang mở chỉ nằm trong trang. */
export const Route = createFileRoute("/_auth/centers/merge")({
	component: AdminOrgMergeRoute,
});

/** Vì sao phần đang đọc vừa biến mất: người khác đã làm bước tiếp, hoặc đã tới giờ. */
function ChangedNotice({
	merge,
	ref,
}: {
	merge: OrgMergeState | undefined;
	ref: Ref<HTMLDivElement>;
}) {
	return (
		<div
			ref={ref}
			tabIndex={-1}
			role="status"
			className="rounded-lg border border-warn/50 bg-warn-soft px-4 py-3 text-sm outline-none focus-visible:shadow-[var(--focus-ring)]"
			data-testid="merge-notice"
		>
			{merge ? (
				<p>
					<span className="font-medium">
						Trạng thái của lần gộp {teacherLabel(merge)} vào {merge.targetName}{" "}
						vừa đổi nên phần bạn đang đọc đã đóng lại.
					</span>{" "}
					Bây giờ: {phaseView(merge.phase).happened}
				</p>
			) : (
				<p className="font-medium">
					Trạng thái các lần gộp vừa đổi nên phần bạn đang đọc đã đóng lại. Hãy
					xem trạng thái mới rồi làm tiếp.
				</p>
			)}
		</div>
	);
}

export function AdminOrgMergeRoute() {
	const control = useMergeControl();
	const [preparing, setPreparing] = useState<{
		initial: OrgMergeState | null;
	} | null>(null);
	const headingRef = useRef<HTMLHeadingElement>(null);
	const { merges, problem } = control;
	const locked = merges.find((merge) => merge.teacherLocked);
	const open = merges.filter((merge) => !isPastMerge(merge));
	const past = merges.filter(isPastMerge);

	const cards = useRef(new Map<string, HTMLLIElement>());
	/** Lần gộp cần nhảy tới khi danh sách hiện lại. */
	const opening = useRef<string | null>(null);

	// Đổi giữa danh sách và phần chuẩn bị thì phần vừa bấm biến mất, nên đưa tiêu
	// điểm về đầu trang, hoặc tới lần gộp vừa được mở, thay vì để nó rơi ra ngoài.
	const shown = useRef(preparing);
	useEffect(() => {
		if (shown.current === preparing) return;
		shown.current = preparing;
		setNotice(null);
		const card = opening.current && cards.current.get(opening.current);
		opening.current = null;
		(card || headingRef.current)?.focus();
	}, [preparing]);

	// Xong một bước thì nút vừa bấm thường không còn: về lời báo nếu có, rồi tới lần gộp
	// đó, rồi mới tới đầu trang.
	const { landing, problemRef } = control;
	useEffect(() => {
		if (!landing) return;
		const target = landing.batchId
			? cards.current.get(landing.batchId)
			: undefined;
		const hidden = target?.closest("details:not([open])");
		(
			problemRef.current ??
			(hidden ? null : target) ??
			headingRef.current
		)?.focus();
	}, [landing, problemRef]);

	const [notice, setNotice] = useState<{ batchId: string | null } | null>(null);
	const noticeRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (notice) noticeRef.current?.focus();
	}, [notice]);
	const busy = control.running !== null;
	useEffect(() => {
		if (busy) setNotice(null);
	}, [busy]);
	const keptFocus = useKeptFocus({
		merges,
		placeOf: (element) => {
			if (problem && problemRef.current?.contains(element)) {
				// Lời báo này sống theo lần gộp chen ngang, không theo lần gộp vừa bấm.
				return {
					batchId:
						problem.code === "ANOTHER_RUN_ACTIVE" ? null : problem.batchId,
				};
			}
			for (const [batchId, item] of cards.current) {
				if (item.contains(element)) return { batchId };
			}
			return null;
		},
		onLost: (place) => {
			// Bước của chính trang này thì xong sẽ tự đưa tiêu điểm về và có lời báo riêng.
			if (busy) return;
			if (control.readByStep.current === merges) control.land(place.batchId);
			else setNotice(place);
		},
	});
	const noticed = merges.find((merge) => merge.batchId === notice?.batchId);
	const noticeInCard =
		!preparing && noticed !== undefined && !isPastMerge(noticed);

	const card = (merge: OrgMergeState) => (
		<li
			key={merge.batchId}
			ref={(element) => {
				if (element) cards.current.set(merge.batchId, element);
				else cards.current.delete(merge.batchId);
			}}
			tabIndex={-1}
			className="flex flex-col gap-3 rounded-xl outline-none focus-visible:shadow-[var(--focus-ring)]"
		>
			{noticeInCard && merge === noticed && (
				<ChangedNotice ref={noticeRef} merge={merge} />
			)}
			<MergeCard
				merge={merge}
				control={control}
				onRecheck={(initial) => {
					control.clearProblem();
					setPreparing({ initial });
				}}
			/>
		</li>
	);
	const inCard =
		problem !== null &&
		open.some((merge) => merge.batchId === problem.batchId) &&
		problem.code !== "ANOTHER_RUN_ACTIVE";

	return (
		<div
			className="mx-auto flex w-full max-w-5xl flex-col gap-5 p-4 md:p-6"
			{...keptFocus}
		>
			<div className="flex flex-wrap items-start justify-between gap-3">
				<div className="min-w-0 flex-1 basis-72">
					<h1
						ref={headingRef}
						tabIndex={-1}
						className="font-semibold text-xl tracking-tight outline-none"
					>
						{preparing ? "Gộp một giáo viên" : "Gộp giáo viên vào trung tâm"}
					</h1>
					<p className="mt-1 text-muted-foreground text-sm">
						Chuyển lớp, học viên và học liệu từ không gian riêng của một giáo
						viên vào một trung tâm. Hoàn tác được sau khi gộp, trừ vài thứ: lớp
						và nội dung dùng chung tạo sau khi gộp ở lại trung tâm, credit đã
						tiêu không trả lại, và giáo viên phải tạo mới kết nối ứng dụng AI
						(MCP).
					</p>
				</div>
				{preparing ? (
					<Button
						variant="outline"
						disabled={control.running !== null}
						onClick={() => {
							control.clearProblem();
							setPreparing(null);
						}}
					>
						<ArrowLeft aria-hidden="true" />
						Danh sách
					</Button>
				) : (
					<Button
						disabled={!control.query.data || locked !== undefined}
						aria-describedby={locked ? "merge-busy-note" : undefined}
						onClick={() => {
							control.clearProblem();
							setPreparing({ initial: null });
						}}
					>
						<Plus aria-hidden="true" />
						Gộp một giáo viên
					</Button>
				)}
			</div>

			{notice && !noticeInCard && (
				<ChangedNotice ref={noticeRef} merge={noticed} />
			)}

			{preparing ? (
				<NewMerge
					initial={preparing.initial}
					control={control}
					onClose={() => setPreparing(null)}
					onOpenMerge={(batchId) => {
						control.clearProblem();
						opening.current = batchId;
						setPreparing(null);
					}}
				/>
			) : (
				<QuerySection
					query={control.query}
					loadingText="Đang tải các lần gộp…"
					errorText="Không tải được danh sách các lần gộp."
				>
					{() => (
						<>
							{locked && (
								<p id="merge-busy-note" className="text-sm">
									Làm nốt lần đang dở bên dưới trước khi gộp giáo viên khác.
								</p>
							)}
							{problem && !inCard && (
								<ProblemPanel problem={problem} control={control} />
							)}
							{open.length === 0 ? (
								<Card className="flex flex-col items-center gap-3 p-8 text-center">
									<span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
										<Merge aria-hidden="true" className="size-5" />
									</span>
									<div className="max-w-md">
										<p className="font-medium text-sm">
											Chưa có giáo viên nào được gộp
										</p>
										<p className="mt-1 text-muted-foreground text-sm">
											Bắt đầu bằng xem trước. Bước đó chỉ đếm, chưa chuyển dữ
											liệu nào.
										</p>
									</div>
								</Card>
							) : (
								<ul className="flex flex-col gap-4">{open.map(card)}</ul>
							)}
							{past.length > 0 && (
								<details>
									<summary className="w-fit cursor-pointer rounded-sm text-muted-foreground text-sm underline-offset-4 outline-none hover:underline focus-visible:shadow-[var(--focus-ring)]">
										Đã hủy hoặc đã hoàn tác ({past.length})
									</summary>
									<ul className="mt-4 flex flex-col gap-4">{past.map(card)}</ul>
								</details>
							)}
						</>
					)}
				</QuerySection>
			)}
		</div>
	);
}
