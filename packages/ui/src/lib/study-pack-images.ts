import {
	isExternalAssignmentImageUrl,
	isPublicLibraryImagePath,
} from "@teacher-os/api/contracts";
import { isLibraryImageBasedType } from "@teacher-os/api/library-contracts";
import firstStepGt2B01DisneyMiddleEastUrl from "../assets/study-pack-images/first-step-gt2/b01-disney-middle-east.webp?url";
import firstStepGt2B03ItalysNewHighSpeedTrainLineUrl from "../assets/study-pack-images/first-step-gt2/b03-italys-new-high-speed-train-line.webp?url";
import firstStepGt2B05InstagramLowersQualityForLessUrl from "../assets/study-pack-images/first-step-gt2/b05-instagram-lowers-quality-for-less.webp?url";
import firstStepGt2B07SongsHaveBecomeSimplerMoreUrl from "../assets/study-pack-images/first-step-gt2/b07-songs-have-become-simpler-more.webp?url";
import firstStepGt2B08TravelersAtUsAirportsDontHaveToUrl from "../assets/study-pack-images/first-step-gt2/b08-travelers-at-us-airports-dont-have-to.webp?url";
import firstStepGt2B10AmericansAreDrinkingLessAlcoholUrl from "../assets/study-pack-images/first-step-gt2/b10-americans-are-drinking-less-alcohol.webp?url";
import firstStepGt2B12GooglesAiToolGivesDangerousAdviceUrl from "../assets/study-pack-images/first-step-gt2/b12-googles-ai-tool-gives-dangerous-advice.webp?url";
import firstStepGt2B14BurgerKingsNewBurgerIsAllCheeseUrl from "../assets/study-pack-images/first-step-gt2/b14-burger-kings-new-burger-is-all-cheese.webp?url";
import firstStepGt2B15MaliTheLonelyElephantDiesAtManilaUrl from "../assets/study-pack-images/first-step-gt2/b15-mali-the-lonely-elephant-dies-at-manila.webp?url";
import firstStepGt2B17NetflixWillOfferCheaperPlansWithUrl from "../assets/study-pack-images/first-step-gt2/b17-netflix-will-offer-cheaper-plans-with.webp?url";
import firstStepGt2B19SomeTrainsWillBeFreeToRideFromUrl from "../assets/study-pack-images/first-step-gt2/b19-some-trains-will-be-free-to-ride-from.webp?url";
import firstStepGt2B21SamsungBeatsAppleToBecomeTopPhoneUrl from "../assets/study-pack-images/first-step-gt2/b21-samsung-beats-apple-to-become-top-phone.webp?url";
import firstStepGt2B23SpacexLaunchesStarshipMostPowerfulUrl from "../assets/study-pack-images/first-step-gt2/b23-spacex-launches-starship-most-powerful.webp?url";
import firstStepGt2B25UkShoppersAreBuyingLessSoapUrl from "../assets/study-pack-images/first-step-gt2/b25-uk-shoppers-are-buying-less-soap.webp?url";
import firstStepGt2B27SouthKoreaStopsAllFlightsWhen500Url from "../assets/study-pack-images/first-step-gt2/b27-south-korea-stops-all-flights-when-500.webp?url";
import firstStepGt2B29EntertainmentUnionsWorriedAboutUrl from "../assets/study-pack-images/first-step-gt2/b29-entertainment-unions-worried-about.webp?url";
import firstStepGt2B30AolEndsDialUpInternetServiceUrl from "../assets/study-pack-images/first-step-gt2/b30-aol-ends-dial-up-internet-service.webp?url";
import firstStepGt2B32SkypeIsShuttingDownUrl from "../assets/study-pack-images/first-step-gt2/b32-skype-is-shutting-down.webp?url";
import firstStepGt2B34ScientistsMakeNewAlgaeBasedPlasticUrl from "../assets/study-pack-images/first-step-gt2/b34-scientists-make-new-algae-based-plastic.webp?url";
import firstStepGt2B36AppleIsMakingLessPollutionUrl from "../assets/study-pack-images/first-step-gt2/b36-apple-is-making-less-pollution.webp?url";
import firstStepGt2B38UsGovernmentWillBanArtificialFoodUrl from "../assets/study-pack-images/first-step-gt2/b38-us-government-will-ban-artificial-food.webp?url";
import firstStepGt2B40OriginalMickeyMouseIsFreeToUseUrl from "../assets/study-pack-images/first-step-gt2/b40-original-mickey-mouse-is-free-to-use.webp?url";
import firstStepGt2B42UkWantsToLowerVotingAgeTo16Url from "../assets/study-pack-images/first-step-gt2/b42-uk-wants-to-lower-voting-age-to-16.webp?url";
import firstStepGt2B44SoonYoullBeAbleToBuyACarOnUrl from "../assets/study-pack-images/first-step-gt2/b44-soon-youll-be-able-to-buy-a-car-on.webp?url";
import firstStepGt2B45ZooAsksForUnwantedPetsToFeedToUrl from "../assets/study-pack-images/first-step-gt2/b45-zoo-asks-for-unwanted-pets-to-feed-to.webp?url";
import firstStepGt2B47PrisonersEscapeJailAfterEarthquakeUrl from "../assets/study-pack-images/first-step-gt2/b47-prisoners-escape-jail-after-earthquake.webp?url";
import firstStepGt2B49EyeDropsCouldReplaceEyeglassesAndUrl from "../assets/study-pack-images/first-step-gt2/b49-eye-drops-could-replace-eyeglasses-and.webp?url";
import firstStepGt2B51WomensProfessionalSportsToGrow300Url from "../assets/study-pack-images/first-step-gt2/b51-womens-professional-sports-to-grow-300.webp?url";
import firstStepGt2B53OrangutanUsesPlantAsMedicineUrl from "../assets/study-pack-images/first-step-gt2/b53-orangutan-uses-plant-as-medicine.webp?url";
import firstStepGt2B54DiorBagCausesProblemsForSouthUrl from "../assets/study-pack-images/first-step-gt2/b54-dior-bag-causes-problems-for-south.webp?url";
import firstStepGt2B56ChinasBydBeatsTeslaBecomesWorldsUrl from "../assets/study-pack-images/first-step-gt2/b56-chinas-byd-beats-tesla-becomes-worlds.webp?url";
import firstStepGt2B57ThePublicHelpsSaveFamousFrenchUrl from "../assets/study-pack-images/first-step-gt2/b57-the-public-helps-save-famous-french.webp?url";
import firstStepGt2B58WhichAirlineWasMostPunctualIn2025Url from "../assets/study-pack-images/first-step-gt2/b58-which-airline-was-most-punctual-in-2025.webp?url";
import firstStepGt2B59LegoMakesNewSmartBrickSomePeopleUrl from "../assets/study-pack-images/first-step-gt2/b59-lego-makes-new-smart-brick-some-people.webp?url";
import firstStepGt2B60GoogleWantsToPutDataCentersInUrl from "../assets/study-pack-images/first-step-gt2/b60-google-wants-to-put-data-centers-in.webp?url";
import firstStepGt2B61AppTranslatesSpeechToSignLanguageUrl from "../assets/study-pack-images/first-step-gt2/b61-app-translates-speech-to-sign-language.webp?url";
import firstStepGt2B62MicrosoftsHaloSeriesWillComeToUrl from "../assets/study-pack-images/first-step-gt2/b62-microsofts-halo-series-will-come-to.webp?url";
import firstStepGt2B63SanaeTakaichiBecomesFirstFemaleUrl from "../assets/study-pack-images/first-step-gt2/b63-sanae-takaichi-becomes-first-female.webp?url";
import firstStepGt2B64CannesFilmFestivalBansNudityOnTheUrl from "../assets/study-pack-images/first-step-gt2/b64-cannes-film-festival-bans-nudity-on-the.webp?url";
import firstStepGt2B65Fifa2026WorldCupDrawUrl from "../assets/study-pack-images/first-step-gt2/b65-fifa-2026-world-cup-draw.webp?url";
import firstStepGt2B66FirstJapaneseSumoChampionInManyUrl from "../assets/study-pack-images/first-step-gt2/b66-first-japanese-sumo-champion-in-many.webp?url";
import firstStepGt2B67FifasNewClubWorldCupSeemsUnpopularUrl from "../assets/study-pack-images/first-step-gt2/b67-fifas-new-club-world-cup-seems-unpopular.webp?url";
import firstStepGt2B68TooManyNewsAlertsOnSmartphonesUrl from "../assets/study-pack-images/first-step-gt2/b68-too-many-news-alerts-on-smartphones.webp?url";
import firstStepGt2B69133YearOldKodakFilmCompanyMightUrl from "../assets/study-pack-images/first-step-gt2/b69-133-year-old-kodak-film-company-might.webp?url";
import firstStepGt2B70MiningMetalsForBatteriesDestroyingUrl from "../assets/study-pack-images/first-step-gt2/b70-mining-metals-for-batteries-destroying.webp?url";
import firstStepGt2B71YoutubeStartsAdFreeServiceForUrl from "../assets/study-pack-images/first-step-gt2/b71-youtube-starts-ad-free-service-for.webp?url";
import firstStepGt2B72DisneylandInShanghaiSuddenlyClosedUrl from "../assets/study-pack-images/first-step-gt2/b72-disneyland-in-shanghai-suddenly-closed.webp?url";
import firstStepGt2B73XpengFlyingCarAtExpoInDubaiUrl from "../assets/study-pack-images/first-step-gt2/b73-xpeng-flying-car-at-expo-in-dubai.webp?url";
import founGt1DisciplineB02MyWonderfulFamilyUrl from "../assets/study-pack-images/foun-gt1-discipline/b02-my-wonderful-family.webp?url";
import founGt1DisciplineB04MyDailyRoutineUrl from "../assets/study-pack-images/foun-gt1-discipline/b04-my-daily-routine.webp?url";
import founGt1DisciplineB06JohnsCollegeLifeUrl from "../assets/study-pack-images/foun-gt1-discipline/b06-johns-college-life.webp?url";
import founGt1DisciplineB08OurBeachVacationUrl from "../assets/study-pack-images/foun-gt1-discipline/b08-our-beach-vacation.webp?url";
import founGt1DisciplineB10PreparingAMealUrl from "../assets/study-pack-images/foun-gt1-discipline/b10-preparing-a-meal.webp?url";
import founGt1DisciplineB12RoomsInTheHouseUrl from "../assets/study-pack-images/foun-gt1-discipline/b12-rooms-in-the-house.webp?url";
import founGt1DisciplineB15AGreatSummerVacationInParisUrl from "../assets/study-pack-images/foun-gt1-discipline/b15-a-great-summer-vacation-in-paris.webp?url";
import founGt1DisciplineB18ATypicalSchoolDayUrl from "../assets/study-pack-images/foun-gt1-discipline/b18-a-typical-school-day.webp?url";
import founGt1DisciplineB21DaysOfTheWeekUrl from "../assets/study-pack-images/foun-gt1-discipline/b21-days-of-the-week.webp?url";
import founGt1DisciplineB22BobsMorningRoutineUrl from "../assets/study-pack-images/foun-gt1-discipline/b22-bobs-morning-routine.webp?url";
import founGt1DisciplineB27TheCityWhereILiveUrl from "../assets/study-pack-images/foun-gt1-discipline/b27-the-city-where-i-live.webp?url";
import founGt1DisciplineB32ChristmasTraditionsUrl from "../assets/study-pack-images/foun-gt1-discipline/b32-christmas-traditions.webp?url";
import founGt1DisciplineB35ShoppingForFoodAtTheGroceryStoreUrl from "../assets/study-pack-images/foun-gt1-discipline/b35-shopping-for-food-at-the-grocery-store.webp?url";
import founGt1DisciplineB37GoingToWorkInTheMorningMultipleUrl from "../assets/study-pack-images/foun-gt1-discipline/b37-going-to-work-in-the-morning-multiple.webp?url";
import founGt1DisciplineB40GoingToWorkInTheMorningTrueFalseUrl from "../assets/study-pack-images/foun-gt1-discipline/b40-going-to-work-in-the-morning-true-false.webp?url";
import founGt1DisciplineB43JobsAndProfessionsUrl from "../assets/study-pack-images/foun-gt1-discipline/b43-jobs-and-professions.webp?url";
import founGt1DisciplineB46ExploringLondonUrl from "../assets/study-pack-images/foun-gt1-discipline/b46-exploring-london.webp?url";
import founGt1DisciplineB49ThanksgivingUrl from "../assets/study-pack-images/foun-gt1-discipline/b49-thanksgiving.webp?url";
import founGt1DisciplineB52TheEmpireStateBuildingUrl from "../assets/study-pack-images/foun-gt1-discipline/b52-the-empire-state-building.webp?url";
import founGt1DisciplineB55TheFourSeasonsUrl from "../assets/study-pack-images/foun-gt1-discipline/b55-the-four-seasons.webp?url";
import founGt1DisciplineB577TipsForATidyDeskUrl from "../assets/study-pack-images/foun-gt1-discipline/b57-7-tips-for-a-tidy-desk.webp?url";
import founGt1DisciplineB59ARestaurantMenuUrl from "../assets/study-pack-images/foun-gt1-discipline/b59-a-restaurant-menu.webp?url";
import founGt1DisciplineB63AboutTheEarthUrl from "../assets/study-pack-images/foun-gt1-discipline/b63-about-the-earth.webp?url";
import founGt1DisciplineB66AHistoryOfFingerprintingUrl from "../assets/study-pack-images/foun-gt1-discipline/b66-a-history-of-fingerprinting.webp?url";
import founGt1DisciplineB67FilmsAndEntertainmentUrl from "../assets/study-pack-images/foun-gt1-discipline/b67-films-and-entertainment.webp?url";

