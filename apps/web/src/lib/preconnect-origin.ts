/**
 * Resolves the absolute HTTP(S) origin of `VITE_SERVER_URL` from Vite config
 * (`define` > `env` > `process.env`) so `index.html` can inject `<link rel="preconnect" crossorigin>`.
 */
export function resolvePreconnectOrigin(
	config?: { env?: Record<string, unknown>; define?: Record<string, unknown> },
	processEnv: Record<string, string | undefined> = process.env,
): string | null {
	let raw: string | undefined;

	const defined = config?.define?.["import.meta.env.VITE_SERVER_URL"];
	if (typeof defined === "string") {
		try {
			const parsed = JSON.parse(defined);
			if (typeof parsed === "string" && parsed.trim().length > 0) {
				raw = parsed.trim();
			}
		} catch {
			// Ignore non-JSON-literal define values.
		}
	}

	if (!raw && typeof config?.env?.VITE_SERVER_URL === "string") {
		const candidate = config.env.VITE_SERVER_URL.trim();
		if (candidate.length > 0) {
			raw = candidate;
		}
	}

	if (!raw && typeof processEnv?.VITE_SERVER_URL === "string") {
		const candidate = processEnv.VITE_SERVER_URL.trim();
		if (candidate.length > 0) {
			raw = candidate;
		}
	}

	if (!raw) {
		return null;
	}

	try {
		const url = new URL(raw);
		if (url.protocol !== "http:" && url.protocol !== "https:") {
			return null;
		}
		return url.origin;
	} catch {
		return null;
	}
}
