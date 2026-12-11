import { rng } from '../map/geom';

/**
 * Who a person is: name, age, job, where they come from, a pastime, a quirk and today's mood,
 * all drawn from their seed (so the same person stays the same while they are around), and
 * the lines they say when the player focuses on them and talks or taunts. The pieces combine
 * into tens of thousands of different people.
 */

export type Mood = 'cheerful' | 'chatty' | 'tired' | 'grumpy' | 'hurried' | 'bored' | 'nervous' | 'dreamy';

export interface Persona {
  first: string;
  last: string;
  age: number;
  job: string;
  /** First-person line about the job. */
  jobLine: string;
  from: string;
  years: number;
  fromLine: string;
  hobby: string;
  hobbyLine: string;
  quirk: string;
  dream: string;
  mood: Mood;
  /** One line for the focus card. */
  bio: string;
}

const FIRST = [
  'Maya', 'Luis', 'Tanya', 'Marcus', 'Elena', 'Dwayne', 'Priya', 'Carlos', 'Grace', 'Omar', 'Bianca', 'Theo', 'Rosa', 'Andre',
  'Keisha', 'Victor', 'Nadia', 'Hector', 'Lena', 'Jamal', 'Camila', 'Ray', 'Ingrid', 'Felix', 'Monique', 'Sam', 'Yolanda', 'Iván',
  'Chloe', 'Darnell', 'Lucía', 'Pete', 'Aisha', 'Gustavo', 'Hannah', 'Malik', 'Sofia', 'Earl', 'Valentina', 'Kenji', 'Dolores',
  'Trevor', 'Nina', 'Ramón', 'Brooke', 'Tyrell', 'Marisol', 'Glen', 'Ana', 'Desmond', 'Rita', 'Jorge', 'Tessa', 'Wendell', 'Paula',
  'Andrés', 'Kira', 'Lonnie', 'Esperanza', 'Cole', 'Yara', 'Bernard', 'Lupe', 'Duke', 'Imani', 'Rafael', 'Shelby', 'Mateo', 'June',
];
const LAST = [
  'Alvarez', 'Brooks', 'Castillo', 'Dawson', 'Espinoza', 'Fletcher', 'Gomez', 'Hayes', 'Ibarra', 'Jenkins', 'Kowalski', 'Lopez',
  'Moreau', 'Nguyen', 'Okafor', 'Pruitt', 'Quintero', 'Reyes', 'Salazar', 'Tran', 'Underwood', 'Vargas', 'Whitaker', 'Ximenes',
  'Young', 'Zamora', 'Baptiste', 'Carver', 'Delgado', 'Ellison', 'Fuentes', 'Garrison', 'Herrera', 'Ishikawa', 'Jacobs', 'Kline',
  'Lindqvist', 'Mendez', 'Navarro', 'Ortega', 'Pierce', 'Rios', 'Santos', 'Toussaint', 'Valdez', 'Wallace', 'Abernathy', 'Benitez',
  'Coleman', 'Duarte', 'Escobedo', 'Ferreira', 'Grant', 'Holloway', 'Iglesias', 'Juarez', 'Kemp', 'Lambert', 'Marsh', 'Novak',
];