/**
 * Bản đồ ánh xạ đường dẫn ảnh tĩnh chuẩn hoá trong DB (`/study-pack-images/...`)
 * sang asset URL đã đóng gói qua Vite `?url` cho từng portal (`/student/`, `/teacher/`, `/platform/`).
 */
export const STUDY_PACK_IMAGE_REGISTRY: Readonly<Record<string, string>> = {
	"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp":
		firstStepGt2B01DisneyMiddleEastUrl,
	"/study-pack-images/first-step-gt2/b03-italys-new-high-speed-train-line.webp":
		firstStepGt2B03ItalysNewHighSpeedTrainLineUrl,
	"/study-pack-images/first-step-gt2/b05-instagram-lowers-quality-for-less.webp":
		firstStepGt2B05InstagramLowersQualityForLessUrl,
	"/study-pack-images/first-step-gt2/b07-songs-have-become-simpler-more.webp":
		firstStepGt2B07SongsHaveBecomeSimplerMoreUrl,
	"/study-pack-images/first-step-gt2/b08-travelers-at-us-airports-dont-have-to.webp":
		firstStepGt2B08TravelersAtUsAirportsDontHaveToUrl,
	"/study-pack-images/first-step-gt2/b10-americans-are-drinking-less-alcohol.webp":
		firstStepGt2B10AmericansAreDrinkingLessAlcoholUrl,
	"/study-pack-images/first-step-gt2/b12-googles-ai-tool-gives-dangerous-advice.webp":
		firstStepGt2B12GooglesAiToolGivesDangerousAdviceUrl,
	"/study-pack-images/first-step-gt2/b14-burger-kings-new-burger-is-all-cheese.webp":
		firstStepGt2B14BurgerKingsNewBurgerIsAllCheeseUrl,
	"/study-pack-images/first-step-gt2/b15-mali-the-lonely-elephant-dies-at-manila.webp":
		firstStepGt2B15MaliTheLonelyElephantDiesAtManilaUrl,
	"/study-pack-images/first-step-gt2/b17-netflix-will-offer-cheaper-plans-with.webp":
		firstStepGt2B17NetflixWillOfferCheaperPlansWithUrl,
	"/study-pack-images/first-step-gt2/b19-some-trains-will-be-free-to-ride-from.webp":
		firstStepGt2B19SomeTrainsWillBeFreeToRideFromUrl,
	"/study-pack-images/first-step-gt2/b21-samsung-beats-apple-to-become-top-phone.webp":
		firstStepGt2B21SamsungBeatsAppleToBecomeTopPhoneUrl,
	"/study-pack-images/first-step-gt2/b23-spacex-launches-starship-most-powerful.webp":
		firstStepGt2B23SpacexLaunchesStarshipMostPowerfulUrl,
	"/study-pack-images/first-step-gt2/b25-uk-shoppers-are-buying-less-soap.webp":
		firstStepGt2B25UkShoppersAreBuyingLessSoapUrl,
	"/study-pack-images/first-step-gt2/b27-south-korea-stops-all-flights-when-500.webp":
		firstStepGt2B27SouthKoreaStopsAllFlightsWhen500Url,
	"/study-pack-images/first-step-gt2/b29-entertainment-unions-worried-about.webp":
		firstStepGt2B29EntertainmentUnionsWorriedAboutUrl,
	"/study-pack-images/first-step-gt2/b30-aol-ends-dial-up-internet-service.webp":
		firstStepGt2B30AolEndsDialUpInternetServiceUrl,
	"/study-pack-images/first-step-gt2/b32-skype-is-shutting-down.webp":
		firstStepGt2B32SkypeIsShuttingDownUrl,
	"/study-pack-images/first-step-gt2/b34-scientists-make-new-algae-based-plastic.webp":
		firstStepGt2B34ScientistsMakeNewAlgaeBasedPlasticUrl,
	"/study-pack-images/first-step-gt2/b36-apple-is-making-less-pollution.webp":
		firstStepGt2B36AppleIsMakingLessPollutionUrl,
	"/study-pack-images/first-step-gt2/b38-us-government-will-ban-artificial-food.webp":
		firstStepGt2B38UsGovernmentWillBanArtificialFoodUrl,
	"/study-pack-images/first-step-gt2/b40-original-mickey-mouse-is-free-to-use.webp":
		firstStepGt2B40OriginalMickeyMouseIsFreeToUseUrl,
	"/study-pack-images/first-step-gt2/b42-uk-wants-to-lower-voting-age-to-16.webp":
		firstStepGt2B42UkWantsToLowerVotingAgeTo16Url,
	"/study-pack-images/first-step-gt2/b44-soon-youll-be-able-to-buy-a-car-on.webp":
		firstStepGt2B44SoonYoullBeAbleToBuyACarOnUrl,
	"/study-pack-images/first-step-gt2/b45-zoo-asks-for-unwanted-pets-to-feed-to.webp":
		firstStepGt2B45ZooAsksForUnwantedPetsToFeedToUrl,
	"/study-pack-images/first-step-gt2/b47-prisoners-escape-jail-after-earthquake.webp":
		firstStepGt2B47PrisonersEscapeJailAfterEarthquakeUrl,
	"/study-pack-images/first-step-gt2/b49-eye-drops-could-replace-eyeglasses-and.webp":
		firstStepGt2B49EyeDropsCouldReplaceEyeglassesAndUrl,
	"/study-pack-images/first-step-gt2/b51-womens-professional-sports-to-grow-300.webp":
		firstStepGt2B51WomensProfessionalSportsToGrow300Url,
	"/study-pack-images/first-step-gt2/b53-orangutan-uses-plant-as-medicine.webp":
		firstStepGt2B53OrangutanUsesPlantAsMedicineUrl,
	"/study-pack-images/first-step-gt2/b54-dior-bag-causes-problems-for-south.webp":
		firstStepGt2B54DiorBagCausesProblemsForSouthUrl,
	"/study-pack-images/first-step-gt2/b56-chinas-byd-beats-tesla-becomes-worlds.webp":
		firstStepGt2B56ChinasBydBeatsTeslaBecomesWorldsUrl,
	"/study-pack-images/first-step-gt2/b57-the-public-helps-save-famous-french.webp":
		firstStepGt2B57ThePublicHelpsSaveFamousFrenchUrl,
	"/study-pack-images/first-step-gt2/b58-which-airline-was-most-punctual-in-2025.webp":
		firstStepGt2B58WhichAirlineWasMostPunctualIn2025Url,
	"/study-pack-images/first-step-gt2/b59-lego-makes-new-smart-brick-some-people.webp":
		firstStepGt2B59LegoMakesNewSmartBrickSomePeopleUrl,
	"/study-pack-images/first-step-gt2/b60-google-wants-to-put-data-centers-in.webp":
		firstStepGt2B60GoogleWantsToPutDataCentersInUrl,
	"/study-pack-images/first-step-gt2/b61-app-translates-speech-to-sign-language.webp":
		firstStepGt2B61AppTranslatesSpeechToSignLanguageUrl,
	"/study-pack-images/first-step-gt2/b62-microsofts-halo-series-will-come-to.webp":
		firstStepGt2B62MicrosoftsHaloSeriesWillComeToUrl,
	"/study-pack-images/first-step-gt2/b63-sanae-takaichi-becomes-first-female.webp":
		firstStepGt2B63SanaeTakaichiBecomesFirstFemaleUrl,
	"/study-pack-images/first-step-gt2/b64-cannes-film-festival-bans-nudity-on-the.webp":
		firstStepGt2B64CannesFilmFestivalBansNudityOnTheUrl,
	"/study-pack-images/first-step-gt2/b65-fifa-2026-world-cup-draw.webp":
		firstStepGt2B65Fifa2026WorldCupDrawUrl,
	"/study-pack-images/first-step-gt2/b66-first-japanese-sumo-champion-in-many.webp":
		firstStepGt2B66FirstJapaneseSumoChampionInManyUrl,
	"/study-pack-images/first-step-gt2/b67-fifas-new-club-world-cup-seems-unpopular.webp":
		firstStepGt2B67FifasNewClubWorldCupSeemsUnpopularUrl,
	"/study-pack-images/first-step-gt2/b68-too-many-news-alerts-on-smartphones.webp":
		firstStepGt2B68TooManyNewsAlertsOnSmartphonesUrl,
	"/study-pack-images/first-step-gt2/b69-133-year-old-kodak-film-company-might.webp":
		firstStepGt2B69133YearOldKodakFilmCompanyMightUrl,
	"/study-pack-images/first-step-gt2/b70-mining-metals-for-batteries-destroying.webp":
		firstStepGt2B70MiningMetalsForBatteriesDestroyingUrl,
	"/study-pack-images/first-step-gt2/b71-youtube-starts-ad-free-service-for.webp":
		firstStepGt2B71YoutubeStartsAdFreeServiceForUrl,
	"/study-pack-images/first-step-gt2/b72-disneyland-in-shanghai-suddenly-closed.webp":
		firstStepGt2B72DisneylandInShanghaiSuddenlyClosedUrl,
	"/study-pack-images/first-step-gt2/b73-xpeng-flying-car-at-expo-in-dubai.webp":
		firstStepGt2B73XpengFlyingCarAtExpoInDubaiUrl,
	"/study-pack-images/foun-gt1-discipline/b02-my-wonderful-family.webp":
		founGt1DisciplineB02MyWonderfulFamilyUrl,
	"/study-pack-images/foun-gt1-discipline/b04-my-daily-routine.webp":
		founGt1DisciplineB04MyDailyRoutineUrl,
	"/study-pack-images/foun-gt1-discipline/b06-johns-college-life.webp":
		founGt1DisciplineB06JohnsCollegeLifeUrl,
	"/study-pack-images/foun-gt1-discipline/b08-our-beach-vacation.webp":
		founGt1DisciplineB08OurBeachVacationUrl,
	"/study-pack-images/foun-gt1-discipline/b10-preparing-a-meal.webp":
		founGt1DisciplineB10PreparingAMealUrl,
	"/study-pack-images/foun-gt1-discipline/b12-rooms-in-the-house.webp":
		founGt1DisciplineB12RoomsInTheHouseUrl,
	"/study-pack-images/foun-gt1-discipline/b15-a-great-summer-vacation-in-paris.webp":
		founGt1DisciplineB15AGreatSummerVacationInParisUrl,
	"/study-pack-images/foun-gt1-discipline/b18-a-typical-school-day.webp":
		founGt1DisciplineB18ATypicalSchoolDayUrl,
	"/study-pack-images/foun-gt1-discipline/b21-days-of-the-week.webp":
		founGt1DisciplineB21DaysOfTheWeekUrl,
	"/study-pack-images/foun-gt1-discipline/b22-bobs-morning-routine.webp":
		founGt1DisciplineB22BobsMorningRoutineUrl,
	"/study-pack-images/foun-gt1-discipline/b27-the-city-where-i-live.webp":
		founGt1DisciplineB27TheCityWhereILiveUrl,
	"/study-pack-images/foun-gt1-discipline/b32-christmas-traditions.webp":
		founGt1DisciplineB32ChristmasTraditionsUrl,
	"/study-pack-images/foun-gt1-discipline/b35-shopping-for-food-at-the-grocery-store.webp":
		founGt1DisciplineB35ShoppingForFoodAtTheGroceryStoreUrl,
	"/study-pack-images/foun-gt1-discipline/b37-going-to-work-in-the-morning-multiple.webp":
		founGt1DisciplineB37GoingToWorkInTheMorningMultipleUrl,
	"/study-pack-images/foun-gt1-discipline/b40-going-to-work-in-the-morning-true-false.webp":
		founGt1DisciplineB40GoingToWorkInTheMorningTrueFalseUrl,
	"/study-pack-images/foun-gt1-discipline/b43-jobs-and-professions.webp":
		founGt1DisciplineB43JobsAndProfessionsUrl,
	"/study-pack-images/foun-gt1-discipline/b46-exploring-london.webp":
		founGt1DisciplineB46ExploringLondonUrl,
	"/study-pack-images/foun-gt1-discipline/b49-thanksgiving.webp":
		founGt1DisciplineB49ThanksgivingUrl,
	"/study-pack-images/foun-gt1-discipline/b52-the-empire-state-building.webp":
		founGt1DisciplineB52TheEmpireStateBuildingUrl,
	"/study-pack-images/foun-gt1-discipline/b55-the-four-seasons.webp":
		founGt1DisciplineB55TheFourSeasonsUrl,
	"/study-pack-images/foun-gt1-discipline/b57-7-tips-for-a-tidy-desk.webp":
		founGt1DisciplineB577TipsForATidyDeskUrl,
	"/study-pack-images/foun-gt1-discipline/b59-a-restaurant-menu.webp":
		founGt1DisciplineB59ARestaurantMenuUrl,
	"/study-pack-images/foun-gt1-discipline/b63-about-the-earth.webp":
		founGt1DisciplineB63AboutTheEarthUrl,
	"/study-pack-images/foun-gt1-discipline/b66-a-history-of-fingerprinting.webp":
		founGt1DisciplineB66AHistoryOfFingerprintingUrl,
	"/study-pack-images/foun-gt1-discipline/b67-films-and-entertainment.webp":
		founGt1DisciplineB67FilmsAndEntertainmentUrl,
};

