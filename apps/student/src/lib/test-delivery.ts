import type { StudentAssignment } from "@teacher-os/api/contracts";
import { hasGradableTask } from "@teacher-os/api/lib/ielts-band";
import { sanitizeReturnTo } from "@/lib/quiz-exit-target";

/** Một dòng trong danh sách bài: bài thường, hoặc cả bộ đề khi có `test`. */
export type AssignmentEntry = StudentAssignment & {
	test?: { key: string; done: number; total: number; locked?: number };
};

function latest(values: Array<string | null | undefined>): string | null {
	let result: string | null = null;
	for (const value of values) {
		if (value && (result === null || Date.parse(value) > Date.parse(result))) {
			result = value;
		}
	}
	return result;
}

function isGraded(part: StudentAssignment): boolean {
	return Boolean(part.gradedAt || part.scores || part.gradeScore != null);
}

function needsGrading(part: StudentAssignment): boolean {
	return hasGradableTask({
		skill: part.skill ?? "",
		hasWriting: part.hasWriting,
	});
}

/**
 * Gộp các phần thành một bài giả để mọi chỗ tính hạn và trạng thái dùng chung
 * một cách. Điểm nằm ở từng phần nên dòng của cả bộ không mang điểm.
 */
function testEntry(
	first: StudentAssignment,
	delivery: { key: string; title: string },
	parts: StudentAssignment[],
): AssignmentEntry {
	const { testDelivery: _delivery, ...base } = first;
	const done = parts.filter((part) => part.submittedAt).length;
	// Phần đang khóa chưa làm được nên không tính là việc còn phải làm.
	const allDone = done === parts.length;
	const locked = lockedParts(parts);
	const gradable = parts.filter(needsGrading);
	const allGraded = gradable.length > 0 && gradable.every(isGraded);
	return {
		...base,
		title: delivery.title,
		// Chỉ để tính trạng thái: còn phần chờ chấm thì cả bộ chờ giáo viên chấm.
		skill: allDone && gradable.length > 0 && !allGraded ? "writing" : null,
		hasWriting: false,
		submittedAt: allDone ? latest(parts.map((part) => part.submittedAt)) : null,
		gradedAt:
			allDone && allGraded
				? (latest(gradable.map((part) => part.gradedAt)) ??
					latest(gradable.map((part) => part.submittedAt)))
				: null,
		scores: null,
		gradeScore: null,
		gradeCriteria: null,
		test: {
			key: delivery.key,
			done,
			total: parts.length + locked,
			...(locked > 0 ? { locked } : {}),
		},
	};
}

/**
 * Các phần của cùng một bộ đề thành một dòng, đứng ở chỗ phần đầu tiên trong
 * danh sách. Gọi lại trên kết quả đã gộp không đổi gì.
 */
export function collapseTestDeliveries(
	assignments: readonly StudentAssignment[],
): AssignmentEntry[] {
	const partsByKey = new Map<string, StudentAssignment[]>();
	for (const item of assignments) {
		const key = item.testDelivery?.key;
		if (!key) continue;
		const parts = partsByKey.get(key);
		if (parts) parts.push(item);
		else partsByKey.set(key, [item]);
	}
	if (partsByKey.size === 0) return [...assignments];

	const entries: AssignmentEntry[] = [];
	for (const item of assignments) {
		const delivery = item.testDelivery;
		if (!delivery) {
			entries.push(item);
			continue;
		}
		const parts = partsByKey.get(delivery.key);
		if (!parts) continue;
		partsByKey.delete(delivery.key);
		entries.push(testEntry(item, delivery, parts));
	}
	return entries;
}

/** Số phần chưa nộp mà server đang giữ lại vì chặng 2 còn khóa. */
export function lockedParts(parts: readonly StudentAssignment[]): number {
	return parts[0]?.testDelivery?.lockedParts ?? 0;
}

/** Phần chưa nộp đầu tiên theo thứ tự trong bộ. */
export function nextPendingPart(
	parts: readonly StudentAssignment[],
): StudentAssignment | null {
	const pending = parts
		.filter((part) => !part.submittedAt)
		.sort(
			(a, b) =>
				(a.testDelivery?.position ?? 0) - (b.testDelivery?.position ?? 0),
		);
	return pending[0] ?? null;
}

/** Nhãn số phần đã nộp, dùng ở mọi danh sách. */
export function testProgressLabel(test: {
	done: number;
	total: number;
	locked?: number;
}) {
	const progress = `Bộ đề · ${test.done}/${test.total} phần`;
	return test.locked ? `${progress} · ${test.locked} phần đang khóa` : progress;
}

const TEST_PATH_RE = /^\/learn\/tests\/([^/?#]+)$/;

export function testDeliveryPath(key: string): string {
	return `/learn/tests/${encodeURIComponent(key)}`;
}

/** Trang làm bài và trang kết quả biết mình thuộc bộ đề nào qua `returnTo`. */
export function testDeliveryKeyFromReturnTo(raw: unknown): string | null {
	const safe = sanitizeReturnTo(raw);
	const match = safe ? TEST_PATH_RE.exec(safe) : null;
	if (!match?.[1]) return null;
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return null;
	}
}
