import { Link, useNavigate } from "@tanstack/react-router";
import { canPublishGrade } from "@teacher-os/auth/role";
import { Search, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PRESET_LABELS } from "@/components/assignment-tests/test-header-form";
import { AssignPromptToClassesModal } from "@/components/assignments/assign-prompt-to-classes-modal";
import {
	normalizeViSearch,
	stripUnsafeSearchChars,
} from "@/components/assignments/assignment-bank-helpers";
import { PromptStatusBadge } from "@/components/assignments/prompt-status-badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { inputCls } from "@/components/ui/field";
import { cn } from "@/lib/cn";
import { contentOwnershipLabel } from "@/lib/content-ownership";
import { useData } from "@/lib/data-store";
import { testPartSummaries } from "@/lib/test-assign";

/** Các bộ đề đã lưu: mở lại để sửa, hoặc giao cả bộ cho lớp. */
export function TestsView({
	q = "",
	classId,
}: {
	q?: string;
	classId?: string;
}) {
	const navigate = useNavigate();
	const { data } = useData();
	const [query, setQuery] = useState(q);
	const lastEmitted = useRef(q);
	// Giữ mã chứ không giữ dòng: dữ liệu tải lại thì hộp giao phải theo bản mới.
	const [assigningId, setAssigningId] = useState<string | null>(null);
	const assigning =
		data.assignmentTests.find(({ id }) => id === assigningId) ?? null;
	const assigningGone = assigningId !== null && assigning === null;
	useEffect(() => {
		if (!assigningGone) return;
		setAssigningId(null);
		toast.error("Bộ đề này không còn nữa nên chưa giao được.");
	}, [assigningGone]);
	const canManage =
		data.viewer?.role === undefined || canPublishGrade(data.viewer.role);

	// Nút Back/Forward đổi URL thì ô tìm phải theo.
	useEffect(() => {
		if (q === lastEmitted.current) return;
		lastEmitted.current = q;
		setQuery(q);
	}, [q]);

	useEffect(() => {
		const next = stripUnsafeSearchChars(query).trim();
		const timer = setTimeout(() => {
			if (next === lastEmitted.current) return;
			lastEmitted.current = next;
			void navigate({
				to: "/assignments",
				search: {
					view: "tests",
					...(next ? { q: next } : {}),
					...(classId ? { classId } : {}),
				},
				replace: true,
				resetScroll: false,
			});
		}, 300);
		return () => clearTimeout(timer);
	}, [query, classId, navigate]);

	if (data.assignmentTests.length === 0) {
		return (
			<Card variant="white" className="p-8 text-center">
				<h2 className="font-semibold text-foreground text-lg">
					Chưa có bộ đề nào
				</h2>
				<p className="mx-auto mt-2 max-w-md text-muted-foreground text-sm">
					Ghép nhiều bài trong kho thành một bộ đề rồi giao cả bộ cho lớp trong
					một lần.
				</p>
				<Link
					to="/assignments/tests/new"
					className={buttonVariants({ className: "mt-4" })}
				>
					Tạo bộ đề đầu tiên
				</Link>
			</Card>
		);
	}

	const needle = normalizeViSearch(stripUnsafeSearchChars(q).trim());
	const visible = data.assignmentTests.filter((test) =>
		normalizeViSearch(test.title).includes(needle),
	);

	return (
		<div className="flex min-w-0 flex-col gap-4">
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="relative w-full sm:max-w-sm">
					<Search
						aria-hidden="true"
						className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
					/>
					<input
						type="search"
						aria-label="Tìm bộ đề"
						placeholder="Tìm theo tên bộ đề"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						className={cn(inputCls, "pl-9")}
					/>
				</div>
				<p
					aria-live="polite"
					className="text-muted-foreground text-xs tabular-nums"
				>
					Đang hiển thị {visible.length} / {data.assignmentTests.length} bộ đề
				</p>
			</div>

			<section
				aria-label="Bộ đề"
				className="rounded-xl border border-border bg-card shadow-sm"
			>
				{visible.length === 0 ? (
					<p className="p-8 text-center text-muted-foreground text-sm">
						Không có bộ đề nào khớp “{q}”.
					</p>
				) : (
					<ul className="divide-y divide-border">
						{visible.map((test) => {
							const parts = testPartSummaries(test, data.assignmentPrompts);
							const unready = parts.filter((part) => !part.ready).length;
							const ownership = contentOwnershipLabel(test.ownership);
							return (
								<li
									key={test.id}
									data-testid={`test-row-${test.id}`}
									className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4"
								>
									<div className="grid min-w-0 flex-1 basis-60 gap-1">
										<h2 className="break-words font-semibold text-foreground text-sm">
											{test.title}
										</h2>
										<p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs">
											<span>{PRESET_LABELS[test.skill] ?? test.skill}</span>
											<span aria-hidden="true">·</span>
											<span className="tabular-nums">{parts.length} phần</span>
											{ownership && (
												<>
													<span aria-hidden="true">·</span>
													<span>{ownership}</span>
												</>
											)}
										</p>
									</div>
									{(parts.length === 0 || unready > 0) && (
										<PromptStatusBadge
											tone="draft"
											label={
												parts.length === 0
													? "Chưa có phần nào"
													: `${unready} phần chưa sẵn sàng`
											}
										/>
									)}
									<div className="ml-auto flex items-center gap-2">
										<Link
											to="/assignments/tests/$id"
											params={{ id: test.id }}
											aria-label={`Mở bộ đề ${test.title}`}
											className={buttonVariants({
												variant: "outline",
												size: "sm",
											})}
										>
											Mở
										</Link>
										{canManage && (
											<Button
												type="button"
												size="sm"
												aria-label={`Giao cho lớp: ${test.title}`}
												onClick={() => setAssigningId(test.id)}
											>
												<Send aria-hidden="true" />
												Giao cho lớp
											</Button>
										)}
									</div>
								</li>
							);
						})}
					</ul>
				)}
			</section>

			<AssignPromptToClassesModal
				open={assigning !== null}
				test={assigning}
				classes={data.classes ?? []}
				classAssignments={data.classAssignments ?? []}
				onClose={() => setAssigningId(null)}
				onAssigned={() => setAssigningId(null)}
			/>
		</div>
	);
}
