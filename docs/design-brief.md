# EdgeWrath: brief for interface design

## The game in one paragraph

EdgeWrath is a browser 1v1 fighting game with a tabletop-RPG sense of humor. You build a character from five
classes: Barbarian, Sorcerer, Bard, Paladin and Rogue. You fight other players or waves of skeletons and goblins
in a sun-baked colosseum while a crowd watches from the stands. Every hit rolls a d20: a natural 20 is a critical
hit, and a natural 1 is a harmless fumble. Each hand holds one item, any item fits either hand, and the armory runs
from swords and shields to gnomish Contraptions: pistols, blunderbusses and a flamethrower called The Bad Idea.
Fights are short, readable and a little absurd. It plays with mouse and keyboard or a gamepad, on desktop, in the
browser.

## Tone

Played straight, written funny. The game takes its combat seriously: clear wind-ups, fair parries, real numbers.
The jokes live in the names and the copy, never in the layout. Think of a well-kept character sheet with someone's
doodles in the margins: tidy, warm and confident, with personality in the details.

## Who plays

Players who like a skill-based duel but don't want a fighting-game input manual. They read tooltips, compare
gear and care about their character's build. Sessions are a few matches long. The interface has to work at a
glance mid-fight and reward a closer look in the menus.

## Where interfaces appear

- **In a match (the HUD).** Your health, stamina and class resource; the opponent's health; the round timer and
  round wins; your two hand slots; ammo; a crosshair. Moments flash over the action: crits, parries, a d20 popup.
  The rule is that the arena comes first. Anything always on screen has to earn its place, and how-to text belongs
  behind a toggle.
- **Between matches (the menus).** These sit over a live 3D backdrop: the colosseum, or your character on a
  turntable. They cover the main menu, character creation (class, trait, colors, Sorcerer magic school), gear
  (armor plus four quick-swap sets of two hands), the shop and blacksmith, the skill tree, and a mode picker (Training,
  Duel, Online, Horde).
- **Horde mode.** A wave counter, boss arrivals, and a pick of one of three blessings between waves. That pick is a
  big moment and should feel like one.
- **The field guide.** A long reading page at `/docs` covering classes, items, abilities and blessings.

## Visual language already in place

These are the current rules. Push past them where it helps.

- **Color.** Warm-ink near-black surfaces and warm off-white text. One red accent for primary actions and the
  current selection. Gold is reserved for the d20, crits and blessings. Green and red only mean good and bad.
- **Type.** Bricolage Grotesque for the interface, Fraunces for big titles, JetBrains Mono for numbers.
- **Signature details.**
  - Numbers sit in boxed "score" fields with a small label underneath, like a character sheet.
  - Items are loot cards with an icon tile and a tilted metal-tier stamp (Iron, Steel, Silversteel, Starmetal).
  - Fighters get a nameplate under them.
- **Icons.** One line-icon set, and no emoji.
- **Copy.** Sentence case, short labels, no exclamation marks. Jokes go in names and flavor text: "Stick of
  Questionable Arcana", "Dinner Plate of Warding".

## Constraints

- **Input.** Everything must be usable with a gamepad (D-pad focus and A to confirm) as well as a mouse. Button
  prompts switch between keyboard, Xbox and PlayStation glyphs.
- **Screens.** Desktop first, readable at 1280×720 and up. Panels stack on narrow windows. Touch controls are out
  of scope for now.
- **Readability.** The 3D scene is busy: a sand floor, a crowd and effects. HUD elements need their own backing and
  must not fight the action for attention.
- **Performance.** Everything is HTML/CSS over a WebGL canvas, so favor lightweight effects. No full-screen blur,
  and nothing that animates constantly.

## Open design problems worth exploring

1. **A HUD that stays out of the way.** It should be compact, legible over bright sand, and clear about which hand
   does what. Reloads, Big Head Mode and other blessings, and burning or chilled status should read at a glance.
2. **The blessing pick and the run summary.** Make horde progression feel like loot.
3. **Gear and loadouts.** Four quick-swap sets of two hands each, two-handed items that fill both hands, and
   proficiency warnings. Show it without a spreadsheet.
4. **The crit moment.** The d20 is the brand. How big should a natural 20 feel?
5. **The field guide.** Turn it from a reference page into something people browse for fun.
