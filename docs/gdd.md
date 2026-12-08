Game Design Document: Winter Quarters (Working Title)

1. Game Identity & High-Level Vision

1. Working Title & Elevator Pitch

Working Title: Winter Quarters (Alternates: Simultaneous Front, Frozen Borders, March & Thaw)

Elevator Pitch: A fast-paced, mobile-first territory control strategy game inspired by Risk, where 2 to 6 identical factions lock in lightweight orders simultaneously on shifting, weather-beaten 18th-century frontier maps—and watch every march, clash, and blizzard unfold at once.

2. Design Pillars

Simultaneous Tension (WEGO Pacing): Nobody waits 10 minutes for their turn. Every player plans privately at the same time, and all moves resolve together in a dramatic animated replay.

Light, High-Impact Decisions: Instead of sprawling, 20-step Risk turns, players manage a strict, tiny budget of orders per round. Every tap is readable on a phone screen and packed with mind-game potential.

100% Symmetrical Fairness: All factions have identical rules, units, and action budgets. Faction choice is purely cosmetic. All strategic asymmetry emerges organically from starting geography and shifting map hazards.

Living, Dynamic Maps: Inspired by Risk’s Blizzard setting and 18th-century military campaigns, the board actively mutates—rivers freeze into bridges, coastal sea lanes blockade, and blizzards seal off mountain passes.

3. Target Audience, Player Count & Session Length

Target Audience: Casual-to-midcore mobile strategy fans, board game players who love Risk, Diplomacy, or Polytopia-style quick matches, and friend groups looking for social multiplayer games.

Player Count: 2 to 6 players (supports any mix of human players and AI bots).

Session Length:

Live Quick Play (35-second turn timers): 12 to 18 minutes per match.

Asynchronous Friends Mode (12-to-24 hour turn timers): Played casually over a few days with push notifications whenever everyone locks in.

4. Theme & Tone

Light-Touch 18th-Century / Revolutionary War Inspiration: The game avoids dense historical lectures, fixed real-world borders, or rigid historical reenactments. Instead, it borrows the sensory flavor and military geography of the American Revolutionary War—woodcut cartography, brass compasses, fife-and-drum audio cues, star forts, naval blockades, and harsh winter encampments—applied to crisp, fictionalized, highly replayable maps.

Tone: Tactile, crisp, and dramatic—like moving wooden blocks and tin soldiers across an antique campaign table while a storm rolls across the glass.

2. Core Game Loop & Simultaneous Turn Structure

5. Match Setup

Lobby Configuration: Host selects player count (2–6), turn timer (Live 35s / Live 60s / Async 24h), Victory Mode, Curated Map, and active Dynamic Weather/Terrain modifiers.

Cosmetic Faction Selection: Players pick one of six distinct, high-contrast 18th-century uniform colors and regimental banners:

Continental Navy (Deep Blue & Buff)

Royal Crimson (Scarlet & White)

Hessian Emerald (Forest Green & Gold)

Bourbon Ivory (Cream & Sky Blue)

Frontier Ochre (Burnt Orange & Charcoal)

Burgundy Guard (Wine Red & Silver)

Balanced Territory Distribution:

Each player is dealt an equal number of starting territories (e.g., 4 territories each on a 24-territory map) spaced fairly across the board, with neutral garrisoned territories (1–2 neutral troops) separating starting clusters so nobody is eliminated on Turn 1.

Each player starts with an equal pool of reserve troops to place during Round 1.

6. The Simultaneous Turn Phases

Every round follows a brisk, four-step loop:

Phase 1: Forecast & Reinforce (Shared Clock — First ~10s)

Players inspect the board, check the Weather Forecast Overlay (which shows exactly which territories or borders will freeze, thaw, or open next round), and receive their round’s new reinforcements.

Phase 2: Private Order Planning (Shared Clock — Remaining Timer)

Players secretly assign their reinforcements and draw their limited movement/fortify orders on their phone.

Players can freely undo, adjust troop sliders, or redraw arrows until they hit "Lock Orders" (or the timer expires). Once all players lock in, the round advances immediately without waiting out the clock.

Phase 3: Simultaneous Resolution & Dispatch Replay (4–6 Seconds)

All players' orders are revealed simultaneously! The camera smoothly zooms out slightly to play a crisp, animated "Dispatch Replay" showing fortifications building, reinforcements arriving, arrows launching at once, mid-border collisions, and battles resolving.

