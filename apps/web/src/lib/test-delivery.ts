import { isTargetSubmitted } from "@/lib/class-assignment-work";
import type { ClassAssignment } from "@/lib/mock-data";

/**
 * Một việc đã giao cho lớp: một bài lẻ, hoặc cả bộ đề khi có `test`. Bộ đề mang
 * mã của phần đầu, tên của bộ và tiến độ gộp, nên mọi nơi đọc bài lẻ vẫn đọc
 * được nó.
 */
export interface AssignedWork extends ClassAssignment {
	test?: { key: string; parts: readonly ClassAssignment[] };
}

type Target = ClassAssignment["targets"][number];

/** Học viên chỉ xong bộ khi đã nộp mọi phần; mốc nộp là lần nộp cuối. */
function mergeTargets(parts: readonly ClassAssignment[]): Target[] {
	const byStudent = new Map<string, Target[]>();
	for (const target of parts.flatMap((part) => part.targets)) {
		const list = byStudent.get(target.studentId);
		if (list) list.push(target);
		else byStudent.set(target.studentId, [target]);
	}
	return [...byStudent].map(([studentId, targets]) => {
		if (!targets.every(isTargetSubmitted)) {
			return { studentId, submittedAt: null, attemptId: null };
		}
		const last = targets.reduce((a, b) =>
			(b.submittedAt ?? "") > (a.submittedAt ?? "") ? b : a,
		);
		return {
			studentId,
			submittedAt: last.submittedAt,
			attemptId: last.attemptId ?? null,
		};
	});
}

/** Gộp các phần cùng một lượt giao bộ đề thành một dòng, giữ thứ tự danh sách. */
export function groupDeliveries(
	assignments: readonly AssignedWork[],
): AssignedWork[] {
	const partsByKey = new Map<string, ClassAssignment[]>();
	for (const ca of assignments) {
		if (!ca.testDelivery || ca.test) continue;
		const parts = partsByKey.get(ca.testDelivery.key);
		if (parts) parts.push(ca);
		else partsByKey.set(ca.testDelivery.key, [ca]);
	}
	const placed = new Set<string>();
	return assignments.flatMap((ca): AssignedWork[] => {
		if (!ca.testDelivery || ca.test) return [ca];
		const { key, title } = ca.testDelivery;
		if (placed.has(key)) return [];
		placed.add(key);
		const parts = [...(partsByKey.get(key) ?? [ca])].sort(
			(a, b) =>
				(a.testDelivery?.position ?? 0) - (b.testDelivery?.position ?? 0),
		);
		const first = parts[0] ?? ca;
		return [
			{
				...first,
				title,
				// Còn một phần giữ kín thì cả bộ vẫn cần được mở.
				examLock: parts.find((part) => part.examLock)?.examLock ?? null,
				inProgressCount: Math.max(
					...parts.map((part) => part.inProgressCount ?? 0),
				),
				targets: mergeTargets(parts),
				test: { key, parts },
			},
		];
	});
}

/** Các bài giao nằm trong một việc: các phần của bộ đề, hoặc chính bài lẻ. */
export function partsOfWork(work: AssignedWork): readonly ClassAssignment[] {
	return work.test?.parts ?? [work];
}

/** Từ một phần bất kỳ tìm ra cả bộ đề; bài lẻ trả về nguyên vẹn. */
export function wholeDelivery(
	assignments: readonly ClassAssignment[],
	work: AssignedWork,
): AssignedWork {
	const key = work.testDelivery?.key;
	if (!key || work.test) return work;
	const parts = assignments.filter((ca) => ca.testDelivery?.key === key);
	return groupDeliveries(parts)[0] ?? work;
}

/** Đã có học viên nộp ít nhất một phần thì không thu hồi được nữa. */
export function hasAnySubmission(work: AssignedWork): boolean {
	return partsOfWork(work).some((part) => part.targets.some(isTargetSubmitted));
}

/** Học viên chưa được giao bài, hoặc thiếu ít nhất một phần của bộ đề. */
export function missingStudentIds(
	work: AssignedWork,
	studentIds: readonly string[],
): string[] {
	const targeted = partsOfWork(work).map(
		(part) => new Set(part.targets.map((t) => t.studentId)),
	);
	return studentIds.filter((id) => !targeted.every((set) => set.has(id)));
}

/** Lượt giao bộ đề gồm đúng các đề này, không thừa không thiếu. */
export function promptsGivenAsTest(
	assignments: readonly ClassAssignment[],
	promptIds: readonly string[],
): AssignedWork | undefined {
	const wanted = new Set(promptIds);
	return groupDeliveries(assignments).find(
		({ test }) =>
			test !== undefined &&
			test.parts.length === wanted.size &&
			test.parts.every((part) => wanted.has(part.promptId)),
	);
}