function readViteServerUrl(): string | undefined {
	try {
		return import.meta.env.VITE_SERVER_URL;
	} catch {
		return undefined;
	}
}

function resolveServerBaseOrigin(serverBaseUrl?: string): string {
	const candidate = serverBaseUrl ?? readViteServerUrl() ?? "";
	const trimmed = candidate.trim().replace(/\/+$/, "");
	if (!trimmed) return "";
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol === "http:" || parsed.protocol === "https:") {
			return parsed.origin;
		}
	} catch {
		// Ignore malformed origin; caller falls back to relative path.
	}
	return "";
}

/**
 * Chuẩn hoá nguồn ảnh cho thẻ `<img>`:
 * - Khớp registry tĩnh `/study-pack-images/...` → trả URL đã bundle qua Vite `?url`
 * - Đường dẫn R2 công khai `/public/library-images/...` → ghép với origin API (`VITE_SERVER_URL` nếu có)
 * - URL `https://` hợp lệ → trả nguyên văn
 * - Đường dẫn lạ hoặc scheme không an toàn → trả chuỗi rỗng (fail-closed, không render <img> vỡ)
 */
export function resolveAssignmentImageSrc(
	rawUrl: string | null | undefined,
	serverBaseUrl?: string,
): string {
	const trimmed = rawUrl?.trim() ?? "";
	if (!trimmed) return "";
	if (Object.hasOwn(STUDY_PACK_IMAGE_REGISTRY, trimmed)) {
		return STUDY_PACK_IMAGE_REGISTRY[trimmed] ?? "";
	}
	if (isPublicLibraryImagePath(trimmed)) {
		const origin = resolveServerBaseOrigin(serverBaseUrl);
		return origin ? `${origin}${trimmed}` : trimmed;
	}
	if (isExternalAssignmentImageUrl(trimmed)) {
		return trimmed;
	}
	return "";
}

/**
 * Chỉ hiển thị ảnh minh hoạ bài đọc cho đề `reading` thông thường (không phải `diagram`)
 * khi nguồn ảnh đã giải quyết hợp lệ — tránh lặp ảnh với PinOverlay/diagram ở pane phải.
 */
export function shouldShowReadingIllustration(opts: {
	skill: string;
	type?: string;
	parts?: ReadonlyArray<{ typeId: string }>;
	questions?: ReadonlyArray<{ type?: string | null }>;
	imageUrl: string | null | undefined;
}): boolean {
	if (opts.skill !== "reading") return false;
	if (!resolveAssignmentImageSrc(opts.imageUrl)) return false;
	if (opts.type && isLibraryImageBasedType("reading", opts.type)) {
		return false;
	}
	if (
		opts.parts?.some((part) => isLibraryImageBasedType("reading", part.typeId))
	) {
		return false;
	}
	if (
		opts.questions?.some(
			(question) =>
				Boolean(question.type) &&
				isLibraryImageBasedType("reading", question.type ?? ""),
		)
	) {
		return false;
	}
	return true;
}
