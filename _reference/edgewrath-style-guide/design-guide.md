# EdgeWrath UI Field Guide

**Version:** 0.1 (design exploration)  
**Status:** Exploratory baseline, not final production specification  
**Audience:** Designers, developers, code-generation agents, UI implementation agents

## Product and UI intent
EdgeWrath is a browser 1v1 fighting game with tabletop-RPG humor. Players choose from five classes and fight other players or waves of skeletons and goblins in a sun-baked colosseum. Each hit rolls a d20; a natural 20 is critical and a natural 1 is a harmless fumble. Either hand can equip any item, from swords and shields to gnomish contraptions. Combat should feel serious and readable; humor belongs in item names, descriptions, blessings and incidental copy, not in the layout or control labels.

**UI objective:** a tidy, warm character sheet with margin doodle character, but simpler and achievable with reusable flat SVG and CSS primitives. In matches, arena and player readability come first. Menus overlay the live 3D scene.

## Direction / recommended baseline
Use **Classic Shield (01)** for the health anchor, **Minimalist (03)** for the stamina and rage bars, and **Banner Ribbon (02)** for wave/class announcements. Combine them with flat outlines, a warm limited palette and restrained heraldic iconography. The other styles are alternate component treatments or situational accents, not a mandate to mix nine systems.

## Nine directions

1. **Classic Shield** — Shield-shaped HP display paired with plain horizontal bars. Strong fantasy signal; reusable vector silhouette. Recommended core HUD direction.
2. **Banner Ribbon** — Flat ribbon for wave, class, round or milestone announcements. Keep folds as simple polygons. Best for transient announcements.
3. **Minimalist** — Numbers, labels, icons and bars do most of the work. Fantasy comes from type and icon choices, not frame ornament. Best for small screens and competitive readability.
4. **Ornate Crest** — Crest with limited crown/laurel/star details. Reserve for special states, rewards, prestige or rare identity moments.
5. **Tavern Sign** — Chunky panel silhouette and friendly asymmetry. Suggest rustic material with shapes only; avoid textures. Useful in casual menus and secondary panels.
6. **Arcane** — Minimal HUD plus one restrained magic accent (e.g. violet/blue). Reserve glow and accent colors for magical status/effects.
7. **Heraldic** — Symmetry, crowned shield and ribbon. More formal tournament identity; suitable for PvP/tournament framing.
8. **Compact** — Small anchor silhouette (diamond, circle or angled block), minimal labels, tight bar rows. Optimize for dense HUD layouts and scaling.
9. **Playful** — Broad friendly shapes and limited impact marks. Use for reward, humor, emote or feedback moments; avoid making core combat UI irregular.

## Color tokens

| Token | Hex | Intended usage |
|---|---|---|
| Crimson | `#A52D32` | HP, banners, active states, danger/attention |
| Gold | `#E9B64B` | Rage, highlights, rewards, active accents |
| Ink | `#211B19` | Dark surfaces, outlines, primary text |
| Cream | `#F3E3C3` | Light surfaces, text on dark backgrounds |
| Muted | `#78665A` | Secondary labels, inactive UI |
| Success green (optional) | `#567A50` | Recovery/success state, only if needed |

Contrast and readability take priority. Avoid relying on color alone for status. Consider color-blind-friendly shapes, labels, patterns or icons where needed.

## Typography
- **Display and large numerals:** Spectral, weights 600–800; Georgia/serif fallback. For very small or high-speed numeric values, DM Sans Bold can replace it.
- **UI/body:** DM Sans, weights 400–700; Arial/sans fallback. Labels and controls should be short, sentence case and clear.
- **Meta/keycaps:** DM Mono, weights 400–500; monospace fallback. Use for small metadata, key labels, ammo counts and technical labels, not paragraphs.
- Web font loading is optional; always provide local/system fallbacks.