Players can tap a "Replay Last Turn" button anytime during the next planning phase to re-watch what happened.

Phase 4: World Shift (2 Seconds)

Telegraphed weather and map changes take effect: blizzards sweep in, rivers freeze or crack open, sea lanes shift, and the round counter ticks forward.

7. Order Budget & Action Types

To keep turns light, fast, and effortless on a 6-inch phone screen, every player has the exact same streamlined budget each round—boiling decisions down to just Reinforce, March, or Entrench:

1. Reinforcement Placement (1 Pool — Max 2 Targets):

Players receive new troops based on territories held ($\lfloor \text{Territories} / 3 \rfloor$, minimum 3) plus any held Region/Landmark bonuses.

Anti-Teleportation Rule: Reinforcements can be split across at most 2 owned territories per round, and militia may march on the turn they arrive, as long as one troop stays behind as the garrison. (Revised Dec 2026, twice: first a reinforced territory could not march at all; then only its standing garrison could; now the militia may go too. The last change was chosen from simulated games because it brings first contact forward and shortens wars without tilting the seats: see "Armies, daily battle and things to earn" below.)

2. Tactical Orders (Maximum 3 Orders Total per Round):

Each player can issue up to 3 orders per round (plus +1 bonus order if they control a Command Arsenal landmark). Each territory can only execute 1 action per round.

Order Type A — March / Attack (Arrow): Send a chosen number of troops (leaving at least 1 behind to garrison) from an owned territory into an adjacent connected territory. (Contextual Bonus: Sending a small 1–2 troop March automatically acts as a light scouting detachment capable of crossing Flooded Marshes without needing a separate order type.)

Order Type B — Entrench / Fortify (Shield): Spend the order on an owned territory to build field earthworks for this round. That territory gains a +25% defensive combat bonus (rounded up) against all incoming attacks this round, and troops inside ignore blizzard attrition.

3. Simultaneous Resolution & Combat Rules

8. Order of Operations

Because everyone moves at once, the game engine resolves every round in a strict, deterministic sequence so outcomes always make intuitive sense:

Step 1 — Entrenchments & Reinforcements:

All Entrench orders activate first.

All newly placed Reinforcements deploy onto their target territories (fortifying borders against incoming attacks, while those reinforced territories remain locked from marching until next turn).

Step 2 — Head-On Border Collisions:

If Player A marches from Territory X $\rightarrow$ Y while Player B simultaneously marches from Territory Y $\rightarrow$ X along the exact same border, their armies meet on the border before reaching either territory.

Step 3 — Follow-Through & Standard Marches:

Troops moving into friendly owned territories transfer cleanly.

If a defender vacates Territory Y by marching toward Territory Z while Player A marches into Territory Y from Territory X (follow-through movement), Territory Y's marching army leaves cleanly first, and Player A engages only the remaining garrison left behind in Territory Y.

Step 4 — Single & Multi-Way Territory Combat:

All armies arriving at neutral or enemy territories resolve combat simultaneously.

9. Collision Edge Cases

Head-On Border Clash (A $\rightarrow$ B vs. B $\rightarrow$ A):

The two marching forces fight on the border first using standard combat math. The smaller force is wiped out; the surviving force continues into the enemy territory with its remaining troops to fight whatever garrison was left behind.

Tie on the border: Both marching armies mutually annihilate each other, leaving both original territories intact with their remaining garrisons.

Vacated Territory (Follow-Through / Musical Chairs):

Because every March must leave at least 1 garrison troop behind, vacating a territory never leaves it empty. If Player A marches out of Territory X toward Y while Player C attacks X from Z, Player A's army departs first and Player C fights the remaining garrison in X.

Simultaneous Attack on a Neutral or Third-Party Territory:

If Player A and Player B both attack Territory C (owned by Neutral or Player D) in the same round, all forces clash in a single simultaneous three-way battle:

Each side deals damage based on its modified combat power against the other factions present.

Whoever has the single largest surviving force claims Territory C.

Tie-Breaker Rule: If both attackers survive with the exact same troop count (e.g., 2 troops each after eliminating the defender), neither captures the tile—both attackers bounce back to their originating territories with 1 surviving troop each, and Territory C remains with its previous owner at 1 garrison troop.

10. Combat Math

To guarantee fairness in a simultaneous game where players cannot react mid-turn, Winter Quarters uses 100% Deterministic Combat Math (zero hidden dice rolls) paired with a live Exact Casualty Preview:

