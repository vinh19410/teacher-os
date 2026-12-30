import { SESSION_DATE } from "./class-teacher-scope.test-support";
import type { ScopedIdKind } from "./lib/access/class-scope";
import {
	type IdRule,
	ROUTE_SCOPES,
	type RouteScopeRule,
} from "./lib/access/route-scope-registry";

/** ID hợp lệ của mỗi loại, và mọi ID phải bị chặn kèm lý do. */
export const IDS: Record<
	ScopedIdKind,
	{ ok: string; bad: Record<string, string> }
> = {
	class: {
		ok: "cls-a",
		bad: { "lớp khác": "cls-b", "trung tâm khác": "cls-x" },
	},
	student: {
		ok: "stu-a",
		bad: { "lớp khác": "stu-b", "trung tâm khác": "stu-x" },
	},
	lesson: {
		ok: "les-a",
		bad: {
			"lớp khác": "les-b",
			"học viên của mình ở lớp khác": "les-shared-b",
			"trung tâm khác": "les-x",
		},
	},
	"class-assignment": {
		ok: "ca-a",
		bad: { "lớp khác": "ca-b", "trung tâm khác": "ca-x" },
	},
	attempt: {
		ok: "att-a",
		bad: {
			"lớp khác": "att-b",
			"học viên của mình ở lớp khác": "att-shared-b",
			"trung tâm khác": "att-x",
			"bài tự luyện không gắn lớp": "att-practice-a",
		},
	},
	"student-assignment": {
		ok: "asg-a",
		bad: { "lớp khác": "asg-b", "trung tâm khác": "asg-x" },
	},
	"prompt-read": {
		ok: "prm-a",
		bad: { "đề riêng của người khác": "prm-own-b", "trung tâm khác": "prm-x" },
	},
	"prompt-edit": {
		ok: "prm-own-a",
		bad: {
			"đề kho chung": "prm-a",
			"đề riêng của người khác": "prm-own-b",
			"đề mình soạn cho lớp đã rời": "prm-left-class",
			"đề mình soạn đang giao ở lớp đã rời": "prm-left-used",
			"đề mình soạn nằm trong bộ đề của lớp đã rời": "prm-left-in-test",
			"trung tâm khác": "prm-own-x",
		},
	},
	"test-edit": {
		ok: "tst-own-a",
		bad: {
			"bộ đề kho chung": "tst-a",
			"bộ đề riêng của người khác": "tst-own-b",
			"bộ đề mình soạn cho lớp đã rời": "tst-left-class",
			"bộ đề có đề riêng đang giao ở lớp đã rời": "tst-left-used",
			"trung tâm khác": "tst-own-x",
		},
	},
	"prompt-audio-file": {
		ok: "audio-a",
		bad: { "audio đề riêng của người khác": "audio-b" },
	},
	"material-read": {
		ok: "mat-a",
		bad: {
			"tài liệu riêng của người khác": "mat-own-b",
			"trung tâm khác": "mat-x",
		},
	},
	"material-edit": {
		ok: "mat-own-a",
		bad: {
			"tài liệu kho gốc": "mat-a",
			"tài liệu riêng của người khác": "mat-own-b",
			"tài liệu mình soạn cho lớp đã rời": "mat-left-class",
			"tài liệu mình soạn đang gắn ở lớp đã rời": "mat-left-in-class",
			"tài liệu mình soạn ở buổi học lớp đã rời": "mat-left-in-session",
			"tài liệu mình soạn ở giáo trình lớp đã rời": "mat-left-in-syllabus",
			"trung tâm khác": "mat-own-x",
		},
	},
	"deck-read": {
		ok: "deck-org-a",
		bad: {
			"bộ từ lớp khác": "deck-b",
			"bộ từ riêng của người khác": "deck-own-b",
			"trung tâm khác": "deck-org-x",
		},
	},
	"deck-edit": {
		ok: "deck-a",
		bad: {
			"bộ từ kho chung": "deck-org-a",
			"bộ từ riêng của người khác": "deck-own-b",
			"bộ từ lớp khác": "deck-b",
			"trung tâm khác": "deck-x",
		},
	},
	"word-read": {
		ok: "word-org-a",
		bad: {
			"từ của lớp khác": "word-b",
			"từ trong bộ riêng của người khác": "word-own-b",
			"trung tâm khác": "word-org-x",
		},
	},
	"word-edit": {
		ok: "word-a",
		bad: {
			"từ kho chung": "word-org-a",
			"từ trong bộ riêng của người khác": "word-own-b",
			"từ của lớp khác": "word-b",
			"trung tâm khác": "word-x",
		},
	},
	suggestion: {
		ok: "sug-a",
		bad: {
			"học viên lớp khác": "sug-b",
			"học viên của mình, bộ từ lớp khác": "sug-shared-b",
			"trung tâm khác": "sug-x",
		},
	},
	"study-pack-read": {
		ok: "pack-a",
		bad: {
			"bộ đề riêng của người khác": "pack-own-b",
			"trung tâm khác": "pack-x",
		},
	},
	"study-pack-edit": {
		ok: "pack-own-a",
		bad: {
			"bộ đề kho chung": "pack-a",
			"bộ đề riêng của người khác": "pack-own-b",
			"bộ đề của nền tảng": "pack-platform",
			"bộ đề mình soạn đang giao ở lớp đã rời": "pack-left-used",
			"trung tâm khác": "pack-own-x",
		},
	},
	"syllabus-read": {
		ok: "tpl-a",
		bad: {
			"giáo trình riêng của người khác": "tpl-own-b",
			"bản sao của lớp khác": "syl-b",
			"trung tâm khác": "tpl-x",
		},
	},
	"syllabus-edit": {
		ok: "tpl-own-a",
		bad: {
			"giáo trình kho chung": "tpl-a",
			"giáo trình riêng của người khác": "tpl-own-b",
			"bản sao của chính lớp mình": "syl-a",
			"giáo trình mình soạn mà lớp đã rời đang dùng": "tpl-left-used",
			"trung tâm khác": "tpl-own-x",
		},
	},
};

