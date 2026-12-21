import {
	DARK_MODE_RULES,
	DEFAULT_BRAND_NAME,
	EMAIL_FONT_STACK,
	escapeEmailHtml,
	isSafeEmailUrl,
	sanitizeSingleLine,
} from "./email-html";
import {
	COMPACT_STUDENT_THRESHOLD,
	GMAIL_CLIP_TARGET_HTML_BYTES,
	WEEKLY_REPORT_TOP_WEAKEST_TYPES_MAX,
	type WeeklyReportEmailPart,
	type WeeklyReportStudentItem,
	type WeeklyReportSummary,
	type WeeklyReportWindowDto,
} from "./weekly-student-report-contracts";

const TEXT_ENCODER = new TextEncoder();

export function utf8ByteLength(value: string): number {
	return TEXT_ENCODER.encode(value).byteLength;
}

const MAX_CLASS_NAMES_IN_EMAIL = 3;
const MAX_NOTES_IN_EMAIL = 2;
const MAX_NOTE_CHARS = 120;
const MAX_GRADES_IN_EMAIL = 2;
const MAX_SUBJECT_LEN = 250;

const REPORT_DARK_MODE_RULES = [
	...DARK_MODE_RULES,
	".badge-urgent { background-color: #450a0a !important; border-color: #b91c1c !important; color: #fecaca !important; }",
	".badge-watch { background-color: #451a03 !important; border-color: #b45309 !important; color: #fef3c7 !important; }",
	".badge-stable { background-color: #064e3b !important; border-color: #047857 !important; color: #d1fae5 !important; }",
	".badge-inactive { background-color: #262626 !important; border-color: #404040 !important; color: #d4d4d4 !important; }",
	".card-urgent { border-left-color: #ef4444 !important; }",
] as const;

export interface WeeklyStudentReportEmailInput {
	orgName: string;
	brandName?: string;
	recipientEmail?: string;
	/** Tắt khi render preview cho `!canManageWeeklyReports` (R-10). */
	includeRecipientInFooter?: boolean;
	appOrigin?: string;
	window: WeeklyReportWindowDto;
	summary: WeeklyReportSummary;
	students: readonly WeeklyReportStudentItem[];
	truncated?: boolean;
	excludedCorruptAttempts?: number;
}

export function sanitizeEmailHeaderText(value: string, maxLen = 200): string {
	let cleaned = "";
	for (let i = 0; i < value.length; i += 1) {
		const code = value.charCodeAt(i);
		if (
			code <= 0x1f ||
			code === 0x7f ||
			(code >= 0x80 && code <= 0x9f) ||
			(code >= 0x202a && code <= 0x202e) ||
			(code >= 0x2066 && code <= 0x2069)
		) {
			if (code === 0x0a || code === 0x0d) cleaned += " ";
			continue;
		}
		cleaned += value[i];
	}
	const single = sanitizeSingleLine(cleaned);
	return single.length > maxLen ? `${single.slice(0, maxLen - 1)}…` : single;
}

function truncateText(value: string, maxLen: number): string {
	const cleaned = sanitizeEmailHeaderText(value, maxLen);
	return cleaned;
}