Base Combat Power: Each troop contributes 1.0 Power.

Terrain & Order Modifiers (Applied to Effective Power):

Entrenched Defender: +25% Power (minimum +1 bonus power).

Star Fort Landmark: +35% Power for the defender.

River Crossing (Unfrozen Bridge): Attackers suffer -15% Power.

Dense Woods (Ambush Terrain): Attackers sending 6+ troops suffer -1 flat troop loss before main combat resolves.

Deterministic Resolution Formula:

Total losses for each side equal the opponent’s Effective Power (rounded to the nearest whole number), resolved simultaneously.

Example: 6 Attackers (6.0 Power) attack 4 Entrenched Defenders ($4 \times 1.25 = 5.0$ Power). Both sides trade simultaneously: Defenders take 6 casualties (wiped out), Attackers take 5 casualties (1 survivor captures the territory).

Overwhelming Force (added Dec 2026): An attacking stack whose effective power is at least double the effective power it faces loses only half as many troops (rounded up). Defenders never receive this. Example: 6 attackers vs 3 unentrenched defenders lose 2 instead of 3; 8 vs 3 entrenched (power 4) lose 2 instead of 4. Even trades are unchanged, so massing for a decisive blow is rewarded and turtling no longer dominates. In AI-only simulations it roughly tripled battles per round and let 2-player games finish before round 16 about half the time (previously almost never).

UI Guarantee: When dragging an attack arrow onto a visible enemy territory, a crisp preview badge shows the exact outcome based on current visible troops (e.g., Win: +2 Left or Lose: Defender Holds with 1), leaving the mind-game tension entirely on what reinforcements, entrenchments, or marches your opponent secretly ordered.

4. Dynamic Maps, Terrain & Environmental Hazards

11. Map Structure & Scale

Territory Count: Compact, phone-friendly boards ranging from 20 territories (2–3 players) to 32 territories (4–6 players)—large enough for flanking, small enough to view without constant pinch-zooming.

Regions (Continents): Maps are grouped into 4 to 6 color-tinted geographic regions (e.g., Northern Highlands, The Tidewater, Central Valley, The Archipelago). Holding every territory in a region awards +2 to +4 bonus reinforcements per round.

Contested Neutral Landmarks (Symmetrical Objectives):

Star Fort: Grants +35% defense to whoever holds it.

Harbor Port: Connects to shifting sea lanes and grants +1 reinforcement.

Command Arsenal: Grants +1 Tactical Order slot (raising the holder’s cap from 3 orders to 4) while controlled.

12. Dynamic Map Mechanics (Inspired by 18th-Century Campaigns)

To keep turns easy to parse on mobile, launch maps feature 3 core, high-impact dynamic weather systems (plus optional Wilderness Fog as an advanced toggle):

Nor'easter Blizzards (Valley Forge Condition):

Behavior: A storm front spawns over 2–4 connected territories and drifts across the map every 2 rounds.

Effect: Frozen territories are completely sealed—no marches in or out. Any un-entrenched stack of 4+ troops inside a blizzard loses 1 troop per round to winter attrition.

Deep Freeze Rivers (Delaware Crossing Condition):

Behavior: Major rivers divide regions and normally only allow crossing at 1 or 2 narrow bridges (at a -15% attack penalty). Every 3rd or 4th round, a Deep Freeze hits.

Effect: For 1 round, the river freezes solid—every riverbank territory becomes directly connected to the territory across the water with no crossing penalty, enabling surprise mass crossings before the ice thaws and strands overextended armies.

Shifting Sea Lanes & Tidal Blockades (Yorktown & Swamp Fox Condition):

Behavior: Coastal Harbor Ports and low-lying coastal marshes connect via dotted naval/tidal routes. Every 2 rounds, shifting naval blockades and high tides rotate which coastal routes are open.

Effect: Open routes allow full marches across water/marshes; blockaded or flooded routes seal off heavy armies, allowing only light 1–2 troop scouting marches to slip through.

Wilderness Fog (Saratoga Frontier) — on by default since Dec 2026:

Behavior: On by default for every mode (Quick Play always; toggle in solo, pass & play and Friends rooms). Fog lifts for eliminated spectators and when the war ends. Thickly forested inland territories obscure exact troop numbers from players who don't border them directly (displaying Low / Med / High icons instead of exact counts), rewarding border scouting.

13. Telegraphing & Forecasting Rules

