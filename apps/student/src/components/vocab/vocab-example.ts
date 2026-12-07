const PARAPHRASE_PREFIX_RE = /^paraphrase\s*:\s*/i;
const TRAILING_PARAPHRASE_SKILL_TAG_RE =
	/\s*\(\s*(?:basic\s+listening|reading|listening|writing|speaking)\s*\)\s*$/i;

/**
 * Formats a vocabulary `example` string for student surfaces by trimming
 * whitespace and defensively stripping legacy `"Paraphrase:"` prefixes and
 * trailing IELTS skill tags (`(Reading)`, `(Listening)`, `(Basic Listening)`,
 * `(Writing)`, `(Speaking)`) while preserving internal parenthetical notes.
 */
export function formatVocabExample(example?: string | null): string | null {
	const trimmed = example?.trim();
	if (!trimmed) return null;

	if (!PARAPHRASE_PREFIX_RE.test(trimmed)) {
		return trimmed;
	}

	const withoutPrefix = trimmed.replace(PARAPHRASE_PREFIX_RE, "").trim();
	const cleaned = withoutPrefix
		.replace(TRAILING_PARAPHRASE_SKILL_TAG_RE, "")
		.trim();
	return cleaned.length > 0 ? cleaned : null;
}