/** Jobs by look: [job, what they say about it]. */
const JOBS: Record<string, [string, string][]> = {
  suit: [
    ['real estate agent', 'I sell condos with "ocean glimpses". That means you can see water if you lean off the balcony.'],
    ['insurance adjuster', "I tell people why the flood wasn't technically a flood. Nobody likes me at parties."],
    ['junior lawyer', 'Eighty-hour weeks so a partner can take credit. Living the dream.'],
    ['bank teller', "I count other people's money all day. Mine I can count on one hand."],
    ['hotel manager', "I run a hotel by the beach. Last week a guest asked me to make it stop raining. I'm still working on it."],
    ['accountant', 'Accounting. It sounds boring because it is. But tax season, oh, tax season is my Super Bowl.'],
    ['car salesman', "I sell cars on the strip. Every one of them is 'barely driven', I promise you."],
    ['city planner', "I plan roads for the city. Yes, that intersection. No, it wasn't my idea."],
  ],
  hoodie: [
    ['barista', 'I make coffee on the boulevard. I can tell your whole personality from your order.'],
    ['art student', 'I study painting. My parents call it "the expensive phase".'],
    ['line cook', "I work the grill at a diner. Don't order the special. Trust me."],
    ['skate shop clerk', "I work at a skate shop. Mostly I fix other people's boards and break my own."],
    ['DJ', "I DJ on weekends. Weekdays I stack boxes, but don't put that in my bio."],
    ['delivery rider', "I ride food deliveries. I know every shortcut in this city and every dog that hates me."],
    ['phone repair tech', "I fix cracked screens in the mall. Everyone says they dropped it. Nobody admits they threw it."],
    ['tattoo apprentice', "I'm apprenticing at a tattoo shop. So far I've only tattooed oranges. They don't complain."],
  ],
  tourist: [
    ['dentist on holiday', "I'm a dentist back home. On holiday. Please don't show me your teeth."],
    ['retired teacher', 'Taught fifth grade for thirty years. Now I just want sun and nobody asking me for a pencil.'],
    ['software tester', "I find bugs in apps for a living. This city? Full of bugs. The actual kind, mostly."],
    ['wedding guest', "My cousin's getting married on the beach tomorrow. Third wedding. I've brought the same gift each time."],
    ['travel blogger', "I write a travel blog. Twelve readers. Eleven are my aunt."],
    ['firefighter on leave', "I'm a firefighter up north. First vacation in four years and I keep checking the smoke detectors."],
  ],
  elder: [
    ['retired mechanic', 'Fixed engines for forty years. These new cars are computers with wheels. Bah.'],
    ['retired nurse', "Thirty-two years of night shifts. Now I sleep whenever I like, which is all the time."],
    ['retired postman', "Delivered mail on these streets since before you were born. I know every house by its dog."],
    ['retired dancer', "I danced at the big hotels in the old days. The knees remember everything."],
    ['retired fisherman', "Had my own boat. Sold it. Biggest mistake of my life, after my second marriage."],
    ['retired bus driver', "Drove the number 9 for twenty-six years. I still dream about that left turn on Bay Street."],
  ],
  jogger: [
    ['personal trainer', "I'm a personal trainer. I can't stop looking at your posture, sorry."],
    ['ER nurse', "I'm a nurse in the ER. Running is the only time nobody is bleeding near me."],
    ['physiotherapist', "Physio. I fix the knees of people who run like you. No offence."],
    ['marathon hopeful', "I'm training for my first marathon. Four months to go and my left foot already hates me."],
    ['swim coach', "I coach kids' swimming. They're faster than me now. It's humbling."],
  ],
  clerk: [
    ['shop assistant', "I work a till on the high street. 'Have a nice day' — I say it four hundred times a shift."],
    ['pharmacist', "Pharmacist. You'd be amazed what people ask me about. Actually, you wouldn't. Gross."],
    ['receptionist', "I answer phones at a clinic. I've perfected the 'please hold' voice."],
    ['librarian', "I'm a librarian. Yes, we still exist. No, it's not quiet anymore."],
    ['cashier', "Cashier at a supermarket. I know the price of every vegetable in this city by heart."],
  ],
  delivery: [
    ['courier', "I drive parcels all over the city. My van has seen things. My van needs therapy."],
    ['mover', "I move furniture. Everyone owns a piano they never play, I swear."],
    ['florist driver', "I deliver flowers. Half are apologies. You can tell from the card."],
  ],
  worker: [
    ['electrician', "Electrician. Half the wiring in this city is held up by hope and tape."],
    ['road crew', "I dig up roads. And then, a month later, the same road again. Don't ask."],
    ['welder', "Welder down at the docks. Sparks all day; I've got no eyebrows left to lose."],
    ['carpenter', "Carpenter. I build decks for rich people who never sit on them."],
  ],
  gardener: [
    ['landscaper', "I keep the hedges straight in the nice neighbourhoods. The owners talk to me like I'm the hedge."],
    ['groundskeeper', "I look after a golf course. The ducks and I have an understanding."],
  ],
  chef: [
    ['sous chef', "Sous chef. I do the work, the head chef does the interviews."],
    ['baker', "I'm a baker. Up at three every morning. I haven't seen a sunset in years."],
  ],
};