## Shape, stroke and construction
- Flat fills, no gradients by default.
- Bold 2–3 px outlines at 1× scale (adjust for screen density and scaling).
- Use clipped corners, shields and ribbons consistently and sparingly.
- Avoid textures, elaborate bevels, ornate multi-stroke frames and individually illustrated components.
- Decorative iconography must be optically centered and share a consistent stroke weight.
- Small shadow only when needed to separate overlay from arena.
- Favor SVG paths and polygons plus CSS layout, typography and progress fills.

### Implementation recipe
A typical component should use:
- one reusable SVG silhouette or CSS shape;
- one outline;
- at most 0–2 small decorative motifs;
- CSS typography and progress-fill layers;
- clear state styling for hover, focus, selected, disabled and low/critical status.

## Component guidance

### Player vitals
- HP: Shield silhouette, large number, `HP` label. Consider crimson fill.
- Stamina: horizontal bar with label and numeric value. Keep distinct from HP.
- Rage: horizontal bar, gold fill, label and optional icon. Keep distinct from stamina.
- Use shapes/labels as well as color to communicate values.

### Wave / class banner
- Flat ribbon or clipped rectangle, crimson or ink surface, cream text.
- Wave number primary; class secondary.
- Keep decorative stars/crown minimal.

### Enemy / target health
- Compact horizontal bar, enemy name, optional icon (skull/portrait) and target indicator.
- Avoid ornamental frames that compete with player vitals.

### D20 / combat feedback
- D20 icon is a signature motif for rolls, damage, critical hits, blessings and status.
- Normal hits should be restrained. Criticals may use a larger D20, impact rays or a ribbon.
- Do not obstruct the player or enemy during the hit.

### Item hand slots
- LMB and RMB as consistent keycap/label anchors.
- Item icon, clipped name and optional ammo count.
- Names can be humorous; controls and visual hierarchy stay conventional.

### Controls panel
- Hideable, neutral, low-contrast panel.
- Keycaps share width and typography.
- Concise verbs; include all essential actions but avoid cluttering play area.

### Blessing selection
- Overlay the live arena with dark neutral panel, title and three equally readable options.
- Each option includes icon, title, short description and selection key.
- Make focus and selected state obvious. Use text as well as color.

## Icon and imagery direction
- Single-color or two-color vector symbols; bold silhouette and consistent stroke.
- Designed to remain recognizable at 20–28 px.
- Icon themes: sword, shield, heart, lightning, crown, d20, skull, potion, snack, boot, target.
- Simplified geometric silhouette art; no painterly HUD art.
- UI imagery is symbolic and small. The 3D arena is the spectacle.
- Humor in item names, blessings, flavor copy and combat callouts; controls and layout remain straightforward.

## Layout and interaction principles
1. Arena-first: avoid covering the central combat read.
2. Readable at speed: HP, damage, target and controls should be immediately legible.
3. Vector-first: scalable, editable, composable, low-cost to implement.
4. Fantasy flavor: tabletop, heraldry and medieval motifs in moderation.
5. Humorous writing: combat presentation remains straight-faced.
6. Consistency: build component families, not bespoke screens.
7. Accessible states: keyboard focus, selection, disabled and hover states; contrast; reduced motion support.

## Avoid
- Wood, parchment or metal textures as core UI assets.
- Heavy bevels, simulated material effects, complex flourishes and ornamental borders everywhere.
- Neon/glow as the default; keep arcane accents limited.
- Joke controls, unclear labels, or humor that harms readability.
- Overlapping the center of the arena with permanent UI.
- Color-only status communication.

## Reference assets in this guide
- `assets/variation-exploration.png` — nine-style exploration poster and token overview.
- `assets/vector-hud-reference.png` — simplified flat-vector HUD concept reference.
- `assets/ornate-hud-reference.png` — earlier ornate exploration; reference only, not production direction.

## Agent instructions
When generating or implementing EdgeWrath UI, use this guide as the primary design reference. Prioritize the recommended baseline and token values. Produce components from SVG/CSS primitives, not raster mockup reproductions. Keep layout, controls and copy readable; only use more ornamental treatments for explicitly special moments. If a design choice is not specified here, prefer the simpler vector implementation. See `tokens.json` for machine-readable token values and `llms.txt` for a concise agent entry point.
