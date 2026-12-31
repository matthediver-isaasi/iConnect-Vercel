/**
 * Who the sample people in a library look like. Descriptions are assigned here,
 * never left to a model, so that one library is a balanced mix and each
 * description fits the person's first name and pronouns. Pure.
 */
import { contentType, isPersonType } from '../../shared/industryContent.js';

const KEYS = ['appearanceGender', 'appearanceEthnicity', 'appearanceAge', 'appearanceDetails'];
const optionsOf = (key) => contentType('member').fields.find((f) => f.key === key).options.map(([value]) => value);
const GENDERS = optionsOf('appearanceGender');
const ETHNICITIES = optionsOf('appearanceEthnicity');
const AGES = optionsOf('appearanceAge');

const words = (text) => text.split(' ');
/** First names by the backgrounds they are plausible for: [backgrounds, women's, men's, either]. */
const NAMES = [
  [['white', 'black', 'mixed', 'east_asian'],
    words('abigail alice alison amanda amelia amy andrea angela anna beatrice bethan bethany bridget bronwen carla carol caroline catherine cerys charlotte chloe claire clare deborah eleanor elena elizabeth ellen ellie emily emma erin esme eva evelyn fiona florence francesca freya gemma georgia grace hannah harriet hazel heather helen holly imogen isabel isabella isla jade jane jennifer jessica joanna julia karen kate katherine katie kerry laura lauren leah leonie lily louise lucy lydia maisie margaret maria martha mary matilda megan melissa mia molly naomi natalie nia nicola olivia orla paula phoebe poppy rachel rebecca rhian rosa rose rosie ruby ruth sally sara sarah scarlett sian sinead siobhan sophie stella susan tessa victoria violet wendy willow zoe'),
    words('adam aidan alan alasdair alexander alistair andrew angus anthony arthur barry ben benjamin bradley brandon brian callum cameron charles charlie christopher colin connor craig dafydd daniel darren david declan dominic dylan edward elliot emrys ethan euan ewan felix finlay fraser gareth gavin geoffrey george graham gregor gruffydd hamish harry harvey henry hugh iain ian isaac jack jacob james jamie jason jeremy joe john jonathan joseph joshua julian keith kevin kieran kyle lee leo lewis liam louis luke malcolm marcus mark martin matthew max michael miles nathan neil niall nicholas nigel oliver oscar owen patrick paul peter philip rhodri rhys richard robert rory ross ryan samuel scott sean sebastian simon stephen steven stuart theo thomas timothy toby tom tomos tristan victor william'),
    words('alex ash bailey casey charlie drew eden ellis finley frankie harper hayden jamie jess jo jordan jules kai kit lee lou morgan nat pat quinn reese remy riley robin rowan sam sasha shay skye taylor toni')],
  [['south_asian', 'mixed'],
    words('aisha ananya anika anjali anusha asha deepa devika divya farah harpreet isha kavita kiran lakshmi meena meera mina naila neha nisha pooja priya priyanka radhika rani reshma rina ritu sana shreya simran sneha sunita tanvi usha'),
    words('aarav aditya ajay amit amir anand anil arjun ashok dev deepak faisal gaurav harjit imran karan kartik kunal manish mohan nikhil pranav rahul raj rajesh ravi rohan sachin sanjay suresh tariq varun vijay vikram vivek'),
    words('kiran jaspreet manpreet')],
  [['east_asian', 'mixed'],
    words('ai anh chiyo eun hana haruka hui jia jin jiwoo lan lian lin linh mai mei mina ming ngoc nhung sakura seo suki thanh thi trang wei xia xin yan yi ying yuki yuna'),
    words('bao chen daichi duc feng hao haruto hiro hoang hyun jian jun kazuo kenji kenta liang long minh quang ren ryo shinji tao tuan wei yang yong zhen'),
    words('jun wei')],
  [['middle_eastern', 'south_asian', 'black', 'mixed'],
    words('aaliyah aisha amal amina amira farah fatima hana iman khadija layla leila mariam maryam nadia naila nour rania safiya salma samira yasmin zahra zainab'),
    words('abdul adil ahmed ali amir bilal faisal hamza hasan hassan ibrahim idris imran ismail jamal kareem karim khalid mahmoud mohamed mohammed muhammad mustafa omar rashid samir tariq yusuf zain'),
    words('noor')],
  [['middle_eastern', 'mixed'],
    words('dalia dina mina noa rana reem shirin tala yael'),
    words('arash darius elias emre farid kian mehmet nabil rami reza yosef ziad'),
    words('')],
  [['black', 'mixed'],
    words('abena adaeze adanna akua amara ayana chiamaka chinwe ebony efua folake imani nkechi nneka shanice temitope thandiwe wanjiru yewande zola zuri'),
    words('abiodun ade adebayo chidi chike chinedu emeka femi jelani kofi kwabena kwame malik nnamdi obinna olumide oluwaseun sekou tendai tunde uche'),
    words('ayo ola sade')],
  [['white', 'black', 'mixed', 'middle_eastern'],
    words('maya sofia leila'),
    words('idris adam elias'),
    words('')],
];

