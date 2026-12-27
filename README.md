# GitHub VSIX Themer

[![GitHub Stars](https://img.shields.io/github/stars/ralphocdol/github-vsix-themer?style=for-the-badge&label=GitHub&logo=github&logoColor=white)](https://github.com/ralphocdol/github-vsix-themer)
[![Greasy Fork Downloads](https://img.shields.io/greasyfork/dt/612553?logo=greasyfork&logoColor=red&style=for-the-badge&label=Greasy%20Fork&color=red)](https://greasyfork.org/en/scripts/612553-github-vsix-themer)
![Greasy Fork Version](https://img.shields.io/greasyfork/v/612553?style=for-the-badge&label=Version&color=green&logo=git)

A userscript that applies VS Code color themes and file icons to GitHub.

It reads themes from VSIX packages, so you can use themes from [Open VSX](https://open-vsx.org/), a supported `.vsix` link, or a local `.vsix` file.

![Dark](docs/screenshots/themes-dark.png)

![Light](docs/screenshots/themes-light.png)

![Icons](docs/screenshots/themes-icons.png)

## Features

- Install themes from Open VSX search, by pasting an extension / `.vsix` link, or by uploading a local `.vsix` file
- Applies theme colors to GitHub's light and dark modes
- Optional "Theme whole page" mode for diffs, buttons, menus, and status colors
- VS Code-style file icons in file trees and file views
- Light / Dark / Auto mode selection
- Export and restore your installed themes as JSON
- Theme data is stored locally in userscript storage

## Install

1. Install a userscript manager such as [Violentmonkey](https://violentmonkey.github.io/) or Tampermonkey.
2. [Install](https://greasyfork.org/en/scripts/612553-github-vsix-themer) from Greasy Fork or the `github-vsix-themer.user.js` on [Github](https://github.com/ralphocdol/github-vsix-themer).

## Usage

1. Open GitHub.
2. Open your GitHub user menu and click **VSIX Themes**.
3. Go to the Library tab > `Browse` and install a theme, or use the form to paste an extension / `.vsix` link or **Upload** a local `.vsix` file.
4. Select the theme for light mode, dark mode and the icon theme.

## Notes

- This script runs locally in your browser and only changes how GitHub looks for you.
- Only sources in the `@connect` directives near the top of `github-vsix-themer.user.js` are accepted; the ⓘ icon in the link box shows them.
- Advanced users can change the `REGISTRY` constant near the top of `github-vsix-themer.user.js` (and the `@connect` directives) to use a different Open VSX-compatible mirror. There is no fallback if it is set incorrectly.
- Third-party themes and icons remain subject to their own licenses.

## License

[GPL-3.0-or-later](LICENSE)
