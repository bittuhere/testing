# Third-party notices and license scope

The project-level [`LICENSE`](LICENSE) applies to original Arcade Hub software authored by bittuhere, except for components and materials identified below or otherwise accompanied by their own notices. It does **not** relicense third-party code, art, audio, fonts, trademarks, or hosted services. Preserve and follow each component's own notices and terms.

This inventory is a starting point, not a complete rights audit. Review it before redistribution or commercial use.

## Components with notices in the repository

- **Dino Runner** (`public/games/dino-runner/`): includes a BSD 3-Clause license file. Read the included `LICENSE` and source headers together; retain their notices.
- **Pac-Man cabinet** (`public/games/pacman/`): includes an MIT license and upstream attribution in its `README.md`. The Pac-Man name, characters, and related marks are not granted by that MIT license.
- **PDF.js viewer** (`public/pdfjs6/`): includes Apache License 2.0 and additional notices/licenses for fonts, CMaps, and WebAssembly components. Keep all included notice files with the viewer.
- **JavaScript packages**: direct and transitive dependencies are described by `package-lock.json` and `server/package-lock.json`. Each package retains its own license; check the installed package metadata and required notices when producing a redistributed bundle.

## Items requiring a separate rights check

- **Minecraft / Eaglercraft bundle** (`public/games/minecraft/index.html`): no accompanying license or third-party notice was found in this source audit. Confirm that you have permission to host and distribute this exact client and related assets before public launch. The proprietary license for original Arcade Hub work does not grant rights to the Minecraft/Eaglercraft bundle or related third-party assets. Minecraft and related marks belong to their respective owners; do not imply endorsement or affiliation.
- **Other game names, artwork, sound effects, fonts, and promotional images**: verify their source and reuse rights. The license of one game or asset does not cover another.
- **Remote services and fonts**: Google Fonts, Firebase/Google APIs, FormSubmit, the multiplayer host, and any advertising provider have their own terms and privacy practices. They are not covered by the repository license.

If a file has its own license or attribution, that file-specific notice takes precedence for that component. When in doubt, obtain permission or remove the component before launch.
