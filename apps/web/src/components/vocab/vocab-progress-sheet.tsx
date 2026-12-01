import type { VocabProgressOverviewStudent } from "@teacher-os/api/contracts";
import { X } from "lucide-react";
import { useCallback, useEffect, useId, useRef } from "react";
import { Avatar } from "@/components/ui/avatar";
import { initials } from "@/lib/mock-data";
import {
	computeStudentMetrics,
	formatRelativeDayVN,
	type VocabProgressRange,
} from "./vocab-progress-helpers";
import { VocabProgressStudentDetail } from "./vocab-progress-student-detail";

const SHEET_FOCUSABLE =
	'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isElementVisibleForFocus(el: HTMLElement): boolean {
	if (el.hasAttribute("hidden")) return false;
	if (el.closest("[hidden],[aria-hidden='true']")) return false;
	const style = window.getComputedStyle(el);
	return style.display !== "none" && style.visibility !== "hidden";
}

export function VocabProgressSheet({
	student,
	scopeLabel,
	range,
	todayISO,
	classNameById,
	onClose,
}: {
	student: VocabProgressOverviewStudent | null;
	scopeLabel: string;
	range: VocabProgressRange;
	todayISO: string;
	classNameById: ReadonlyMap<string, string>;
	onClose: () => void;
}) {
	const titleId = useId();
	const overlayRef = useRef<HTMLDivElement>(null);
	const panelRef = useRef<HTMLDivElement>(null);
	const closeBtnRef = useRef<HTMLButtonElement>(null);
	const prevFocusedRef = useRef<HTMLElement | null>(null);
	const hadPointerDownRef = useRef(false);
	const pointerDownBackdropRef = useRef(false);
	const onCloseRef = useRef(onClose);

	useEffect(() => {
		onCloseRef.current = onClose;
	});

	const trapFocus = useCallback((e: KeyboardEvent) => {
		if (e.key !== "Tab" || !panelRef.current) return;
		const focusables = Array.from(
			panelRef.current.querySelectorAll<HTMLElement>(SHEET_FOCUSABLE),
		).filter(isElementVisibleForFocus);
		if (focusables.length === 0) return;
		const first = focusables[0];
		const last = focusables[focusables.length - 1];
		if (!first || !last) return;
		if (e.shiftKey && document.activeElement === first) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && document.activeElement === last) {
			e.preventDefault();
			first.focus();
		}
	}, []);

	const studentId = student?.studentId ?? null;

	useEffect(() => {
		if (!studentId) return;
		prevFocusedRef.current = document.activeElement as HTMLElement | null;
		const prevOverflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";

		closeBtnRef.current?.focus();

		const onKeyDown = (e: KeyboardEvent) => {
			if (e.defaultPrevented) return;
			if (e.key === "Escape") {
				e.preventDefault();
				onCloseRef.current();
				return;
			}
			trapFocus(e);
		};
		document.addEventListener("keydown", onKeyDown);

		return () => {
			hadPointerDownRef.current = false;
			pointerDownBackdropRef.current = false;
			document.body.style.overflow = prevOverflow;
			document.removeEventListener("keydown", onKeyDown);
			prevFocusedRef.current?.focus();
		};
	}, [studentId, trapFocus]);

	if (!student) return null;

	const metrics = computeStudentMetrics(student, range, todayISO);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: backdrop click-outside mirrors Escape key handled on document
		// biome-ignore lint/a11y/useKeyWithClickEvents: Escape key handler attached in effect
		<div
			ref={overlayRef}
			className="fixed inset-0 z-100 flex justify-end bg-black/35"
			onPointerDown={(e) => {
				hadPointerDownRef.current = true;
				pointerDownBackdropRef.current = e.target === overlayRef.current;
			}}
			onClick={(e) => {
				const allowed = hadPointerDownRef.current
					? pointerDownBackdropRef.current
					: true;
				hadPointerDownRef.current = false;
				pointerDownBackdropRef.current = false;
				if (allowed && e.target === overlayRef.current) {
					onClose();
				}
			}}
		>
			<div
				ref={panelRef}
				role="dialog"
				aria-modal="true"
				aria-labelledby={titleId}
				data-testid="vocab-progress-sheet"
				className="flex h-dvh w-full max-w-[560px] flex-col border-border border-l bg-background text-foreground shadow-2xl"
			>
				<div className="flex items-start gap-3 border-border border-b px-5 py-4 sm:px-6 sm:py-5">
					<Avatar text={initials(student.name)} size="md" />
					<div className="min-w-0 flex-1">
						<h2
							id={titleId}
							className="truncate font-semibold text-lg tracking-tight"
						>
							{student.name}
						</h2>
						<p className="mt-0.5 text-muted-foreground text-xs">
							{scopeLabel} · học gần nhất:{" "}
							{formatRelativeDayVN(metrics.since).toLowerCase()}
						</p>
					</div>
					<button
						ref={closeBtnRef}
						type="button"
						onClick={onClose}
						aria-label="Đóng chi tiết học viên"
						className="grid size-10 shrink-0 place-items-center rounded-md text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
					>
						<X aria-hidden="true" className="size-4.5" />
					</button>
				</div>

				<div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 pb-8 sm:px-6">
					<VocabProgressStudentDetail
						student={student}
						range={range}
						todayISO={todayISO}
						classNameById={classNameById}
						wide={false}
					/>
				</div>
			</div>
		</div>
	);
}
