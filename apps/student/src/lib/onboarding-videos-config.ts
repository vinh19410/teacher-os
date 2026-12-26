export const ONBOARDING_VIDEO_IDS = [
	"schedule-zoom",
	"assignments-practice",
	"vocab-srs",
	"history-progress",
] as const;

export type OnboardingVideoId = (typeof ONBOARDING_VIDEO_IDS)[number];

export type OnboardingVideoEnvKey =
	| "VITE_ONBOARDING_VIDEO_1_URL"
	| "VITE_ONBOARDING_VIDEO_2_URL"
	| "VITE_ONBOARDING_VIDEO_3_URL"
	| "VITE_ONBOARDING_VIDEO_4_URL";

export type OnboardingVideoCtaPath =
	| "/schedule"
	| "/practice"
	| "/practice/vocabulary"
	| "/history";

export interface OnboardingVideoDefinition {
	readonly id: OnboardingVideoId;
	readonly envKey: OnboardingVideoEnvKey;
	readonly title: string;
	readonly description: string;
	readonly durationSeconds: number;
	readonly durationLabel: string;
	readonly ctaPath: OnboardingVideoCtaPath;
}

export interface ResolvedOnboardingVideo extends OnboardingVideoDefinition {
	readonly url: string | null;
}

export type OnboardingVideoEnv = Partial<
	Record<OnboardingVideoEnvKey, string | undefined>
>;

/**
 * URL mặc định của 4 video hướng dẫn học viên mới.
 * Để trống cho đến khi đội vận hành xuất bản video chính thức (có thể gắn
 * trực tiếp tại đây hoặc override qua biến môi trường `VITE_ONBOARDING_VIDEO_1..4_URL`).
 * Tuyệt đối không nhúng `<iframe>` bên thứ ba vì CSP giữ `default-src 'self'`.
 */
export const DEFAULT_ONBOARDING_VIDEO_URLS: Readonly<
	Record<OnboardingVideoId, string>
> = {
	"schedule-zoom": "",
	"assignments-practice": "",
	"vocab-srs": "",
	"history-progress": "",
};

export const ONBOARDING_VIDEOS: readonly OnboardingVideoDefinition[] = [
	{
		id: "schedule-zoom",
		envKey: "VITE_ONBOARDING_VIDEO_1_URL",
		title: "Xem lịch học & vào lớp Zoom",
		description:
			"Kiểm tra lịch học trong tuần và tham gia phòng Zoom đúng giờ chỉ với một chạm.",
		durationSeconds: 60,
		durationLabel: "60 giây",
		ctaPath: "/schedule",
	},
	{
		id: "assignments-practice",
		envKey: "VITE_ONBOARDING_VIDEO_2_URL",
		title: "Làm bài tập & luyện tập 4 kỹ năng",
		description:
			"Nắm cách làm bài giao từ lớp và luyện đề Listening, Reading, Writing, Speaking.",
		durationSeconds: 90,
		durationLabel: "90 giây",
		ctaPath: "/practice",
	},
	{
		id: "vocab-srs",
		envKey: "VITE_ONBOARDING_VIDEO_3_URL",
		title: "Học & ôn từ vựng SRS hàng ngày",
		description:
			"Ôn từ theo lịch nhắc lặp lại ngắt quãng để ghi nhớ bền vững theo 5 cấp độ.",
		durationSeconds: 75,
		durationLabel: "75 giây",
		ctaPath: "/practice/vocabulary",
	},
	{
		id: "history-progress",
		envKey: "VITE_ONBOARDING_VIDEO_4_URL",
		title: "Xem điểm số, nhận xét & mục tiêu",
		description:
			"Theo dõi bài đã chấm, nhận xét chi tiết của giáo viên và tiến độ đạt mục tiêu.",
		durationSeconds: 45,
		durationLabel: "45 giây",
		ctaPath: "/history",
	},
];

const ONBOARDING_VIDEO_ID_SET: ReadonlySet<string> = new Set(
	ONBOARDING_VIDEO_IDS,
);

export function isOnboardingVideoId(
	value: unknown,
): value is OnboardingVideoId {
	return typeof value === "string" && ONBOARDING_VIDEO_ID_SET.has(value);
}

/**
 * Lọc URL video hướng dẫn an toàn: chỉ chấp nhận URL `https:` hợp lệ,
 * có hostname và không nhúng thông tin đăng nhập (`user:pass@`).
 * Mọi giá trị rỗng, tương đối, `http:`, `javascript:`, `data:`… đều trả về `null`.
 */
export function parseSafeOnboardingVideoUrl(raw: unknown): string | null {
	if (typeof raw !== "string") {
		return null;
	}
	const trimmed = raw.trim();
	if (!trimmed) {
		return null;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== "https:") {
			return null;
		}
		if (!parsed.hostname) {
			return null;
		}
		if (parsed.username || parsed.password) {
			return null;
		}
		return parsed.toString();
	} catch {
		return null;
	}
}

function readDefaultEnv(): OnboardingVideoEnv {
	const metaEnv = import.meta.env as Record<string, unknown> | undefined;
	if (!metaEnv) {
		return {};
	}
	return {
		VITE_ONBOARDING_VIDEO_1_URL:
			typeof metaEnv.VITE_ONBOARDING_VIDEO_1_URL === "string"
				? metaEnv.VITE_ONBOARDING_VIDEO_1_URL
				: undefined,
		VITE_ONBOARDING_VIDEO_2_URL:
			typeof metaEnv.VITE_ONBOARDING_VIDEO_2_URL === "string"
				? metaEnv.VITE_ONBOARDING_VIDEO_2_URL
				: undefined,
		VITE_ONBOARDING_VIDEO_3_URL:
			typeof metaEnv.VITE_ONBOARDING_VIDEO_3_URL === "string"
				? metaEnv.VITE_ONBOARDING_VIDEO_3_URL
				: undefined,
		VITE_ONBOARDING_VIDEO_4_URL:
			typeof metaEnv.VITE_ONBOARDING_VIDEO_4_URL === "string"
				? metaEnv.VITE_ONBOARDING_VIDEO_4_URL
				: undefined,
	};
}

export function resolveOnboardingVideos(
	env: OnboardingVideoEnv = readDefaultEnv(),
	defaultUrls: Readonly<
		Record<OnboardingVideoId, string>
	> = DEFAULT_ONBOARDING_VIDEO_URLS,
): readonly ResolvedOnboardingVideo[] {
	return ONBOARDING_VIDEOS.map((video) => {
		const rawEnv = env[video.envKey];
		const trimmedEnv = typeof rawEnv === "string" ? rawEnv.trim() : "";
		const candidate = trimmedEnv || defaultUrls[video.id];
		return {
			...video,
			url: parseSafeOnboardingVideoUrl(candidate),
		};
	});
}
