-- Backfill 72 reading exercise illustrations (First Step/GT2 + Foun/GT1; preserves b01 Disney)
WITH `reading_illustrations`(`exercise_id`, `image_url`) AS (
	VALUES
		('sysex-first-step-gt2-b03', '/study-pack-images/first-step-gt2/b03-italys-new-high-speed-train-line.webp'),
		('sysex-first-step-gt2-b05', '/study-pack-images/first-step-gt2/b05-instagram-lowers-quality-for-less.webp'),
		('sysex-first-step-gt2-b07', '/study-pack-images/first-step-gt2/b07-songs-have-become-simpler-more.webp'),
		('sysex-first-step-gt2-b08', '/study-pack-images/first-step-gt2/b08-travelers-at-us-airports-dont-have-to.webp'),
		('sysex-first-step-gt2-b10', '/study-pack-images/first-step-gt2/b10-americans-are-drinking-less-alcohol.webp'),
		('sysex-first-step-gt2-b12', '/study-pack-images/first-step-gt2/b12-googles-ai-tool-gives-dangerous-advice.webp'),
		('sysex-first-step-gt2-b14', '/study-pack-images/first-step-gt2/b14-burger-kings-new-burger-is-all-cheese.webp'),
		('sysex-first-step-gt2-b15', '/study-pack-images/first-step-gt2/b15-mali-the-lonely-elephant-dies-at-manila.webp'),
		('sysex-first-step-gt2-b17', '/study-pack-images/first-step-gt2/b17-netflix-will-offer-cheaper-plans-with.webp'),
		('sysex-first-step-gt2-b19', '/study-pack-images/first-step-gt2/b19-some-trains-will-be-free-to-ride-from.webp'),
		('sysex-first-step-gt2-b21', '/study-pack-images/first-step-gt2/b21-samsung-beats-apple-to-become-top-phone.webp'),
		('sysex-first-step-gt2-b23', '/study-pack-images/first-step-gt2/b23-spacex-launches-starship-most-powerful.webp'),
		('sysex-first-step-gt2-b25', '/study-pack-images/first-step-gt2/b25-uk-shoppers-are-buying-less-soap.webp'),
		('sysex-first-step-gt2-b27', '/study-pack-images/first-step-gt2/b27-south-korea-stops-all-flights-when-500.webp'),
		('sysex-first-step-gt2-b29', '/study-pack-images/first-step-gt2/b29-entertainment-unions-worried-about.webp'),
		('sysex-first-step-gt2-b30', '/study-pack-images/first-step-gt2/b30-aol-ends-dial-up-internet-service.webp'),
		('sysex-first-step-gt2-b32', '/study-pack-images/first-step-gt2/b32-skype-is-shutting-down.webp'),
		('sysex-first-step-gt2-b34', '/study-pack-images/first-step-gt2/b34-scientists-make-new-algae-based-plastic.webp'),
		('sysex-first-step-gt2-b36', '/study-pack-images/first-step-gt2/b36-apple-is-making-less-pollution.webp'),
		('sysex-first-step-gt2-b38', '/study-pack-images/first-step-gt2/b38-us-government-will-ban-artificial-food.webp'),
		('sysex-first-step-gt2-b40', '/study-pack-images/first-step-gt2/b40-original-mickey-mouse-is-free-to-use.webp'),
		('sysex-first-step-gt2-b42', '/study-pack-images/first-step-gt2/b42-uk-wants-to-lower-voting-age-to-16.webp'),
		('sysex-first-step-gt2-b44', '/study-pack-images/first-step-gt2/b44-soon-youll-be-able-to-buy-a-car-on.webp'),
		('sysex-first-step-gt2-b45', '/study-pack-images/first-step-gt2/b45-zoo-asks-for-unwanted-pets-to-feed-to.webp'),
		('sysex-first-step-gt2-b47', '/study-pack-images/first-step-gt2/b47-prisoners-escape-jail-after-earthquake.webp'),
		('sysex-first-step-gt2-b49', '/study-pack-images/first-step-gt2/b49-eye-drops-could-replace-eyeglasses-and.webp'),
		('sysex-first-step-gt2-b51', '/study-pack-images/first-step-gt2/b51-womens-professional-sports-to-grow-300.webp'),
		('sysex-first-step-gt2-b53', '/study-pack-images/first-step-gt2/b53-orangutan-uses-plant-as-medicine.webp'),
		('sysex-first-step-gt2-b54', '/study-pack-images/first-step-gt2/b54-dior-bag-causes-problems-for-south.webp'),
		('sysex-first-step-gt2-b56', '/study-pack-images/first-step-gt2/b56-chinas-byd-beats-tesla-becomes-worlds.webp'),
		('sysex-first-step-gt2-b57', '/study-pack-images/first-step-gt2/b57-the-public-helps-save-famous-french.webp'),
		('sysex-first-step-gt2-b58', '/study-pack-images/first-step-gt2/b58-which-airline-was-most-punctual-in-2025.webp'),
		('sysex-first-step-gt2-b59', '/study-pack-images/first-step-gt2/b59-lego-makes-new-smart-brick-some-people.webp'),
		('sysex-first-step-gt2-b60', '/study-pack-images/first-step-gt2/b60-google-wants-to-put-data-centers-in.webp'),
		('sysex-first-step-gt2-b61', '/study-pack-images/first-step-gt2/b61-app-translates-speech-to-sign-language.webp'),
		('sysex-first-step-gt2-b62', '/study-pack-images/first-step-gt2/b62-microsofts-halo-series-will-come-to.webp'),
		('sysex-first-step-gt2-b63', '/study-pack-images/first-step-gt2/b63-sanae-takaichi-becomes-first-female.webp'),
		('sysex-first-step-gt2-b64', '/study-pack-images/first-step-gt2/b64-cannes-film-festival-bans-nudity-on-the.webp'),
		('sysex-first-step-gt2-b65', '/study-pack-images/first-step-gt2/b65-fifa-2026-world-cup-draw.webp'),
		('sysex-first-step-gt2-b66', '/study-pack-images/first-step-gt2/b66-first-japanese-sumo-champion-in-many.webp'),
		('sysex-first-step-gt2-b67', '/study-pack-images/first-step-gt2/b67-fifas-new-club-world-cup-seems-unpopular.webp'),
		('sysex-first-step-gt2-b68', '/study-pack-images/first-step-gt2/b68-too-many-news-alerts-on-smartphones.webp'),
		('sysex-first-step-gt2-b69', '/study-pack-images/first-step-gt2/b69-133-year-old-kodak-film-company-might.webp'),
		('sysex-first-step-gt2-b70', '/study-pack-images/first-step-gt2/b70-mining-metals-for-batteries-destroying.webp'),
		('sysex-first-step-gt2-b71', '/study-pack-images/first-step-gt2/b71-youtube-starts-ad-free-service-for.webp'),
		('sysex-first-step-gt2-b72', '/study-pack-images/first-step-gt2/b72-disneyland-in-shanghai-suddenly-closed.webp'),
		('sysex-first-step-gt2-b73', '/study-pack-images/first-step-gt2/b73-xpeng-flying-car-at-expo-in-dubai.webp'),
		('sysex-foun-gt1-b02', '/study-pack-images/foun-gt1-discipline/b02-my-wonderful-family.webp'),
		('sysex-foun-gt1-b04', '/study-pack-images/foun-gt1-discipline/b04-my-daily-routine.webp'),
		('sysex-foun-gt1-b06', '/study-pack-images/foun-gt1-discipline/b06-johns-college-life.webp'),
		('sysex-foun-gt1-b08', '/study-pack-images/foun-gt1-discipline/b08-our-beach-vacation.webp'),
		('sysex-foun-gt1-b10', '/study-pack-images/foun-gt1-discipline/b10-preparing-a-meal.webp'),
		('sysex-foun-gt1-b12', '/study-pack-images/foun-gt1-discipline/b12-rooms-in-the-house.webp'),
		('sysex-foun-gt1-b15', '/study-pack-images/foun-gt1-discipline/b15-a-great-summer-vacation-in-paris.webp'),
		('sysex-foun-gt1-b18', '/study-pack-images/foun-gt1-discipline/b18-a-typical-school-day.webp'),
		('sysex-foun-gt1-b21', '/study-pack-images/foun-gt1-discipline/b21-days-of-the-week.webp'),
		('sysex-foun-gt1-b22', '/study-pack-images/foun-gt1-discipline/b22-bobs-morning-routine.webp'),
		('sysex-foun-gt1-b27', '/study-pack-images/foun-gt1-discipline/b27-the-city-where-i-live.webp'),
		('sysex-foun-gt1-b32', '/study-pack-images/foun-gt1-discipline/b32-christmas-traditions.webp'),
		('sysex-foun-gt1-b35', '/study-pack-images/foun-gt1-discipline/b35-shopping-for-food-at-the-grocery-store.webp'),
		('sysex-foun-gt1-b37', '/study-pack-images/foun-gt1-discipline/b37-going-to-work-in-the-morning-multiple.webp'),
		('sysex-foun-gt1-b40', '/study-pack-images/foun-gt1-discipline/b40-going-to-work-in-the-morning-true-false.webp'),
		('sysex-foun-gt1-b43', '/study-pack-images/foun-gt1-discipline/b43-jobs-and-professions.webp'),
		('sysex-foun-gt1-b46', '/study-pack-images/foun-gt1-discipline/b46-exploring-london.webp'),
		('sysex-foun-gt1-b49', '/study-pack-images/foun-gt1-discipline/b49-thanksgiving.webp'),
		('sysex-foun-gt1-b52', '/study-pack-images/foun-gt1-discipline/b52-the-empire-state-building.webp'),
		('sysex-foun-gt1-b55', '/study-pack-images/foun-gt1-discipline/b55-the-four-seasons.webp'),
		('sysex-foun-gt1-b57', '/study-pack-images/foun-gt1-discipline/b57-7-tips-for-a-tidy-desk.webp'),
		('sysex-foun-gt1-b59', '/study-pack-images/foun-gt1-discipline/b59-a-restaurant-menu.webp'),
		('sysex-foun-gt1-b63', '/study-pack-images/foun-gt1-discipline/b63-about-the-earth.webp'),
		('sysex-foun-gt1-b66', '/study-pack-images/foun-gt1-discipline/b66-a-history-of-fingerprinting.webp'),
		('sysex-foun-gt1-b67', '/study-pack-images/foun-gt1-discipline/b67-films-and-entertainment.webp')
)
UPDATE `study_pack_exercise`
SET
	`image_url` = (
		SELECT `m`.`image_url`
		FROM `reading_illustrations` AS `m`
		WHERE `m`.`exercise_id` = `study_pack_exercise`.`id`
	),
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `skill` = 'reading'
	AND TRIM(`image_url`) = ''
	AND `id` IN (SELECT `exercise_id` FROM `reading_illustrations`);
