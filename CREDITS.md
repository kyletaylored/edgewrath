# Credits

Every third-party asset shipped with EdgeWrath is listed here with its source and license (PRD §4.7).
CC-BY assets must also be credited in-game (none so far).

## Art

| Pack | Author | Source (pinned commit) | License | Used for |
|---|---|---|---|---|
| KayKit Character Pack: Adventures 1.0 | Kay Lousberg (www.kaylousberg.com) | https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0 @ `672074b7` | CC0 1.0 | Barbarian and Sorcerer (Mage) characters and animations; sword, axe, greataxe, shield, staff models |
| KayKit Character Pack: Skeletons 1.0 | Kay Lousberg (www.kaylousberg.com) | https://github.com/KayKit-Game-Assets/KayKit-Character-Pack-Skeletons-1.0 @ `15b62b9b` | CC0 1.0 | Horde skeleton enemies and their weapons |

The files aren't committed. `pnpm assets:fetch` downloads exactly the files listed in `scripts/fetch-assets.mjs`,
records their SHA-256 hashes in `apps/client/.assets/manifest.json`, and stores each pack's `LICENSE.txt` next to
its models. `pnpm assets:upload:dev` pushes them to the R2 bucket behind `/cdn/*`.

Everything else is procedural primitives built in code (`apps/client/src/render/`): the arena, VFX, the pistol
Contraption, and a fallback character rig used whenever a model hasn't loaded.

Planned sources (to be listed above with URL and license when added):

| Pack | Source | License | Used for |
|---|---|---|---|
| Quaternius monsters | https://quaternius.com | CC0 | Goblins and the dragon (M4 uses tinted skeletons and a procedural dragon for now) |
| Kenney props / UI / SFX | https://kenney.nl | CC0 | Props, UI (sound is synthesized in-game today; Kenney clips can replace cues, D-082) |
| Poly Haven / ambientCG | https://polyhaven.com, https://ambientcg.com | CC0 | Textures, HDRIs |

## Code libraries

Runtime libraries (Babylon.js, PartyServer, PartySocket) are open source and come from npm. Each package's
license is in `node_modules`.