const FROM = [
  'Havana', 'Bogotá', 'San Juan', 'Chicago', 'a small town in Ohio', 'Toronto', 'Port-au-Prince', 'Caracas', 'Atlanta', 'Lagos',
  'Manila', 'Lisbon', 'New Jersey', 'Santo Domingo', 'Kingston', 'Detroit', 'Buenos Aires', 'Seoul', 'Mexico City', 'Montréal',
  'a farm in Iowa', 'Marseille', 'Lima', 'Boston', 'right here — born two streets away', 'Tegucigalpa', 'Kraków', 'Nassau',
];
const FROM_COMMENT = [
  'Still not used to the humidity.', 'Miss the food, not the winters.', "My mother still asks when I'm coming home.",
  'Came for a week, stayed for good.', 'Best decision I ever made. Most days.', 'Everyone here is from somewhere else, right?',
  'Followed a girlfriend down here. She left. I stayed.', 'Came with two bags and a cousin’s couch to sleep on.',
];

const HOBBIES: [string, string][] = [
  ['fishing off the pier', 'Weekends I fish off the pier. I catch nothing. It\'s the most relaxing thing in the world.'],
  ['salsa dancing', 'Thursday nights I go salsa dancing. I\'m terrible, but nobody cares after ten.'],
  ['restoring an old car', "I'm restoring a '78 coupe in my garage. It's been 'almost done' for six years."],
  ['bird watching', "I watch birds. There's a heron by the canal I've named Gerald."],
  ['playing dominoes', 'I play dominoes at the park with the old guys. They take my money every Sunday.'],
  ['surfing', "I surf when there are waves, which here is basically never. So mostly I wait."],
  ['karaoke', "Karaoke. I have a signature song and I will not tell you what it is."],
  ['collecting vinyl', "I collect old records. My apartment is fifty percent vinyl, fifty percent regret."],
  ['boxing at the gym', 'I box at a gym off Harbor Avenue. Got my nose broken once. Improved it, honestly.'],
  ['painting murals', "I paint murals when someone lets me. Sometimes when nobody lets me."],
  ['chess', 'I play chess online at night. Rated twelve hundred, which means I lose to children.'],
  ['gardening', 'I grow tomatoes on my balcony. Twelve tomatoes this year. A personal best.'],
  ['baseball', "I coach a little league team. We have not won a game. The snacks are great though."],
  ['true crime podcasts', 'I listen to true crime podcasts. So I notice people. Like you, for instance.'],
  ['cooking', "I cook. My abuela's recipes, my own mistakes."],
  ['video games', 'I play video games. Car games, mostly. I drive better there than here.'],
];

const QUIRKS = [
  "I've never once been to the beach, and I live ten minutes from it.",
  'I can name every bus route in the city. It has never impressed anyone.',
  "I'm convinced the pelicans by the marina are planning something.",
  'I talk to my plants. One of them answers. I think.',
  "I once found a wallet with three thousand dollars in it and handed it in. Still think about that.",
  "I'm saving up to open a food truck. Empanadas. Big ones.",
  "I've been on TV once. Background of a car commercial. Blink and you miss me.",
  'My landlord raised the rent again. Third time this year.',
  "Somebody keeps stealing my newspaper. I'm going to catch them.",
  "I've had the same phone number for twenty years. People still call asking for Diego.",
  "My neighbour's rooster wakes me up at four. In the city. A rooster.",
  "I don't trust anyone who doesn't like dogs.",
  'I won a hot-dog eating contest once. Nineteen. I do not recommend it.',
  "I'm afraid of escalators. Elevators, fine. Escalators — no.",
  'I write songs nobody has heard. One day.',
  "My brother owes me four hundred dollars. It's been nine years.",
];

const DREAMS = [
  'own a little place by the water', 'see snow, just once', 'quit my job and open a bar', 'pay off my student loans',
  'learn to sail', 'visit my grandmother in the old country', 'get my band on the radio', 'buy my mother a house',
];

const MOODS: Mood[] = ['cheerful', 'chatty', 'tired', 'grumpy', 'hurried', 'bored', 'nervous', 'dreamy'];

