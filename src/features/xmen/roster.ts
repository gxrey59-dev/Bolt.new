import { fieldTeams } from './fieldTeams.ts';
import type { PowerId } from './types';

export interface RosterMember {
  id: string;
  name: string;
  identity: string;
  era: string;
  teams: string[];
  power: string;
  roles: PowerId[];
  source: string;
}

export const coverage = {
  "title": "X-Men membership index",
  "source": "https://en.wikipedia.org/wiki/Special:PermanentLink/1389431628",
  "asOf": "2026-12-03",
  "note": "All 24 tables in the linked index, including founders, seven decades of recruits, honorary and impersonator entries, and 11 substitute lineups. Returning characters share a profile. Visitors from other timelines have separate identities. Powers are signature examples across comic history.",
  "sections": [
    {
      "team": "Original X-Men members",
      "rows": 6
    },
    {
      "team": "1960s X-Men recruits",
      "rows": 3
    },
    {
      "team": "1970s X-Men recruits",
      "rows": 8
    },
    {
      "team": "1980s X-Men recruits",
      "rows": 9
    },
    {
      "team": "1990s X-Men recruits",
      "rows": 9
    },
    {
      "team": "2000s X-Men recruits",
      "rows": 40
    },
    {
      "team": "2010s X-Men recruits",
      "rows": 19
    },
    {
      "team": "2020s X-Men recruits",
      "rows": 14
    },
    {
      "team": "Other X-Men members with a different status",
      "rows": 6
    },
    {
      "team": "New Mutants graduate X-Men members",
      "rows": 9
    },
    {
      "team": "Original Muir Island X-Men members",
      "rows": 10
    },
    {
      "team": "Muir Island X-Men recruits",
      "rows": 2
    },
    {
      "team": "Phalanx invasion X-Men members",
      "rows": 4
    },
    {
      "team": "Mannite rescue X-Men members",
      "rows": 6
    },
    {
      "team": "Genosha assault X-Men members",
      "rows": 7
    },
    {
      "team": "Street X-Men members",
      "rows": 11
    },
    {
      "team": "Trainees for the X-Men",
      "rows": 34
    },
    {
      "team": "Original X-Force members",
      "rows": 7
    },
    {
      "team": "X-Force recruits",
      "rows": 4
    },
    {
      "team": "Original X-Club members",
      "rows": 3
    },
    {
      "team": "X-Club recruits",
      "rows": 4
    },
    {
      "team": "Original time-displaced X-Men members",
      "rows": 5
    },
    {
      "team": "Time-displaced X-Men recruits",
      "rows": 12
    },
    {
      "team": "London X-Men members",
      "rows": 9
    }
  ]
};

