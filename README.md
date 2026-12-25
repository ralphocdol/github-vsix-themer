# GitHub VSIX Themer

[![GitHub Stars](https://img.shields.io/github/stars/ralphocdol/github-vsix-themer?style=flat-square&label=GitHub&logo=github&logoColor=white)](https://github.com/ralphocdol/github-vsix-themer)
[![Greasy Fork Downloads](https://img.shields.io/greasyfork/dt/612553?logo=greasyfork&logoColor=red&style=flat-square&label=Greasy%20Fork&color=red)](https://greasyfork.org/en/scripts/612553-github-vsix-themer)

A userscript that applies VS Code color themes and file icons to GitHub.

It reads themes from VSIX packages, so you can use themes from [Open VSX](https://open-vsx.org/) (or a compatible mirror) or any direct `.vsix` URL.

![Dark](docs/screenshots/themes-dark.png)

![Light](docs/screenshots/themes-light.png)

![Icons](docs/screenshots/themes-icons.png)

## Features

- Install themes from Open VSX search (or a compatible mirror) or by pasting an Open VSX / `.vsix` link
- Applies theme colors to GitHub's light and dark modes
- Optional "Theme whole page" mode for diffs, buttons, menus, and status colors
- VS Code-style file icons in file trees and file views
- Light / Dark / Auto mode selection
- Configurable Open VSX-compatible registry URL
- Export and restore your installed themes as JSON
- Theme data is stored locally in userscript storage

## Install

1. Install a userscript manager such as [Violentmonkey](https://violentmonkey.github.io/) or Tampermonkey.
2. [Install](https://greasyfork.org/en/scripts/612553-github-vsix-themer) from Greasy Fork or the `github-vsix-themer.user.js` on [Github](https://github.com/ralphocdol/github-vsix-themer).

## Usage

1. Open GitHub.
2. Open your GitHub user menu and click **VSIX Themes**.
3. Go to the registry tab > `Browse` and install a theme, or paste an extension / `.vsix` link.
4. Select the theme for light mode, dark mode and the icon theme.
5. (Optional) Use **Registry** to set an Open VSX-compatible mirror URL.

## Notes

- This script runs locally in your browser and only changes how GitHub looks for you.
- Theme packages are fetched from the source you choose (for example Open VSX or a `.vsix` URL).
- Third-party themes and icons remain subject to their own licenses.

## License

[GPL-3.0-or-later](LICENSE)