const pick = <T>(R: () => number, a: T[]): T => a[Math.floor(R() * a.length)];

export function makePersona(seed: number, look: string): Persona {
  const R = rng(Math.floor(seed * 2 ** 31) ^ 0x5bd1e995);
  const first = pick(R, FIRST), last = pick(R, LAST);
  const [lo, hi] = look === 'elder' ? [63, 86] : look === 'jogger' ? [19, 46] : look === 'hoodie' ? [18, 31] : look === 'suit' ? [25, 61] : [19, 68];
  const age = Math.floor(lo + R() * (hi - lo));
  const [job, jobLine] = pick(R, JOBS[look] ?? JOBS.clerk);
  const from = pick(R, FROM);
  const years = from.startsWith('right here') ? age : 1 + Math.floor(R() * Math.min(30, age - 16));
  const days = 2 + Math.floor(R() * 12);
  const fromLine = look === 'tourist'
    ? `Just visiting, from ${from.startsWith('right here') ? 'up north' : from}. ${days} days in and I already have a sunburn.`
    : from.startsWith('right here')
    ? `Me? From ${from}. Never left. Never will.`
    : `${from[0].toUpperCase()}${from.slice(1)}. Been here ${years} year${years === 1 ? '' : 's'}. ${pick(R, FROM_COMMENT)}`;
  const [hobby, hobbyLine] = pick(R, HOBBIES);
  const quirk = pick(R, QUIRKS);
  const dream = pick(R, DREAMS);
  const mood = pick(R, MOODS);
  const bio = `${age} · ${job} · ${look === 'tourist' ? 'visiting ' : ''}from ${from.startsWith('right here') ? 'the city' : from} · into ${hobby}`;
  return { first, last, age, job, jobLine, from, years, fromLine, hobby, hobbyLine, quirk, dream, mood, bio };
}

/** What the player says at each step of a conversation. */
export const PLAYER_TALK = ['Hey, how’s it going?', 'What’s your name?', 'Where are you from?', 'What do you do for fun?', 'Tell me something about yourself.', 'Anything worth knowing around here?', 'Take care.'];

const GREET: Record<Mood, string[]> = {
  cheerful: ['Hey! Gorgeous day, right?', 'Oh, hi there! Need something?', "Hello hello! Isn't it a great day?"],
  chatty: ["Hey! Oh, you've got that look, you want to talk. I love talking.", 'Hi! You know, I was just thinking nobody talks anymore.'],
  tired: ['Mm. Hi.', "Hey. Sorry, I've been up since five.", "Hi. If I yawn, it's not you."],
  grumpy: ['What do you want?', 'Do I know you?', 'Yeah? What.'],
  hurried: ["Hi — make it quick, I'm late.", "Hey, I've got like a minute.", "Sorry, I'm in a rush, what is it?"],
  bored: ["Finally, something happening. Hi.", "Hey. You're the most interesting thing today, congrats."],
  nervous: ['Oh! Uh, hi. Sorry, you startled me.', 'H-hi. Can I help you?'],
  dreamy: ['Hm? Oh, hello. I was miles away.', 'Hi… sorry, I was watching the clouds.'],
};

/** How many lines a mood is good for before they move on. */
const PATIENCE: Record<Mood, number> = { cheerful: 7, chatty: 7, tired: 5, grumpy: 3, hurried: 3, bored: 7, nervous: 4, dreamy: 6 };

const BYE: Record<Mood, string[]> = {
  cheerful: ['Anyway, I should go. Nice talking to you!', 'Take care of yourself, okay?'],
  chatty: ["Oh, look at the time — I've talked your ear off. See you around!", 'This was fun. We should do it again!'],
  tired: ["Okay, I'm going to go find coffee. Bye.", 'Right. Bed is calling. Night.'],
  grumpy: ["We done? Good.", "That's enough chit-chat."],
  hurried: ["I really have to run. Bye!", "Gotta go, sorry!"],
  bored: ['Well, that killed five minutes. Thanks.', 'Back to doing nothing. Later.'],
  nervous: ['I, uh, should go. Bye!', 'Okay. Bye. Sorry. Bye.'],
  dreamy: ['I want to go and think about all that. Bye.', 'See you, stranger.'],
};

