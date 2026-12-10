'use strict';

/**
 * A closed set of place names.
 *
 * This is a list, not a heuristic. Every entry is a real state or country name,
 * so a match is a genuine place and there is nothing to judge. That matters
 * because a local model cannot be trusted to spot a place name on its own: a
 * one-off mention in passing ("across central Indiana counties") is exactly the
 * kind of thing a small model skips, and it is exactly the kind of thing that
 * narrows a document down to one region.
 *
 * The list is US-centric, like the rest of the detector set. Adding more
 * countries is a matter of adding to the set below.
 */

const US_STATES = Object.freeze([
  'alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut',
  'delaware', 'florida', 'georgia', 'hawaii', 'idaho', 'illinois', 'indiana', 'iowa',
  'kansas', 'kentucky', 'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan',
  'minnesota', 'mississippi', 'missouri', 'montana', 'nebraska', 'nevada',
  'new hampshire', 'new jersey', 'new mexico', 'new york',
  'north carolina', 'north dakota', 'ohio', 'oklahoma', 'oregon', 'pennsylvania',
  'rhode island', 'south carolina', 'south dakota', 'tennessee', 'texas', 'utah',
  'vermont', 'virginia', 'washington', 'west virginia', 'wisconsin', 'wyoming',
  'district of columbia',
]);

const COUNTRIES = Object.freeze([
  'afghanistan', 'albania', 'algeria', 'angola', 'argentina', 'armenia', 'australia',
  'austria', 'azerbaijan', 'bangladesh', 'belarus', 'belgium', 'bolivia', 'bosnia',
  'brazil', 'bulgaria', 'cambodia', 'cameroon', 'canada', 'chile', 'china', 'colombia',
  'costa rica', 'croatia', 'cuba', 'cyprus', 'czech republic', 'czechia', 'denmark',
  'ecuador', 'egypt', 'estonia', 'ethiopia', 'finland', 'france', 'georgia',
  'germany', 'ghana', 'greece', 'guatemala', 'honduras', 'hungary', 'iceland', 'india',
  'indonesia', 'iran', 'iraq', 'ireland', 'israel', 'italy', 'jamaica', 'japan',
  'jordan', 'kazakhstan', 'kenya', 'south korea', 'north korea', 'kuwait', 'latvia',
  'lebanon', 'libya', 'lithuania', 'luxembourg', 'malaysia', 'maldives', 'malta',
  'mexico', 'mongolia', 'montenegro', 'morocco', 'myanmar', 'namibia', 'nepal',
  'netherlands', 'new zealand', 'nigeria', 'norway', 'pakistan', 'panama', 'paraguay',
  'peru', 'philippines', 'poland', 'portugal', 'qatar', 'romania', 'russia', 'rwanda',
  'saudi arabia', 'senegal', 'serbia', 'singapore', 'slovakia', 'slovenia', 'somalia',
  'south africa', 'spain', 'sri lanka', 'sudan', 'sweden', 'switzerland', 'syria',
  'taiwan', 'tanzania', 'thailand', 'tunisia', 'turkey', 'uganda', 'ukraine',
  'united arab emirates', 'united kingdom', 'united states', 'uruguay', 'uzbekistan',
  'venezuela', 'vietnam', 'yemen', 'zambia', 'zimbabwe',
]);

/**
 * The set as it appears in running text, capitalised. A state name in the middle
 * of a sentence is capitalised, so the match is case sensitive here: matching
 * "indiana" in lowercase would also catch a made-up place and, worse, would
 * catch the word "indiana" if it were ever used as something else entirely.
 */
const PLACE_NAMES = new Set([
  ...US_STATES.map((name) => name.replace(/\b\w/gu, (character) => character.toUpperCase())),
  ...COUNTRIES.map((name) => name.replace(/\b\w/gu, (character) => character.toUpperCase())),
  // Common short forms and nicknames that appear instead of the formal name.
  'USA',
  'U.S.',
  'U.S.A.',
  'UK',
  'U.K.',
  'UAE',
  'New York City',
  'NYC',
  'Hong Kong',
  'Costa Rica',
  'Sri Lanka',
  'South Korea',
  'North Korea',
  'New Zealand',
  'Saudi Arabia',
  'South Africa',
  'Czech Republic',
  'United Arab Emirates',
  'United Kingdom',
  'United States',
  // Cities that turn up in proposals, so a place mention does not slip past.
  'Indianapolis', 'Indianapolis', 'Chicago', 'Columbus', 'Fort Wayne',
  'Detroit', 'Cleveland', 'Cincinnati', 'Milwaukee', 'Minneapolis',
  'St. Louis', 'Kansas City', 'Nashville', 'Louisville', 'Lexington',
  'Charlotte', 'Raleigh', 'Richmond', 'Atlanta', 'Jacksonville', 'Orlando',
  'Tampa', 'Miami', 'Birmingham', 'Huntsville', 'Memphis', 'New Orleans',
  'Oklahoma City', 'Tulsa', 'Dallas', 'Houston', 'San Antonio', 'Austin',
  'Phoenix', 'Tucson', 'Denver', 'Colorado Springs', 'Salt Lake City',
  'Las Vegas', 'Portland', 'Seattle', 'Tacoma', 'Spokane', 'San Francisco',
  'San Jose', 'Oakland', 'Sacramento', 'Los Angeles', 'San Diego', 'Fresno',
  'Boston', 'Worcester', 'Providence', 'Hartford', 'Newark', 'Trenton',
  'Philadelphia', 'Pittsburgh', 'Baltimore', 'Annapolis', 'Harrisburg',
  'Albany', 'Buffalo', 'Rochester', 'Syracuse', 'Hartford', 'New Haven',
  'Bridgeport', 'Wilmington', 'Charleston', 'Columbia', 'Greenville',
  'Raleigh', 'Richmond', 'Norfolk', 'Virginia Beach', 'Washington',
  'Honolulu', 'Anchorage', 'Boise', 'Billings', 'Cheyenne', 'Des Moines',
  'Omaha', 'Lincoln', 'Topeka', 'Wichita', 'Pierre', 'Bismarck',
]);

function isPlaceName (value) {
  return typeof value === 'string' && PLACE_NAMES.has(value.trim());
}

module.exports = {
  COUNTRIES,
  PLACE_NAMES,
  US_STATES,
  isPlaceName,
};
