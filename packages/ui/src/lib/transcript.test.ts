// @vitest-environment node
/// <reference types="node" />

import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	classifyTranscriptInput,
	parseTranscript,
	splitMonologueParagraphs,
	type TranscriptTurn,
} from "@teacher-os/ui/lib/transcript";
import { describe, expect, it } from "vitest";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const LISTENING_DIR = join(REPO_ROOT, "docs/listening_ielts");
const STUDY_PACK_DIR = join(REPO_ROOT, "packages/db/seed-data/study-packs");

function readListeningTranscript(fileName: string): string {
	const raw = JSON.parse(
		readFileSync(join(LISTENING_DIR, fileName), "utf8"),
	) as { transcript?: string };
	return raw.transcript ?? "";
}

const LEGACY_STUDY_PACK_TRANSCRIPTS: Record<string, string> = {
	"sysex-first-step-gt2-b08":
		"8 Traits of Successful People\n\n\n\n\nNow, my subject is success, so people sometimes call me a ‘motivational speaker’. But I want you to know right upfront I’m not a motivational speaker. I couldn’t pass the height requirement.\n\nAnd I couldn’t motivate anybody. My employees actually call me a de-motivational speaker. What I try to be is an informational speaker. I went out and found out some information about success, and I’m just here to pass it on.\n\nAnd my story started over 10 years ago on a plane. I was on my way to the TED conference in California, and in the seat next to me was a teenage girl, and she came from a really poor family, but she wanted to get somewhere in life. And as I tapped away on my computer, she kept asking me questions, and then out of the blue, she asked, ‘Are you successful?’\n\nI said, ‘No, I’m not successful.’\n\nTerry Fox, my hero, now there’s a big success. He lost a leg to cancer, then ran thousands of miles and raised millions for cancer research. Or Bill Gates, a guy who owns his own plane and doesn’t have to sit next to some kid asking him questions.\n\nBut then I told her about some of the stuff I’d done. I love communications, and I’ve won lots of awards in marketing. I love running, and I still sometimes win my age group, old farts over 60. My fastest marathon is two hours and 43 minutes to run the 26 miles, or 42 kilometers. I’ve run over 50 marathons, in all 7 continents. This was a run my wife and I did up the Inca trail to Machu Picchu in Peru.\n\nAnd to qualify for the 7 continents, we had to run a marathon in Antarctica. But when we got there, it didn’t look nice and calm like this, it looked like this. The waves were so high, we couldn’t get to shore. So we sailed 200 miles further south to where the seas were calm and ran the entire 26-mile marathon on the boat. 422 laps around the deck of that little boat.\n\nMy wife and I have also climbed two of the world’s seven summits, the highest mountains on each continent. We climbed Aconcagua, the highest mountain on the American continent, and Kilimanjaro, the highest mountain in Africa. Well, to be honest, I puked my way to the top of Kilimanjaro, I got altitude sickness. I got no sympathy from my wife. She passed me and did a lap around the top while I was still struggling up there. In spite of that, we’re still together and have been for over 35 years. I’d say that’s a success these days.\n\nSo I said to the girl, ‘Well, you know, I guess I have had some success.’\n\nAnd then she said, ‘Okay, so are you a millionaire?’\n\nNow, I didn’t know what to say, because when I grew up, it was bad manners to talk about money. But I figured I’d better be honest, and I said, ‘Yeah. I’m a millionaire. But I don’t know how it happened. I never went after the money, and it’s not that important to me.’\n\nShe said, ‘Maybe not to you, but it is to me. I don’t want to be poor all my life. I want to get somewhere, but it’s never going to happen.’\n\nI said, ‘Well, why not?’\n\nShe said, ‘Well, you know, I’m not very smart. I’m not doing great in school.’\n\nI said, ‘So what? I’m not smart. I barely passed high school. I had absolutely nothing going for me. I was never voted most popular or most likely to succeed. I started a whole new category — most likely to fail. But in the end, I did okay. So if I can do it, you can do it.’\n\nAnd then she asked me the big question: ‘Okay, so what really leads to success?’\n\nI said, ‘Jeez, sorry. I don’t know. I guess somehow I did it. I don’t know how I did it.’\n\nSo I get off the plane and go to the TED conference, and I’m standing in a room full of extraordinarily successful people in many fields — business, science, arts, health, technology, the environment — when it hit me: Why don’t I ask them what helped them succeed, and find out what really leads to success for everyone? So I was all excited to get out there and start talking to these great people, when the self-doubt set in.\n\nI mean, why would people want to talk to me? I’m not a famous journalist. I’m not even a journalist. So I was ready to stop the project before it even began, when who comes walking towards me but Ben Cohen, the famous co-founder of Ben and Jerry’s ice cream. I figured it was now or never. I pushed through the self-doubt, jumped out in front of him, and said, ‘Ben, I’m working on this project. I don’t even know what to ask you, but can you tell me what helped you succeed?’\n\nHe said, ‘Yeah, sure, come on. Let’s go for a coffee.’ And over coffee and ice cream, Ben told me his story.\nNow here we are over 10 years later, and I’ve interviewed over 500 successful people face to face, and collected thousands of other success stories. I wanted to find the common factors for success in all fields, so I had to interview people in careers ranging from A to Z. These are just the careers I interviewed beginning with the letter A, and in most cases more than one person. I interviewed six successful accountants, five corporate auditors, five astronauts who had been into space, four actors who had won the Academy Award for Best Actor, three of the world’s top astrophysicists, six of the world’s leading architects and, oh yeah, four Nobel Prize winners. Yeah, I know it doesn’t start with A, but it’s kind of cool.\n\nAnd I want to say a sincere thanks to all the great people that I’ve interviewed over the years. This really is their story; I’m just the messenger. The really big job was taking all the interviews and analyzing them, word by word, line by line, and sorting them into all the factors that people said helped them succeed. And then you start to see the big factors that are common to most people’s success. Altogether, I analyzed and sorted millions of words. Do you know how much work that is? That’s all I do, day and night — sort and analyze. I’ll tell you, if I ever get my hands on that kid on the plane — Actually, if I do, I’ll thank her. Because I’ve never had so much fun and met so many interesting people.\n\nAnd now, I can answer her question. I discovered the 8 traits successful people have in common, or the 8 to be great: Love what you do; work really hard; focus on one thing, not everything; keep pushing yourself; come up with good ideas; keep improving yourself and what you do; serve others something of value, because success isn’t just about me, me, me; and persist, because there’s no overnight success.\n\nWhy did I pick these? Because when I added up all the comments in my interviews, more people said those 8 things helped them than anything else. The eight traits are really the heart of success, the foundation, and then on top we build the specific skills that we need for our particular field or career. Technical skills, analytical skills, people skills, creative skills — lots of other skills we can add on top, depending on our field. But no matter what field we’re in, these eight traits will be at the heart of our success.\n\nUseful vocabulary\n\nOut of the blue: If something happens out of the blue, it is completely unexpected\n\nSummit: the highest point of a mountain\n\nPuke: to vomit\n\nImprove: to get better\n\nPersist: to try to do or continue doing something in a determined but often unreasonable way",
	"sysex-first-step-gt2-b10":
		"Do-It-Yourself house painting\n\n\n\n\nYou will hear part of a radio programme about Do-It-Yourself house painting.\n\nSpeaker: Good morning everyone, and welcome to our weekly series on home improvements.\n\nToday’s programme is about Do-It-Yourself house painting ... There’s never been a better time for people who like to do their own interior house painting. Although people still lead very busy lives, thanks to the availability of various new DIY materials, you can now decorate your home in a more efficient and a more environmentally-friendly way.\n\nIn two thousand and nine alone, approximately fifty-three million litres of the paint that was sold in the UK were left untouched - that’s enough to fill twenty one Olympic-sized swimming pools.\n\nIt's easy to overestimate how much paint you’ll need to decorate your room if you use guesswork. And if you know exactly how much paint is needed, you avoid unnecessary waste. There are automatic paint calculators available now - most of the major paint manufacturers provide them - look on their websites, or just google ‘paint calculator’ and see what comes up. Then simply measure the circumference and height of the room in metres, enter this into the calculator along with the type of surface you're painting, and it will tell you how many litres of paint you’ll need.\n\nBut if you do end up with leftover paint, you can donate it to an organisation like Community RePaint. They will take the paint from you and redistribute it to local charities and voluntary organisations, so it goes to a good home. You can find more information about Community RePaint on communityrepaint - all one word - dot org dot uk.\n\nSpeaker: Another way of avoiding paint wastage is to check you're completely happy with your colour choice before starting to paint. For example, you can get a small sample of the colour you’re thinking of using, then paint a board and move it around the room, so you can see how it looks against your furnishings, and in different lights. Also, it’s always better to buy high quality paints, because you get what you pay for. If you buy cheap paint you might need to apply two or three coats to achieve the same coverage that you’d get from one coat of a good-quality paint. You could also spend a week on a job that could have been done in a day or two. And consider the environment. Most paint manufacturers now sell water-based paints that don’t contain harmful chemicals or give off harmful odours, so get one of these. You can also buy paint that’s packaged in recyclable containers. There’s a lot more choice than there used to be.\n\nYou can only do a good job, which will last, if you prepare the surfaces thoroughly before painting. In fact, in many ways if you want to do a professional-looking job, this is more important than the painting itself. If there are any cracks or patches of loose plaster, painting over them won’t solve the problem. Take the plaster out and fill the holes, allowing enough time for the new plaster to dry. And you won’t get a smooth finish if the walls are dusty or greasy, so washing with water isn’t enough. Use a solution of decorator’s soap and rinse well with warm water afterwards.\n\nWhen you're ready to paint, we suggest you use a medium-pile roller for walls and ceilings. A lot of people tend to use short-pile rollers, but these give a patchy finish, and that wastes paint and time. Similarly, long-pile rollers can create a thick, textured effect, which looks messy. The same goes for brushes. The stronger the bristles, the easier they are to wash and reuse. And as you’ve chosen a water-based paint, clean your brushes with cold water, because it’s more energy-efficient that way. As you're decorating, keep transferring small amounts of paint into a tray and keep topping it up when you need to. This reduces the chance of it being contaminated by dust and pieces of dirt ... And finally, water-based paint doesn’t have a lingering smell, so that's not an issue any more, but it’s air flow rather than heat that helps the paint dry quicker, so to help finish the job in the quickest time leave your doors and windows open. The faster the paint is dry and the job finished, the quicker you can start enjoying your room!\n\nIn tomorrow’s programme I’ll be giving some advice ...",
	"sysex-first-step-gt2-b18":
		"Study on Gender in Physics\n\n\n\n\nLISA:\n\nOK, Greg, so I finally managed to read the article you mentioned - the one about the study on gender in physics.\n\n\n\nGREG:\n\nAbout the study of college students done by Akira Miyake and his team? Yeah. I was interested that the researchers were actually a mix of psychologists and physicists. That’s an unusual combination.\n\n\n\nLISA:\n\nYeah. I got a little confused at first about which students the study was based on.\n\nThey weren’t actually majoring in physics - they were majoring in what’s known as the STEM disciplines. That’s science, technology. engineering and ...\n\n\n\nGREG:\n\n... and math. Yes, but they were all doing physics courses as part of their studies\n\n\n\nLISA:\n\nThat’s correct. So as I understood it, Miyake and co started from the fact that women are underrepresented in introductory physics courses at college, and also that on average, the women who do enrol on these courses perform more poorly than the men. No one really knows why this is the case.\n\n\n\nGREG:\n\nYeah. But what the researchers wanted to find out was basically what they could do about the relatively low level of the women’s results. But in order to find a solution they needed to find out more about the nature of the problem.\n\n\n\nLISA:\n\nRight - now let’s see if I can remember... it was that in the physics class, the female students thought the male students all assumed that women weren’t any good at\n\nphysics ... was that it? And they thought that the men expected them to get poor results in their tests.\n\n\n\nGREG:\n\nThat’s what the women thought, and that made them nervous, so they did get poor results. But actually they were wrong ... No one was making any assumptions about the female students at all.\n\n\n\nLISA:\n\nAnyway, what Miyake’s team did was quite simple - getting the students to do some writing before they went into the physics class. What did they call it?\n\n\n\nGREG:\n\nValues-affirmation they had to write an essay focusing on things that were significant, to them not particularly to do with the subject they were studying but more general, things like music, or people who mattered to them.\n\n\n\nLISA:\n\nRight. So the idea of doing the writing is that this gets the students thinking in a positive way.\n\n\n\nGREG:\n\nAnd cutting these thoughts into words can relax them and help them overcome the psychological factors that lead to poor performance. Yeah. But what the researchers, in the study hadn’t expected was that this one activity raised the women’s physics grades from the C to the B range\n\n\n\nLISA:\n\nA huge chance. Pity it wasn’t to an A, but still! No, but it does suggest that the women were seriously underperforming beforehand, in comparison with the men.\n\n\n\nGREG:\n\nYes. Mind you, Miyake’s article left out a lot of details. Like, did the students do the writing just once, or several times? And had they been told why they were doing the writing? That might have affected the results.\n\n\n\nLISA:\n\nYou mean, if they know the researchers thought it might help them to improve, then they’d just try to fulfil that expectation?\n\n\n\nGREG:\n\nExactly.\n\n\n\nGREG:\n\nSo anyway, I thought for our project we could do a similar study, but investigate whether it really was the writing activity that had that result.\n\n\n\nLISA:\n\nOK. So we could ask them to do a writing task about something completely different... something more factual? Like a general knowledge topic.\n\n\n\nGREG:\n\nMaybe ... or we could have half the students doing a writing task and half doing something else, like an oral task.\n\n\n\nLISA:\n\nOr even half do the same writing task as in the original research and half do a factual writing task. Then we’d see if it really is the topic that made the difference, or something else.\n\n\n\nGREG:\n\nThat’s it. Good. So at our meeting with the supervisor on Monday we can toll him we’ve decided on our project. We should have our aims ready by then. I suppose we need to read the original study — the article’s just a summary.\n\n\n\nLISA:\n\nAnd there was another article I read, by Smolinsky. It was about her research on how women and men perform in mixed teams in class, compared with single-sex teams and on their own.\n\n\n\nGREG:\n\nLet me guess ... the women were better at teamwork.\n\n\n\nLISA:\n\nThat’s what I expected, but actually the men and the women got the same results, whether they were working in teams or on their own, But I guess it's not that relevant to us.\n\n\n\nGREG:\n\nWhat worries me anyway is how we’re going to get everything done in the time.\n\n\n\nUSA:\n\nWe’ll be OK now we know what we re doing. Though I’m not clear how we assess whether the students in our experiment actually make any progress or not...\n\n\n\nGREG:\n\nNo. We may need some advice on that. The main thing's to make sure we have the right size sample, not too big or too small.\n\n\n\nLISA:\n\nThat shouldn’t be difficult. Right, what do we need to do next? We could have a look at the timetable for the science classes ... or perhaps we should just make an appointment to see one of the science professors. That'd be better.\n\n\n\nGREG:\n\nGreat. And we could even get to observe one of the classes.\n\n\n\nLISA:\n\nWhat for?\n\n\n\nGREG:\n\nWell ... OK maybe let’s just go with your idea. Right, well ...",
	"sysex-first-step-gt2-b24":
		"Why is yawning contagious?\n\n\n\n\nOh, excuse me! Have you ever yawned because somebody else yawned? You aren’t especially tired, yet suddenly your mouth opens wide and a big yawn comes out.\n\nThis phenomenal is known as contagious yawning and while scientists still don’t fully understand why it happens, there are many hypothesis currently being researched. Let’s take a look at a few of the most prevalent ones, beginning with two physiological hypotheses before moving to a psychological one.\n\nOur first physiological hypothesis states that contagious yawning is triggered by a specific stimulus, an initial yawn. This is called fixed action pattern. Think of fixed action pattern like a reflex, your yawn makes me yawn, similar to a domino effect, one person’s yawn triggers a yawn in a person nearby that has observed the act. Once this reflex is triggered it must run its course. Have you ever tried to stop the yawn once it has begun? Basically impossible!\n\nAnother physiological hypothesis is known as non-conscious mimicry or the chameleon effect. This occurs when you imitate someone’s behavior without knowing it, a subtle and unintentional copycat maneuver. People tend to mimic each other’s postures: if you are seated across from someone that has their legs crossed, you might cross your own legs. This hypothesis suggests that we yawn when we see someone else yawn because we are unconsciously copying his or her behavior. Scientists believe that this chameleon effect is possible because of a special set of neurons known as mirror neurons. Mirror neurons are a type of brain cell that responds equally when we perform an action as when we see someone else perform the same action. These neurons are important for learning and self-awareness.\n\nFor example, watching someone do something physical like knitting or putting on lipstick can help you do those same action more accurately. Neuro imaging studies using FmRI, functional magnetic resonance imaging, shows that when we see someone yawn or even hear their yawn a specific area of the brain housing these mirror neurons tends to light up which in turn causes us to respond with the same action. A yawn!\n\nOur psychological hypothesis also involves the work of these mirror neurons? We will call it the empathy yawn. Empathy is the ability to understand what someone else is feeling and partake in their emotion, a crucial ability for social animals like us. Recently neuroscientists have found that a subset of mirror neurons allows us to empathize with others’ feelings at a deeper level. Scientists discovered that this emphatic response to yawning while testing the first hypothesis we mentioned, fixed action pattern. The study was set up to show that dogs will enact a yawn reflex at the mere sound of a human yawn.\n\nWhile the study showed this was true, they found something else interesting. Dogs yawn more frequently at familiar yawns such as from their owners than at unfamiliar yawns from strangers. Following this research, other studies on humans and primates have also shown that contagious yawning occurs more frequently among friends than strangers. In fact, contagious yawning starts occurring when we are about four or five years old, at the point when children develop their ability to identify others’ emotions properly. Still, while neuroscientific studies aim to prove that contagious yawning is based on this capacity for empathy, more research is needed to shed light on what exactly is going on.\n\nIt’s possible that the answer lies in another hypothesis all together. The next time you get caught in a yawn, take a second to think about what’s just happened: Were you thinking about a yawn? Did someone near you yawn? Was that personal a stranger or someone close? And are you yawning right know?\n\nUseful vocabulary\n\nContagious (Adj): a contagious feeling or idea spreads quickly from one person or place to another\n\nPrevalent (Adj): very common in a particular place or among a particular group\n\nPhysiological (adj): relating to the way that the body of a living thing operates\n\nStimulus (n): anything that encourages something to happen, develop, or improve\n\nCopycat (n): similar to something else and considered to be a copy of it\n\nCrucial (adj): something that is crucial is extremely important because it has a major effect on the result of something",
	"sysex-first-step-gt2-b38":
		"Presentation on film adaptations of Shakespeare’s plays\n\n\n\n\n\n\nKATIE:\n\n\n\nJoe, you know I’m giving a presentation in our film studies class next week?\n\n\n\nJOE:\n\n\n\nYes.\n\n\n\nKATIE:\n\n\n\nWell, could we discuss it? I could do with getting someone else’s opinion.\n\n\n\nJOE:\n\n\n\nOf course, Katie. What are you going to talk about?\n\n\n\nKATIE:\n\n\n\nIt’s about film adaptations of Shakespeare’s plays. I’ve got very interested in all the different approaches that film directors take.\n\n\n\nJOE:\n\n\n\nUhuh.\n\n\n\nKATIE:\n\n\n\nSo I thought I’d start with Giannetti. who’s a professor of film and literature, and in one of his books he came up with a straightforward classification of film adaptations based on how faithful they are to the original plays and novels.\n\n\n\nJOE:\n\n\n\nRight.\n\n\n\nKATIE:\n\n\n\nI’ve already made some notes on that, so I just need to sort those out before the presentation. I thought that next I’d ask the class to come up with the worst examples of Shakespeare adaptations that they’ve seen, and to say why. That should be more fun than having their favourite versions.\n\n\n\nJOE:\n\n\n\nYes, I can certainly think of a couple!\n\n\n\nKATIE:\n\n\n\nRight. Next I want to talk about Rachel Malchow. I came across something on the internet about her work on film adaptations, and I was thinking of showing some film clips to illustrate her ideas.\n\n\n\nJOE:\n\n\n\nWill you have enough time, though? Both to prepare and during the presentation? After all, I doubt if you’ll be able to find all the clips you want.\n\n\n\nKATIE:\n\n\n\nHmm. Perhaps you’re right. OK. well. I’d better do some slides instead, saving how various films relate to what she says. That should encourage discussion.\n\n\n\nJOE:\n\n\n\nMmm.\n\n\n\nKATIE:\n\n\n\nNext I want to say something about how plays may be chosen for adaptation because they’re concerned with issues of the time when the film is made.\n\n\n\nJOE:\n\n\n\nYou mean things like patriotism, or the role of governments?\n\n\n\nKATIE:\n\n\n\nExactly. It’s quite tricky, but I’ve got a few ideas I’d like to discuss.\n\n\n\nKATIE:\n\n\n\nAnd finally I want to talk about a few adaptations, that I think illustrate a range of approaches, and make some comments on them. Do you know the Japanese film Ran?\n\n\n\nJOE:\n\n\n\nI haven’t seen it. It was based on Shakespeare’s King Lear, wasn’t it?\n\n\n\nKATIE:\n\n\n\nThat’s right. It was a very loose adaptation, using the same situation and story. but moving it to 16th century Japan instead of 16th century Britain. So for example the king’s daughters become sons, because in Japanese culture at that time, women couldn’t succeed to the throne.\n\n\n\nJOE:\n\n\n\nOK. I hope you’re going to talk about the1993 film of Much Ado About Nothing, I think that’s one of the best Shakespeare films. It really brings the play to life, doesn’t it?\n\n\n\nKATIE:\n\n\n\nYes. I agree. And I think filming it in Italy. where the play is set. makes you see what life was like at the time of the play.\n\n\n\nJOE:\n\n\n\nAbsolutely, Right, what’s next?\n\n\n\nKATIE:\n\n\n\nEr, next. I thought Romeo & Juliet the 1996 film, which moves the action into the present day.\n\n\n\nJOE:\n\n\n\nYes, it worked really well, I thought - changing the two feuding families in the original to two competing business empires, even though they’re speaking in the English of the original play.\n\n\n\nKATIE:\n\n\n\nYou’d expect it would sound really bizarre, but I found I soon got used to it.\n\n\n\nJOE:\n\n\n\nMe too.\n\n\n\nKATIE:\n\n\n\nThen I thought I’d include a real Hollywood film, one that’s intended to appeal to a mass commercial audience.\n\n\n\nJOE:\n\n\n\nThere must be quite a number of those.\n\n\n\nKATIE:\n\n\n\nYes. but I’ve picked the 1996 film of Hamlet It included every line of the text, but it’s more like a typical action hero movie - there are loads of special effects, but no unifying interpretation of the play,\n\n\n\nJOE:\n\n\n\nAll show and no substance.\n\n\n\nKATIE:\n\n\n\nExactly. Then there’s Prospero’s Books, based on The Tempest That was really innovative, from a stylistic point of view.\n\n\n\njoe:\n\n\n\nDidn’t it include dance and singing and animation, as well as live actors?\n\n\n\nKATIE:\n\n\n\nYes. it did. I also want to mention Looking for Richard. Did you ever see it?\n\n\n\nJOE:\n\n\n\nNo. but I’ve read about it. It was a blend of a documentary with a few scenes from Richard III, wasn’t it?\n\n\n\nKATIE:\n\n\n\nThat’s right. It’s more a way of looking into how people nowadays connect with the playwright - the play is really just the starting point. And that’ll be where I finish.\n\n\n\nJOE:\n\n\n\nWell, it sounds as though it’ll be very interesting.",
	"sysex-first-step-gt2-b48":
		"A study on learning persistence\n\n\n\n\nToday I'm going to talk about my research on learner persistence. Let me first introduce why I wanted to carry out such research. As a university teacher, I found learners’ responses to certain things vary a lot. For example, some students may completely give up their degree studies because of a temporary illness, while others may overcome all kinds of difficulties and try their best to continue their studies. The latter are the students with learner persistence, and this is the group that I'm particularly interested in. To do the research, first I selected my undergraduate students as the research sample with a total of 200 people. All the students selected were seniors and they had already stayed in the course very well. Although the sample was drawn from a range of ages, there were deliberately a large number of mature students. And there was one thing in common: all of those students were living at home in the local region. I wanted to maintain this element of consistency, so I didn't include those coming from outside this area. Then I designed a questionnaire that aimed to find out what their concerns had been, when they began the course and then what had made them stick at the three year studies in university. Findings from the first section pointed out that there were different concerns when they started their university studies. For example, some worried about the financial circumstances, while others were concerned about their careers after graduation. However, the research found the biggest concern for mature students tended to be the relationship with their children at home. Next, I wanted to find out what had made those students persist with their university studies. So in the second part, I designed my questionnaire and the three main headings: social and environmental factors, other factors and personal characteristics. And I included three levels of importance for each of these three headings. At the first level, those points identified by the respondents were regarded as the most important in learner persistence. Let's look at them one by one. For the first column that's the social and environmental factors. A significant number of students said it was crucial to have effective support, whether from their tutors or friends. For other factors, students were driven not so much by high grades, but by what they regarded as a success in their studies. This was quite different from what I'd expected. Regarding personal characteristics, a sizable percentage of participants said they'd like to take up a challenge, which was seen as a very important factor. Then at the second level of importance, in the first category, many of the respondents regarded the life they enjoyed at school as an important social factor because this gave them good experiences. In the second column, other factors. A lot of people said that the most significant thing was decent health, which was also conducive to their persistence in their studies. And then under the third column. Quite a number of respondents had the same view that they should have a range of interests in their everyday lives because this could broaden their minds and give them a sense of perspective which less persistent learners might lack. And then onto the third level of importance. Under social factors, several respondents said that they had been keeping close to their tutors in their three year university studies. In the second column, for other factors, they mentioned it was very important to live in a family without any problems. And finally, under column three, they talked about the capacity for multi-tasking, which was the ability to simultaneously deal with different problems. From these findings, I've concluded some recommendations on how to promote students' learner persistence. Primarily, I suggest that we should distribute questionnaires to the freshmen so as to make clear of their maturity when they begin the course. This is really our most important concern. Secondly, I propose that we should find ways to offer some training sessions to the students who are selected to encourage them to play the role of advisors. The purpose of this is to make support much more approachable to other students. Thirdly, in the evening and night when offices are closed, students may have no one to turn to for help. As a result, I think we should provide online services to those in need. Researchers have pointed out that this service is actually more accessible than traditional services. And finally, if students don't submit their assignments before the deadlines, I think we teachers should contact the students first rather than waiting for the students to come to us. So this is all I want to share on my research. Now let's turn to the next part. Are there any questions about...",
	"sysex-first-step-gt2-b58":
		"Notes for holiday\n\n\n\n\nYou will hear a woman, called Tanya, talking to her friend, called Simon, who lives abroad. Tanya is planning to visit Simon.\n\nHello.\n\nHi, is that Tanya?\n\nYes ... Simon ... lovely to hear you! How are you?\n\nVery well ... and we’re so looking forward to seeing you.\n\nSo am I.\n\nNow I don’t have a lot of time, I’m afraid, so I wanted to make sure we’ve got all your details. Have you confirmed your flights?\n\nYes I’m definitely coming on the twenty second of June.\n\nExcellent. Have you got your flight number?\n\nNot with me, I’m afraid, but I promise I’ll email it ... let me make a note of all this.\n\nYes, do, because one of us’ll try to come and collect you from the airport, if we can. I presume you’ll be coming into Terminal One?\n\nAggh ... I don’t know ... I’ll have to find out which one it is ...\n\nYes ... you must ... we don’t want to be waiting at the wrong one!\n\nBut hang on ... I’ll be arriving at about lunch time ... and that’ll mean you have to take time off work to pick me up. You really mustn’t do that.\n\nLook ... we’re not all that busy at work and if there’s a problem I can text you when you arrive and you can take a taxi.\n\nOK .\n\nThere’s a really good company called Pantera.\n\nCan you spell that?\n\nIt’s P-A-N-T-E-R-A. They have a stand at the airport ... you can’t miss it ... and they’re really reliable.\n\nGreat, thanks ... how far are you from the airport?\n\nAbout forty minutes.\n\nAnd you’re near the city centre, aren’t you?\n\nWe’re East of it actually ... don’t tell the driver city centre because you’ll really get caught up in traffic!\n\nTanya: OK! And I’ll make sure I carry your address with me. Now have you got my mobile ... um ... cell phone number?\n\nSimon: Yes, you sent it last month.\n\nTanya: But I tell you what ... I don’t think I’ve got yours ... I’d better have it now, just in case.\n\nSimon: OK ... and I changed it recently anyway. Ready? It’s zero seven seven six five, three two eight, four double one.\n\nThanks. Now, what should I pack ... ?\n\nWell, all the usual ... casual clothes mainly. Though you’d better bring an evening dress. We’ll be having at least one fancy dinner at a hotel restaurant.\n\nNow, when you’re coming, unfortunately the weather’s not going to be brilliant.\n\nI know, it’s the rainy season ... I’m bringing an umbrella.\n\nWe have tons of those ... so don’t pack one, but pack a raincoat . a good one ‘cause we’ll try and get out for plenty of hikes.\n\nOK, sure. Sounds super ... just what I love. And I’d better remember to pack my sturdy walking shoes.\n\nExcellent idea ... it’s pretty rugged round here ... so they have to be tough!\n\nI can imagine. I’m so looking forward to getting out. Oh Simon, before I forget, you recommended I read a book about your area .\n\nYeah.\n\nWhat was the name again? I’d like to read it ... to get an idea of the history, etc.\n\nIt’s called ‘Mountain Lives’ and it’s ...\n\nHang on ... I’m just writing it down ... OK.\n\n... and it’s by Rex Campbell.\n\nGreat, I’ll try and get hold of that.\n\nWell worth it.\n\nNow the really important things are gifts.\n\nOh don’t worry about that . just bring yourself .\n\nI know but I’d like to get something for your parents. What about Janice ... I know she loves English tea.\n\nThat’s very kind ... but she’s not drinking so much of that these days. But she’d love some chocolate ... you know her favourite.\n\nOh yes ... that’d be nice ... I’ll do that. And Alec? Is he still into racing?\n\nVery much so.\n\nI was thinking of bringing a calendar ... you know, with horse-racing pictures.\n\nWhat a good idea ... he’d love that ...\n\nGreat . so that’s about it I think.\n\nYes, I think so . so you’ll send me your number .",
	"sysex-first-step-gt2-b62":
		"Travel to distant mountains\n\n\n\n\nClive Hello?\n\nDebbie Hi, Clive, is that you'?\n\nC Yes, hi, Debbie.\n\nD Did you manage to see those candidates for our expedition'?\n\nC Yes, I did, and there was an extra one who was quite a surprise. You know, he hadn’t applied and he just turned up out of the blue, so we haven't got any details for him.\n\nD Really1? Tell me about him\n\nC OK, and you can take some notes Then we'll see what we think\n\nD Fine.\n\nC First, he’s called Sanjay Dubashi.\n\nD OK Sanjay is spelled S-A-N-J-A-Y, right?\n\nC Correct And Dubashi is D-U-B-A-S-H-l\n\nD D-U-B-A-S-H-l, fine, thanks, I'm just getting that down And did you find out how old he is?\n\nC Sure, he's round about our age, you know - well, a couple of years older, he’s 27, quite a big man, quite muscular, impressive, with a big moustache\n\nD And what does he do'?\n\nC Well, actually, he just says he's an office worker, you know, just one of those people with quite a routine job in an office.\n\nD Mm, doesn’t sound like he finds his job very interesting Has he got any experience, do you know, of going off to remote places on foot?\n\nC Yes, he’s been all over the place He was telling me all about a trip he made in a Land Rover across Central Africa from one side to the other, which sounded pretty exciting And dangerous\n\nD Great! I think it would be really interesting to cross Central Africa. I’d love to do that. Anything physical1? I mean, where he actually had to walk instead of driving - you know, being so muscular, as you say?\n\nC Mm, I was coming to that Last year, he went to Russia with some friends in their summer holidays and they went up a mountain. Let’s see, urn, Mount Elbrus, it’s called.\n\nD Wow, now that’s really quite something. By the way, Elbrus is spelled E-L-B-R-O-S, isn’t it?\n\nC Not quite, it’s U-S\n\nD Ah, OK What qualifications does he have which would interest us1? Has he done any sort of specialist training, for example1?\n\nC Well, he’s done a course in first aid, which may be pretty useful. If any of us get injured, he should know what to do.\n\nD Good. It might be useful to have someone who knows how to do first aid in case someone has an accident. Can he swim?\n\nC I didn't ask, now you mention it. I forgot But he did tell me he can hold conversations in five languages. He’s not fluent in all of them, but he can get by. He grew up in India, and I suppose that helps, you know, for learning languages, though now he lives over here.\n\nD Right. What else? Has he been to university, for instance?\n\nC Yes, he graduated in media studies, though he says he's never worked in the media\n\nD: OK, and when he’s not off on expeditions to remote places, what does he like doing in his spare time1?\n\nC He seems to do all sorts of things One thing he told me which could be useful is that he likes fishing\n\nD Yes, we’d better tell him to bring his fishing rod - that is, if we choose him.\n\nC And he seems to spend a lot of time at the gym - he says he really likes to keep fit And when you meet him, you’ll believe it’s true\n\nD Great, another fitness fanatic, like you. Well, sounds like I should meet him, doesn't it? When can you fix that up?",
};