const byName = new Map();
for (const [ethnicities, women, men, either] of NAMES) {
  for (const [list, genders] of [[women, ['woman']], [men, ['man']], [either, GENDERS]]) {
    for (const name of list.filter(Boolean)) {
      const known = byName.get(name) || { genders: new Set(), ethnicities: new Set() };
      genders.forEach((g) => known.genders.add(g));
      ethnicities.forEach((e) => known.ethnicities.add(e));
      byName.set(name, known);
    }
  }
}

const HONORIFIC = /^(dr|prof|professor|mr|mrs|ms|miss|mx|sir|dame|rev)\.?$/i;

/** A member's first name, or the first word of a speaker's name after any title. */
export function firstName(item) {
  const full = String(item.content?.firstName || item.title || '').trim().split(/\s+/);
  return full.find((part) => !HONORIFIC.test(part)) || '';
}
/** A member's surname, or the last word of a speaker's name. */
export const surname = (item) => String(item.content?.lastName || String(item.title || '').trim().split(/\s+/).at(-1) || '').trim();

export const nameKey = (name) => String(name).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const knownName = (item) => {
  const name = nameKey(firstName(item));
  return byName.get(name) || byName.get(name.split('-')[0]) || null;
};

/** 'woman' or 'man' when the biography's pronouns say so, otherwise null. */
export function pronounGender(item) {
  const text = String(item.content?.biography || '');
  const she = text.match(/\b(she|her|hers|herself)\b/gi)?.length || 0;
  const he = text.match(/\b(he|him|his|himself)\b/gi)?.length || 0;
  if (she === he) return null;
  return she > he ? 'woman' : 'man';
}

/** Why a written person does not fit the gender they were given, or null. */
export function genderClash(item, gender) {
  const pronouns = pronounGender(item);
  if (pronouns && pronouns !== gender) return 'has pronouns that do not match the description';
  const name = knownName(item);
  if (name && !name.genders.has(gender)) return 'has a first name that does not match the description';
  return null;
}

const EARLY_CAREER = /\b(junior|trainee|apprentice|graduate|assistant|early in (her|his|their) career)\b/i;

/** What this person may be, given their name, pronouns and career stage. */
function allowed(item) {
  if (!item) return { genders: GENDERS, ethnicities: ETHNICITIES, ages: AGES };
  const name = knownName(item);
  const pronouns = pronounGender(item);
  return {
    genders: pronouns ? [pronouns] : name ? GENDERS.filter((g) => name.genders.has(g)) : GENDERS,
    ethnicities: name ? ETHNICITIES.filter((e) => name.ethnicities.has(e)) : ETHNICITIES,
    ages: EARLY_CAREER.test(`${item.content?.jobTitle || ''} ${item.content?.biography || ''}`) ? ['20s', '30s'] : AGES,
  };
}

/**
 * Fill one attribute for everyone without it. Those with the fewest possibilities
 * go first. A value is preferred while it is not crowding this batch, then when
 * it is rarest in the library, then rarest among similar people.
 */