/** Someone's reply at a step of the conversation; `tip` fills step 5. Returns null once they are done. */
export function talkLine(p: Persona, step: number, tip: string, seed: number): { text: string; done: boolean } {
  const R = rng(Math.floor(seed * 1e6) + step * 7919);
  const limit = PATIENCE[p.mood];
  if (step >= limit - 1 || step >= PLAYER_TALK.length - 1) return { text: pick(R, BYE[p.mood]), done: true };
  switch (step) {
    case 0:
      return { text: pick(R, GREET[p.mood]), done: false };
    case 1:
      return { text: `${p.first}. ${p.first} ${p.last}. ${p.jobLine}`, done: false };
    case 2:
      return { text: p.fromLine, done: false };
    case 3:
      return { text: p.hobbyLine, done: false };
    case 4:
      return { text: `${p.quirk} One day I want to ${p.dream}.`, done: false };
    default:
      return { text: tip, done: false };
  }
}

export type Temper = 'hot' | 'cool' | 'timid';

export function temperOf(brave: number): Temper {
  return brave > 0.7 ? 'hot' : brave > 0.35 ? 'cool' : 'timid';
}

export const PLAYER_TAUNT = [
  'Nice shirt. Did it come free with a tank of gas?',
  'You walk like you’re looking for a lost contact lens.',
  'Is that your real face, or are you breaking it in?',
  'I’ve seen more charm in a parking ticket.',
  'Somebody dressed you in the dark, huh?',
  'You look like the "before" picture.',
  'Bet your mirror files complaints.',
  'Move it, slowpoke, some of us have places to be.',
];

const TAUNT_REPLY: Record<Temper, string[][]> = {
  hot: [
    ['Excuse me? Say that again.', 'You talking to me? Think real hard.', "Funny. Let's see if you're funny with a fat lip."],
    ["That's it. You and me, right now.", "Okay. You asked for it.", "You just made a big mistake."],
  ],
  cool: [
    ['Wow. Did that sound better in your head?', 'Okay, buddy. Have a nice day.', 'Original. Really.'],
    ["I'm not doing this with you.", 'Sure. Whatever helps you sleep.', "Get some new material."],
    ['Unbelievable. I’m out.', "Bye. Don't follow me.", 'Some people…'],
  ],
  timid: [
    ['Please, just… leave me alone.', "I don't want any trouble.", 'W-why would you say that?'],
    ["I'm calling someone if you don't stop!", 'Help! Somebody, this creep is harassing me!', "Stay away from me!"],
  ],
};

/** Their answer to the n-th taunt (0-based), and what they do next. */
export function tauntReply(p: Temper, n: number, seed: number): { text: string; then: 'stay' | 'fight' | 'leave' | 'flee' } {
  const R = rng(Math.floor(seed * 1e6) + n * 104729);
  const lines = TAUNT_REPLY[p];
  const text = pick(R, lines[Math.min(n, lines.length - 1)]);
  if (p === 'hot') return { text, then: n >= 1 ? 'fight' : 'stay' };
  if (p === 'cool') return { text, then: n >= 2 ? 'leave' : 'stay' };
  return { text, then: n >= 1 ? 'flee' : 'stay' };
}

/** Staff at work answer taunts differently. */
export function staffTaunt(n: number, seed: number): { text: string; then: 'stay' | 'call' } {
  const R = rng(Math.floor(seed * 1e6) + n * 31337);
  const L = [
    ['Sir, this is a place of business.', "I'm working. Can I help you with something or not?", 'Very funny.'],
    ['Last warning. Behave or leave.', "Don't make me call someone.", 'I mean it. Cut it out.'],
    ["Right, I'm calling the police.", "That's it, I'm calling the cops.", "Security! Actually — police. I'm calling the police."],
  ];
  return { text: pick(R, L[Math.min(n, 2)]), then: n >= 2 ? 'call' : 'stay' };
}

/** When the player is a wanted criminal. */
export const SCARED_OF_WANTED = ["You're the one the cops are after! Stay away from me!", "I saw you on the news — please, I didn't see anything!", 'Oh no. No no no. Get away from me.'];