function safeAbsoluteEmailUrl(
	origin: string | undefined,
	path: string,
): string | null {
	if (!origin) return null;
	const trimmedOrigin = sanitizeEmailHeaderText(origin, 512).replace(
		/\/+$/,
		"",
	);
	if (!trimmedOrigin || !/^https?:\/\//i.test(trimmedOrigin)) return null;
	const fullUrl = `${trimmedOrigin}${path}`;
	if (!isSafeEmailUrl(fullUrl)) return null;
	return fullUrl;
}

function formatDayMonth(isoDate: string): string {
	const parts = isoDate.split("-");
	if (parts.length !== 3) return isoDate;
	return `${parts[2]}/${parts[1]}`;
}

function formatDayMonthYear(isoDate: string): string {
	const parts = isoDate.split("-");
	if (parts.length !== 3) return isoDate;
	return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function formatVietnamTimestampShort(isoString: string): string {
	const d = new Date(isoString);
	if (Number.isNaN(d.getTime())) return "";
	const parts = new Intl.DateTimeFormat("en-GB", {
		timeZone: "Asia/Ho_Chi_Minh",
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hourCycle: "h23",
	}).formatToParts(d);
	const get = (t: Intl.DateTimeFormatPartTypes) =>
		parts.find((p) => p.type === t)?.value ?? "00";
	return `${get("hour")}:${get("minute")} ${get("day")}/${get("month")}`;
}

function formatClassList(classes: WeeklyReportStudentItem["classes"]): string {
	if (classes.length === 0) return "";
	const visible = classes
		.slice(0, MAX_CLASS_NAMES_IN_EMAIL)
		.map((c) => truncateText(c.className, 40));
	const extra = classes.length - visible.length;
	return extra > 0 ? `${visible.join(", ")} +${extra}` : visible.join(", ");
}

function formatAttendanceText(
	att: WeeklyReportStudentItem["attendance"],
): string {
	if (att.scheduledCount === 0 && att.upcomingRemainingCount === 0) {
		return "Không có buổi học";
	}
	const parts: string[] = [];
	if (att.attendedDenominator > 0) {
		const rate = att.attendanceRate !== null ? ` (${att.attendanceRate}%)` : "";
		parts.push(
			`${att.presentCount + att.lateCount}/${att.attendedDenominator} buổi${rate}`,
		);
	}
	const details: string[] = [];
	if (att.lateCount > 0) details.push(`trễ ${att.lateCount}`);
	if (att.excusedCount > 0) details.push(`phép ${att.excusedCount}`);
	if (att.excusedShiftCount > 0) details.push(`dời ${att.excusedShiftCount}`);
	if (att.unexcusedCount > 0) details.push(`không bù ${att.unexcusedCount}`);
	if (att.unmarkedCount > 0) details.push(`chưa ĐD ${att.unmarkedCount}`);
	if (att.upcomingRemainingCount > 0) {
		details.push(`sắp tới ${att.upcomingRemainingCount}`);
	}
	if (details.length > 0) parts.push(details.join(", "));
	return parts.join(" · ") || "Không có buổi học";
}

function formatAssignmentText(
	a: WeeklyReportStudentItem["assignments"],
	att: WeeklyReportStudentItem["attempts"],
): string {
	const parts: string[] = [];
	if (a.dueCount > 0) {
		parts.push(`Nộp ${a.submittedCount}/${a.dueCount}`);
		if (a.submittedLateCount > 0) parts.push(`trễ ${a.submittedLateCount}`);
		if (a.overdueUnsubmittedCount > 0) {
			parts.push(`quá hạn ${a.overdueUnsubmittedCount}`);
		}
	} else {
		parts.push("Không bài đến hạn");
	}
	if (att.totalSubmitted > 0) {
		parts.push(`${att.totalSubmitted} lượt nộp/luyện`);
	}
	if (att.pendingGradingCount > 0) {
		parts.push(`Chờ chấm: ${att.pendingGradingCount}`);
	}
	const grades = att.recentGrades
		.slice(0, MAX_GRADES_IN_EMAIL)
		.map(
			(g) =>
				`${truncateText(g.skill.slice(0, 1).toUpperCase(), 2)}: ${truncateText(g.badge, 16)}`,
		);
	if (grades.length > 0) {
		const extra = att.extraGradedCount > 0 ? ` +${att.extraGradedCount}` : "";
		parts.push(`Điểm ${grades.join(", ")}${extra}`);
	}
	return parts.join(" · ");
}

function formatQuizText(q: WeeklyReportStudentItem["objectiveQuiz"]): string {
	if (q.totalQuestions === 0) return "Chưa có bài tự chấm";
	const head = `Đúng ${q.correctCount}/${q.totalQuestions} (${q.accuracyRate ?? 0}%)`;
	const weak = q.topWeakestTypes
		.slice(0, WEEKLY_REPORT_TOP_WEAKEST_TYPES_MAX)
		.map(
			(w) =>
				`${truncateText(w.label, 36)} (${w.incorrectCount}/${w.totalQuestions}, ${w.errorRate}%)`,
		);
	return weak.length > 0 ? `${head} · Hay sai: ${weak.join("; ")}` : head;
}

function formatVocabText(v: WeeklyReportStudentItem["vocab"]): string {
	if (v.totalReviews === 0) return "Chưa ôn từ";
	const retention =
		v.retentionRate !== null ? ` (nhớ ${v.retentionRate}%)` : "";
	return `${v.totalReviews} lượt ôn${retention}`;
}

function badgeMetaForStudent(student: WeeklyReportStudentItem): {
	label: string;
	cls: string;
	style: string;
	dot: string;
} {
	if (student.group === "attention" && student.attentionSeverity === "urgent") {
		return {
			label: "Cần chú ý ngay",
			cls: "badge-urgent",
			style: "background:#fef2f2;border:1px solid #fecaca;color:#991b1b;",
			dot: "#dc2626",
		};
	}
	if (student.group === "attention") {
		return {
			label: "Cần theo dõi",
			cls: "badge-watch",
			style: "background:#fffbeb;border:1px solid #fde68a;color:#92400e;",
			dot: "#d97706",
		};
	}
	if (student.group === "inactive") {
		return {
			label: "Chưa hoạt động",
			cls: "badge-inactive",
			style: "background:#f5f5f5;border:1px solid #e5e5e5;color:#525252;",
			dot: "#737373",
		};
	}
	return {
		label: "Ổn định",
		cls: "badge-stable",
		style: "background:#ecfdf5;border:1px solid #a7f3d0;color:#065f46;",
		dot: "#059669",
	};
}

function renderStudentHtmlBlock(
	student: WeeklyReportStudentItem,
	appOrigin: string | undefined,
	compact: boolean,
): string {
	const safeName = escapeEmailHtml(truncateText(student.studentName, 90));
	const safeClasses = escapeEmailHtml(formatClassList(student.classes));
	const encodedId = encodeURIComponent(student.studentId);
	const profileUrl = safeAbsoluteEmailUrl(appOrigin, `/students/${encodedId}`);
	const statsUrl = safeAbsoluteEmailUrl(
		appOrigin,
		`/students/${encodedId}?tab=stats&period=7d`,
	);

	const nameHtml = profileUrl
		? `<a href="${escapeEmailHtml(profileUrl)}" target="_blank" rel="noopener noreferrer" class="link-accent" style="color:#171717;text-decoration:none;">${safeName}</a>`
		: safeName;

	// Nhóm inactive: siêu gọn cuối email
	if (student.group === "inactive") {
		const linkHtml = profileUrl
			? ` · <a href="${escapeEmailHtml(profileUrl)}" target="_blank" rel="noopener noreferrer" class="link-accent" style="color:#171717;text-decoration:underline;">Hồ sơ</a>`
			: "";
		return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1px solid #e5e5e5;"><tr><td class="text-body" style="padding:5px 8px;font-size:12px;line-height:17px;color:#404040;"><strong class="text-main" style="color:#171717;">${nameHtml}</strong>${safeClasses ? ` <span class="text-muted" style="color:#737373;">· ${safeClasses}</span>` : ""}${linkHtml}</td></tr></table>`;
	}

	const badge = badgeMetaForStudent(student);
	const isUrgent =
		student.group === "attention" && student.attentionSeverity === "urgent";
	const borderLeft = isUrgent ? "border-left:3px solid #dc2626;" : "";
	const cardCls = isUrgent ? "bg-surface card-urgent" : "bg-surface";
	const pad = compact ? "7px 10px" : "10px 12px";
	const marginBottom = compact ? "6px" : "8px";
	const fontSize = compact ? "12px" : "12px";

	const reasonsHtml =
		student.attentionReasons.length > 0
			? `<div class="text-main" style="margin:3px 0 0 0;font-size:11px;line-height:16px;color:#991b1b;"><strong>Lý do:</strong> ${escapeEmailHtml(student.attentionReasons.map((r) => truncateText(r.label, 60)).join(" · "))}</div>`
			: "";

	const notes = student.attendance.notes
		.slice(0, MAX_NOTES_IN_EMAIL)
		.map((n) => truncateText(n, MAX_NOTE_CHARS))
		.filter((n) => n.length > 0);
	const notesHtml =
		notes.length > 0
			? `<div class="text-muted" style="margin:2px 0 0 0;font-size:11px;line-height:15px;color:#525252;">Ghi chú: ${escapeEmailHtml(notes.join(" | "))}</div>`
			: "";

	const links: string[] = [];
	if (profileUrl) {
		links.push(
			`<a href="${escapeEmailHtml(profileUrl)}" target="_blank" rel="noopener noreferrer" class="link-accent" style="color:#171717;text-decoration:underline;">Hồ sơ</a>`,
		);
	}
	if (statsUrl) {
		links.push(
			`<a href="${escapeEmailHtml(statsUrl)}" target="_blank" rel="noopener noreferrer" class="link-accent" style="color:#171717;text-decoration:underline;">Thống kê 7d</a>`,
		);
	}
	const linksHtml =
		links.length > 0
			? `<div style="margin:4px 0 0 0;font-size:11px;line-height:15px;">${links.join(" · ")}</div>`
			: "";

	const attText = escapeEmailHtml(formatAttendanceText(student.attendance));
	const assignText = escapeEmailHtml(
		formatAssignmentText(student.assignments, student.attempts),
	);
	const quizText = escapeEmailHtml(formatQuizText(student.objectiveQuiz));
	const vocabText = escapeEmailHtml(formatVocabText(student.vocab));

	return (
		`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="${cardCls}" style="margin:0 0 ${marginBottom} 0;background:#fafafa;border:1px solid #e5e5e5;${borderLeft}border-radius:6px;border-collapse:separate;">` +
		`<tr><td style="padding:${pad};font-size:${fontSize};line-height:17px;">` +
		`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
		`<td class="text-main" style="font-size:13px;line-height:18px;font-weight:700;color:#171717;vertical-align:top;">${nameHtml}${safeClasses ? ` <span class="text-muted" style="font-weight:400;font-size:11px;color:#525252;">· ${safeClasses}</span>` : ""}</td>` +
		`<td align="right" style="vertical-align:top;white-space:nowrap;padding-left:6px;"><span class="${badge.cls}" style="display:inline-block;padding:1px 7px;border-radius:999px;font-size:11px;line-height:15px;font-weight:600;${badge.style}">${escapeEmailHtml(badge.label)}</span></td>` +
		"</tr></table>" +
		reasonsHtml +
		notesHtml +
		`<div class="text-body" style="margin:4px 0 0 0;color:#404040;">` +
		`<strong>CC:</strong> ${attText}<br>` +
		`<strong>BT:</strong> ${assignText}<br>` +
		`<strong>Quiz:</strong> ${quizText} · <strong>TV:</strong> ${vocabText}` +
		"</div>" +
		linksHtml +
		"</td></tr></table>"
	);
}

function renderStudentPlainText(
	student: WeeklyReportStudentItem,
	rank: number,
	appOrigin: string | undefined,
): string {
	const name = truncateText(student.studentName, 90);
	const classes = formatClassList(student.classes);
	const badge = badgeMetaForStudent(student).label;
	const encodedId = encodeURIComponent(student.studentId);
	const profileUrl = safeAbsoluteEmailUrl(appOrigin, `/students/${encodedId}`);
	const statsUrl = safeAbsoluteEmailUrl(
		appOrigin,
		`/students/${encodedId}?tab=stats&period=7d`,
	);

	if (student.group === "inactive") {
		const parts = [
			`${rank}. ${name}${classes ? ` (${classes})` : ""} — ${badge}`,
		];
		if (profileUrl) parts.push(`Hồ sơ: ${profileUrl}`);
		return parts.join(" | ");
	}

	const lines: string[] = [
		`${rank}. ${name}${classes ? ` (${classes})` : ""} — ${badge}`,
	];
	if (student.attentionReasons.length > 0) {
		lines.push(
			`   Lý do: ${student.attentionReasons.map((r) => truncateText(r.label, 60)).join(" · ")}`,
		);
	}
	const notes = student.attendance.notes
		.slice(0, MAX_NOTES_IN_EMAIL)
		.map((n) => truncateText(n, MAX_NOTE_CHARS))
		.filter((n) => n.length > 0);
	if (notes.length > 0) {
		lines.push(`   Ghi chú: ${notes.join(" | ")}`);
	}
	lines.push(`   - Chuyên cần: ${formatAttendanceText(student.attendance)}`);
	lines.push(
		`   - Bài tập: ${formatAssignmentText(student.assignments, student.attempts)}`,
	);
	lines.push(`   - Quiz: ${formatQuizText(student.objectiveQuiz)}`);
	lines.push(`   - Từ vựng: ${formatVocabText(student.vocab)}`);
	if (profileUrl) lines.push(`   - Hồ sơ: ${profileUrl}`);
	if (statsUrl) lines.push(`   - Thống kê 7d: ${statsUrl}`);
	return lines.join("\n");
}

function buildSubject(
	window: WeeklyReportWindowDto,
	summary: WeeklyReportSummary,
	partIndex: number,
	partTotal: number,
): string {
	const range = `${formatDayMonth(window.weekStartISO)}–${formatDayMonth(window.weekEndISO)}`;
	const partLabel = partTotal > 1 ? ` [Phần ${partIndex}/${partTotal}]` : "";
	const partialTag = window.isPartialWeek ? " (tạm tính)" : "";
	const attn =
		summary.attentionCount > 0 ? ` · ${summary.attentionCount} cần chú ý` : "";
	return sanitizeEmailHeaderText(
		`[Báo cáo tuần ${range}]${partialTag} ${summary.totalStudents} học viên${attn}${partLabel}`,
		MAX_SUBJECT_LEN,
	);
}

function renderSummaryKpiHtml(
	summary: WeeklyReportSummary,
	appOrigin: string | undefined,
): string {
	const attVal =
		summary.overallAttendanceRate !== null
			? `${summary.overallAttendanceRate}%`
			: "—";
	const compVal =
		summary.totalAssignmentsDue > 0
			? `${summary.totalAssignmentsSubmitted}/${summary.totalAssignmentsDue}`
			: "—";
	const analyticsUrl = safeAbsoluteEmailUrl(appOrigin, "/analytics?period=7d");
	const analyticsLink = analyticsUrl
		? `<div style="margin:8px 0 0 0;font-size:12px;"><a href="${escapeEmailHtml(analyticsUrl)}" target="_blank" rel="noopener noreferrer" class="link-accent" style="color:#171717;text-decoration:underline;">Xem thống kê dạng bài 7 ngày</a></div>`
		: "";

	return (
		`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-surface" style="margin:0 0 16px 0;background:#fafafa;border:1px solid #e5e5e5;border-radius:8px;border-collapse:separate;">` +
		"<tr>" +
		`<td width="50%" style="padding:10px 12px;border-bottom:1px solid #e5e5e5;border-right:1px solid #e5e5e5;" class="border-row"><div class="text-main" style="font-size:18px;font-weight:700;color:#171717;">${summary.totalStudents}</div><div class="text-muted" style="font-size:11px;color:#525252;">HV đang học (${summary.stableCount + summary.attentionCount} hoạt động)</div></td>` +
		`<td width="50%" style="padding:10px 12px;border-bottom:1px solid #e5e5e5;" class="border-row"><div class="text-main" style="font-size:18px;font-weight:700;color:${summary.attentionCount > 0 ? "#dc2626" : "#171717"};">${summary.attentionCount}</div><div class="text-muted" style="font-size:11px;color:#525252;">Cần chú ý (${summary.urgentCount} ngay · ${summary.watchCount} theo dõi)</div></td>` +
		"</tr><tr>" +
		`<td width="50%" style="padding:10px 12px;border-right:1px solid #e5e5e5;"><div class="text-main" style="font-size:18px;font-weight:700;color:#171717;">${attVal}</div><div class="text-muted" style="font-size:11px;color:#525252;">Chuyên cần (${summary.totalSessionsPresentOrLate}/${summary.totalSessionsAttendedDenominator})</div></td>` +
		`<td width="50%" style="padding:10px 12px;"><div class="text-main" style="font-size:18px;font-weight:700;color:#171717;">${compVal}</div><div class="text-muted" style="font-size:11px;color:#525252;">BT nộp/đến hạn · Chờ chấm: ${summary.totalPendingGrading} · TV: ${summary.totalVocabReviews}</div></td>` +
		`</tr></table>${analyticsLink}`
	);
}

function renderPartDocument(params: {
	input: WeeklyStudentReportEmailInput;
	partIndex: number;
	partTotal: number;
	students: readonly WeeklyReportStudentItem[];
	startRank: number;
	compact: boolean;
}): WeeklyReportEmailPart {
	const { input, partIndex, partTotal, students, startRank, compact } = params;
	const brandName = sanitizeEmailHeaderText(
		input.brandName ?? DEFAULT_BRAND_NAME,
		100,
	);
	const orgName = sanitizeEmailHeaderText(input.orgName, 120);
	const showOrgName =
		orgName.length > 0 && orgName.toLowerCase() !== brandName.toLowerCase();
	const subject = buildSubject(
		input.window,
		input.summary,
		partIndex,
		partTotal,
	);
	const periodRange = `${formatDayMonth(input.window.weekStartISO)} – ${formatDayMonthYear(input.window.weekEndISO)}`;
	const partialNote = input.window.isPartialWeek
		? ` (Tạm tính đến ${formatVietnamTimestampShort(input.window.periodEndAt)} giờ VN)`
		: " (giờ VN)";

	const configUrl = safeAbsoluteEmailUrl(
		input.appOrigin,
		"/analytics?tab=weekly-report",
	);
	const analyticsUrl = safeAbsoluteEmailUrl(
		input.appOrigin,
		"/analytics?period=7d",
	);

	const mediaDarkCss = REPORT_DARK_MODE_RULES.map((r) => `  ${r}`).join("\n");
	const ogscDarkCss = REPORT_DARK_MODE_RULES.map(
		(r) => `[data-ogsc] ${r}`,
	).join("\n");

	const partBannerHtml =
		partTotal > 1
			? `<div class="badge-watch" style="margin:0 0 12px 0;padding:8px 10px;border-radius:6px;background:#fffbeb;border:1px solid #fde68a;color:#92400e;font-size:12px;line-height:17px;"><strong>[Phần ${partIndex}/${partTotal}]</strong> Học viên ${startRank}–${startRank + students.length - 1} / ${input.summary.totalStudents} (nhóm Cần chú ý được xếp lên đầu).</div>`
			: "";

	const headerHtml =
		partIndex === 1
			? `<div class="text-main" style="font-size:14px;font-weight:700;color:#171717;">${escapeEmailHtml(brandName)}</div>` +
				(showOrgName
					? `<div class="text-muted" style="font-size:12px;color:#737373;">${escapeEmailHtml(orgName)}</div>`
					: "") +
				`<h1 class="text-main" style="margin:10px 0 6px 0;font-size:19px;line-height:26px;font-weight:700;color:#171717;">Báo cáo học tập tuần ${escapeEmailHtml(periodRange)}</h1>` +
				`<p class="text-muted" style="margin:0 0 12px 0;font-size:12px;color:#525252;">Kỳ tổng hợp từ Thứ 2 ${escapeEmailHtml(formatDayMonth(input.window.weekStartISO))} đến ${escapeEmailHtml(formatDayMonthYear(input.window.effectiveEndDateISO))}${escapeEmailHtml(partialNote)}</p>` +
				partBannerHtml +
				renderSummaryKpiHtml(input.summary, input.appOrigin)
			: `<div class="text-main" style="font-size:14px;font-weight:700;color:#171717;">${escapeEmailHtml(brandName)} · Báo cáo tuần ${escapeEmailHtml(periodRange)}</div>` +
				partBannerHtml;

	const attentionStudents = students.filter((s) => s.group === "attention");
	const stableStudents = students.filter((s) => s.group === "stable");
	const inactiveStudents = students.filter((s) => s.group === "inactive");

	const sectionsHtml: string[] = [];
	if (attentionStudents.length > 0) {
		sectionsHtml.push(
			`<h2 class="text-main" style="margin:14px 0 8px 0;font-size:13px;font-weight:700;color:#991b1b;text-transform:uppercase;letter-spacing:0.02em;">Cần chú ý (${attentionStudents.length})</h2>` +
				attentionStudents
					.map((s) => renderStudentHtmlBlock(s, input.appOrigin, compact))
					.join(""),
		);
	}
	if (stableStudents.length > 0) {
		sectionsHtml.push(
			`<h2 class="text-main" style="margin:14px 0 8px 0;font-size:13px;font-weight:700;color:#065f46;text-transform:uppercase;letter-spacing:0.02em;">Ổn định (${stableStudents.length})</h2>` +
				stableStudents
					.map((s) => renderStudentHtmlBlock(s, input.appOrigin, compact))
					.join(""),
		);
	}
	if (inactiveStudents.length > 0) {
		sectionsHtml.push(
			`<h2 class="text-muted" style="margin:14px 0 6px 0;font-size:12px;font-weight:700;color:#525252;text-transform:uppercase;letter-spacing:0.02em;">Chưa có hoạt động (${inactiveStudents.length})</h2>` +
				inactiveStudents
					.map((s) => renderStudentHtmlBlock(s, input.appOrigin, compact))
					.join(""),
		);
	}

	const warnings: string[] = [];
	if (input.truncated) {
		warnings.push(
			"Dữ liệu quiz tuần được giới hạn ở 500 bài nộp gần nhất cho mỗi loại.",
		);
	}
	if ((input.excludedCorruptAttempts ?? 0) > 0) {
		warnings.push(
			`Đã bỏ qua ${input.excludedCorruptAttempts} lượt nộp dữ liệu không đọc được.`,
		);
	}
	const warningsHtml =
		warnings.length > 0
			? `<p class="text-muted" style="margin:10px 0 0 0;font-size:11px;line-height:16px;color:#737373;">Lưu ý: ${escapeEmailHtml(warnings.join(" "))}</p>`
			: "";

	const ctaHtml = configUrl
		? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 8px 0;"><tr><td class="cta-cell" bgcolor="#171717" style="border-radius:6px;background:#171717;"><a href="${escapeEmailHtml(configUrl)}" target="_blank" rel="noopener noreferrer" class="cta-btn" style="display:inline-block;padding:9px 16px;font-size:13px;font-weight:600;color:#ffffff;text-decoration:none;">Mở báo cáo đầy đủ</a></td></tr></table>`
		: "";

	const includeRecipient = input.includeRecipientInFooter !== false;
	const cleanRecipient = includeRecipient
		? sanitizeEmailHeaderText(input.recipientEmail ?? "", 254)
		: "";
	const footerLine = cleanRecipient
		? `Gửi tới ${cleanRecipient} · Tự động tổng hợp từ Teacher OS theo giờ Việt Nam (UTC+7).`
		: "Tự động tổng hợp từ Teacher OS theo giờ Việt Nam (UTC+7).";

	const html = `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeEmailHtml(subject)}</title>
<style>
@media (prefers-color-scheme: dark) {
${mediaDarkCss}
}
${ogscDarkCss}
</style>
</head>
<body class="bg-body" style="margin:0;padding:0;background:#f5f5f5;font-family:${EMAIL_FONT_STACK};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-body" style="background:#f5f5f5;padding:16px 0;">
<tr><td align="center" style="padding:0 8px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg-card" style="max-width:600px;background:#ffffff;border:1px solid #e5e5e5;border-radius:10px;">
<tr><td style="padding:18px 18px 14px 18px;">
${headerHtml}
${sectionsHtml.join("")}
${warningsHtml}
${ctaHtml}
</td></tr>
<tr><td class="border-sep" style="padding:12px 18px;border-top:1px solid #e5e5e5;font-size:11px;line-height:16px;color:#737373;">${escapeEmailHtml(footerLine)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

	// Plain-text parity
	const textLines: string[] = [];
	textLines.push(brandName);
	if (showOrgName) textLines.push(orgName);
	textLines.push(`Báo cáo học tập tuần ${periodRange}${partialNote}`);
	if (partTotal > 1) {
		textLines.push(
			`[Phần ${partIndex}/${partTotal}] Học viên ${startRank}–${startRank + students.length - 1} / ${input.summary.totalStudents}`,
		);
	}
	if (partIndex === 1) {
		textLines.push("");
		textLines.push("TỔNG QUAN TUẦN");
		textLines.push(
			`- Học viên đang học: ${input.summary.totalStudents} (${input.summary.stableCount + input.summary.attentionCount} hoạt động)`,
		);
		textLines.push(
			`- Cần chú ý: ${input.summary.attentionCount} (${input.summary.urgentCount} ngay, ${input.summary.watchCount} theo dõi)`,
		);
		textLines.push(
			`- Chuyên cần: ${input.summary.overallAttendanceRate !== null ? `${input.summary.overallAttendanceRate}%` : "—"} (${input.summary.totalSessionsPresentOrLate}/${input.summary.totalSessionsAttendedDenominator})`,
		);
		textLines.push(
			`- Bài tập nộp/đến hạn: ${input.summary.totalAssignmentsDue > 0 ? `${input.summary.totalAssignmentsSubmitted}/${input.summary.totalAssignmentsDue}` : "—"} · Quá hạn: ${input.summary.totalAssignmentsOverdue}`,
		);
		textLines.push(
			`- Chờ chấm: ${input.summary.totalPendingGrading} · Lượt ôn từ vựng: ${input.summary.totalVocabReviews}`,
		);
		if (analyticsUrl) textLines.push(`- Thống kê dạng bài 7d: ${analyticsUrl}`);
	}

	let cursorRank = startRank;
	if (attentionStudents.length > 0) {
		textLines.push("");
		textLines.push(`=== CẦN CHÚ Ý (${attentionStudents.length}) ===`);
		for (const s of attentionStudents) {
			textLines.push(renderStudentPlainText(s, cursorRank, input.appOrigin));
			cursorRank += 1;
		}
	}
	if (stableStudents.length > 0) {
		textLines.push("");
		textLines.push(`=== ỔN ĐỊNH (${stableStudents.length}) ===`);
		for (const s of stableStudents) {
			textLines.push(renderStudentPlainText(s, cursorRank, input.appOrigin));
			cursorRank += 1;
		}
	}
	if (inactiveStudents.length > 0) {
		textLines.push("");
		textLines.push(`=== CHƯA CÓ HOẠT ĐỘNG (${inactiveStudents.length}) ===`);
		for (const s of inactiveStudents) {
			textLines.push(renderStudentPlainText(s, cursorRank, input.appOrigin));
			cursorRank += 1;
		}
	}

	if (warnings.length > 0) {
		textLines.push("");
		textLines.push(`Lưu ý: ${warnings.join(" ")}`);
	}
	if (configUrl) {
		textLines.push("");
		textLines.push(`Mở báo cáo đầy đủ: ${configUrl}`);
	}
	textLines.push("");
	textLines.push("---");
	textLines.push(footerLine);

	const text = textLines.join("\n");
	const htmlBytes = utf8ByteLength(html);

	return {
		partIndex,
		partTotal,
		subject,
		htmlBytes,
		html,
		text,
		studentIds: students.map((s) => s.studentId),
	};
}

/**
 * Dựng 1 lô email cố định (dùng cho `retry` để giữ nguyên ranh giới lô và `partIndex/partTotal` theo R-11).
 */
export function renderWeeklyStudentReportFixedBatch(
	input: WeeklyStudentReportEmailInput,
	batch: {
		partIndex: number;
		partTotal: number;
		students: readonly WeeklyReportStudentItem[];
		startRank: number;
	},
): WeeklyReportEmailPart {
	const compact = input.students.length > COMPACT_STUDENT_THRESHOLD;
	return renderPartDocument({
		input,
		partIndex: batch.partIndex,
		partTotal: batch.partTotal,
		students: batch.students,
		startRank: batch.startRank,
		compact,
	});
}

function splitToTargetBudget(
	input: WeeklyStudentReportEmailInput,
	students: readonly WeeklyReportStudentItem[],
	compact: boolean,
): WeeklyReportStudentItem[][] {
	if (students.length === 0) return [];

	// Đo dung lượng khung cơ sở lớn nhất (placeholder `[Phần 99/99]`) cho Phần 1 và Phần 2+
	const part1BaseBytes = utf8ByteLength(
		renderPartDocument({
			input,
			partIndex: 1,
			partTotal: 99,
			students: [],
			startRank: 1,
			compact,
		}).html,
	);
	const nextBaseBytes = utf8ByteLength(
		renderPartDocument({
			input,
			partIndex: 2,
			partTotal: 99,
			students: [],
			startRank: 100,
			compact,
		}).html,
	);
	// Biên dự phòng nhỏ cho tiêu đề section & số thứ tự
	const sectionOverheadBytes = 280;

	const groups: WeeklyReportStudentItem[][] = [];
	let current: WeeklyReportStudentItem[] = [];
	let currentBytes = part1BaseBytes + sectionOverheadBytes;

	for (const student of students) {
		const blockBytes = utf8ByteLength(
			renderStudentHtmlBlock(student, input.appOrigin, compact),
		);
		if (
			current.length > 0 &&
			currentBytes + blockBytes > GMAIL_CLIP_TARGET_HTML_BYTES
		) {
			groups.push(current);
			current = [student];
			currentBytes = nextBaseBytes + sectionOverheadBytes + blockBytes;
		} else {
			current.push(student);
			currentBytes += blockBytes;
		}
	}
	if (current.length > 0) {
		groups.push(current);
	}
	return groups;
}

/**
 * Đóng gói email Weekly Digest chống Gmail clip (`GMAIL_CLIP_TARGET_HTML_BYTES = 80_000` UTF-8 bytes).
 * Không bao giờ cắt giữa khối 1 học viên; nhóm `attention` luôn bắt đầu từ Phần 1.
 */
export function buildWeeklyStudentReportEmails(
	input: WeeklyStudentReportEmailInput,
): WeeklyReportEmailPart[] {
	const students = input.students;
	if (students.length === 0) return [];
	const compact = students.length > COMPACT_STUDENT_THRESHOLD;

	let groups = splitToTargetBudget(input, students, compact);

	// Kiểm tra lại dung lượng thực tế sau khi render chính thức; nếu có lô >= 2 HV vượt 80 KB thì tách đôi lô đó.
	let adjusted = true;
	let safetyPass = 0;
	while (adjusted && safetyPass < 10) {
		adjusted = false;
		safetyPass += 1;
		const nextGroups: WeeklyReportStudentItem[][] = [];
		let startRank = 1;
		for (let i = 0; i < groups.length; i += 1) {
			const group = groups[i] ?? [];
			const rendered = renderPartDocument({
				input,
				partIndex: i + 1,
				partTotal: groups.length,
				students: group,
				startRank,
				compact,
			});
			if (
				rendered.htmlBytes > GMAIL_CLIP_TARGET_HTML_BYTES &&
				group.length > 1
			) {
				const mid = Math.ceil(group.length / 2);
				nextGroups.push(group.slice(0, mid), group.slice(mid));
				adjusted = true;
			} else {
				nextGroups.push(group);
			}
			startRank += group.length;
		}
		groups = nextGroups;
	}

	const partTotal = groups.length;
	const parts: WeeklyReportEmailPart[] = [];
	let startRank = 1;
	for (let i = 0; i < partTotal; i += 1) {
		const group = groups[i] ?? [];
		parts.push(
			renderPartDocument({
				input,
				partIndex: i + 1,
				partTotal,
				students: group,
				startRank,
				compact,
			}),
		);
		startRank += group.length;
	}
	return parts;
}
