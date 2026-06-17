window.WarpathData = window.WarpathData || {};

window.WarpathData.campaigns = [
  {
    id: "orcs",
    name: "The Orcs",
    subtitle: "Siege of Uringen",
    summary:
      "Break a brutal orc siege on the Riverlands city of Uringen. Run optional raids, defend the walls, and assault the orc camp before reinforcements arrive on Day 6.",
    playerCount: "2+ co-op",
    missionCount: 7,
    href: "/coop/orcs/",
    pdf: "/assets/campaigns/warpath-pve-campaign-1-orcs.pdf",
    enemyImport: "/coop/orcs/enemies.txt",
    wikiLink: {
      label: "Uringen (Pathfinder Wiki)",
      url: "https://pathfinderwiki.com/wiki/Uringen",
    },
    externalLinks: [
      {
        label: "Enemy unit lists (Pathfinder Dashboard)",
        url: "https://pathfinderdashboard.com/#!",
      },
    ],
    hook:
      "Your warleaders are in a Riverlands city called Uringen. They are in the merchant square when an orcish diplomat walks into the market. Orcish diplomats have the job of doing whatever they can to get other people to try to fight the orcs — in their mind they would rather fight someone who was fighting back than have to chase people who are fleeing in terror. As he removes his hood the bustle of the townspeople freezes; in the Riverlands seeing an orc only means one thing: that there is about to be bloodshed. The tall orc yelled about how this city had been chosen for destruction. He dumped out a sack he was carrying, and out poured the heads of the eight soldiers manning Uringen's eastern outpost (about five miles outside of town). He yells \"it is the will of the rough beast that this city be destroyed. We will kill you all.\" Then he turns and starts walking back to the western city gate. When you get to the city wall you look out and see that to the west of Uringen, a mass of orc tents can be seen dotting the hillside. Uringen is protected from the east, north, and south by a thick forest full of fey. The downside is that only the west road is safe for anyone to travel in and out. You have found yourselves in a siege, for one reason or another you are going to work together to break the siege. Maybe you're going to help for a bounty, maybe you just want to leave and can't, maybe you enjoy killing orcs, or maybe you're actually a good guy.",
    overview:
      "Campaign layout: choose optional missions and assault the orc camp at any point before Day 6. Set waves of orc attacks occur on a fixed schedule — succeed at enough optional missions to prepare your force for the camp assault and final defense. ● Day 1: Choose a mission ● Day 2: Defend the first orc raid (First Hammerfall) ● Day 3: Choose a mission ● Day 4: Choose a mission ● Day 5: Choose a mission (last chance — you should probably attack the camp) ● Day 6: Orc reinforcements arrive; final assault on Uringen (Day of Broken Horns)",
    missionIds: [
      "beast-pens-sabotage",
      "send-for-help",
      "chalice-in-rain-grove",
      "claws-on-embeth-road",
      "first-hammerfall",
      "cut-head-from-horde",
      "day-of-broken-horns",
    ],
  },
];