function spread(people, key, values, choices, share, similar) {
  const open = people.filter((p) => !p.described[key]);
  const cap = Math.ceil(open.length * share);
  const batch = new Map();
  for (const person of [...open].sort((a, b) => a.may[choices].length - b.may[choices].length)) {
    const total = (value, peers = []) => people
      .filter((p) => p.described[key] === value && peers.every((k) => p.described[k] === person.described[k])).length;
    const rank = (value) => [(batch.get(value) || 0) >= cap ? 1 : 0, total(value), total(value, similar), values.indexOf(value)];
    const [best] = [...person.may[choices]].sort((a, b) => {
      const [x, y] = [rank(a), rank(b)];
      const at = x.findIndex((n, i) => n !== y[i]);
      return at < 0 ? 0 : x[at] - y[at];
    });
    person.described[key] = best;
    batch.set(best, (batch.get(best) || 0) + 1);
  }
}

// Lengths that share no factor, so combinations take a long time to repeat.
const HAIR = {
  woman: ['a chin-length bob', 'long straight hair worn loose', 'hair in a low bun', 'a short pixie cut', 'shoulder-length layered hair', 'a high ponytail', 'long hair in a loose plait'],
  man: ['short hair with a side parting', 'close-cropped hair', 'a shaved head', 'medium-length swept-back hair', 'short textured hair and a neat beard', 'short hair and light stubble', 'tidy hair and a full beard'],
};
const CLOTHING = ['a navy blazer over a white top', 'a mustard knitted jumper', 'an open-collared pale blue shirt', 'a dark green cardigan', 'a charcoal crew-neck top', 'a light grey jacket', 'a burgundy roll-neck', 'a denim shirt'];
const FEATURES = ['rectangular glasses', 'no glasses, strong eyebrows', 'round glasses', 'no glasses, natural skin texture', 'no glasses, laughter lines'];
const EXPRESSIONS = ['a warm, open smile', 'a relaxed slight smile', 'a calm, attentive expression'];
const GREY = { '50s': ', some grey', '60s': ', mostly grey or white' };

const pick = (list, n) => list[n % list.length];
function details({ appearanceGender: gender, appearanceAge: age }, n) {
  const from = gender === 'man' ? n + 3 : n;
  return `${pick(HAIR[gender], n)}${GREY[age] || ''}; ${pick(CLOTHING, from)}; ${pick(FEATURES, from)}; ${pick(EXPRESSIONS, from)}`;
}

const only = (content) => Object.fromEntries(KEYS.filter((k) => content?.[k]).map((k) => [k, content[k]]));

function complete(subjects) {
  const people = subjects.map(({ item, may }) => ({ item, may, described: only(item?.content) }));
  spread(people, 'appearanceGender', GENDERS, 'genders', 0.75, []);
  spread(people, 'appearanceEthnicity', ETHNICITIES, 'ethnicities', 1 / 3, ['appearanceGender']);
  spread(people, 'appearanceAge', AGES, 'ages', 1 / 3, ['appearanceGender']);
  const seen = {};
  for (const { described } of people) {
    const n = seen[described.appearanceGender] || 0;
    seen[described.appearanceGender] = n + 1;
    described.appearanceDetails ||= details(described, n);
  }
  return people;
}

const peopleIn = (items) => items.filter((item) => isPersonType(item.type));

/**
 * A full description for every member and speaker in `items`, by library key.
 * What an item already says is kept. The same items give the same answer.
 */
export function describePeople(items) {
  return new Map(complete(peopleIn(items).map((item) => ({ item, may: allowed(item) })))
    .map(({ item, described }) => [item.library_key, described]));
}

/** Descriptions for `count` people not yet written, balanced against those in `items`. */
export function allocatePeople(items, count) {
  const described = describePeople(items);
  const existing = peopleIn(items).map((item) => ({ item: { content: described.get(item.library_key) }, may: allowed(item) }));
  const fresh = Array.from({ length: count }, () => ({ item: null, may: allowed(null) }));
  return complete([...existing, ...fresh]).slice(existing.length).map((p) => p.described);
}
