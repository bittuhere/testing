# Third-party notices and license scope

The complete original Arcade Hub source repository is not publicly released. This inventory describes third-party components and materials identified in the hosted site/source workspace; it is not a license for the original Arcade Hub work or for any third-party component.

The project-level [`LICENSE`](LICENSE) applies only to original Arcade Hub software authored by bittuhere and expressly covered by that notice. It does **not** relicense third-party code, games, art, audio, fonts, trademarks, or hosted services. Each third-party component remains under its own license or terms, which control that component. Preserve the component's license text, copyright notices, attribution, and other required notices when copying or redistributing that component. This inventory is informational and is not a substitute for reviewing the full applicable license.

## Components with notices in the repository

- **Dino Runner** (`public/games/dino-runner/`): includes a BSD 3-Clause license file. Read the included `LICENSE` and source headers together; retain their notices and satisfy the license conditions for any redistribution.
- **Pac-Man cabinet** (`public/games/pacman/`): includes an MIT license and upstream attribution in its `README.md`. The MIT license applies only to the covered upstream code; it does not grant rights to the Pac-Man name, characters, or related marks.
- **PDF.js viewer** (`public/pdfjs6/`): includes Apache License 2.0 and additional notices/licenses for fonts, CMaps, and WebAssembly components. Keep and follow all included component-specific notice and license files.
- **JavaScript packages**: direct and transitive dependencies are identified by `package-lock.json` and `server/package-lock.json`. Every package retains its own license. Review the exact package license and required notice text before redistributing a build or package.

## Materials needing separate rights review

- **Minecraft / Eaglercraft 26.4 bundle** (`public/games/minecraft/index.html`, `assets.epk`, `sounds.epk`; upstream `bittuhere/eaglercraft` commit `0afef0afa22bfee0776d26fbfc9a357f1812ddd5`): the inspected upstream repository did not provide an accompanying license or third-party notice for this exact client and its EPK assets. No permission is granted here to host, copy, modify, or distribute them. Confirm that you have the required rights before any further distribution. Minecraft and related marks belong to their respective owners; do not imply endorsement or affiliation.
- **Other game names, artwork, sound effects, fonts, and promotional images**: verify each item's source and reuse rights. A license for one game or asset does not cover another.
- **Remote services and fonts**: Google Fonts, Firebase/Google APIs, FormSubmit, the multiplayer host, and any advertising provider have their own terms and privacy practices. They are not covered by either the Arcade Hub project license or this notice inventory.

If a file or component contains its own license or attribution, that file-specific notice and license govern that component. When in doubt, obtain permission or remove the component before copying or redistributing it.