Dynamic maps only feel fair when players can outsmart them rather than get blindsided:

1-Round Advance Warning: Every environmental shift is clearly telegraphed on the map one full round before it happens.

Visual Cues: Gathering storm clouds and frost outlines appear over territories about to freeze; cracking blue ice lines show rivers about to thaw; dotted red blockade flags appear on coastal routes closing next round.

Tactical Mind Games: Knowing a river freezes next turn lets players stage troops on the riverbank this turn—which alerts observant neighbors to rush reinforcements or entrench the opposite shore.

5. Win Conditions, Pacing, Diplomacy & Anti-Stalemate Systems

14. Victory Modes

Matches end briskly through one of three selectable Victory Modes designed to minimize Free-for-All dogpiling and kingmaking:

Landmark Dominion (Default for 4–6 Player FFA): Hold 3 out of 4 central Landmarks simultaneously at the end of a resolution phase—or hold the highest Control Point score at Round 14 (1 point per territory + 3 points per Landmark held). Because landmarks are concentrated in the center, leaders cannot turtle in a corner, and rivals must contest the center rather than endlessly dogpiling one player's backline. Dominion cannot be claimed before the end of Round 4 (`LANDMARK_DOMINION_EARLIEST_ROUND`): without that floor a commander who spawns beside lightly held landmarks can win in Round 1, before any rival has had a turn to respond (this happened on The Sound & Archipelago with four players).

Conquest Threshold (Default for 2–3 Players): First player to control 65% of all playable territories (or eliminate all rivals) at the end of a resolution phase wins immediately, eliminating tedious "mop-up" rounds.

Classic Total Elimination: Traditional Risk style—be the last commander standing.

15. Non-Verbal Diplomacy & Anti-Kingmaking Rules

In a 4-to-6 player simultaneous game, silent coordination prevents frustrating chaos without enabling toxic chat or pre-arranged teaming:

Tactical Map Pings (2 per Round): During the planning phase, players can drop non-binding map pings visible to all players—such as a Crossed Swords ("Target Here"), White Flag / Olive Branch ("Truce Border"), or Warning Eye ("Watch This Front")—creating tense Diplomacy-style mind games in 35 seconds.

Anti-Kingmaking Rule: Eliminated or collapsing players cannot donate territories; if a player disconnects or abandons a match, a neutral defensive AI immediately takes over their remaining garrisons so neighbors cannot harvest free unguarded tiles. Exception for Async Friends tables, which have no clock: a dropped connection (a locked phone, a backgrounded browser) holds the seat for two minutes (`FRIENDS_RECONNECT_MS`) and the table waits; the AI steps in only if the commander is still away after that, or at once if they choose Leave.

Underdog Supply Cache: If a player drops to 2 or fewer territories while another player holds 10+, the underdog receives a one-time +3 Militia Reinforcement drop to stage a desperate counterattack.

16. Escalation Rules (Anti-Stalemate)

If a match reaches Round 12 without a winner, The Long Winter escalation triggers:

Outer edge territories permanently freeze inward on Rounds 12, 14, and 16 (like a shrinking battle-royale zone), always leaving the central Landmark ring playable. At the end of Round 16 — or immediately if no unsealed territories remain — Winter Armistice ends the match and awards victory to the highest Control Point score (1 point per territory + 3 per Landmark held; troop-count tie-breaker).

6. Mobile UI/UX & Visual Presentation

17. Art Direction & Map Readability

Visual Style: Clean, modern vector interpretation of an 18th-century engraved parchment campaign map—warm cream/parchment landmasses, muted sage/ochre region tints, deep Prussian-blue ink coastlines, and crisp compass-rose flourishes.