--> statement-breakpoint
-- Propagate illustrations to materialized active & @superseded: assignment_prompt clones (non-diagram, empty image_url)
WITH `reading_illustrations`(`exercise_id`, `image_url`) AS (
	VALUES
		('sysex-first-step-gt2-b03', '/study-pack-images/first-step-gt2/b03-italys-new-high-speed-train-line.webp'),
		('sysex-first-step-gt2-b05', '/study-pack-images/first-step-gt2/b05-instagram-lowers-quality-for-less.webp'),
		('sysex-first-step-gt2-b07', '/study-pack-images/first-step-gt2/b07-songs-have-become-simpler-more.webp'),
		('sysex-first-step-gt2-b08', '/study-pack-images/first-step-gt2/b08-travelers-at-us-airports-dont-have-to.webp'),
		('sysex-first-step-gt2-b10', '/study-pack-images/first-step-gt2/b10-americans-are-drinking-less-alcohol.webp'),
		('sysex-first-step-gt2-b12', '/study-pack-images/first-step-gt2/b12-googles-ai-tool-gives-dangerous-advice.webp'),
		('sysex-first-step-gt2-b14', '/study-pack-images/first-step-gt2/b14-burger-kings-new-burger-is-all-cheese.webp'),
		('sysex-first-step-gt2-b15', '/study-pack-images/first-step-gt2/b15-mali-the-lonely-elephant-dies-at-manila.webp'),
		('sysex-first-step-gt2-b17', '/study-pack-images/first-step-gt2/b17-netflix-will-offer-cheaper-plans-with.webp'),
		('sysex-first-step-gt2-b19', '/study-pack-images/first-step-gt2/b19-some-trains-will-be-free-to-ride-from.webp'),
		('sysex-first-step-gt2-b21', '/study-pack-images/first-step-gt2/b21-samsung-beats-apple-to-become-top-phone.webp'),
		('sysex-first-step-gt2-b23', '/study-pack-images/first-step-gt2/b23-spacex-launches-starship-most-powerful.webp'),
		('sysex-first-step-gt2-b25', '/study-pack-images/first-step-gt2/b25-uk-shoppers-are-buying-less-soap.webp'),
		('sysex-first-step-gt2-b27', '/study-pack-images/first-step-gt2/b27-south-korea-stops-all-flights-when-500.webp'),
		('sysex-first-step-gt2-b29', '/study-pack-images/first-step-gt2/b29-entertainment-unions-worried-about.webp'),
		('sysex-first-step-gt2-b30', '/study-pack-images/first-step-gt2/b30-aol-ends-dial-up-internet-service.webp'),
		('sysex-first-step-gt2-b32', '/study-pack-images/first-step-gt2/b32-skype-is-shutting-down.webp'),
		('sysex-first-step-gt2-b34', '/study-pack-images/first-step-gt2/b34-scientists-make-new-algae-based-plastic.webp'),
		('sysex-first-step-gt2-b36', '/study-pack-images/first-step-gt2/b36-apple-is-making-less-pollution.webp'),
		('sysex-first-step-gt2-b38', '/study-pack-images/first-step-gt2/b38-us-government-will-ban-artificial-food.webp'),
		('sysex-first-step-gt2-b40', '/study-pack-images/first-step-gt2/b40-original-mickey-mouse-is-free-to-use.webp'),
		('sysex-first-step-gt2-b42', '/study-pack-images/first-step-gt2/b42-uk-wants-to-lower-voting-age-to-16.webp'),
		('sysex-first-step-gt2-b44', '/study-pack-images/first-step-gt2/b44-soon-youll-be-able-to-buy-a-car-on.webp'),
		('sysex-first-step-gt2-b45', '/study-pack-images/first-step-gt2/b45-zoo-asks-for-unwanted-pets-to-feed-to.webp'),
		('sysex-first-step-gt2-b47', '/study-pack-images/first-step-gt2/b47-prisoners-escape-jail-after-earthquake.webp'),
		('sysex-first-step-gt2-b49', '/study-pack-images/first-step-gt2/b49-eye-drops-could-replace-eyeglasses-and.webp'),
		('sysex-first-step-gt2-b51', '/study-pack-images/first-step-gt2/b51-womens-professional-sports-to-grow-300.webp'),
		('sysex-first-step-gt2-b53', '/study-pack-images/first-step-gt2/b53-orangutan-uses-plant-as-medicine.webp'),
		('sysex-first-step-gt2-b54', '/study-pack-images/first-step-gt2/b54-dior-bag-causes-problems-for-south.webp'),
		('sysex-first-step-gt2-b56', '/study-pack-images/first-step-gt2/b56-chinas-byd-beats-tesla-becomes-worlds.webp'),
		('sysex-first-step-gt2-b57', '/study-pack-images/first-step-gt2/b57-the-public-helps-save-famous-french.webp'),
		('sysex-first-step-gt2-b58', '/study-pack-images/first-step-gt2/b58-which-airline-was-most-punctual-in-2025.webp'),
		('sysex-first-step-gt2-b59', '/study-pack-images/first-step-gt2/b59-lego-makes-new-smart-brick-some-people.webp'),
		('sysex-first-step-gt2-b60', '/study-pack-images/first-step-gt2/b60-google-wants-to-put-data-centers-in.webp'),
		('sysex-first-step-gt2-b61', '/study-pack-images/first-step-gt2/b61-app-translates-speech-to-sign-language.webp'),
		('sysex-first-step-gt2-b62', '/study-pack-images/first-step-gt2/b62-microsofts-halo-series-will-come-to.webp'),
		('sysex-first-step-gt2-b63', '/study-pack-images/first-step-gt2/b63-sanae-takaichi-becomes-first-female.webp'),
		('sysex-first-step-gt2-b64', '/study-pack-images/first-step-gt2/b64-cannes-film-festival-bans-nudity-on-the.webp'),
		('sysex-first-step-gt2-b65', '/study-pack-images/first-step-gt2/b65-fifa-2026-world-cup-draw.webp'),
		('sysex-first-step-gt2-b66', '/study-pack-images/first-step-gt2/b66-first-japanese-sumo-champion-in-many.webp'),
		('sysex-first-step-gt2-b67', '/study-pack-images/first-step-gt2/b67-fifas-new-club-world-cup-seems-unpopular.webp'),
		('sysex-first-step-gt2-b68', '/study-pack-images/first-step-gt2/b68-too-many-news-alerts-on-smartphones.webp'),
		('sysex-first-step-gt2-b69', '/study-pack-images/first-step-gt2/b69-133-year-old-kodak-film-company-might.webp'),
		('sysex-first-step-gt2-b70', '/study-pack-images/first-step-gt2/b70-mining-metals-for-batteries-destroying.webp'),
		('sysex-first-step-gt2-b71', '/study-pack-images/first-step-gt2/b71-youtube-starts-ad-free-service-for.webp'),
		('sysex-first-step-gt2-b72', '/study-pack-images/first-step-gt2/b72-disneyland-in-shanghai-suddenly-closed.webp'),
		('sysex-first-step-gt2-b73', '/study-pack-images/first-step-gt2/b73-xpeng-flying-car-at-expo-in-dubai.webp'),
		('sysex-foun-gt1-b02', '/study-pack-images/foun-gt1-discipline/b02-my-wonderful-family.webp'),
		('sysex-foun-gt1-b04', '/study-pack-images/foun-gt1-discipline/b04-my-daily-routine.webp'),
		('sysex-foun-gt1-b06', '/study-pack-images/foun-gt1-discipline/b06-johns-college-life.webp'),
		('sysex-foun-gt1-b08', '/study-pack-images/foun-gt1-discipline/b08-our-beach-vacation.webp'),
		('sysex-foun-gt1-b10', '/study-pack-images/foun-gt1-discipline/b10-preparing-a-meal.webp'),
		('sysex-foun-gt1-b12', '/study-pack-images/foun-gt1-discipline/b12-rooms-in-the-house.webp'),
		('sysex-foun-gt1-b15', '/study-pack-images/foun-gt1-discipline/b15-a-great-summer-vacation-in-paris.webp'),
		('sysex-foun-gt1-b18', '/study-pack-images/foun-gt1-discipline/b18-a-typical-school-day.webp'),
		('sysex-foun-gt1-b21', '/study-pack-images/foun-gt1-discipline/b21-days-of-the-week.webp'),
		('sysex-foun-gt1-b22', '/study-pack-images/foun-gt1-discipline/b22-bobs-morning-routine.webp'),
		('sysex-foun-gt1-b27', '/study-pack-images/foun-gt1-discipline/b27-the-city-where-i-live.webp'),
		('sysex-foun-gt1-b32', '/study-pack-images/foun-gt1-discipline/b32-christmas-traditions.webp'),
		('sysex-foun-gt1-b35', '/study-pack-images/foun-gt1-discipline/b35-shopping-for-food-at-the-grocery-store.webp'),
		('sysex-foun-gt1-b37', '/study-pack-images/foun-gt1-discipline/b37-going-to-work-in-the-morning-multiple.webp'),
		('sysex-foun-gt1-b40', '/study-pack-images/foun-gt1-discipline/b40-going-to-work-in-the-morning-true-false.webp'),
		('sysex-foun-gt1-b43', '/study-pack-images/foun-gt1-discipline/b43-jobs-and-professions.webp'),
		('sysex-foun-gt1-b46', '/study-pack-images/foun-gt1-discipline/b46-exploring-london.webp'),
		('sysex-foun-gt1-b49', '/study-pack-images/foun-gt1-discipline/b49-thanksgiving.webp'),
		('sysex-foun-gt1-b52', '/study-pack-images/foun-gt1-discipline/b52-the-empire-state-building.webp'),
		('sysex-foun-gt1-b55', '/study-pack-images/foun-gt1-discipline/b55-the-four-seasons.webp'),
		('sysex-foun-gt1-b57', '/study-pack-images/foun-gt1-discipline/b57-7-tips-for-a-tidy-desk.webp'),
		('sysex-foun-gt1-b59', '/study-pack-images/foun-gt1-discipline/b59-a-restaurant-menu.webp'),
		('sysex-foun-gt1-b63', '/study-pack-images/foun-gt1-discipline/b63-about-the-earth.webp'),
		('sysex-foun-gt1-b66', '/study-pack-images/foun-gt1-discipline/b66-a-history-of-fingerprinting.webp'),
		('sysex-foun-gt1-b67', '/study-pack-images/foun-gt1-discipline/b67-films-and-entertainment.webp')
)
UPDATE `assignment_prompt`
SET `image_url` = (
	SELECT `m`.`image_url`
	FROM `reading_illustrations` AS `m`
	WHERE `assignment_prompt`.`library_ref` = 'library_exercise:' || `m`.`exercise_id`
		OR SUBSTR(`assignment_prompt`.`library_ref`, 1, 17 + LENGTH(`m`.`exercise_id`) + 12) = 'library_exercise:' || `m`.`exercise_id` || '@superseded:'
	LIMIT 1
)
WHERE `skill` = 'reading'
	AND `type` <> 'diagram'
	AND TRIM(`image_url`) = ''
	AND SUBSTR(`library_ref`, 1, 17) = 'library_exercise:'
	AND EXISTS (
		SELECT 1
		FROM `reading_illustrations` AS `m`
		WHERE `assignment_prompt`.`library_ref` = 'library_exercise:' || `m`.`exercise_id`
			OR SUBSTR(`assignment_prompt`.`library_ref`, 1, 17 + LENGTH(`m`.`exercise_id`) + 12) = 'library_exercise:' || `m`.`exercise_id` || '@superseded:'
	);
