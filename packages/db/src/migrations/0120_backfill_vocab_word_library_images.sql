-- Forward-only backfill of vocab_word.image_url from vocab_library_word.picture_url
-- 1. First match within source_library_deck_id (case-insensitive trimmed word)
WITH best_same_deck AS (
	SELECT
		deck_id,
		lower(trim(word)) AS norm_word,
		picture_url,
		ROW_NUMBER() OVER (
			PARTITION BY deck_id, lower(trim(word))
			ORDER BY sort_order ASC, id ASC
		) AS rn
	FROM vocab_library_word
	WHERE picture_url IS NOT NULL
		AND trim(picture_url) LIKE 'https://mochien3.1-api.mochidemy.com/%'
),
matched_same_deck AS (
	SELECT
		w.id AS word_id,
		trim(b.picture_url) AS picture_url
	FROM vocab_word w
	JOIN vocab_deck d ON d.id = w.deck_id
	JOIN best_same_deck b
		ON b.deck_id = d.source_library_deck_id
		AND b.norm_word = lower(trim(w.word))
		AND b.rn = 1
	WHERE d.source_library_deck_id IS NOT NULL
		AND d.lang = 'en'
		AND (w.image_key IS NULL OR trim(w.image_key) = '')
		AND (w.image_url IS NULL OR trim(w.image_url) = '')
)
UPDATE vocab_word
SET image_url = matched_same_deck.picture_url
FROM matched_same_deck
WHERE vocab_word.id = matched_same_deck.word_id;
--> statement-breakpoint
-- 2. Fallback global match by normalized English word for custom / CSV / cloned decks
WITH best_global AS (
	SELECT
		lower(trim(word)) AS norm_word,
		picture_url,
		ROW_NUMBER() OVER (
			PARTITION BY lower(trim(word))
			ORDER BY sort_order ASC, id ASC
		) AS rn
	FROM vocab_library_word
	WHERE picture_url IS NOT NULL
		AND trim(picture_url) LIKE 'https://mochien3.1-api.mochidemy.com/%'
),
matched_global AS (
	SELECT
		w.id AS word_id,
		trim(b.picture_url) AS picture_url
	FROM vocab_word w
	JOIN vocab_deck d ON d.id = w.deck_id
	JOIN best_global b
		ON b.norm_word = lower(trim(w.word))
		AND b.rn = 1
	WHERE d.lang = 'en'
		AND (w.image_key IS NULL OR trim(w.image_key) = '')
		AND (w.image_url IS NULL OR trim(w.image_url) = '')
)
UPDATE vocab_word
SET image_url = matched_global.picture_url
FROM matched_global
WHERE vocab_word.id = matched_global.word_id;
