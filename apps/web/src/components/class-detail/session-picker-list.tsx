import { type RefObject, useState } from "react";
import { Button } from "@/components/ui/button";
import type { ClassSession } from "@/lib/class-sessions";
import { formatSessionDate } from "@/lib/class-sessions";
import { cn } from "@/lib/cn";

const GROUPS = [
	{ id: "today", label: "Hôm nay" },
	{ id: "unmarked", label: "Cần điểm danh" },
	{ id: "upcoming", label: "Sắp tới" },
	{ id: "past", label: "Đã qua" },
] as const;
export type SessionGroupId = (typeof GROUPS)[number]["id"];

/** Nhóm dài chỉ hiện vài buổi đầu; nhóm nào chỉ dôi 1–2 buổi thì hiện hết. */
const PREVIEW: Record<SessionGroupId, number> = {
	today: Number.POSITIVE_INFINITY,
	unmarked: Number.POSITIVE_INFINITY,
	upcoming: 3,
	past: 6,
};
const MIN_HIDDEN = 3;

export interface SessionPickerItem {
	session: ClassSession;
	group: SessionGroupId;
	title: string;
	/** Trạng thái ngắn ở cuối dòng; rỗng = không có gì cần nói. */
	note: string;
	tone: "warn" | "muted";
}

export function SessionPickerList({
	items,
	total,
	selectedDateISO,
	onSelect,
	selectedRef,
}: {
	items: readonly SessionPickerItem[];
	total: number;
	selectedDateISO: string | null;
	onSelect: (dateISO: string) => void;
	selectedRef: RefObject<HTMLButtonElement | null>;
}) {
	const [expanded, setExpanded] = useState<ReadonlySet<SessionGroupId>>(
		new Set(),
	);

	return (
		<div className="space-y-4">
			{GROUPS.map(({ id, label }) => {
				const inGroup = items.filter((item) => item.group === id);
				if (inGroup.length === 0) return null;
				// Buổi mới qua nằm trên: đó là buổi hay phải mở lại nhất.
				const ordered = id === "past" ? [...inGroup].reverse() : inGroup;
				const limit = PREVIEW[id];
				const collapsible = ordered.length - limit >= MIN_HIDDEN;
				const open = expanded.has(id);
				const visible =
					collapsible && !open
						? ordered.filter(
								(item, i) =>
									i < limit || item.session.dateISO === selectedDateISO,
							)
						: ordered;
				const hiddenCount = ordered.length - visible.length;
				return (
					<div key={id}>
						<h3 className="mb-1 px-2 font-medium text-muted-foreground text-xs">
							{label} <span className="tabular-nums">({ordered.length})</span>
						</h3>
						<ol className="grid min-w-0 grid-cols-1 gap-0.5">
							{visible.map(({ session, title, note, tone }) => {
								const selected = session.dateISO === selectedDateISO;
								const [weekday, dayMonth] = formatSessionDate(
									session.dateISO,
								).split(", ");
								return (
									<li
										key={`session-${session.dateISO}-${session.index}`}
										data-testid="session-row"
									>
										<button
											ref={selected ? selectedRef : undefined}
											type="button"
											data-testid={`session-select-${session.dateISO}`}
											aria-current={selected ? "true" : undefined}
											onClick={() => onSelect(session.dateISO)}
											className={cn(
												"flex w-full min-w-0 items-center gap-3 rounded-lg border border-transparent px-2 py-2 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:shadow-[var(--focus-ring)]",
												selected && "border-primary bg-muted",
											)}
										>
											<span className="w-14 shrink-0 text-center leading-tight">
												<span className="block text-muted-foreground text-xs">
													{weekday}
													<span className="sr-only">, </span>
												</span>
												<span className="block font-semibold tabular-nums">
													{dayMonth}
												</span>
											</span>
											<span className="min-w-0 flex-1">
												<span
													className="block truncate font-medium text-sm"
													title={title}
												>
													{title}
												</span>
												<span className="block truncate text-muted-foreground text-xs tabular-nums">
													{session.index > 0 &&
														`Buổi ${session.index}/${total} · `}
													{session.time}
												</span>
											</span>
											{note && (
												<span
													className={cn(
														"max-w-28 shrink-0 text-right text-xs tabular-nums",
														tone === "warn"
															? "rounded-md bg-warn-soft px-1.5 py-0.5 font-medium text-foreground"
															: "text-muted-foreground",
													)}
												>
													{note}
												</span>
											)}
										</button>
									</li>
								);
							})}
						</ol>
						{collapsible && (hiddenCount > 0 || open) && (
							<Button
								type="button"
								variant="ghost"
								size="sm"
								aria-expanded={open}
								data-testid={`session-group-toggle-${id}`}
								className="mt-1 text-muted-foreground"
								onClick={() =>
									setExpanded((prev) => {
										const next = new Set(prev);
										if (!next.delete(id)) next.add(id);
										return next;
									})
								}
							>
								{open ? "Thu gọn" : `Xem thêm ${hiddenCount} buổi`}
							</Button>
						)}
					</div>
				);
			})}
		</div>
	);
}