const indexedRoster: RosterMember[] = [
  {
    id: "professor-x", name: "Professor X", identity: "Charles Francis Xavier",
    era: "1960s", teams: ["X-Men", "Original X-Men", "London X-Men"],
    power: "Reads and links minds through telepathy.",
    roles: ["link", "sense"], source: "https://en.wikipedia.org/wiki/Professor_X",
  },
  {
    id: "cyclops", name: "Cyclops", identity: "Scott Summers",
    era: "1960s", teams: ["X-Men", "Original X-Men", "Mannite rescue", "Street team", "X-Force", "Time-displaced X-Men"],
    power: "Projects controlled beams of concussive force through his eyes. His spatial judgment and field leadership coordinate the team.",
    roles: ["focus", "charge", "link"], source: "https://en.wikipedia.org/wiki/Cyclops_(Marvel_Comics)",
  },
  {
    id: "iceman", name: "Iceman", identity: "Robert \"Bobby\" Louis Drake",
    era: "1960s", teams: ["X-Men", "Original X-Men", "Time-displaced X-Men"],
    power: "Draws heat from his surroundings, builds ice barriers and paths, and can re-form his body from ice.",
    roles: ["adapt", "restore", "shield", "route"], source: "https://en.wikipedia.org/wiki/Iceman_(Marvel_Comics)",
  },
  {
    id: "beast", name: "Beast", identity: "Henry \"Hank\" Philip McCoy",
    era: "1960s", teams: ["X-Men", "Original X-Men", "X-Club", "Time-displaced X-Men"],
    power: "Combines enhanced agility and strength with scientific and engineering expertise.",
    roles: ["adapt", "sense"], source: "https://en.wikipedia.org/wiki/Beast_(Marvel_Comics)",
  },
  {
    id: "angel", name: "Angel / Archangel", identity: "Warren Kenneth Worthington III",
    era: "1960s", teams: ["X-Men", "Original X-Men", "Mannite rescue", "X-Force", "X-Club", "Time-displaced X-Men", "London X-Men"],
    power: "Flies on feathered wings and possesses enhanced senses. His Archangel form carries bladed metal feathers.",
    roles: ["route", "sense", "focus"], source: "https://en.wikipedia.org/wiki/Warren_Worthington_III",
  },
  {
    id: "jean-grey", name: "Jean Grey / Marvel Girl / Phoenix", identity: "Jean Elaine Grey",
    era: "1960s", teams: ["X-Men", "Original X-Men", "Mannite rescue", "Genoshan assault", "Time-displaced X-Men"],
    power: "Reads and links minds, projects her consciousness and moves matter telekinetically. As a Phoenix host she can wield cosmic power.",
    roles: ["link", "focus", "sense", "charge"], source: "https://en.wikipedia.org/wiki/Jean_Grey",
  },
  {
    id: "mimic", name: "Mimic", identity: "Calvin Montgomery Rankin",
    era: "1960s", teams: ["X-Men"],
    power: "Copies nearby superhuman abilities and retains the founding field team's original powers.",
    roles: ["adapt", "link"], source: "https://en.wikipedia.org/wiki/Mimic_(Marvel_Comics)",
  },
  {
    id: "changeling", name: "Changeling", identity: "Kevin Sidney",
    era: "1960s", teams: ["X-Men"],
    power: "Changes his appearance to impersonate others.",
    roles: ["adapt"], source: "https://en.wikipedia.org/wiki/Changeling_(Marvel_Comics_character)",
  },
  {
    id: "polaris", name: "Polaris", identity: "Lorna Sally Dane",
    era: "1960s", teams: ["X-Men", "Muir Island", "Time-displaced X-Men"],
    power: "Controls magnetic fields for flight, barriers and moving metal. Can perceive electromagnetic activity.",
    roles: ["shield", "route", "charge", "sense"], source: "https://en.wikipedia.org/wiki/Polaris_(Marvel_Comics)",
  },
  {
    id: "havok", name: "Havok", identity: "Alexander \"Alex\" Summers",
    era: "1970s", teams: ["X-Men"],
    power: "Absorbs cosmic energy and releases it as plasma.",
    roles: ["charge", "focus"], source: "https://en.wikipedia.org/wiki/Havok_(character)",
  },
  {
    id: "wolverine", name: "Wolverine", identity: "James \"Logan\" Howlett",
    era: "1970s", teams: ["X-Men", "X-Force"],
    power: "Tracks by scent, sees in low light and hears distant sounds. His healing factor restores tissue, resists toxins and slows aging. Enhanced reflexes and endurance support his martial training. Weapon X bonded adamantium to his skeleton and six retractable bone claws. Sensory overload can overwhelm him. His post-resurrection heated claws draw on his healing reserves.",
    roles: ["trace", "restore", "sense", "shield", "focus", "charge"], source: "https://marvel.fandom.com/wiki/James_Howlett_(Earth-616)",
  },
  {
    id: "nightcrawler", name: "Nightcrawler", identity: "Kurt Wagner",
    era: "1970s", teams: ["X-Men"],
    power: "Teleports himself and passengers. Night vision, agility, surface adhesion and a prehensile tail help him navigate.",
    roles: ["route", "phase", "sense"], source: "https://en.wikipedia.org/wiki/Nightcrawler_(character)",
  },
  {
    id: "banshee", name: "Banshee", identity: "Sean Cassidy",
    era: "1970s", teams: ["X-Men", "Muir Island", "Phalanx invasion"],
    power: "Channels his voice into sonic force and flight and uses sound for sensing.",
    roles: ["sense", "route"], source: "https://en.wikipedia.org/wiki/Banshee_(character)",
  },
  {
    id: "storm", name: "Storm", identity: "Ororo Munroe",
    era: "1970s", teams: ["X-Men"],
    power: "Senses and controls atmospheric conditions, channels lightning and flies on air currents. An experienced field commander.",
    roles: ["charge", "route", "sense", "link"], source: "https://en.wikipedia.org/wiki/Storm_(Marvel_Comics)",
  },
  {
    id: "sunfire", name: "Sunfire", identity: "Shiro Yoshida",
    era: "1970s", teams: ["X-Men"],
    power: "Generates superheated plasma and propels himself through the air.",
    roles: ["charge", "route"], source: "https://en.wikipedia.org/wiki/Sunfire_(character)",
  },
  {
    id: "colossus", name: "Colossus", identity: "Piotr \"Peter\" Nikolaievitch Rasputin",
    era: "1970s", teams: ["X-Men"],
    power: "Changes his body into organic steel, greatly increasing strength and resistance to damage.",
    roles: ["shield", "adapt"], source: "https://en.wikipedia.org/wiki/Colossus_(character)",
  },
  {
    id: "thunderbird-john-proudstar", name: "Thunderbird", identity: "John Proudstar",
    era: "1970s", teams: ["X-Men"],
    power: "Possesses superhuman strength, speed, stamina and tracking skills.",
    roles: ["trace", "shield"], source: "https://en.wikipedia.org/wiki/Thunderbird_(John_Proudstar)",
  },
  {
    id: "shadowcat", name: "Shadowcat / Shadowkat / Sprite / Ariel", identity: "Katherine \"Kitty\" Anne Pryde",
    era: "1980s", teams: ["X-Men", "Time-displaced X-Men"],
    power: "Passes herself and others through solid matter, disrupting electronic systems along the way. She is also a skilled computer scientist.",
    roles: ["phase", "route", "sense"], source: "https://en.wikipedia.org/wiki/Kitty_Pryde",
  },
  {
    id: "lockheed", name: "Lockheed", identity: "Lockheed",
    era: "1980s", teams: ["X-Men"],
    power: "Flies and breathes fire. He is an alien dragon and Kitty Pryde's companion.",
    roles: ["route", "charge"], source: "https://en.wikipedia.org/wiki/Lockheed_(character)",
  },
  {
    id: "rogue", name: "Rogue", identity: "Anna Marie LeBeau",
    era: "1980s", teams: ["X-Men", "London X-Men"],
    power: "Absorbs memories, skills and powers through touch. Her retained powers have also included flight, strength and durability.",
    roles: ["adapt", "link", "route", "shield"], source: "https://en.wikipedia.org/wiki/Rogue_(Marvel_Comics)",
  },
  {
    id: "rachel-summers", name: "Rachel Summers / Phoenix / Prestige", identity: "Rachel \"Ray\" Anne Summers",
    era: "1980s", teams: ["X-Men"],
    power: "Uses telepathy and telekinesis and can send a consciousness across time.",
    roles: ["link", "phase"], source: "https://en.wikipedia.org/wiki/Rachel_Summers",
  },
  {
    id: "magneto", name: "Magneto", identity: "Max Eisenhardt / Erik Magnus Lehnsherr",
    era: "1980s", teams: ["X-Men", "Time-displaced X-Men"],
    power: "Manipulates magnetic fields to move metal, fly and form protective barriers. Can perceive electromagnetic activity.",
    roles: ["shield", "charge", "route", "sense"], source: "https://en.wikipedia.org/wiki/Magneto_(Marvel_Comics)",
  },
  {
    id: "longshot", name: "Longshot", identity: "Longshot",
    era: "1980s", teams: ["X-Men"],
    power: "Influences probability in his favor and reads impressions left on objects.",
    roles: ["focus", "trace"], source: "https://en.wikipedia.org/wiki/Longshot_(Marvel_Comics)",
  },
  {
    id: "betsy-braddock", name: "Betsy Braddock / Psylocke / Captain Britain / Butterfly", identity: "Elizabeth \"Betsy\" Braddock",
    era: "1980s", teams: ["X-Men", "X-Club", "London X-Men"],
    power: "Uses telepathy and telekinesis, shaping psychic energy into blades.",
    roles: ["link", "focus"], source: "https://en.wikipedia.org/wiki/Betsy_Braddock",
  },
  {
    id: "dazzler", name: "Dazzler", identity: "Alison Blaire",
    era: "1980s", teams: ["X-Men", "Genoshan assault"],
    power: "Converts sound into light, from flashes to focused beams.",
    roles: ["charge", "focus"], source: "https://en.wikipedia.org/wiki/Dazzler_(Marvel_Comics)",
  },
  {
    id: "forge", name: "Forge", identity: "Forge",
    era: "1980s", teams: ["X-Men", "Muir Island"],
    power: "Intuitively understands and invents technology. His training also includes magic.",
    roles: ["adapt", "restore"], source: "https://en.wikipedia.org/wiki/Forge_(character)",
  },
  {
    id: "gambit", name: "Gambit", identity: "Remy Etienne LeBeau",
    era: "1990s", teams: ["X-Men", "London X-Men"],
    power: "Charges objects with stored kinetic energy and releases it on impact.",
    roles: ["charge", "focus"], source: "https://en.wikipedia.org/wiki/Gambit_(Marvel_Comics)",
  },
  {
    id: "jubilee", name: "Jubilee", identity: "Jubilation Lee",
    era: "1990s", teams: ["X-Men", "Phalanx invasion"],
    power: "Produces bursts of bright, explosive energy.",
    roles: ["charge"], source: "https://en.wikipedia.org/wiki/Jubilee_(character)",
  },
  {
    id: "bishop", name: "Bishop", identity: "Lucas Bishop",
    era: "1990s", teams: ["X-Men", "London X-Men"],
    power: "Absorbs incoming energy and channels it back out.",
    roles: ["charge", "shield"], source: "https://en.wikipedia.org/wiki/Bishop_(Marvel_Comics)",
  },
  {
    id: "kwannon", name: "Kwannon / Revanche / Psylocke", identity: "Kwannon",
    era: "1990s", teams: ["X-Men"],
    power: "Uses telepathy and shapes psychic energy into blades.",
    roles: ["link", "focus"], source: "https://en.wikipedia.org/wiki/Kwannon_(character)",
  },
  {
    id: "cannonball", name: "Cannonball", identity: "Samuel \"Sam\" Zachary Guthrie",
    era: "1990s", teams: ["X-Men", "New Mutants graduates"],
    power: "Flies under thrust and surrounds himself with a protective blast field.",
    roles: ["route", "shield"], source: "https://en.wikipedia.org/wiki/Cannonball_(Marvel_Comics)",
  },
  {
    id: "joseph", name: "Joseph", identity: "Joseph",
    era: "1990s", teams: ["X-Men"],
    power: "Controls magnetic fields. He is a clone of Magneto.",
    roles: ["shield", "charge"], source: "https://en.wikipedia.org/wiki/Joseph_(comics)",
  },
  {
    id: "cecilia-reyes", name: "Cecilia Reyes", identity: "Cecilia Reyes",
    era: "1990s", teams: ["X-Men"],
    power: "Generates a protective field around her body and practices medicine.",
    roles: ["shield", "restore"], source: "https://en.wikipedia.org/wiki/Cecilia_Reyes",
  },
  {
    id: "marrow", name: "Marrow", identity: "Sarah \"Rushman\"",
    era: "1990s", teams: ["X-Men"],
    power: "Grows and reshapes bone into armor and external tools.",
    roles: ["shield", "adapt"], source: "https://en.wikipedia.org/wiki/Marrow_(character)",
  },
  {
    id: "maggott", name: "Maggott", identity: "Japheth",
    era: "1990s", teams: ["X-Men"],
    power: "His two symbiotic slugs digest material outside his body and transfer strength to him.",
    roles: ["adapt", "charge"], source: "https://en.wikipedia.org/wiki/Maggott",
  },
  {
    id: "thunderbird-neal-shaara", name: "Thunderbird", identity: "Neal Shaara",
    era: "2000s", teams: ["X-Men"],
    power: "Transforms matter into superheated plasma and uses it for flight.",
    roles: ["charge", "route"], source: "https://en.wikipedia.org/wiki/Thunderbird_(Neal_Shaara)",
  },
  {
    id: "cable", name: "Cable", identity: "Nathan Christopher Charles Summers",
    era: "2000s", teams: ["X-Men", "Mannite rescue"],
    power: "Uses telepathy and telekinesis. His techno-organic infection can occupy part of his power.",
    roles: ["link", "focus"], source: "https://en.wikipedia.org/wiki/Cable_(character)",
  },
  {
    id: "mirage", name: "Mirage", identity: "Danielle \"Dani\" Moonstar",
    era: "2000s", teams: ["X-Men", "New Mutants graduates"],
    power: "Projects images drawn from fears or desires and shares an empathic bond with animals.",
    roles: ["sense", "link"], source: "https://en.wikipedia.org/wiki/Danielle_Moonstar",
  },
  {
    id: "sage", name: "Sage", identity: "Tessa",
    era: "2000s", teams: ["X-Men"],
    power: "Processes information with computer-like precision and analyzes mutant abilities.",
    roles: ["sense", "focus"], source: "https://en.wikipedia.org/wiki/Sage_(Marvel_Comics)",
  },
  {
    id: "white-queen", name: "Emma Frost / White Queen", identity: "Emma Grace Frost",
    era: "2000s", teams: ["X-Men", "Phalanx invasion"],
    power: "Reads minds telepathically or shifts into an armored diamond form.",
    roles: ["link", "shield"], source: "https://en.wikipedia.org/wiki/Emma_Frost",
  },
  {
    id: "kuan-yin-xorn", name: "Xorn", identity: "Kuan-Yin Xorn",
    era: "2000s", teams: ["X-Men"],
    power: "Houses a miniature star in his head and can release its energy.",
    roles: ["charge"], source: "https://en.wikipedia.org/wiki/Xorn",
  },
  {
    id: "chamber", name: "Chamber", identity: "Jonothon \"Jono\" Evan Starsmore",
    era: "2000s", teams: ["X-Men"],
    power: "Channels psionic energy from his chest and communicates telepathically.",
    roles: ["charge", "link"], source: "https://en.wikipedia.org/wiki/Chamber_(character)",
  },
  {
    id: "stacy-x", name: "Stacy X", identity: "Miranda Leevald",
    era: "2000s", teams: ["X-Men"],
    power: "Uses pheromones to alter bodily responses in others.",
    roles: ["link", "adapt"], source: "https://en.wikipedia.org/wiki/Stacy_X",
  },
  {
    id: "lifeguard", name: "Lifeguard", identity: "Heather Cameron",
    era: "2000s", teams: ["X-Men"],
    power: "Changes her physiology to survive a threat or protect someone else.",
    roles: ["adapt", "shield"], source: "https://en.wikipedia.org/wiki/Lifeguard_(character)",
  },
  {
    id: "slipstream", name: "Slipstream", identity: "Davis \"Davey\" Cameron",
    era: "2000s", teams: ["X-Men"],
    power: "Teleports along a spatial slipstream and can take others along.",
    roles: ["route"], source: "https://en.wikipedia.org/wiki/Slipstream_(character)",
  },
  {
    id: "northstar", name: "Northstar", identity: "Jean-Paul Beaubier",
    era: "2000s", teams: ["X-Men", "Genoshan assault"],
    power: "Flies at superhuman speeds and can produce brilliant light.",
    roles: ["route", "charge"], source: "https://en.wikipedia.org/wiki/Northstar_(character)",
  },
  {
    id: "husk", name: "Husk", identity: "Paige Elisabeth Guthrie",
    era: "2000s", teams: ["X-Men"],
    power: "Sheds her outer skin to reveal a body made of another substance.",
    roles: ["adapt", "shield"], source: "https://en.wikipedia.org/wiki/Husk_(comics)",
  },
  {
    id: "juggernaut", name: "Juggernaut", identity: "Cain Marko",
    era: "2000s", teams: ["X-Men"],
    power: "Draws on Cyttorak for extraordinary strength, durability and momentum.",
    roles: ["shield", "charge"], source: "https://en.wikipedia.org/wiki/Juggernaut_(character)",
  },
  {
    id: "shen-xorn", name: "Xorn", identity: "Shen Xorn",
    era: "2000s", teams: ["X-Men", "Time-displaced X-Men"],
    power: "Contains a black hole in his head and manipulates gravity.",
    roles: ["charge", "route"], source: "https://en.wikipedia.org/wiki/Xorn",
  },
  {
    id: "mystique", name: "Mystique", identity: "Raven Darkhölme",
    era: "2000s", teams: ["X-Men", "London X-Men"],
    power: "Reshapes her appearance and voice to impersonate other people.",
    roles: ["adapt"], source: "https://en.wikipedia.org/wiki/Mystique_(character)",
  },
  {
    id: "petra", name: "Petra", identity: "Petra",
    era: "2000s", teams: ["X-Men"],
    power: "Shapes and moves earth and stone.",
    roles: ["shield", "route"], source: "https://en.wikipedia.org/wiki/Petra_(comics)",
  },
  {
    id: "sway", name: "Sway", identity: "Suzanne Chan",
    era: "2000s", teams: ["X-Men"],
    power: "Slows or suspends local time and replays impressions of earlier events.",
    roles: ["phase", "trace"], source: "https://en.wikipedia.org/wiki/Sway_(comics)",
  },
  {
    id: "darwin", name: "Darwin", identity: "Armando Muñoz",
    era: "2000s", teams: ["X-Men"],
    power: "Automatically develops physical adaptations that help him survive danger.",
    roles: ["adapt", "restore"], source: "https://en.wikipedia.org/wiki/Darwin_(character)",
  },
  {
    id: "vulcan", name: "Vulcan", identity: "Gabriel Summers",
    era: "2000s", teams: ["X-Men"],
    power: "Absorbs, redirects and manipulates many forms of energy.",
    roles: ["charge", "adapt"], source: "https://en.wikipedia.org/wiki/Vulcan_(Marvel_Comics)",
  },
  {
    id: "warpath", name: "Warpath", identity: "James Proudstar",
    era: "2000s", teams: ["X-Men", "X-Force"],
    power: "Combines superhuman strength, heightened senses and tracking skill.",
    roles: ["trace", "sense"], source: "https://en.wikipedia.org/wiki/Warpath_(character)",
  },
  {
    id: "lady-mastermind", name: "Lady Mastermind", identity: "Regan Wyngarde",
    era: "2000s", teams: ["X-Men"],
    power: "Projects convincing illusions directly into other minds.",
    roles: ["link", "adapt"], source: "https://en.wikipedia.org/wiki/Lady_Mastermind",
  },
  {
    id: "sabretooth", name: "Sabretooth", identity: "Victor Creed",
    era: "2000s", teams: ["X-Men", "Phalanx invasion"],
    power: "Uses heightened senses to track and heals rapidly. He has claws and fangs.",
    roles: ["trace", "restore"], source: "https://en.wikipedia.org/wiki/Sabretooth_(character)",
  },
  {
    id: "omega-sentinel", name: "Omega Sentinel", identity: "Karima Shapandar",
    era: "2000s", teams: ["X-Men"],
    power: "Her cybernetic Sentinel systems grant scanning and adaptive mechanical capabilities.",
    roles: ["sense", "adapt"], source: "https://en.wikipedia.org/wiki/Karima_Shapandar",
  },
  {
    id: "armor", name: "Armor", identity: "Hisako Ichiki",
    era: "2000s", teams: ["X-Men"],
    power: "Surrounds herself with a psionic exoskeleton that magnifies strength and absorbs blows.",
    roles: ["shield"], source: "https://en.wikipedia.org/wiki/Armor_(Marvel_Comics_character)",
  },
  {
    id: "hepzibah", name: "Hepzibah", identity: "Hepzibah",
    era: "2000s", teams: ["X-Men", "X-Force"],
    power: "Tracks with animal-like senses and moves with exceptional agility.",
    roles: ["trace", "route"], source: "https://en.wikipedia.org/wiki/Hepzibah_(character)",
  },
  {
    id: "pixie", name: "Pixie", identity: "Megan Gwynn",
    era: "2000s", teams: ["X-Men", "X-Men in training"],
    power: "Flies, scatters hallucinogenic dust and uses magic to teleport.",
    roles: ["route", "adapt"], source: "https://en.wikipedia.org/wiki/Pixie_(X-Men)",
  },
  {
    id: "sunspot", name: "Sunspot", identity: "Roberto \"Bobby\" da Costa",
    era: "2000s", teams: ["X-Men", "New Mutants graduates"],
    power: "Absorbs solar energy to power enhanced strength, flight and energy projection.",
    roles: ["charge", "route"], source: "https://en.wikipedia.org/wiki/Sunspot_(character)",
  },
  {
    id: "karma", name: "Karma", identity: "Xuân Cao Mạnh",
    era: "2000s", teams: ["X-Men", "New Mutants graduates"],
    power: "Psionically possesses others and controls their actions.",
    roles: ["link", "focus"], source: "https://en.wikipedia.org/wiki/Karma_(character)",
  },
  {
    id: "aurora", name: "Aurora", identity: "Jeanne-Marie Beaubier",
    era: "2000s", teams: ["X-Men"],
    power: "Flies at superhuman speed and can emit light.",
    roles: ["route", "charge"], source: "https://en.wikipedia.org/wiki/Aurora_(comics)",
  },
  {
    id: "doctor-nemesis", name: "Doctor Nemesis", identity: "James Nicola Bradley",
    era: "2000s", teams: ["X-Men", "X-Club"],
    power: "Uses enhanced perception and scientific expertise to diagnose unusual conditions.",
    roles: ["sense", "restore"], source: "https://en.wikipedia.org/wiki/Doctor_Nemesis#James_Bradley",
  },
  {
    id: "magma", name: "Magma", identity: "Amara Juliana Olivians Aquilla",
    era: "2000s", teams: ["X-Men", "New Mutants graduates"],
    power: "Directs geothermal forces and can take on a molten form.",
    roles: ["charge", "adapt"], source: "https://en.wikipedia.org/wiki/Magma_(character)",
  },
  {
    id: "madison-jeffries", name: "Madison Jeffries", identity: "Madison Jeffries",
    era: "2000s", teams: ["X-Men", "X-Club"],
    power: "Reshapes metal, glass and plastic and interfaces with machinery.",
    roles: ["adapt", "link"], source: "https://en.wikipedia.org/wiki/Madison_Jeffries",
  },
  {
    id: "magik", name: "Magik", identity: "Illyana Nikolievna Rasputina",
    era: "2000s", teams: ["X-Men", "New Mutants graduates"],
    power: "Opens stepping discs through Limbo, practices sorcery and wields the Soulsword.",
    roles: ["route", "phase"], source: "https://en.wikipedia.org/wiki/Magik",
  },
  {
    id: "sub-mariner", name: "Namor / Sub-Mariner", identity: "Namor McKenzie",
    era: "2000s", teams: ["X-Men"],
    power: "Breathes underwater, swims with great strength and flies with ankle wings.",
    roles: ["route", "shield"], source: "https://en.wikipedia.org/wiki/Namor",
  },
  {
    id: "ariel", name: "Ariel", identity: "Ariel",
    era: "2000s", teams: ["X-Men"],
    power: "Turns doorways into portals and can influence other people through persuasion.",
    roles: ["route", "link"], source: "https://en.wikipedia.org/wiki/Ariel_(comics)",
  },
  {
    id: "domino", name: "Domino", identity: "Neena Thurman",
    era: "2000s", teams: ["X-Men", "X-Force"],
    power: "Subconsciously alters probabilities in her favor.",
    roles: ["focus"], source: "https://en.wikipedia.org/wiki/Domino_(character)",
  },
  {
    id: "cloak", name: "Cloak", identity: "Tyrone \"Ty\" Johnson",
    era: "2000s", teams: ["X-Men"],
    power: "Opens passages through the Darkforce Dimension and surrounds others with darkness.",
    roles: ["route", "phase"], source: "https://en.wikipedia.org/wiki/Cloak_and_Dagger_(characters)",
  },
  {
    id: "dagger", name: "Dagger", identity: "Tandy Bowen",
    era: "2000s", teams: ["X-Men"],
    power: "Forms daggers of living light and can use light to cleanse toxins.",
    roles: ["charge", "restore"], source: "https://en.wikipedia.org/wiki/Cloak_and_Dagger_(characters)",
  },
  {
    id: "boom-boom", name: "Boom-Boom", identity: "Tabitha Smith",
    era: "2000s", teams: ["X-Men"],
    power: "Generates spheres of energy that detonate after a delay.",
    roles: ["charge", "phase"], source: "https://en.wikipedia.org/wiki/Tabitha_Smith",
  },
  {
    id: "danger", name: "Danger", identity: "Danger",
    era: "2000s", teams: ["X-Men"],
    power: "A sentient Danger Room intelligence controls technology and generates training environments.",
    roles: ["adapt", "sense"], source: "https://en.wikipedia.org/wiki/Danger_Room#Sentience",
  },
  {
    id: "cypher-revelation", name: "Cypher / Revelation", identity: "Douglas \"Doug\" Aaron Ramsey",
    era: "2010s", teams: ["X-Men", "New Mutants graduates"],
    power: "Reads unfamiliar spoken, written and computer languages intuitively, including body language.",
    roles: ["link", "sense"], source: "https://en.wikipedia.org/wiki/Cypher_(Marvel_Comics)",
  },
  {
    id: "warlock", name: "Warlock", identity: "Warlock",
    era: "2010s", teams: ["X-Men", "New Mutants graduates"],
    power: "Reshapes a techno-organic body and converts matter into a form from which he can draw energy.",
    roles: ["adapt", "charge"], source: "https://en.wikipedia.org/wiki/Warlock_(New_Mutants)",
  },
  {
    id: "laura-kinney", name: "X-23 / Wolverine / Talon", identity: "Laura Kinney",
    era: "2010s", teams: ["X-Men", "X-Men in training", "X-Force", "Time-displaced X-Men"],
    power: "Regenerates injuries, tracks through heightened senses and extends claws from her hands and feet.",
    roles: ["restore", "trace"], source: "https://en.wikipedia.org/wiki/X-23",
  },
  {
    id: "hope", name: "Hope", identity: "Hope Summers (birth surname Spalding)",
    era: "2010s", teams: ["X-Men", "X-Men in training"],
    power: "Copies nearby mutant gifts and can amplify or synchronize several mutants' powers.",
    roles: ["adapt", "link"], source: "https://en.wikipedia.org/wiki/Hope_Summers_(character)",
  },
  {
    id: "frenzy", name: "Frenzy", identity: "Joanna Cargill",
    era: "2010s", teams: ["X-Men", "Genoshan assault"],
    power: "Combines exceptional physical strength with skin that resists injury.",
    roles: ["shield", "charge"], source: "https://en.wikipedia.org/wiki/Joanna_Cargill",
  },
  {
    id: "legion", name: "Legion", identity: "David Charles Haller",
    era: "2010s", teams: ["X-Men", "Muir Island"],
    power: "Manifests distinct powers through different personalities, including changes to reality.",
    roles: ["adapt", "phase"], source: "https://en.wikipedia.org/wiki/Legion_(Marvel_Comics)",
  },
  {
    id: "x-man", name: "X-Man", identity: "Nathaniel \"Nate\" Grey",
    era: "2010s", teams: ["X-Men", "Mannite rescue"],
    power: "Uses telepathy, telekinesis and astral projection. Some stories extend those gifts to altering reality.",
    roles: ["link", "focus"], source: "https://en.wikipedia.org/wiki/Nate_Grey",
  },
  {
    id: "warbird", name: "Warbird", identity: "Ava'Dara Naganandini",
    era: "2010s", teams: ["X-Men"],
    power: "A trained Shi'ar bodyguard with exceptional reflexes who can glide on air currents.",
    roles: ["shield", "route"], source: "https://uncannyxmen.net/node/2820",
  },
  {
    id: "blink", name: "Blink", identity: "Clarice Ferguson",
    era: "2010s", teams: ["X-Men"],
    power: "Opens spatial portals and displaces objects or people, including with focused energy javelins.",
    roles: ["route", "phase"], source: "https://en.wikipedia.org/wiki/Blink_(character)",
  },
  {
    id: "firestar", name: "Firestar", identity: "Angelica Jones",
    era: "2010s", teams: ["X-Men"],
    power: "Channels microwave energy to heat targets and propel herself in flight.",
    roles: ["charge", "route"], source: "https://en.wikipedia.org/wiki/Firestar_(Marvel_Comics)",
  },
  {
    id: "m-penance", name: "M / Penance", identity: "Monet Yvette Clarisse Maria Therese St. Croix",
    era: "2010s", teams: ["X-Men"],
    power: "Flies, heals rapidly and uses telepathy alongside increased strength and resilience.",
    roles: ["shield", "link"], source: "https://en.wikipedia.org/wiki/M_(Marvel_Comics)",
  },
  {
    id: "cerebra", name: "Cerebra", identity: "Cerebra",
    era: "2010s", teams: ["X-Men"],
    power: "A mobile artificial intelligence that can locate mutants and teleport people.",
    roles: ["sense", "route"], source: "https://www.mightyavengers.net/character-related-topics/inventions-by-forge",
  },
  {
    id: "ink", name: "Ink", identity: "Eric Gitter",
    era: "2010s", teams: ["X-Men", "X-Men in training"],
    power: "A mutant artist's tattoos give this human distinct abilities, including healing, telepathy and flight.",
    roles: ["adapt", "restore"], source: "https://uncannyxmen.net/glossary/characters/ink",
  },
  {
    id: "honey-badger", name: "Honey Badger / Scout", identity: "Gabrielle \"Gabby\" Kinney",
    era: "2010s", teams: ["X-Men"],
    power: "Heals quickly and extends one bone claw from each hand. Experiments left her insensitive to pain.",
    roles: ["restore", "shield"], source: "https://marvel.fandom.com/wiki/Gabrielle_Kinney_%28Earth-616%29",
  },
  {
    id: "pyro", name: "Pyro", identity: "Simon Lasker",
    era: "2010s", teams: ["X-Men"],
    power: "Simon Lasker can generate and shape fire.",
    roles: ["charge", "focus"], source: "https://uncannyxmen.net/node/30603",
  },
  {
    id: "trinary", name: "Trinary", identity: "Shilpa Khatri",
    era: "2010s", teams: ["X-Men"],
    power: "Perceives and interacts with electronic systems through technopathy.",
    roles: ["link", "sense"], source: "https://en.wikipedia.org/wiki/Trinary_(character)",
  },
  {
    id: "gentle", name: "Gentle", identity: "Nezhno Abidemi",
    era: "2010s", teams: ["X-Men", "X-Men in training"],
    power: "Expands his muscles for intense bursts of strength. Vibranium tattoos help regulate the strain.",
    roles: ["charge", "shield"], source: "https://en.wikipedia.org/wiki/Gentle_(character)",
  },
  {
    id: "wolfsbane", name: "Wolfsbane", identity: "Rahne Sinclair",
    era: "2010s", teams: ["X-Men", "New Mutants graduates", "X-Force"],
    power: "Moves between human, wolf and intermediate forms, gaining a wolf's senses.",
    roles: ["adapt", "trace"], source: "https://en.wikipedia.org/wiki/Wolfsbane_(character)",
  },
  {
    id: "multiple-man", name: "Multiple Man", identity: "James \"Jamie\" Arthur Madrox",
    era: "2010s", teams: ["X-Men", "Muir Island"],
    power: "Produces physical duplicates and reabsorbs their memories and experience.",
    roles: ["link", "adapt"], source: "https://en.wikipedia.org/wiki/Jamie_Madrox",
  },
  {
    id: "synch", name: "Synch", identity: "Everett Thomas",
    era: "2020s", teams: ["X-Men"],
    power: "Uses a bio-energy aura to identify and reproduce other people's powers.",
    roles: ["adapt", "sense"], source: "https://en.wikipedia.org/wiki/Synch_(character)",
  },
  {
    id: "prodigy", name: "Prodigy", identity: "David Alleyne",
    era: "2020s", teams: ["X-Men", "X-Men in training"],
    power: "Acquires knowledge and practiced skills from minds around him.",
    roles: ["sense", "link"], source: "https://en.wikipedia.org/wiki/Prodigy_(David_Alleyne)",
  },
  {
    id: "rasputin-iv", name: "Rasputin IV", identity: "Rasputin IV",
    era: "2020s", teams: ["X-Men"],
    power: "Combines metal skin and strength, phasing, telepathy, force fields and rapid healing.",
    roles: ["phase", "shield"], source: "https://uncannyxmen.net/glossary/characters/rasputin-iv",
  },
  {
    id: "ms-marvel", name: "Ms. Marvel", identity: "Kamala Khan",
    era: "2020s", teams: ["X-Men"],
    power: "Changes her size and proportions, stretching or enlarging parts of her body. Later stories add hard-light powers.",
    roles: ["adapt", "shield"], source: "https://en.wikipedia.org/wiki/Kamala_Khan",
  },
  {
    id: "kid-omega", name: "Kid Omega", identity: "Quintavius \"Quentin\" Quirinius Quire",
    era: "2020s", teams: ["X-Men"],
    power: "Reads and projects thoughts and shapes psychic energy, including telekinetic force.",
    roles: ["link", "focus"], source: "https://en.wikipedia.org/wiki/Quentin_Quire",
  },
  {
    id: "glob-herman", name: "Glob Herman", identity: "Robert Herman",
    era: "2020s", teams: ["X-Men", "X-Men in training"],
    power: "A translucent wax body grants unusual strength and durability and can burn.",
    roles: ["shield", "charge"], source: "https://en.wikipedia.org/wiki/Glob_Herman",
  },
  {
    id: "temper", name: "Temper / Oya", identity: "Idie Okonkwo",
    era: "2020s", teams: ["X-Men", "X-Men in training", "Time-displaced X-Men"],
    power: "Moves heat from one place to another, producing ice in one area and fire in another.",
    roles: ["charge", "route"], source: "https://en.wikipedia.org/wiki/Oya_(comics)",
  },
  {
    id: "skin", name: "Skin", identity: "Angelo Espinosa",
    era: "2020s", teams: ["X-Men"],
    power: "Stretches and shapes several extra feet of skin to grasp, reach or disguise himself.",
    roles: ["adapt", "route"], source: "https://en.wikipedia.org/wiki/Skin_(Marvel_Comics)",
  },
  {
    id: "animalia", name: "Animalia", identity: "Jennifer Starkey",
    era: "2020s", teams: ["X-Men"],
    power: "Develops animal traits to meet immediate needs, such as fins in water or wings at height.",
    roles: ["adapt", "route"], source: "https://marvel.fandom.com/wiki/Jennifer_Starkey_%28Earth-616%29",
  },
  {
    id: "bei-the-blood-moon", name: "Bei the Blood Moon", identity: "Bei the Blood Moon",
    era: "2020s", teams: ["X-Men"],
    power: "Her Doom Note carries meaning psychically and can be released as concussive sound.",
    roles: ["link", "charge"], source: "https://x-men.fandom.com/wiki/Bei_the_Blood_Moon",
  },
  {
    id: "quicksilver", name: "Quicksilver", identity: "Pietro Django Maximoff",
    era: "2020s", teams: ["X-Men"],
    power: "Runs and reacts at superhuman speeds.",
    roles: ["route", "focus"], source: "https://en.wikipedia.org/wiki/Quicksilver_(Marvel_Comics)",
  },
  {
    id: "ben-liu", name: "Ben Liu", identity: "Ben Liu",
    era: "2020s", teams: ["X-Men"],
    power: "Projects convincing psychic constructs and can give his imagined scenes physical force.",
    roles: ["adapt", "focus"], source: "https://uncannyxmen.net/glossary/characters/liu-ben",
  },
  {
    id: "greycrow", name: "Greycrow", identity: "John Greycrow",
    era: "2020s", teams: ["X-Men"],
    power: "Reconfigures machines and recovers from injuries at an accelerated rate.",
    roles: ["adapt", "restore"], source: "https://en.wikipedia.org/wiki/Greycrow",
  },
  {
    id: "justice", name: "Justice", identity: "Vance Astrovik",
    era: "2020s", teams: ["X-Men"],
    power: "Moves objects with his mind and lifts himself to fly.",
    roles: ["focus", "route"], source: "https://en.wikipedia.org/wiki/Justice_(Marvel_Comics)",
  },
  {
    id: "phoenix-force", name: "Phoenix Force", identity: "Phoenix Force",
    era: "1970s", teams: ["Other status", "Impersonators"],
    power: "A cosmic force that can inhabit hosts, alter matter and energy, and restore life.",
    roles: ["charge", "restore"], source: "https://en.wikipedia.org/wiki/Phoenix_Force",
  },
  {
    id: "binary", name: "Binary / Captain Marvel", identity: "Carol Susan Jane Danvers",
    era: "1980s", teams: ["Other status", "Honorary members"],
    power: "Absorbs and emits energy. Her Binary state channels stellar power.",
    roles: ["charge"], source: "https://en.wikipedia.org/wiki/Carol_Danvers",
  },
  {
    id: "dark-beast", name: "Dark Beast", identity: "Henry McCoy (Age of Apocalypse)",
    era: "1990s", teams: ["Other status", "Impersonators"],
    power: "An alternate Hank McCoy with exceptional strength, agility and scientific expertise.",
    roles: ["shield", "focus"], source: "https://en.wikipedia.org/wiki/Dark_Beast_(Marvel_Comics)",
  },
  {
    id: "unidentified-skrull", name: "Unidentified Skrull", identity: "Unidentified Skrull",
    era: "1990s", teams: ["Other status", "Impersonators", "Mannite rescue"],
    power: "Changes shape to impersonate Wolverine.",
    roles: ["adapt"], source: "https://marvel.fandom.com/wiki/James_Howlett_(Skrull)_(Earth-616)",
  },
  {
    id: "forgetmenot", name: "ForgetMeNot", identity: "Xabi",
    era: "2010s", teams: ["Other status"],
    power: "People lose their memory of him as soon as their attention leaves him.",
    roles: ["phase"], source: "https://en.wikipedia.org/wiki/ForgetMeNot_(Xabi)",
  },
  {
    id: "lucid", name: "Lucid", identity: "Maya Jackson",
    era: "2010s", teams: ["Other status", "Honorary members"],
    power: "Sees through solid objects.",
    roles: ["sense"], source: "https://worldofblackheroes.com/2020/08/25/lucid-character/",
  },
  {
    id: "moira-mactaggert", name: "Moira MacTaggert", identity: "Moira MacTaggert",
    era: "1980s", teams: ["Muir Island"],
    power: "Retains memories across mutant reincarnations and studies mutant genetics.",
    roles: ["restore", "sense"], source: "https://en.wikipedia.org/wiki/Moira_MacTaggert",
  },
  {
    id: "amanda-sefton", name: "Amanda Sefton", identity: "Jimaine Szardos",
    era: "1980s", teams: ["Muir Island"],
    power: "Uses sorcery and can open passages through Limbo.",
    roles: ["route"], source: "https://en.wikipedia.org/wiki/Amanda_Sefton",
  },
  {
    id: "sunder", name: "Sunder", identity: "Mark Hallett",
    era: "1980s", teams: ["Muir Island"],
    power: "Superhuman strength and endurance let him withstand punishing impacts.",
    roles: ["shield"], source: "https://en.wikipedia.org/wiki/Sunder_(comics)",
  },
  {
    id: "sharon-friedlander", name: "Sharon Friedlander", identity: "Sharon Friedlander",
    era: "1980s", teams: ["Muir Island"],
    power: "A trained nurse with magically heightened strength and reflexes.",
    roles: ["restore", "shield"], source: "https://uncannyxmen.net/node/3902",
  },
  {
    id: "thomas-tom-corsi", name: "Thomas \"Tom\" Corsi", identity: "Thomas \"Tom\" Corsi",
    era: "1980s", teams: ["Muir Island"],
    power: "Spirit magic enhanced his strength, stamina and reaction speed.",
    roles: ["shield"], source: "https://uncannyxmen.net/glossary/characters/corsi-tom",
  },
  {
    id: "alysande-stuart", name: "Alysande Stuart", identity: "Alysande Stuart",
    era: "1980s", teams: ["Muir Island"],
    power: "A human investigator and military leader who tracks unusual events.",
    roles: ["trace", "focus"], source: "https://en.wikipedia.org/wiki/Alysande_Stuart",
  },
  {
    id: "siryn", name: "Siryn", identity: "Theresa Rourke Cassidy",
    era: "1990s", teams: ["Muir Island"],
    power: "Controls sound with her voice, including flight and defensive sonic fields.",
    roles: ["route", "shield"], source: "https://en.wikipedia.org/wiki/Siryn",
  },
  {
    id: "omerta", name: "Omerta", identity: "Paul Provenzano",
    era: "2000s", teams: ["Genoshan assault"],
    power: "Has superhuman strength and a body highly resistant to injury.",
    roles: ["shield"], source: "https://en.wikipedia.org/wiki/Omerta_(comics)",
  },
  {
    id: "wraith", name: "Wraith", identity: "Hector Rendoza",
    era: "2000s", teams: ["Genoshan assault"],
    power: "Has transparent skin and can make another person's skin transparent.",
    roles: ["adapt", "sense"], source: "https://en.wikipedia.org/wiki/Wraith_(Hector_Rendoza)",
  },
  {
    id: "sunpyre", name: "Sunpyre", identity: "Leyu Yoshida",
    era: "2000s", teams: ["Genoshan assault"],
    power: "Ionizes surrounding matter into plasma and rides thermal currents to fly.",
    roles: ["charge", "route"], source: "https://uncannyxmen.net/node/34723",
  },
  {
    id: "fantomex", name: "Fantomex", identity: "Charlie-Cluster 7",
    era: "2000s", teams: ["Street team", "London X-Men"],
    power: "Creates sensory misdirection and shares a link with his external nervous system, E.V.A.",
    roles: ["adapt", "link"], source: "https://en.wikipedia.org/wiki/Fantomex",
  },
  {
    id: "e-v-a", name: "E.V.A.", identity: "E.V.A.",
    era: "2000s", teams: ["Street team"],
    power: "Fantomex’s independent external nervous system can take the form of a flying transport.",
    roles: ["route", "link"], source: "https://en.wikipedia.org/wiki/Fantomex#Powers_and_abilities",
  },
  {
    id: "beak", name: "Beak", identity: "Barnell Bohusk",
    era: "2000s", teams: ["Street team"],
    power: "Birdlike traits include talons, night vision and the ability to glide short distances.",
    roles: ["sense", "route"], source: "https://en.wikipedia.org/wiki/Barnell_Bohusk",
  },
  {
    id: "dust", name: "Dust", identity: "Sooraya Qadir",
    era: "2000s", teams: ["Street team", "X-Men in training"],
    power: "Changes into a moving cloud of sand and reforms her body.",
    roles: ["adapt", "phase"], source: "https://en.wikipedia.org/wiki/Dust_(character)",
  },
  {
    id: "celeste-cuckoo", name: "Stepford Cuckoos / Celeste", identity: "Celeste Cuckoo",
    era: "2000s", teams: ["Street team", "X-Men in training"],
    power: "Shares a telepathic network with her sisters and can take diamond form.",
    roles: ["link", "shield"], source: "https://en.wikipedia.org/wiki/Stepford_Cuckoos",
  },
  {
    id: "irma-mindee-cuckoo", name: "Stepford Cuckoos / Irma", identity: "Irma \"Mindee\" Cuckoo",
    era: "2000s", teams: ["Street team", "X-Men in training"],
    power: "Shares a telepathic network with her sisters and can take diamond form.",
    roles: ["link", "shield"], source: "https://en.wikipedia.org/wiki/Stepford_Cuckoos",
  },
  {
    id: "phoebe-cuckoo", name: "Stepford Cuckoos / Phoebe", identity: "Phoebe Cuckoo",
    era: "2000s", teams: ["Street team", "X-Men in training"],
    power: "Shares a telepathic network with her sisters and can take diamond form.",
    roles: ["link", "shield"], source: "https://en.wikipedia.org/wiki/Stepford_Cuckoos",
  },
  {
    id: "longneck", name: "Longneck", identity: "William Hanover",
    era: "2000s", teams: ["Street team"],
    power: "His mutation gave him a permanently elongated neck.",
    roles: ["adapt"], source: "https://en.wikipedia.org/wiki/Longneck_(Marvel_Comics)",
  },
  {
    id: "forearm", name: "Forearm", identity: "Marcus Tucker",
    era: "2000s", teams: ["Street team"],
    power: "His mutation gave him unusually long forearms.",
    roles: ["adapt"], source: "https://marvel-profile-database.fandom.com/wiki/Marcus_Tucker",
  },
  {
    id: "choir", name: "Choir", identity: "Irina Clayton",
    era: "2000s", teams: ["Street team"],
    power: "Multiple mouths in her neck produce a mesmerizing chorus.",
    roles: ["link"], source: "https://uncannyxmen.net/glossary/characters/choir",
  },
  {
    id: "elixir", name: "Elixir", identity: "Joshua \"Josh\" Foley",
    era: "2000s", teams: ["X-Men in training", "X-Force"],
    power: "Controls living tissue and can heal injuries or restore life.",
    roles: ["restore"], source: "https://en.wikipedia.org/wiki/Elixir_(character)",
  },
  {
    id: "hellion", name: "Hellion", identity: "Julian Keller",
    era: "2000s", teams: ["X-Men in training"],
    power: "Moves objects and himself using telekinesis.",
    roles: ["route", "focus"], source: "https://en.wikipedia.org/wiki/Hellion_(character)",
  },
  {
    id: "mercury", name: "Mercury", identity: "Cessily Kincaid",
    era: "2000s", teams: ["X-Men in training"],
    power: "Her liquid-metal body can reshape itself and resist physical damage.",
    roles: ["adapt", "shield"], source: "https://en.wikipedia.org/wiki/Mercury_(Marvel_Comics)",
  },
  {
    id: "rockslide", name: "Rockslide", identity: "Santo Vaccarro",
    era: "2000s", teams: ["X-Men in training"],
    power: "Gathers stone into a powerful body and can rebuild it from surrounding rock.",
    roles: ["restore", "shield"], source: "https://en.wikipedia.org/wiki/Rockslide_(character)",
  },
  {
    id: "surge", name: "Surge", identity: "Noriko \"Nori\" Ashida",
    era: "2000s", teams: ["X-Men in training"],
    power: "Absorbs ambient electricity and releases it in bursts or uses it to move faster.",
    roles: ["charge", "route"], source: "https://en.wikipedia.org/wiki/Surge_(Marvel_Comics)",
  },
  {
    id: "anole", name: "Anole", identity: "Victor Borkowski",
    era: "2000s", teams: ["X-Men in training"],
    power: "Changes color for camouflage, clings to walls and can regrow lost limbs.",
    roles: ["adapt", "restore"], source: "https://en.wikipedia.org/wiki/Anole_(character)",
  },
  {
    id: "blindfold", name: "Blindfold", identity: "Ruth Aldine",
    era: "2000s", teams: ["X-Men in training"],
    power: "Perceives events psychically, including glimpses of the past and possible futures.",
    roles: ["sense", "trace"], source: "https://en.wikipedia.org/wiki/Blindfold_(character)",
  },
  {
    id: "wolf-cub", name: "Wolf Cub", identity: "Nicholas Gleason",
    era: "2000s", teams: ["X-Men in training"],
    power: "Has wolf-like senses, claws, agility and endurance.",
    roles: ["sense", "trace"], source: "https://en.wikipedia.org/wiki/Wolf_Cub_(comics)",
  },
  {
    id: "graymalkin", name: "Graymalkin", identity: "Jonas Graymalkin",
    era: "2000s", teams: ["X-Men in training"],
    power: "Darkness strengthens him and increases his resilience. He can see in the dark.",
    roles: ["shield", "sense"], source: "https://en.wikipedia.org/wiki/Graymalkin",
  },
  {
    id: "cipher", name: "Cipher", identity: "Alisa Tager",
    era: "2000s", teams: ["X-Men in training"],
    power: "Becomes intangible and invisible, and can avoid ordinary sensory detection.",
    roles: ["phase"], source: "https://en.wikipedia.org/wiki/Cipher_(comics)",
  },
  {
    id: "loa", name: "Loa", identity: "Alani Ryan",
    era: "2000s", teams: ["X-Men in training"],
    power: "Passes through solid material and breaks it down in the process.",
    roles: ["phase"], source: "https://en.wikipedia.org/wiki/Loa_(comics)",
  },
  {
    id: "match", name: "Match", identity: "Ben Hammil",
    era: "2000s", teams: ["X-Men in training"],
    power: "Generates and controls fire. His head normally burns with a flame.",
    roles: ["charge"], source: "https://en.wikipedia.org/wiki/Match_(Marvel_Comics)",
  },
  {
    id: "bling", name: "Bling!", identity: "Roxanne \"Roxy\" Washington",
    era: "2000s", teams: ["X-Men in training"],
    power: "Produces diamond material that protects her skin and can be emitted as shards.",
    roles: ["shield"], source: "https://en.wikipedia.org/wiki/Bling!",
  },
  {
    id: "onyxx", name: "Onyxx", identity: "Sidney Green",
    era: "2000s", teams: ["X-Men in training"],
    power: "His stone-like body grants strength and protection from injury.",
    roles: ["shield"], source: "https://uncannyxmen.net/glossary/characters/onyxx",
  },
  {
    id: "trance", name: "Trance", identity: "Hope Abbott",
    era: "2000s", teams: ["X-Men in training"],
    power: "Projects her awareness as a mobile, intangible energy form that detects unusual energies.",
    roles: ["sense", "phase"], source: "https://uncannyxmen.net/characters/trance",
  },
  {
    id: "indra", name: "Indra", identity: "Paras Gavaskar",
    era: "2010s", teams: ["X-Men in training"],
    power: "Manifests a protective shell and shapes psionic armor.",
    roles: ["shield"], source: "https://en.wikipedia.org/wiki/Indra_(character)",
  },
  {
    id: "transonic", name: "Transonic", identity: "Laurie Tromette",
    era: "2010s", teams: ["X-Men in training"],
    power: "Flies at high speed and changes her body shape to match flight conditions.",
    roles: ["route", "adapt"], source: "https://en.wikipedia.org/wiki/Transonic_(comics)",
  },
  {
    id: "velocidad", name: "Velocidad", identity: "Gabriel Cohuelo",
    era: "2010s", teams: ["X-Men in training"],
    power: "Accelerates his personal time to move quickly, which also ages him.",
    roles: ["phase", "route"], source: "https://en.wikipedia.org/wiki/Velocidad_(comics)",
  },
  {
    id: "primal", name: "Primal", identity: "Teon Macik",
    era: "2010s", teams: ["X-Men in training"],
    power: "Enhanced instincts, physical ability and resistance to telepathic intrusion.",
    roles: ["sense", "shield"], source: "https://en.wikipedia.org/wiki/Primal_(Marvel_Comics)",
  },
  {
    id: "zero", name: "Zero", identity: "Kenji Uedo",
    era: "2010s", teams: ["X-Men in training"],
    power: "Reshapes his body into organic machinery and extends tendrils from it.",
    roles: ["adapt"], source: "https://en.wikipedia.org/wiki/Kenji_Uedo",
  },
  {
    id: "no-girl", name: "No-Girl", identity: "Martha Johansson",
    era: "2010s", teams: ["X-Men in training"],
    power: "A telepath who can communicate and influence minds without speaking.",
    roles: ["link"], source: "https://en.wikipedia.org/wiki/Martha_Johansson",
  },
  {
    id: "sebastian-hiram-shaw", name: "Sebastian Hiram Shaw", identity: "Sebastian Hiram Shaw",
    era: "2010s", teams: ["X-Men in training"],
    power: "Absorbs kinetic energy and converts it into increased physical power.",
    roles: ["charge"], source: "https://en.wikipedia.org/wiki/Sebastian_Shaw_(character)",
  },
  {
    id: "caliban", name: "Caliban", identity: "Caliban",
    era: "2000s", teams: ["X-Force"],
    power: "Senses nearby mutants and can track them by that signature.",
    roles: ["trace", "sense"], source: "https://en.wikipedia.org/wiki/Caliban_(Marvel_Comics)",
  },
  {
    id: "vanisher", name: "Vanisher", identity: "Telford Porter",
    era: "2000s", teams: ["X-Force"],
    power: "Teleports himself and can carry others with him.",
    roles: ["route"], source: "https://en.wikipedia.org/wiki/Vanisher",
  },
  {
    id: "yuriko-takiguchi", name: "Yuriko Takiguchi", identity: "Yuriko Takiguchi",
    era: "2000s", teams: ["X-Club"],
    power: "A human scientist who studies the effects of radiation on living creatures.",
    roles: ["sense", "focus"], source: "https://www.mightyavengers.net/glossary/characters/takiguchi-yuriko",
  },
  {
    id: "kavita-rao", name: "Kavita Rao", identity: "Kavita Rao",
    era: "2000s", teams: ["X-Club"],
    power: "A human geneticist who researches mutations and their effects.",
    roles: ["sense", "focus"], source: "https://en.wikipedia.org/wiki/Kavita_Rao",
  },
  {
    id: "genesis", name: "Genesis", identity: "Evan Sabahnur",
    era: "2010s", teams: ["Time-displaced X-Men"],
    power: "An Apocalypse clone who can reshape his body and project energy.",
    roles: ["adapt", "charge"], source: "https://en.wikipedia.org/wiki/Evan_Sabahnur",
  },
  {
    id: "pickles", name: "Pickles", identity: "Pickles",
    era: "2010s", teams: ["Time-displaced X-Men"],
    power: "A Bamf who teleports the team between locations.",
    roles: ["route"], source: "https://comicvine.gamespot.com/pickles/4005-124601/",
  },
  {
    id: "poison", name: "Poison", identity: "James \"Jimmy\" Hudson Jr.",
    era: "2010s", teams: ["Time-displaced X-Men"],
    power: "Jimmy Hudson heals rapidly and extends claws that he can coat in metal.",
    roles: ["restore", "shield"], source: "https://en.wikipedia.org/wiki/Jimmy_Hudson",
  },
  {
    id: "bloodstorm", name: "Bloodstorm", identity: "Ororo Munroe (alternate Earth)",
    era: "2010s", teams: ["Time-displaced X-Men"],
    power: "An alternate Ororo Munroe who combines weather control with vampiric abilities.",
    roles: ["charge", "adapt"], source: "https://en.wikipedia.org/wiki/Bloodstorm_(Ororo_Munroe)",
  },
  {
    id: "daken", name: "Daken", identity: "Akihiro",
    era: "2010s", teams: ["Time-displaced X-Men"],
    power: "Heals injuries, tracks by scent, extends claws and influences emotions with pheromones.",
    roles: ["restore", "trace"], source: "https://en.wikipedia.org/wiki/Daken",
  },
  {
    id: "gazing-nightshade", name: "Gazing Nightshade", identity: "Gazing Nightshade",
    era: "2010s", teams: ["Time-displaced X-Men"],
    power: "Her gaze induces overwhelming despair in those she looks at.",
    roles: ["link"], source: "https://en.wikipedia.org/wiki/Gazing_Nightshade",
  },
  {
    id: "old-man-logan", name: "Old Man Logan", identity: "James “Logan” Howlett (alternate future)",
    era: "2010s", teams: ["X-Men", "London X-Men"],
    power: "An older alternate Logan with regenerative healing, sharp senses and retractable claws.",
    roles: ["restore", "trace"], source: "https://en.wikipedia.org/wiki/Old_Man_Logan",
  },
];

export const roster: RosterMember[] = indexedRoster.map(member => ({
  ...member,
  teams: [...member.teams, ...fieldTeams.filter(team => team.members.includes(member.id)).map(team => team.team)],
}));
