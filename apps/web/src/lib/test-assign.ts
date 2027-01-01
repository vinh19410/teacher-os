import {
	assignmentTestPartLabel,
	type KernelAssignmentTestRow,
} from "@teacher-os/api/contracts";
import type { AssignmentPrompt, ClassAssignment } from "@/lib/mock-data";

export interface TestPartSummary {
	promptId: string;
	label: string;
	title: string;
	/** Bản nháp, hoặc đề không còn mở được, thì chưa giao được cả bộ. */
	ready: boolean;
}

/** Các phần của bộ đề theo thứ tự học viên làm. */
export function testPartSummaries(
	test: Pick<KernelAssignmentTestRow, "skill" | "parts">,
	prompts: readonly Pick<AssignmentPrompt, "id" | "title" | "status">[],
): TestPartSummary[] {
	return [...test.parts]
		.sort((a, b) => a.position - b.position)
		.map(({ part, position, promptId }) => {
			const prompt = prompts.find(({ id }) => id === promptId);
			return {
				promptId,
				label: assignmentTestPartLabel(test.skill, part, position),
				title: prompt?.title ?? "Đề không còn trong kho",
				ready: prompt?.status === "ready",
			};
		});
}

/** Tên các đề của bộ mà lớp đã được giao riêng, ngoài các lượt giao cả bộ. */
export function promptsGivenAlone(
	classAssignments: readonly ClassAssignment[],
	classId: string,
	parts: readonly TestPartSummary[],
): string[] {
	const alone = new Set(
		classAssignments
			.filter((ca) => ca.classId === classId && !ca.testDelivery)
			.map((ca) => ca.promptId),
	);
	return parts.filter((p) => alone.has(p.promptId)).map((p) => p.title);
}
