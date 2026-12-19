window.WarpathData = window.WarpathData || {};

window.WarpathData.skillActions = [
  {
    skill: "Acrobatics",
    trained:
      "Force benefits from no difficult terrain on round 1.",
    expert: "Force benefits from no difficult terrain on rounds 1 and 2.",
    master: "Force benefits from no difficult terrain on rounds 1 and 2 and 3.",
    legendary:
      "Force benefits from no difficult terrain or greater difficult terrain on rounds 1 and 2 and 3.",
  },
  {
    skill: "Arcana",
    trained:
      "Gain a reroll that can be used for a spell attack, forced on an enemy spell save, or used for an initiative roll.",
    expert: "Gain 2",
    master: "Gain 3",
    legendary: "Gain 5",
  },
  {
    skill: "Crafting",
    trained:
      "You gain Player Level number of total snares in lvl. (Max Snare LVL is Level-2) or spent on 5x5 terrain cubes. They are hp 5 hardness 5.",
    expert:
      "Get Player Level x2 total snare levels. Max Snare lvl is Player Level. Can reinforce a Terrain cube to double its HP for one lvl cost.",
    master:
      "Get Player Level x3 total snare levels. Max Snare level is Player Level +1. Cubes can be reinforced a third time for Hardness +2",
    legendary:
      "Get Player Level x5 total Snares. No max Snare Level. Cubes are Hardness 20 and HP 40.",
  },
  {
    skill: ["Deception", "Intimidation", "Diplomacy"],
    trained:
      "If attacker: Eliminate one scenario from the drawn pool. If defender: Draw one more scenario for the drawn pool.",
    expert:
      "If attacker: Eliminate 2 scenarios from the drawn pool. If defender: Draw 2 more scenarios for the drawn pool.",
    master:
      "If attacker: Eliminate 3 scenarios from the drawn pool. If defender: Draw 3 more scenarios for the drawn pool.",
    legendary:
      "If attacker: Eliminate 5 scenarios from the drawn pool. If defender: Draw 5 more scenarios for the drawn pool.",
  },
  {
    skill: "Medicine",
    trained:
      "Gain a reroll to be used for the recovery phase. (rerolls can be used on rerolls). Can also be used as initiative rerolls",
    expert: "Gain 2",
    master: "Gain 3",
    legendary: "Gain 5",
  },
  {
    skill: "Nature",
    trained: "Gain a reroll that can be used for an attack roll or used for an initiative roll.",
    expert: "Gain 2",
    master: "Gain 3",
    legendary: "Gain 5",
  },
  {
    skill: "Occultism",
    trained: "Gain a reroll that can be used for a skill roll, or used for an initiative roll.",
    expert: "Gain 2",
    master: "Gain 3",
    legendary: "Gain 5",
  },
  {
    skill: "Performance",
    trained: "Give all friendly units 5 temp hp",
    expert: "As previous plus give all friendly units +5 to all speeds on turn 1.",
    master: "As previous plus give all friendly units +1 to skill checks for the whole combat.",
    legendary: "As previous plus give all friendly units fast healing 5.",
  },
  {
    skill: "Religion",
    trained:
      "Gain a reroll that can be used for any saving throw roll, or used for an initiative roll.",
    expert: "Gain 2",
    master: "Gain 3",
    legendary: "Gain 5",
  },
  {
    skill: "Society",
    trained:
      "Gain a reroll that can be used for any recruitment check, or used for an initiative roll.",
    expert: "Gain 2",
    master: "Gain 3",
    legendary: "Gain 5",
  },
  {
    skill: "Stealth",
    trained:
      "Choose one unit to deploy 60 feet farther from your deployment zone, advance deployed units begin the game hidden until its turn but must be deployed where they have cover from the enemy force.",
    expert: "Same as T, advanced deploy an extra unit.",
    master: "Same as T, but advanced deploy 2 extra units.",
    legendary: "Advance deploy as many of your units as you want.",
  },
  {
    skill: "Survival",
    trained: "See the enemy warband before the recruitment phase.",
    expert:
      "See enemy warband before the enemy list before recruitment phase, your enemy recruits before you and tells you the first unit they recruit.",
    master:
      "See all of the enemy warband after they finish recruiting, then perform your recruiting.",
    legendary:
      "See all of the enemy warband after they finish recruiting, then perform your recruiting. While the enemy is recruiting you can force them to reroll recruitment checks twice.",
  },
  {
    skill: "Thievery",
    trained:
      "Before the game begins place a number of traps on the board. They are visible to the opponent but cannot be disabled or targeted without seek checks as normal. You get player LVL total level of traps.",
    expert: "You get 2x player LVL total level of traps.",
    master: "You get 3x player LVL total level of traps.",
    legendary: "You get 5x player LVL total level of traps.",
  },
];