export function isScopedKind(rule: IdRule): rule is ScopedIdKind {
	return Object.hasOwn(IDS, rule);
}

function validId(rule: IdRule): string {
	if (rule === "value") return SESSION_DATE;
	return isScopedKind(rule) ? IDS[rule].ok : "id-khac";
}

export const openRoutes = Object.entries(ROUTE_SCOPES).filter(
	([, rule]) => rule.scope !== "owner-only",
);
export const ownerOnlyRoutes = Object.entries(ROUTE_SCOPES).filter(
	([, rule]) => rule.scope === "owner-only",
);

/** Dựng request với mọi ID hợp lệ, trừ một ID bị thay. */
export function buildRequest(
	key: string,
	rule: RouteScopeRule,
	replaced?: { where: "path" | "field"; name: string; id: string },
): { path: string; method: string; body?: unknown } {
	const [method = "", pattern = ""] = key.split(" ");
	const path = pattern.replaceAll(/:(\w+)/g, (_, name: string) => {
		if (replaced?.where === "path" && replaced.name === name) {
			return replaced.id;
		}
		return validId(rule.params?.[name] ?? "child");
	});
	const fields = Object.entries(rule.fields ?? {})
		.filter(([, idRule]) => idRule !== "never" && idRule !== "off")
		.map(([name, idRule]) => {
			const id =
				replaced?.where === "field" && replaced.name === name
					? replaced.id
					: validId(idRule);
			return [name, id] as const;
		});
	if (method === "GET" || rule.binaryBody) {
		const query = new URLSearchParams(fields.map(([name, id]) => [name, id]));
		return { method, path: fields.length > 0 ? `${path}?${query}` : path };
	}
	return {
		method,
		path,
		body: Object.fromEntries(
			fields.map(([name, id]) => [name, name.endsWith("Ids") ? [id] : id]),
		),
	};
}