High-Contrast Readability: Terrain textures stay subtle underneath bold, flat-shaded territory borders and large circular Troop Medallions (colored with the player's regimental color and crisp white numerals) so the board state is readable at a glance on a 6-inch phone screen.

Weather Overlays: Stylized animated snowflakes, drifting cloud shadows, shimmering ice textures over frozen rivers, and animated rolling waves on active coastal lanes.

18. Touch Ergonomics

One-Handed Portrait or Landscape Support: Designed primarily for comfortable one-handed portrait play on phones (map in the upper 75%, compact order bar and Lock-In button in the thumb zone at the bottom), with full landscape support for tablets.

Two-Tap or Drag-and-Release Orders:

Tap an owned territory $\rightarrow$ tap an adjacent territory to draw a clean, curved Order Arrow displaying the exact deterministic combat preview.

A compact Troop Slider Pill pops up right under your thumb (All, Half, -1, +1) so splitting stacks takes half a second.

Double-tap an owned territory to assign an Entrench (Shield) order.

Order Counter Pips: Three prominent wax-seal or musket-ball icons at the bottom of the screen show remaining orders (3/3 $\rightarrow$ 0/3), turning into a bold "LOCK IN ORDERS" button once ready.

19. Audio & Feedback

Tactile Soundscape:

Planning: Crisp paper rustles, wooden block clicks, and wax-seal stamps when locking orders.

Dispatch Replay: Snare drum rolls as arrows launch, rhythmic marching boots, cracking ice when crossing frozen rivers, cannon volleys and musket crackles on clashes, and howling wind when a blizzard sweeps across the board.

Haptic Feedback: Subtle phone vibrations when locking in orders, when a blizzard freezes your border, and when a major battle resolves.

7. Multiplayer, Modes & Replayability

20. Game Modes

Ranked / Casual Quick Play: Drop into a 4-player live match with 35-second simultaneous turns. Fast, tense, 15-minute sessions.

Async Friends Table: Create a private room with a 4-digit invite code. Players take their turns whenever they have a spare minute during the day; as soon as the final player locks in, everyone gets a push notification to watch the round replay.

Pass & Play (Local Tabletop Mode): Hand one phone around the table! A privacy curtain screen appears between players ("Pass phone to Red Commander — Tap to Reveal Map") so friends on a road trip or at a restaurant can play together offline.

Solo Skirmish vs. AI: Practice against 1–5 AI commanders with distinct behavioral personalities (Cautious Entrencher, Aggressive Raider, Weather Opportunist) using identical symmetrical rules.

21. Curated Map Pool & Randomized Hazard Seeds

Rather than relying on unpredictable procedural map geometry that can create unfair spawns, Winter Quarters focuses on hand-balanced curated maps paired with Randomized Dynamic Hazard Seeds so every match feels fresh without sacrificing competitive fairness:

Curated Launch Map Pool (8 Hand-Balanced Layouts):

Twin Rivers: Two broad valleys split by a freezing central river.

The Sound & Archipelago: Island clusters connected by shifting naval blockades.

Appalachian Ridge: Narrow mountain passes prone to Nor'easter blizzards.

Tidewater Peninsula: Coastal hubs backed by flood-prone coastal marshes.

Star-Fort Crossroads: Open central plains built around 4 contested landmarks.

Hudson Narrows: A tight vertical corridor ideal for 2-player duels.

Chesapeake Bay: Split peninsulas where controlling Harbor Ports unlocks flanking sea lanes.

The Frozen Frontier: A wide 32-territory basin built for 6-player chaos.

Randomized Weather & Landmark Seeds: Every match generates a shareable Hazard Seed that randomizes where initial blizzards form, which rivers freeze on which cycle, and which coastal sea lanes open first—preventing memorized openings while keeping map geography balanced.

Custom Match Mutators: Just like Risk’s Blizzard toggle, custom lobbies let players toggle individual conditions on or off (Blizzards, Freezing Rivers, Shifting Blockades, Wilderness Fog, and Long Winter Escalation).

Map pool revision (Dec 2026)

The first eight grid-built boards are retired from the picker (still loadable for tests). The pool is now six painted maps, built by core-sim/maps/atlas.mjs from sketches in atlas-maps.mjs: The Crossing (2), Horseshoe Bay (2), Three Sisters (2-3), Iron Pass (2), Four Winds (2, 4) and Great Lake (2, 3, 6). Rivers are real water: territories on opposite banks only connect at a bridge, or everywhere along the river during a Deep Freeze. Each map is painted exactly symmetric, so seats are equal by construction.

Landmark Dominion now needs more than half the landmarks on the map (never fewer than three), so maps with many landmarks are not won by sitting on the nearest three.

Two columns that meet on a bridge no longer both take the river penalty; it cancelled out and let equal stacks "tie" with a survivor each.

## AI, tutorial, replay and online revision (Dec 2026)

- **AI levels.** Recruit is the original one-order-at-a-time scorer. Captain and General use
  the strategist (`core-sim/src/ai/strategist.ts`): it improves a plan one order at a time and
  plays each version out with the real round resolver against guesses at what rivals will do.
  General tests against three rival behaviours and guards against the worst. Under Wilderness
  Fog the strategist plans from what its seat can see. `scripts/ai-ladder.ts` measures the
  levels against each other; `scripts/ai-tune.ts` compares two sets of settings.
- **Tutorial.** A guided first battle on The Crossing against a Recruit, fog off, fixed
  weather. The coach card (`client/src/ui/Coach.tsx`) is driven by what the player has done,
  not by a script.
- **Replay.** One continuous playout in the order things happen. Militia land and trenches
  are dug first. Then every march is drawn at once and its column steps out of its territory,
  whose count drops by what left. The arrows stay on the map and each column waits on its
  arrow until its own beat, when it carries on from where it stands; the arrow goes as the
  march resolves, so what is still drawn is what is still to come. Each fight has its own
  beat with the camera on it, and the replay ends on a tally of ground taken and troops lost.
- **Online.** Tables and waiting rooms are saved to `DATA_DIR/tables.json` (default
  `~/.local/share/frost`) about once a second and restored at start, so a deploy no longer
  ends a war. Friends seats are held for 72 hours. After a minute away, anyone at the table
  may ask the AI to cover the absent commander's round. Arriving with the room code after the
  war has begun seats you where a commander is missing and retires the old device's key.

## Feel, campaign and staying power revision (Dec 2026)

- **Score and wind.** `client/src/game/music.ts` synthesises the music in the browser as a
  run of songs. Each song is written from the date and its place in that day's running order
  (saved under `frost-song`), so a day never repeats one: it gets its own key, mode, metre,
  tempo, progressions, themes and lead instrument, and runs
  about five minutes, with a few seconds of wind before the next. Songs take seven styles in turn (hymn, march, harp ballad, reel, music box, waltz,
  lament), which differ in what sits under the tune (held strings, oom-pah chords, a drone or
  nothing), in pace and in percussion, so neighbours are never the same kind of piece. Every
  song is played by the
  same layers (strings, bass, lead, harp figure, and for the replay a fife, a field drum and
  low strings). A mood (`menu`, `planning`, `replay`, `victory`,
  `defeat`) only changes the mix, so the replay tightens the same piece. A wind bed rises with
  the weather on the board. Sound and music have separate switches in the match menu.
- **The living board.** Open rivers flow, a Deep Freeze turns them to ice as it arrives,
  blizzard snow drifts across the tiles it seals, captured land changes colour as a wash, and
  a canvas over the map (`ui/Atmosphere.tsx`) carries snowfall and cloud shadow. One switch
  ("Moving weather and water") turns all of it off; reduced-motion users never see it.
- **Campaign.** The Winter War (`client/src/game/campaign.ts`) is eight solo battles on the
  six maps, each unlocked by winning the one before. Any win is bronze; silver and gold are
  round targets taken from simulated games. The last battle is a General with a two-troop
  head start on every camp.
- **Record.** `client/src/game/profile.ts` keeps battles, wins, streak, medals, a rank and
  the last thirty matches on the device.
- **Online rating.** A device identifies itself with a random key it keeps; the server stores
  only a hash. A finished war between two or more identified people is rated as Elo between
  every pair (`server/src/ratings.ts`, saved to `DATA_DIR/ratings.json`). Ratings show on the
  scoreboard and the change shows on the result screen.
- **Notifications and install.** Friends tables can send a web push when a round opens, when
  you are the last commander owed, and when the war ends (`server/src/push.ts`; signing keys
  in `DATA_DIR/vapid.json`). Subscriptions may only point at the real browser push services.
  The home screen offers Install where the browser supports it, and explains the iPhone route.
- **Loading and access.** The retired maps no longer ship to the browser and the match
  screen loads as its own file, so the first load is about half what it was. A menu switch
  gives every army its own token shape for players who cannot rely on colour.

## Armies, daily battle and things to earn (Dec 2026)

Every number in this section comes from AI-against-AI games run by the scripts in
`core-sim/scripts/`; rerun them after any rules change.

- **Army doctrines.** Each of the six armies has one passive trait (`core-sim/src/doctrine.ts`).
  There are no once-a-war powers: a trait is always on, and combat, income, order validation,
  the forecast and the AI all read it from the same table.

  | Army | Trait | Effect |
  | --- | --- | --- |
  | Continental Navy | Marines | Attacks over a bridge, frozen river or sea lane are 25% stronger, with no bridge penalty |
  | Crimson | Volley Fire | Half losses when attacking at 1.3× the defence instead of 2× |
  | Hessians | Drilled Lines | Digging in adds 45% to defence instead of 25% |
  | Bourbon | Royal Purse | Raises militia as if holding one more territory |
  | Frontier | Rangers | One more order a round |
  | Burgundy Guard | Shock Columns | Attacks are 18% stronger |

  Measured with `faction-balance.ts` at Captain level, every pair of armies in both seats:
  two players, 1,800 games: Navy 49%, Crimson 53%, Hessians 50%, Bourbon 48%, Frontier 52%,
  Guard 48% (even is 50%). Four players, 480 games: 22% to 27% (even is 25%). Three players,
  720 games: 28% to 37% (even is 33%). Against an army with no trait each one wins 54% to 56%
  (`trait-strength.ts`), so a trait matters without deciding the war. Single maps swing more
  than the average: up to about 13 points for one army on one map. Traits tried and dropped:
  a higher militia floor (won 68%), siege against works and woodcraft (both too weak to feel).
  The AI ladder still holds with traits on: General beats Captain 80%, Captain beats Recruit 99%.
- **Militia march the round they arrive** (`RULES.militiaMarch`). Chosen with
  `opening-balance.ts`, 288 games a variant, traits off:

  | Variant | First contact (round) | War length (rounds) | Second seat wins | Stronger AI wins |
  | --- | --- | --- | --- | --- |
  | As it was | 4.2 | 14.2 | 45% | 72% |
  | **Militia may march** | **3.6** | **11.9** | **47%** | **78%** |
  | 8 troops to start | 4.1 | 12.9 | 46% | 69% |
  | 4 troops to start | 4.6 | 13.8 | 42% | 73% |
  | Militia floor of 4 | 4.1 | 14.9 | 50% | 80% |
  | Militia floor of 5 | 4.2 | 16.5 | 46% | 81% |
  | March + floor of 4 | 3.5 | 13.6 | 51% | 83% |
  | March + 8 to start | 3.6 | 12.3 | 43% | 70% |

  Only the first change was adopted: it is the one that makes the opening faster and the war
  shorter while keeping the seats close and rewarding the better player more.
- **Campaign medals** were re-measured under these rules with `campaign-targets.ts` (a General
  in the player's seat, as every army in turn): gold is the round count it beats about one win
  in four, silver about two in three.
- **Daily battle** (`client/src/game/daily.ts`, `server/src/daily.ts`). The UTC date picks the
  map, the table size (2 to 4), the rivals' level, fog, the weather seed and the army everyone
  commands. A device's first attempt of the day counts, and starting it spends it; later games
  are practice. The result (won, rounds, territories held) goes to `POST /daily`, which keeps
  the first result per hashed device key per day and returns the standings: winners by fewest
  rounds, then the defeated by land held. Results are reported by the page and taken on trust,
  so the board is for bragging, not prizes. The streak counts days in a row with the counted
  battle fought to the end, win or lose.
- **Things to earn** (`client/src/game/rewards.ts`). Thirteen titles and seven token rings,
  unlocked by campaign battles, gold medals, wins, win streaks, daily streaks and online
  rating. The title shows beside the commander's name on the daily standings; the ring is
  drawn round the player's own tokens and, for now, only that player sees it. The name on
  the standings is chosen in the record sheet.
- **Match journal** (`client/src/net/journal.ts`, `server/src/journal.ts`). Each solo, shared
  or live match sends `start`, then `end` (won or lost, round, medal) or `quit` (the round it
  was left on) to `POST /log`, with the kind of game, map, battle, AI level and army, and a
  random id made up for that one match. No device key, name or rating is sent. Lines are
  appended to `DATA_DIR/journal.jsonl` (capped at 20 MB); `npm run journal -w server` prints
  where games are abandoned, by mode and round. There is a switch in the record sheet to turn
  it off. Friends tables are not journalled: they are opened and closed for days.

## Cards (Dec 2026)

Numbers below come from `core-sim/scripts/card-balance.ts` (General against Captain, both
seats) and from `faction-balance.ts --cards`; rerun them after any rules change.

- **What a card is.** A one-shot advantage (`core-sim/src/cards.ts`). Hands are public: every
  commander can see what the others hold. A card is played in secret with the round's orders,
  at most one a round, and turned face up at the start of the dispatch (`EVENT_CARD`). A hand
  holds two; a third pushes out the oldest. There are no dice: which card comes next is a
  shuffle fixed by the match seed, and the Cards tab names it in advance.

  | Card | Played on | Effect |
  | --- | --- | --- |
  | Levy | Your territory | 3 militia arrive there before anyone marches |
  | Sappers | Your territory, with the march leaving it | That column ignores trenches and star fort walls |
  | Bombardment | An enemy territory next to yours | Its garrison loses 2 troops before fighting |
  | Ambush | Your territory | Each column attacking it loses 2 troops first |
  | Redoubt | Your territory | It is dug in and defends as a star fort this round |
  | Rearguard | Your territory | If it falls, half the garrison retreats to a neighbour |
  | Guides | Your territory, with the march leaving it | Crosses thin river ice and blockaded sea lanes at full strength; no bridge penalty, no woods ambush |
  | Forced March | Your territory, with the march leaving it | The column may pass through one territory you hold to reach land two steps away |
  | Winter Stores | Your territory | No losses to the cold there this round, and its troops may march out of the snow |
  | Spies | Your territory | Next round you see every garrison's true strength through the fog |

  Spies are only dealt at tables with fog, and Winter Stores only where blizzards or the Long
  Winter are on (`deckOf`). Night Crossing from the first proposal is folded into Guides.
- **How cards are earned** (`RULES.cardSource`, one line to change). Five ways were played out
  with the first seven cards, 720 two-player games each. "Skill" is how often the General
  beats the Captain; "to leader" is cards drawn by the winner minus the loser; "comebacks" is
  wars won by whoever trailed after round 4.

  | Way of earning | Rounds | Skill | Cards played each | To leader | Comebacks |
  | --- | --- | --- | --- | --- | --- |
  | No cards | 11.5 | 77% | 0 | 0 | 16% |
  | Landmarks pay cards | 12.2 | 80% | 1.79 | +0.22 | 19% |
  | Everyone draws every 3rd round | 11.8 | 80% | 1.14 | −0.10 | 18% |
  | Draw on conquest | 11.0 | 79% | 1.37 | +0.40 | 19% |
  | Only the trailing commander draws | 12.2 | 83% | 0.97 | −2.49 | 22% |
  | **Everyone draws, trailing commander draws a second** | **11.9** | **82%** | **1.54** | **−0.56** | **18%** |

  With four players landmark cards went to the leader by +2.67 and conquest by +1.28, which
  feeds a runaway. With all ten cards and the AI planning marches around them, the adopted
  rule measures: two players 12.0 rounds, skill 81%, 2.03 cards played each, −0.74 to leader,
  22% comebacks; three players 22.9 rounds (20.8 without cards), −0.53; four players 36.4
  rounds (36.1 without), +0.07.
- **A card uses one of the round's orders** (`RULES.cardCostsOrder`). Simulated both ways:
  free cards gave the same war length, skill and comebacks to within two points, so the cost
  stays for the decision it asks of the player.
- **Balance with cards on.** Armies, Captain level: two players, 1,800 games, 49% to 51%;
  three players, 720 games, 29% to 37% (even is 33%); four players, 480 games on Four Winds,
  22% to 24% with the Hessians at 32% (even is 25%). The AI ladder holds: General beats
  Captain 80%, Captain beats Recruit 99%, General beats Recruit 100%.
- **Who plays what.** Share of plays in two-player games: Levy 20%, Guides 18%, Ambush 14%,
  Forced March 12%, Bombardment 11%, Sappers 11%, Winter Stores 6%, Redoubt 4%, Rearguard 4%.
  (Spies need fog, which the tournament tables leave off.) Before the AI learned to plan a
  march around a card, Levy, Ambush and Bombardment were four fifths of all plays.
- **The AI.** General and Captain try each card on the finished plan and also on marches only
  the card makes possible (`cardOpenings`). The Recruit plays its oldest card wherever it
  obviously fits, without weighing the round.
- **Forecast.** The march forecast counts the player's own drafted card: Sappers, Guides, a
  Forced March route and levied troops. It cannot know a rival's card.
- **Switch.** Cards are on by default (`mutators.cards`) and can be turned off at setup, solo
  or online. The tutorial hands the player a Levy and teaches it in round 2.
- **Campaign medals** were re-measured with cards on (`campaign-targets.ts`, 30 seeds):
  Iron Pass 8/11, Three Sisters 10/15, Four Winds 14/15, Great Lake 12/15, The General 6/9.