function readStudyPackTranscript(_fileName: string, id: string): string {
	const match = LEGACY_STUDY_PACK_TRANSCRIPTS[id];
	if (!match) throw new Error(`Missing study-pack exercise ${id}`);
	return match;
}

function allParagraphs(turns: readonly TranscriptTurn[]): string[] {
	return turns.flatMap((turn) => turn.paragraphs);
}

/**
 * Normalize a string into lowercase alphanumeric word tokens for lossless checks.
 * Strips extracted `Speaker N:` prefixes and known speaker labels followed by `:`
 * so comparing source vs parsed output verifies that zero content words were dropped.
 */
function contentWords(
	text: string,
	extractedSpeakers: readonly string[],
): string[] {
	let cleaned = text.replace(/\bSpeaker\s+\d+\s*:/gi, " ");
	const sortedSpeakers = [...new Set(extractedSpeakers)]
		.filter((s) => s.length > 0)
		.sort((a, b) => b.length - a.length);
	for (const speaker of sortedSpeakers) {
		const escaped = speaker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		cleaned = cleaned.replace(
			new RegExp(`(?<![\\p{L}\\p{N}])${escaped}\\s*:`, "giu"),
			" ",
		);
	}
	// Standalone or inline generic Speaker: (no number)
	cleaned = cleaned.replace(
		/(?:^|\n|[.!?…]["”’)\]}]?\s*)\s*Speaker\s*:/gi,
		" ",
	);
	// Strip colons directly adjacent to standalone speaker headers in source
	return cleaned.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

describe("transcript parser — DOM-free Node environment", () => {
	it("runs without document or DOMParser globals", () => {
		expect(typeof document).toBe("undefined");
		expect(typeof DOMParser).toBe("undefined");
	});
});

describe("classifyTranscriptInput", () => {
	it("keeps plain text with HTML entities and newlines on the plain branch", () => {
		const raw =
			"Speaker 1: Agent: Welcome to B&amp;B.\nSpeaker 2: Customer: Thanks &quot;a lot&quot;.";
		expect(classifyTranscriptInput(raw)).toEqual({ kind: "plain", text: raw });
	});

	it("keeps math/comparison angle brackets on the plain branch", () => {
		expect(classifyTranscriptInput("score <p and q> or a < b > c")).toEqual({
			kind: "plain",
			text: "score <p and q> or a < b > c",
		});
	});

	it("extracts flat Tiptap/legacy <p>/<br> HTML safely to plain text with single-pass entity decode", () => {
		const flat =
			"<p>Speaker 1: Agent: Good morning.<br>Speaker 2: Customer: Hello &amp; welcome &mdash; it&apos;s fine.</p><p></p><p>Next &amp;lt;b&amp;gt; line.</p>";
		const res = classifyTranscriptInput(flat);
		expect(res.kind).toBe("plain");
		if (res.kind === "plain") {
			expect(res.text).toBe(
				"Speaker 1: Agent: Good morning.\nSpeaker 2: Customer: Hello & welcome — it's fine.\n\nNext &lt;b&gt; line.",
			);
		}
		// Unknown HTML entities fall back to RichTextBody HTML branch so the browser decodes them
		expect(classifyTranscriptInput("<p>Caf&eacute; au lait.</p>")).toEqual({
			kind: "html",
		});
	});

	it("routes rich HTML and attributed tags to html branch", () => {
		expect(
			classifyTranscriptInput(
				"<p><strong>Agent:</strong> Hello</p><p>World</p>",
			),
		).toEqual({ kind: "html" });
		expect(classifyTranscriptInput('<p class="lead">Agent: Hello</p>')).toEqual(
			{ kind: "html" },
		);
		expect(classifyTranscriptInput("<ul><li>Item 1</li></ul>")).toEqual({
			kind: "html",
		});
	});

	it("routes head-scoped and unclosed dangerous tags to html branch", () => {
		expect(
			classifyTranscriptInput("<script>alert(1)</script>Agent: Hello"),
		).toEqual({ kind: "html" });
		expect(
			classifyTranscriptInput("<style>body{color:red}</style>Agent: Hello"),
		).toEqual({ kind: "html" });
		expect(classifyTranscriptInput("<svg onload=alert(1)>Hello")).toEqual({
			kind: "html",
		});
		expect(
			classifyTranscriptInput("<iframe src=https://evil.test>Hello"),
		).toEqual({ kind: "html" });
	});
});

describe("parseTranscript — edge cases & real corpus fixtures", () => {
	it("returns [] for empty/whitespace and falls back cleanly for speaker-label-only input", () => {
		expect(parseTranscript("")).toEqual([]);
		expect(parseTranscript("   \n\n  ")).toEqual([]);
		expect(parseTranscript("Speaker 1: Agent:")).toEqual([
			{ speaker: null, paragraphs: ["Speaker 1: Agent:"] },
		]);
	});

	it("formats City Health Services: strips redundant Speaker N:, resolves bare Speaker N:, splits inline turns, merges consecutive Agent", () => {
		const raw = readListeningTranscript(
			"Actual-Test-S1-city-health-services.json",
		);
		const turns = parseTranscript(raw);
		const speakers = new Set(turns.map((t) => t.speaker));
		expect(speakers).toEqual(new Set(["Agent", "Customer"]));
		expect(turns.length).toBeGreaterThanOrEqual(30);

		const joined = allParagraphs(turns).join("\n");
		expect(joined).not.toMatch(/\bSpeaker\s+[12]\s*:/);
		// Line 18 inline switch Customer -> Agent -> Customer was split
		const kitchenTurn = turns.find((t) =>
			t.paragraphs.some((p) => p.includes("The kitchen diner is quite large")),
		);
		expect(kitchenTurn?.speaker).toBe("Agent");
		const conservatoryTurn = turns.find((t) =>
			t.paragraphs.some((p) =>
				p.includes("The conservatory has a lot of plants"),
			),
		);
		expect(conservatoryTurn?.speaker).toBe("Customer");
		// Bare Speaker 1 line 31 and bare Speaker 2 line 34 resolved unambiguously
		const convenientTurn = turns.find((t) =>
			t.paragraphs.some((p) =>
				p.includes("When is it convenient for us to come over"),
			),
		);
		expect(convenientTurn?.speaker).toBe("Agent");
		const howLongTurn = turns.find((t) =>
			t.paragraphs.some((p) => p.includes("By the way, how long will it take")),
		);
		expect(howLongTurn?.speaker).toBe("Customer");
		// Consecutive Agent: Excellent. Agent: Any extra services... merged under one Agent turn
		const excellentTurn = turns.find((t) =>
			t.paragraphs.some((p) => p.includes("Excellent.")),
		);
		expect(excellentTurn?.speaker).toBe("Agent");
		expect(excellentTurn?.paragraphs.length).toBeGreaterThanOrEqual(2);
	});

	it("formats Talking about the history of bikes into one NARRATOR turn with 14+ paragraphs and intact prose colons", () => {
		const raw = readListeningTranscript(
			"Unknown-S4-talking-about-the-history-of-bikes.json",
		);
		const turns = parseTranscript(raw);
		expect(turns).toHaveLength(1);
		expect(turns[0]?.speaker).toBe("NARRATOR");
		expect(turns[0]?.paragraphs.length).toBeGreaterThanOrEqual(14);

		const joined = allParagraphs(turns).join("\n");
		expect(joined).toContain(
			"Machine Age: people wanted machines to do all the work.",
		);
		expect(joined).toContain('comfortably: "OH NO! HOW DO I STOP?"');
		expect(joined).not.toMatch(/\bNARRATOR\s*:/);
		expect(joined).not.toMatch(/\bSpeaker\s+1\s*:/);
	});

	it("splits zero-newline multi-speaker dialogues including '}' closing markers", () => {
		const arillas = parseTranscript(
			readListeningTranscript("Actual-Test-S1-apartment-in-arillas.json"),
		);
		expect(new Set(arillas.map((t) => t.speaker))).toEqual(
			new Set(["Receptionist", "Tourist"]),
		);
		expect(arillas.length).toBeGreaterThanOrEqual(40);

		const diver = parseTranscript(
			readListeningTranscript(
				"Other-sources-S3-the-cartesian-diver-experiment.json",
			),
		);
		const diverSpeakers = new Set(diver.map((t) => t.speaker));
		expect(diverSpeakers.has("Bob")).toBe(true);
		expect(diverSpeakers.has("Julia")).toBe(true);
		expect(diverSpeakers.has("Tara")).toBe(true);

		const rental = parseTranscript(
			readListeningTranscript(
				"Collection-S1-rental-property-application-form-ac0672f7.json",
			),
		);
		expect(new Set(rental.map((t) => t.speaker))).toEqual(
			new Set(["Peter", "Susan"]),
		);
		expect(allParagraphs(rental).join("\n")).not.toMatch(/\]\}\s*Peter\s*:/);
	});

	it("discovers missing-space inline speakers (.MARY:, ?CUSTOMER:, ?Man:, .HENRY:, ?Dr.Twain:) without false-splitting .Have", () => {
		const med = parseTranscript(
			readListeningTranscript("Forecast-Quy-2-2025-S3-medicine-courses.json"),
		);
		const medSpeakers = new Set(med.map((t) => t.speaker));
		expect(medSpeakers.has("MARY")).toBe(true);
		expect(medSpeakers.has("PROFESSOR")).toBe(true);
		expect(medSpeakers.has("Have")).toBe(false);
		expect(allParagraphs(med).join("\n")).not.toMatch(/[.?!]MARY\s*:/);

		const japan = parseTranscript(
			readListeningTranscript("Collection-S1-tour-to-japan.json"),
		);
		expect(new Set(japan.map((t) => t.speaker)).has("CUSTOMER")).toBe(true);

		const job = parseTranscript(
			readListeningTranscript(
				"Forecast-Quy-2-2025-S1-voluntary-job-hunting.json",
			),
		);
		expect(new Set(job.map((t) => t.speaker)).has("Man")).toBe(true);

		const bsc = parseTranscript(
			readListeningTranscript(
				"Forecast-Quy-2-2025-S3-bachelor-of-science-degree.json",
			),
		);
		expect(new Set(bsc.map((t) => t.speaker)).has("HENRY")).toBe(true);

		const course = parseTranscript(
			readListeningTranscript("Collection-S3-course-research.json"),
		);
		const courseSpeakers = [...new Set(course.map((t) => t.speaker))];
		expect(
			courseSpeakers.some((s) => s !== null && /Dr\.?\s*Twain/i.test(s)),
		).toBe(true);
	});

	it("handles standalone speaker headers (LISA:\\n\\n..., joe:\\n\\n..., Lectuerer:\\nSpeaker 1:...)", () => {
		const b18 = parseTranscript(
			readStudyPackTranscript(
				"first-step-gt2.json",
				"sysex-first-step-gt2-b18",
			),
		);
		const b18Speakers = new Set(b18.map((t) => t.speaker));
		expect(b18Speakers.has("LISA")).toBe(true);
		expect(b18Speakers.has("GREG")).toBe(true);
		expect(allParagraphs(b18).every((p) => p.length > 0)).toBe(true);

		const b38 = parseTranscript(
			readStudyPackTranscript(
				"first-step-gt2.json",
				"sysex-first-step-gt2-b38",
			),
		);
		const b38Speakers = new Set(
			b38.map((t) => t.speaker?.toUpperCase() ?? null),
		);
		expect(b38Speakers.has("KATIE")).toBe(true);
		expect(b38Speakers.has("JOE")).toBe(true);

		const bislama = parseTranscript(
			readListeningTranscript(
				"Actual-Test-S4-bislama-the-pidgin-english-language-of-vanuatu.json",
			),
		);
		expect(bislama[0]?.speaker).toBe("Lectuerer");
		expect(allParagraphs(bislama).length).toBeGreaterThanOrEqual(4);

		const clifton = parseTranscript(
			readListeningTranscript("Collection-S2-clifton-bird-park.json"),
		);
		expect(clifton[0]?.speaker).toBe("Sandra Hayes");
	});

	it("suppresses generic solo SPEAKER/Speaker badges while keeping meaningful solo role names", () => {
		const hotel = parseTranscript(
			readListeningTranscript("C17T4-S2-hotel-staff-turnover.json"),
		);
		expect(hotel).toHaveLength(1);
		expect(hotel[0]?.speaker).toBeNull();
		expect(hotel[0]?.paragraphs.length).toBeGreaterThanOrEqual(12);

		const preschool = parseTranscript(
			readListeningTranscript(
				"Actual-Test-S2-the-pre-school-family-centre.json",
			),
		);
		expect(preschool).toHaveLength(1);
		expect(preschool[0]?.speaker).toBeNull();
		expect(allParagraphs(preschool).length).toBeGreaterThanOrEqual(4);
		expect(allParagraphs(preschool).join("\n")).toContain("09:30");

		const b10 = parseTranscript(
			readStudyPackTranscript(
				"first-step-gt2.json",
				"sysex-first-step-gt2-b10",
			),
		);
		expect(b10).toHaveLength(1);
		expect(b10[0]?.speaker).toBeNull();
		expect(b10[0]?.paragraphs.length).toBeGreaterThanOrEqual(5);

		const museum = parseTranscript(
			readListeningTranscript("Actual-Test-S4-a-museum-in-japan.json"),
		);
		expect(museum[0]?.speaker).toBe("Lecturer");
		expect(allParagraphs(museum).length).toBeGreaterThanOrEqual(5);

		const coconut = parseTranscript(
			readListeningTranscript("Actual-Test-S2-coconut-beach-resort.json"),
		);
		expect(coconut[0]?.speaker).toBe("Radio Presenter (Anna)");
		expect(allParagraphs(coconut).join("\n")).toContain(
			"radio program: Travel with me in Australia.",
		);

		const toy = parseTranscript(
			readListeningTranscript("Actual-Test-S2-an-electronic-toy-company.json"),
		);
		expect(toy[0]?.speaker).toBe("Manager");
	});

	it("preserves raw Speaker N on ASR diarization drift files and keeps unprefixed continuation before mid-line JOHN:", () => {
		const pen = parseTranscript(
			readListeningTranscript(
				"Actual-Test-S3-the-invention-of-the-ballpoint-pen.json",
			),
		);
		// Speaker 3 drifts between Josie & Roger -> bare Speaker 3 must stay Speaker 3
		const penSpeakers = new Set(pen.map((t) => t.speaker));
		expect(penSpeakers.has("Roger")).toBe(true);
		expect(penSpeakers.has("Josie")).toBe(true);
		expect(penSpeakers.has("Speaker 3")).toBe(true);

		const park = parseTranscript(
			readListeningTranscript("C19T1-S1-hinchingbrooke-country-park.json"),
		);
		const parkSpeakers = new Set(park.map((t) => t.speaker));
		expect(parkSpeakers.has("JOHN")).toBe(true);
		expect(parkSpeakers.has("Speaker 1")).toBe(true);
		const rangerTurn = park.find((t) =>
			t.paragraphs.some((p) => p.includes("one of the rangers.")),
		);
		expect(rangerTurn?.speaker).toBe("Speaker 0");

		// Synthetic drift lock: roles.size > 1 must NEVER alias bare Speaker 1
		const syntheticDrift = parseTranscript(
			[
				"Speaker 1: JOHN: Hello everyone.",
				"Speaker 1: SALLY: Welcome back.",
				"Speaker 1: Here is the schedule.",
			].join("\n"),
		);
		expect(syntheticDrift.map((t) => t.speaker)).toEqual([
			"JOHN",
			"SALLY",
			"Speaker 1",
		]);
	});

	it("splits bare Speaker N:, mid-line Speaker N: Role:, mixed-casing inline turns, and Unicode Vietnamese speakers cleanly", () => {
		// Bare Speaker N: without newlines must split into alternating turns, never collapse to null
		const bareInline = parseTranscript(
			"Speaker 1: Good morning. Speaker 2: Hello. Speaker 1: How are you? Speaker 2: Fine.",
		);
		expect(bareInline).toEqual([
			{ speaker: "Speaker 1", paragraphs: ["Good morning."] },
			{ speaker: "Speaker 2", paragraphs: ["Hello."] },
			{ speaker: "Speaker 1", paragraphs: ["How are you?"] },
			{ speaker: "Speaker 2", paragraphs: ["Fine."] },
		]);

		// Mid-line double prefix `Speaker N: Role:` must strip Role: and never duplicate
		const midDouble = parseTranscript(
			"Speaker 1: Agent: Good morning. Speaker 2: Customer: Hello there.\nSpeaker 2: Customer: How much is it?",
		);
		expect(midDouble).toEqual([
			{ speaker: "Agent", paragraphs: ["Good morning."] },
			{
				speaker: "Customer",
				paragraphs: ["Hello there.", "How much is it?"],
			},
		]);

		// Single-line double prefix transcript
		const singleLineDouble = parseTranscript(
			"Speaker 1: Agent: Good morning. Speaker 2: Customer: Hello there. Speaker 1: Agent: Can I help? Speaker 2: Customer: Yes please.",
		);
		expect(singleLineDouble).toEqual([
			{ speaker: "Agent", paragraphs: ["Good morning."] },
			{ speaker: "Customer", paragraphs: ["Hello there."] },
			{ speaker: "Agent", paragraphs: ["Can I help?"] },
			{ speaker: "Customer", paragraphs: ["Yes please."] },
		]);

		// Mixed-casing inline turns (`Agent:` vs `AGENT:`) merge to canonical speaker
		const mixedCasing = parseTranscript(
			"Agent: Good morning. Customer: Hi. AGENT: How can I help? CUSTOMER: I need a room.",
		);
		expect(mixedCasing).toEqual([
			{ speaker: "Agent", paragraphs: ["Good morning."] },
			{ speaker: "Customer", paragraphs: ["Hi."] },
			{ speaker: "Agent", paragraphs: ["How can I help?"] },
			{ speaker: "Customer", paragraphs: ["I need a room."] },
		]);

		// Unicode Vietnamese inline speakers
		const vietnamese = parseTranscript(
			"Cô Mỹ: Chào các em. Học viên: Em chào cô ạ. Cô Mỹ: Hôm nay học nghe. Học viên: Dạ vâng.",
		);
		expect(vietnamese).toEqual([
			{ speaker: "Cô Mỹ", paragraphs: ["Chào các em."] },
			{ speaker: "Học viên", paragraphs: ["Em chào cô ạ."] },
			{ speaker: "Cô Mỹ", paragraphs: ["Hôm nay học nghe."] },
			{ speaker: "Học viên", paragraphs: ["Dạ vâng."] },
		]);
	});

	it("rejects non-speaker metadata (SCRIPT:, (Note:, Useful vocabulary glossary, angle brackets), title-dot splits, and blank-line leakage", () => {
		const bio = parseTranscript(
			readListeningTranscript(
				"Forecast-Quy-2-2025-S3-biology-lecture-ebc23247.json",
			),
		);
		expect(new Set(bio.map((t) => t.speaker)).has("SCRIPT")).toBe(false);

		const research = parseTranscript(
			readListeningTranscript("Collection-S3-research-project.json"),
		);
		expect(
			[...new Set(research.map((t) => t.speaker))].some((s) =>
				s?.startsWith("("),
			),
		).toBe(false);

		const b24 = parseTranscript(
			readStudyPackTranscript(
				"first-step-gt2.json",
				"sysex-first-step-gt2-b24",
			),
		);
		const b24Speakers = [...new Set(b24.map((t) => t.speaker))];
		expect(
			b24Speakers.some(
				(s) => s !== null && /Contagious|Copycat|Crucial/i.test(s),
			),
		).toBe(false);

		const b08 = parseTranscript(
			readStudyPackTranscript(
				"first-step-gt2.json",
				"sysex-first-step-gt2-b08",
			),
		);
		const b08Speakers = [...new Set(b08.map((t) => t.speaker))];
		expect(
			b08Speakers.some(
				(s) => s !== null && /Puke|Summit|Out of the blue/i.test(s),
			),
		).toBe(false);

		const smith = parseTranscript(
			readListeningTranscript(
				"Actual-Test-S3-library-facilities-and-services.json",
			),
		);
		const smithSpeakers = new Set(smith.map((t) => t.speaker));
		expect(smithSpeakers.has("MR. SMITH")).toBe(true);
		expect(smithSpeakers.has("SMITH")).toBe(false);

		const rubin = parseTranscript(
			readListeningTranscript("Actual-Test-S3-the-artist-samuel-prout.json"),
		);
		const rubinSpeakers = new Set(rubin.map((t) => t.speaker));
		expect(rubinSpeakers.has("Dr. Rubin")).toBe(true);
		expect(rubinSpeakers.has("Rubin")).toBe(false);

		// Blank-line separated unprefixed dialogue turns must NOT be absorbed into Simon / D
		const b58 = parseTranscript(
			readStudyPackTranscript(
				"first-step-gt2.json",
				"sysex-first-step-gt2-b58",
			),
		);
		const simonTurns = b58.filter((t) => t.speaker === "Simon");
		const simonParagraphCount = simonTurns.reduce(
			(sum, t) => sum + t.paragraphs.length,
			0,
		);
		expect(simonParagraphCount).toBeLessThan(10);

		const b62 = parseTranscript(
			readStudyPackTranscript(
				"first-step-gt2.json",
				"sysex-first-step-gt2-b62",
			),
		);
		const dTurns = b62.filter((t) => t.speaker === "D");
		const dParagraphCount = dTurns.reduce(
			(sum, t) => sum + t.paragraphs.length,
			0,
		);
		expect(dParagraphCount).toBeLessThan(5);

		// Non-greedy leading label guard
		const nonGreedy = parseTranscript(
			"Speaker 1: No red meat. Officer: I see.\nSpeaker 2: Student: Thanks.",
		);
		expect(nonGreedy.some((t) => t.speaker?.includes("No red meat"))).toBe(
			false,
		);
		expect(allParagraphs(nonGreedy).join(" ")).toContain("No red meat.");

		// Angle-bracket label rejected by character allowlist
		const angle = parseTranscript("<tag>Agent: Hello there.");
		expect(angle[0]?.speaker).toBeNull();
	});

	it("splits long paragraphs across single-line, multi-line, and missing-space monologues while protecting abbreviations & quotes", () => {
		const puffins = parseTranscript(
			readListeningTranscript("Forecast-Quy-2-2025-S4-canadian-puffins.json"),
		);
		const puffinParas = allParagraphs(puffins);
		expect(puffinParas.length).toBeGreaterThanOrEqual(5);
		expect(Math.max(...puffinParas.map((p) => p.length))).toBeLessThan(1200);

		const suburbs = parseTranscript(
			readListeningTranscript("Actual-Test-S4-suburbs.json"),
		);
		const suburbParas = allParagraphs(suburbs);
		expect(suburbParas.length).toBeGreaterThanOrEqual(6);
		expect(Math.max(...suburbParas.map((p) => p.length))).toBeLessThan(1200);

		const b48 = parseTranscript(
			readStudyPackTranscript(
				"first-step-gt2.json",
				"sysex-first-step-gt2-b48",
			),
		);
		expect(allParagraphs(b48).length).toBeGreaterThanOrEqual(6);

		// Protect abbreviations, decimals, domains, and lowercase quote continuations (> 550 chars)
		const tricky =
			'Dr. Smith visited the U.S. at 10 a.m. to test 3.5 liters of freshwater samples from example.com with the field team today. "When will she learn her lesson?" they asked quietly while reviewing the lab records in the hall. Meanwhile Mr. Brown checked e.g. the earlier temperature notes and spoke with Prof. Lee about calibration. Firstly, the project started in 1995 with small volunteer teams working across central London and nearby towns. Secondly, international funding grew rapidly after the initial trial succeeded beyond everyone\'s expectations. Finally, the team published Ph.D. findings that changed how researchers measure water quality across the whole field.';
		expect(tricky.length).toBeGreaterThan(550);
		const split = splitMonologueParagraphs(tricky);
		expect(split.length).toBeGreaterThanOrEqual(2);
		expect(split.join(" ")).toContain("Dr. Smith visited the U.S. at 10 a.m.");
		expect(split.join(" ")).toContain(
			'"When will she learn her lesson?" they asked',
		);
		// Never break right after abbreviations/decimals/domains or before lowercase quote continuations
		for (const p of split) {
			expect(p).not.toMatch(/(?:Dr|Mr|Prof|U\.S|e\.g|Ph\.D|a\.m)\.$/i);
			expect(p).not.toMatch(/^(?:they asked|5\b|com\b)/);
		}

		// Orphan merge must not collapse a 2-paragraph split > 800 chars back to 1 block
		// Sentences 1-3 stay <= 449 chars, sentence 4 brings group 1 to 696 chars (<= 750),
		// leaving sentence 5 as a 1-sentence orphan in group 2 (total 839 chars > 800).
		const twoPart810 = `${"Opening background sentences remain concise so the first three statements stay strictly below the four hundred fifty character break threshold. ".repeat(3)}The fourth sentence then adds substantial explanatory detail about historical trends, survey methodology, regional comparisons, and long term outcomes across urban communities so the four sentence group remains under seven hundred fifty characters in total length. This final fifth sentence stands alone after the break so the orphan guard must preserve a two paragraph split above eight hundred characters.`;
		expect(twoPart810.length).toBeGreaterThan(800);
		expect(splitMonologueParagraphs(twoPart810)).toHaveLength(2);

		// Short texts stay single paragraph
		expect(parseTranscript("Sample transcript")).toEqual([
			{ speaker: null, paragraphs: ["Sample transcript"] },
		]);
		expect(
			parseTranscript("Receptionist: Welcome to Central Library."),
		).toEqual([
			{ speaker: "Receptionist", paragraphs: ["Welcome to Central Library."] },
		]);
	});

	it("handles adversarial 25 KB unclosed-tag and 1,600-line distinct-speaker payloads in linear time (< 500 ms under multi-worker CI)", () => {
		// Steady-state runs ~5–15 ms CPU; a 500 ms wall-clock ceiling tolerates
		// preemption across 28 parallel Vitest workers on 2-vCPU CI while still
		// catching O(N^2) ReDoS regressions (which take seconds).
		const unclosed = `${"<a".repeat(4999)}${" ".repeat(15000)}x`;
		const t0 = performance.now();
		const cls = classifyTranscriptInput(unclosed);
		if (cls.kind === "plain") parseTranscript(cls.text);
		const elapsed1 = performance.now() - t0;
		expect(elapsed1).toBeLessThan(500);

		const lines: string[] = [];
		for (let i = 0; i < 1600; i += 1) {
			const a = String.fromCharCode(65 + Math.floor(i / 676));
			const b = String.fromCharCode(97 + (Math.floor(i / 26) % 26));
			const c = String.fromCharCode(97 + (i % 26));
			lines.push(`${a}${b}${c}: text`);
		}
		const manySpeakers = lines.join("\n");
		// Warm up JIT paths before timing so cold compilation is excluded
		parseTranscript(lines.slice(0, 32).join("\n"));
		const t1 = performance.now();
		const turns = parseTranscript(manySpeakers);
		const elapsed2 = performance.now() - t1;
		expect(turns.length).toBeGreaterThan(0);
		expect(elapsed2).toBeLessThan(500);
	});

	it("handles single-line inline Speaker N: Role: drift/binding, dot-normalized mixed casing, flat-HTML entity boundary, and standalone Speaker N headers", () => {
		// Repro A: single-line ASR drift — Speaker 1 binds to both Agent and Customer, so bare Speaker 1 stays Speaker 1
		const singleLineDrift = parseTranscript(
			"Speaker 1: Agent: Good morning. Speaker 1: Customer: Hello there. Speaker 1: Bye.",
		);
		expect(singleLineDrift).toEqual([
			{ speaker: "Agent", paragraphs: ["Good morning."] },
			{ speaker: "Customer", paragraphs: ["Hello there."] },
			{ speaker: "Speaker 1", paragraphs: ["Bye."] },
		]);

		// Repro B: single-line unambiguous inline Speaker 2 -> Customer maps subsequent bare Speaker 2
		const singleLineBound = parseTranscript(
			"Speaker 1: Agent: Good morning. Speaker 2: Customer: Hello there. Speaker 1: When can we come? Speaker 2: Tomorrow.",
		);
		expect(singleLineBound).toEqual([
			{ speaker: "Agent", paragraphs: ["Good morning."] },
			{ speaker: "Customer", paragraphs: ["Hello there."] },
			{ speaker: "Agent", paragraphs: ["When can we come?"] },
			{ speaker: "Customer", paragraphs: ["Tomorrow."] },
		]);

		// Dot-normalized mixed casing (`Dr. Twain:` at line start matches `DR.TWAIN:` inline spaced & tight)
		const dotMixed = parseTranscript(
			"Dr. Twain: Welcome back. Student: Hello! DR.TWAIN: Let's begin the lecture. Student: Thank you!",
		);
		expect(dotMixed).toEqual([
			{ speaker: "Dr. Twain", paragraphs: ["Welcome back."] },
			{ speaker: "Student", paragraphs: ["Hello!"] },
			{ speaker: "Dr. Twain", paragraphs: ["Let's begin the lecture."] },
			{ speaker: "Student", paragraphs: ["Thank you!"] },
		]);

		const dotMixedTight = parseTranscript(
			"Dr. Twain: Welcome. Student: Hi!DR.TWAIN: Begin. Student: Ok.",
		);
		expect(dotMixedTight).toEqual([
			{ speaker: "Dr. Twain", paragraphs: ["Welcome."] },
			{ speaker: "Student", paragraphs: ["Hi!"] },
			{ speaker: "Dr. Twain", paragraphs: ["Begin."] },
			{ speaker: "Student", paragraphs: ["Ok."] },
		]);

		// Casing variant cap keeps adversarial 25 KB multi-casing payloads bounded and fast
		const variantChunks: string[] = ["Alex: Start."];
		for (let mask = 0; mask < 16; mask += 1) {
			const cased = [..."alex"]
				.map((ch, idx) => ((mask >> idx) & 1 ? ch.toUpperCase() : ch))
				.join("");
			if (/^[A-Z]/.test(cased)) {
				variantChunks.push(`${cased}: Turn ${mask}.`);
			}
		}
		const variantPayload = Array.from({ length: 40 }, () =>
			variantChunks.join(" "),
		).join(" ");
		const tVar = performance.now();
		const variantTurns = parseTranscript(variantPayload);
		expect(performance.now() - tVar).toBeLessThan(500);
		expect(variantTurns.length).toBeGreaterThan(0);

		// Flat HTML entity stripping uses space so `AT&T&nbsp;corp;` does not glue into fake entity `&Tcorp;`
		const flatEntity = classifyTranscriptInput("<p>AT&T&nbsp;corp;</p>");
		expect(flatEntity).toEqual({ kind: "plain", text: "AT&T corp;" });

		// Standalone `Speaker N:` headers preserve Speaker 1 / Speaker 2 labels
		expect(
			parseTranscript("Speaker 1:\nGood morning.\nSpeaker 2:\nHello."),
		).toEqual([
			{ speaker: "Speaker 1", paragraphs: ["Good morning."] },
			{ speaker: "Speaker 2", paragraphs: ["Hello."] },
		]);

		// Standalone role header above standalone `Speaker N:` preserves role without clobbering
		expect(
			parseTranscript(
				"Lectuerer:\nSpeaker 1:\nGood morning.\nSpeaker 1: Let's review chapter two.",
			),
		).toEqual([
			{
				speaker: "Lectuerer",
				paragraphs: ["Good morning.", "Let's review chapter two."],
			},
		]);

		// Standalone `Speaker 1:` above `Agent: ...` binds `Speaker 1 -> Agent`
		expect(
			parseTranscript(
				"Speaker 1:\nAgent: Good morning.\nSpeaker 2:\nCustomer: Hi.\nSpeaker 1: How can I help?",
			),
		).toEqual([
			{ speaker: "Agent", paragraphs: ["Good morning."] },
			{ speaker: "Customer", paragraphs: ["Hi."] },
			{ speaker: "Agent", paragraphs: ["How can I help?"] },
		]);
	});
});

describe("parseTranscript — full 498 + 53 corpus invariants", () => {
	it("parses all listening library files (>=498) and study-pack transcripts (>=53) losslessly without crashes or single-block >800 char walls", () => {
		const entries: Array<{ label: string; transcript: string }> = [];
		let listeningCount = 0;
		let studyPackCount = 0;

		for (const fileName of readdirSync(LISTENING_DIR)
			.filter((f) => f.endsWith(".json") && f !== "_index.json")
			.sort()) {
			listeningCount += 1;
			entries.push({
				label: `listening/${fileName}`,
				transcript: readListeningTranscript(fileName),
			});
		}

		for (const packFile of [
			"foun-gt1-discipline.json",
			"first-step-gt2.json",
		]) {
			const pack = JSON.parse(
				readFileSync(join(STUDY_PACK_DIR, packFile), "utf8"),
			) as { exercises: Array<{ id: string; transcript?: string }> };
			for (const ex of pack.exercises) {
				if (ex.transcript && ex.transcript.trim().length > 0) {
					studyPackCount += 1;
					entries.push({
						label: `${packFile}#${ex.id}`,
						transcript: ex.transcript,
					});
				}
			}
		}

		expect(listeningCount).toBeGreaterThanOrEqual(498);
		expect(studyPackCount).toBeGreaterThanOrEqual(53);
		expect(entries.length).toBeGreaterThanOrEqual(551);

		const failures: string[] = [];
		for (const { label, transcript } of entries) {
			const classified = classifyTranscriptInput(transcript);
			if (classified.kind !== "plain") {
				failures.push(`${label}: classified as ${classified.kind}`);
				continue;
			}

			const turns = parseTranscript(classified.text);
			if (turns.length < 1) {
				failures.push(`${label}: produced 0 turns`);
				continue;
			}

			const paras = allParagraphs(turns);
			if (paras.length < 1) {
				failures.push(`${label}: produced 0 paragraphs`);
				continue;
			}
			for (const p of paras) {
				if (p.trim().length === 0) {
					failures.push(`${label}: empty paragraph`);
					break;
				}
			}

			for (const t of turns) {
				if (t.speaker !== null) {
					if (t.speaker.length > 40) {
						failures.push(`${label}: speaker too long (${t.speaker})`);
					}
					if (/[<>={};]/.test(t.speaker)) {
						failures.push(`${label}: unsafe speaker chars (${t.speaker})`);
					}
				}
			}

			if (transcript.trim().length > 800 && paras.length < 2) {
				failures.push(`${label}: >800 chars collapsed into 1 paragraph`);
			}

			const extractedSpeakers = turns
				.map((t) => t.speaker)
				.filter((s): s is string => s !== null);
			const expected = contentWords(transcript, extractedSpeakers);
			const actual = contentWords(paras.join(" "), extractedSpeakers);
			if (actual.length !== expected.length) {
				failures.push(
					`${label}: word count mismatch (actual=${actual.length}, expected=${expected.length})`,
				);
			} else {
				for (let i = 0; i < expected.length; i += 1) {
					if (actual[i] !== expected[i]) {
						failures.push(
							`${label}: word mismatch at index ${i} (actual="${actual[i]}", expected="${expected[i]}")`,
						);
						break;
					}
				}
			}
		}

		expect(failures).toEqual([]);
	}, 30_000);
});
