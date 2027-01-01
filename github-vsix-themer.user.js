// ==UserScript==
// @name         GitHub VSIX Themer
// @namespace    https://github.com/ralphocdol/github-vsix-themer
// @version      2.5.0
// @description  Apply VS Code color themes and file icons to GitHub from Open VSX or .vsix files.
// @author       Ralph
// @license      GPL-3.0-or-later
// @match        https://github.com/*
// @match        https://gist.github.com/*
// @require      https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// @connect      open-vsx.org
// @connect      github.com
// @connect      release-assets.githubusercontent.com
// @connect      objects.githubusercontent.com
// @connect      raw.githubusercontent.com
// @connect      openvsx.eclipsecontent.org
// @inject-into  content
// ==/UserScript==

(() => {
  'use strict';

  const REGISTRY = 'https://open-vsx.org';

  const connects = [...(globalThis.GM_info?.scriptMetaStr || '').matchAll(/^\s*\/\/\s*@connect\s+(\S+)/gm)].map(m => m[1]);
  const allowedHost = host => !connects.length || connects.some(c => c.startsWith('*') ? host.endsWith(c.slice(1)) : host === c);
  const version = globalThis.GM_info?.script?.version || '';
  const style = document.createElement('style');
  document.documentElement.append(style);
  let icons = null;
  let mode = GM_getValue('mode', 'auto');
  let preview = null;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const effective = () => mode === 'auto' ? (system.matches ? 'dark' : 'light') : mode;
  const activeEff = () => preview?.eff || effective();
  const slot = item => item.type === 'icon' ? 'icon' : `color-${item.variant}`;
  const hasData = item => !item.removed && GM_getValue(`data:${item.id}`) !== undefined;
  let status = () => {};

  const request = (url, responseType, onprogress) => new Promise((resolve, reject) => {
    const { hostname } = new URL(url);
    if (!allowedHost(hostname)) return reject(new Error(`Unsupported source: ${hostname}`));
    GM_xmlhttpRequest({
      method: 'GET', url, responseType, onprogress,
      onload: r => r.status < 300 ? resolve(r.response) : reject(new Error(`HTTP ${r.status} for ${url}`)),
      onerror: () => reject(new Error(`Could not reach ${url}`)),
    });
  });

  const registryHost = () => new URL(REGISTRY).hostname;

  async function vsixInfo(input) {
    const url = new URL(input.trim());
    const m = url.pathname.match(/^\/extension\/([^/]+)\/([^/]+)(?:\/([^/]+))?/);
    if (!m) return { download: url.href };
    const info = await request(`${url.origin}/api/${m.slice(1).filter(Boolean).join('/')}`, 'json');
    return { download: info.files.download, icon: info.files?.icon, timestamp: info.timestamp, verified: info.verified };
  }

  const parseJsonc = text => JSON.parse(text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, s) => s || '')
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, s) => s || ''));

  const resolvePath = (base, rel) => decodeURIComponent(new URL(rel, `https://x/${base}`).pathname.slice(1));

  function readJson(zip, path) {
    if (!zip[path]) throw new Error(`Missing ${path} in the VSIX`);
    return parseJsonc(fflate.strFromU8(zip[path]));
  }

  function readTheme(zip, path, depth = 0) {
    const theme = readJson(zip, path);
    const parent = theme.include && depth < 5 ? readTheme(zip, resolvePath(path, theme.include), depth + 1) : {};
    return {
      colors: { ...parent.colors, ...theme.colors },
      tokenColors: [...(parent.tokenColors || []), ...(Array.isArray(theme.tokenColors) ? theme.tokenColors : [])],
    };
  }

  function themeCss({ colors, tokenColors }) {
    const pick = (...keys) => keys.map(k => colors[k]).find(Boolean);
    const token = (...targets) => {
      for (const target of targets) {
        let best, length = 0;
        for (const rule of tokenColors) {
          const color = rule.settings?.foreground;
          if (!color || !rule.scope) continue;
          for (const scope of [rule.scope].flat().flatMap(s => s.split(',')).map(s => s.trim())) {
            if ((target === scope || target.startsWith(`${scope}.`)) && scope.length >= length) {
              best = color;
              length = scope.length;
            }
          }
        }
        if (best) return best;
      }
    };
    const bg = pick('editor.background');
    const muted = pick('sideBar.background', 'editorWidget.background') || bg;
    const fg = pick('editor.foreground', 'foreground');
    const dim = pick('descriptionForeground', 'editorLineNumber.foreground') || fg;
    const accent = pick('textLink.foreground', 'focusBorder', 'button.background');
    const border = pick('panel.border', 'sideBar.border', 'editorGroup.border', 'contrastBorder') || muted;
    const header = ['titleBar.activeBackground', 'titleBar.activeForeground'].every(key => colors[key]);
    const primary = colors['button.background'] && colors['button.foreground'];
    const secondary = colors['button.secondaryBackground'] && colors['button.secondaryForeground'];
    const vars = {
      '--bgColor-default': bg,
      '--bgColor-muted': muted,
      '--bgColor-inset': pick('input.background') || muted,
      '--overlay-bgColor': pick('menu.background', 'editorWidget.background') || muted,
      '--fgColor-default': fg,
      '--fgColor-muted': dim,
      '--fgColor-accent': accent,
      '--bgColor-accent-emphasis': pick('button.background') || accent,
      '--borderColor-default': border,
      '--borderColor-muted': border,
      '--header-fgColor-default': header ? colors['titleBar.activeForeground'] : fg,
      '--header-fgColor-logo': header ? colors['titleBar.activeForeground'] : fg,
      '--button-default-bgColor-rest': secondary ? colors['button.secondaryBackground'] : muted,
      '--button-default-fgColor-rest': secondary ? colors['button.secondaryForeground'] : fg,
      '--button-primary-bgColor-rest': primary ? colors['button.background'] : undefined,
      '--button-primary-fgColor-rest': primary ? colors['button.foreground'] : undefined,
      '--button-primary-bgColor-hover': primary ? pick('button.hoverBackground', 'button.background') : undefined,
      '--fgColor-onEmphasis': primary ? colors['button.foreground'] : undefined,
      '--underlineNav-borderColor-active': pick('tab.activeBorderTop', 'tab.activeBorder') || accent,
      '--color-prettylights-syntax-comment': token('comment'),
      '--color-prettylights-syntax-constant': token('constant.numeric', 'constant'),
      '--color-prettylights-syntax-entity': token('entity.name.function', 'entity.name'),
      '--color-prettylights-syntax-entity-tag': token('entity.name.tag'),
      '--color-prettylights-syntax-keyword': token('keyword.control', 'keyword', 'storage.type'),
      '--color-prettylights-syntax-string': token('string.quoted', 'string'),
      '--color-prettylights-syntax-variable': token('variable.other', 'variable'),
      '--color-prettylights-syntax-storage-modifier-import': token('variable.other', 'variable') || fg,
    };
    const mix = (color, amount) => color && `color-mix(in srgb,${color} ${amount}%,transparent)`;
    const green = pick('gitDecoration.addedResourceForeground', 'terminal.ansiGreen') || '#2da44e';
    const red = pick('gitDecoration.deletedResourceForeground', 'errorForeground', 'terminal.ansiRed') || '#cf222e';
    const yellow = pick('editorWarning.foreground', 'terminal.ansiYellow') || '#bf8700';
    const hover = pick('list.hoverBackground') || mix(fg, 10);
    const extra = {
      '--fgColor-link': accent,
      '--fgColor-success': green,
      '--fgColor-danger': red,
      '--fgColor-attention': yellow,
      '--bgColor-success-muted': mix(green, 15),
      '--bgColor-danger-muted': mix(red, 15),
      '--bgColor-attention-muted': mix(yellow, 15),
      '--bgColor-accent-muted': mix(accent, 15),
      '--bgColor-neutral-muted': mix(fg, 12),
      '--borderColor-accent-emphasis': accent,
      '--overlay-borderColor': border,
      '--button-default-borderColor-rest': border,
      '--button-default-bgColor-hover': hover,
      '--control-bgColor-rest': pick('input.background') || muted,
      '--control-bgColor-hover': hover,
      '--control-transparent-bgColor-hover': hover,
      '--selection-bgColor': pick('editor.selectionBackground'),
      '--diffBlob-additionLine-bgColor': pick('diffEditor.insertedLineBackground') || mix(green, 15),
      '--diffBlob-additionNum-bgColor': mix(green, 25),
      '--diffBlob-additionWord-bgColor': pick('diffEditor.insertedTextBackground') || mix(green, 35),
      '--diffBlob-deletionLine-bgColor': pick('diffEditor.removedLineBackground') || mix(red, 15),
      '--diffBlob-deletionNum-bgColor': mix(red, 25),
      '--diffBlob-deletionWord-bgColor': pick('diffEditor.removedTextBackground') || mix(red, 35),
      '--diffBlob-hunkLine-bgColor': mix(accent, 12),
      '--diffBlob-hunkNum-bgColor-rest': mix(accent, 25),
    };
    const rule = set => `:root,[data-color-mode],[data-light-theme],[data-dark-theme]{${Object.entries(set)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}:${v}!important`)
      .join(';')}}`;
    return { base: rule(vars), extra: rule(extra), swatch: [bg, fg, accent, green, red] };
  }

  function dataUri(bytes, path) {
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    const mime = path.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
    return `data:${mime};base64,${btoa(binary)}`;
  }

  function readIcons(zip, path) {
    const theme = readJson(zip, path);
    const images = {};
    for (const [id, def] of Object.entries(theme.iconDefinitions || {})) {
      if (!def.iconPath) continue;
      const file = resolvePath(path, def.iconPath);
      if (zip[file]) images[id] = dataUri(zip[file], file);
    }
    if (!Object.keys(images).length) throw new Error('Font-based icon themes are not supported');
    const lower = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const maps = ['fileNames', 'fileExtensions', 'folderNames', 'folderNamesExpanded'];
    const variant = over => {
      const result = { languageIds: { ...theme.languageIds, ...over.languageIds } };
      for (const key of ['file', 'folder', 'folderExpanded']) result[key] = over[key] || theme[key];
      for (const key of maps) result[key] = { ...lower(theme[key]), ...lower(over[key]) };
      return result;
    };
    return { images, dark: variant({}), light: variant(theme.light || {}) };
  }

  const basePage = source => source.replace(/^(https?:\/\/[^/?#]+\/extension\/[^/?#]+\/[^/?#]+).*$/i, '$1');
  const owner = source => basePage(source).toLowerCase();
  const extensionPage = e => `${REGISTRY}/extension/${e.namespace}/${e.name}`;
  const iconKey = source => `icon:${owner(source)}`;
  const sourceIcon = (source, fallback) => (source ? GM_getValue(iconKey(source), fallback) : fallback) || undefined;
  const fullDate = timestamp => {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
  };
  const ownedBy = source => GM_getValue('items', []).filter(i => i.source
    ? owner(i.source) === owner(source)
    : owner(source).startsWith(`${REGISTRY}/extension/`)
      && i.id.toLowerCase().startsWith(`${owner(source).split('/').slice(-2).join('.')}:`));

  function removeItems(doomed) {
    const ids = new Set(doomed.map(i => i.id));
    for (const item of doomed) {
      GM_deleteValue(`data:${item.id}`);
      if (GM_getValue(slot(item)) === item.id) GM_deleteValue(slot(item));
    }
    const items = GM_getValue('items', []).filter(i => !ids.has(i.id));
    GM_setValue('items', items);
    for (const item of doomed) {
      if (item.source && !items.some(i => i.source && owner(i.source) === owner(item.source))) GM_deleteValue(iconKey(item.source));
    }
  }

  function removeVariant(item) {
    GM_deleteValue(`data:${item.id}`);
    if (GM_getValue(slot(item)) === item.id) GM_deleteValue(slot(item));
    const items = GM_getValue('items', []);
    const index = items.findIndex(i => i.id === item.id);
    if (index >= 0) items[index] = { ...items[index], removed: true };
    GM_setValue('items', items);
  }

  const readBytes = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Uint8Array.from(atob(reader.result.split(',')[1]), c => c.charCodeAt(0)));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

  async function importVsix(input, activate = false, progress = () => {}) {
    const local = input instanceof File;
    if (local && !/\.vsix$/i.test(input.name)) throw new Error('Not a VSIX: expected a .vsix file');
    const url = local ? null : new URL(input.trim());
    if (url && !allowedHost(url.hostname)) throw new Error(`Unsupported source: ${url.hostname}`);
    const source = local ? `file:${input.name}` : url.href;
    const owned = new Set(ownedBy(source).map(i => i.id));
    status('');
    const meta = local ? {} : await vsixInfo(source);
    if (meta.verified === false && !owned.size) {
      const name = source.replace(/^https?:\/\/[^/?#]+\/extension\//, '') || 'This extension';
      if (!confirm(`${name} is not verified on ${registryHost()}.\n\nInstall it anyway?`)) throw new Error('Install cancelled');
    }
    const bytes = local ? await readBytes(input) : new Uint8Array(await request(meta.download, 'arraybuffer', e => {
      if (e.lengthComputable) progress(`Installing… ${Math.round(e.loaded / e.total * 100)}%`);
    }));
    if (activate) progress('Applying…');
    await new Promise(resolve => setTimeout(resolve, 50));
    let zip;
    try {
      zip = fflate.unzipSync(bytes);
    } catch {
      throw new Error('Not a VSIX: invalid ZIP archive');
    }
    if (!zip['extension/package.json']) throw new Error('Not a VSIX: missing extension/package.json');
    const pkg = readJson(zip, 'extension/package.json');
    const nls = zip['extension/package.nls.json'] ? readJson(zip, 'extension/package.nls.json') : {};
    const name = s => {
      const value = nls[String(s).replace(/^%|%$/g, '')] ?? s;
      return value?.message ?? value;
    };
    const iconPath = pkg.icon && resolvePath('extension/', pkg.icon);
    let icon = iconPath && zip[iconPath] ? dataUri(zip[iconPath], iconPath) : undefined;
    if (!icon && meta.icon) {
      try { icon = dataUri(new Uint8Array(await request(meta.icon, 'arraybuffer')), meta.icon); } catch { /* ignore */ }
    }
    if (icon) GM_setValue(iconKey(source), icon);
    const items = GM_getValue('items', []);
    const errors = [];
    let added = 0;
    const applied = new Set();
    const entries = [
      ...(pkg.contributes?.themes || []).map(t => ({
        ...t, type: 'color', variant: ['vs', 'hc-light'].includes(t.uiTheme) ? 'light' : 'dark',
      })),
      ...(pkg.contributes?.iconThemes || []).map(t => ({ ...t, type: 'icon' })),
    ];
    for (const entry of entries) {
      const label = name(entry.label || entry.id);
      try {
        const path = resolvePath('extension/', entry.path);
        const id = `${pkg.publisher}.${pkg.name}:${entry.type}:${label}`;
        const index = items.findIndex(i => i.id === id);
        if (owned.has(id) && items[index]?.removed) {
          owned.delete(id);
          continue;
        }
        if (!owned.has(id) && items.some(i => i.id === id)) throw new Error('Already installed from another link. Remove it first.');
        const data = entry.type === 'color' ? themeCss(readTheme(zip, path)) : readIcons(zip, path);
        const item = { id, label, type: entry.type, variant: entry.variant, source, extension: name(pkg.displayName) || pkg.name, version: pkg.version };
        if (meta.timestamp) item.timestamp = meta.timestamp;
        GM_setValue(`data:${id}`, data);
        if (index < 0) items.push(item);
        else {
          const { icon: _, removed: __, ...prev } = items[index];
          items[index] = { ...prev, ...item };
        }
        added++;
        owned.delete(id);
        if (activate && !applied.has(slot(item))) {
          GM_setValue(slot(item), id);
          applied.add(slot(item));
        }
      } catch (e) {
        errors.push(`${label}: ${e.message}`);
      }
    }
    GM_setValue('items', items);
    if (!errors.length && entries.length) removeItems(items.filter(i => owned.has(i.id)));
    if (!entries.length) throw new Error('This extension has no color or icon themes');
    status([`Installed ${added}`, ...errors].join('\n'), !errors.length);
  }

  const languages = {
    js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', jsx: 'javascriptreact',
    tsx: 'typescriptreact', py: 'python', rs: 'rust', md: 'markdown', sh: 'shellscript', yml: 'yaml',
    yaml: 'yaml', html: 'html', css: 'css', json: 'json', c: 'c', h: 'c', cpp: 'cpp', go: 'go',
    java: 'java', rb: 'ruby', php: 'php', xml: 'xml', toml: 'toml', lua: 'lua',
  };

  function iconFor(name, isFolder, open) {
    const set = icons[activeEff()];
    const key = name.split('/').pop().toLowerCase();
    if (isFolder) {
      const id = (open && set.folderNamesExpanded[key]) || set.folderNames[key]
        || (open && set.folderExpanded) || set.folder;
      return icons.images[id];
    }
    let id = set.fileNames[key];
    const parts = key.split('.');
    for (let i = 1; !id && i < parts.length; i++) id = set.fileExtensions[parts.slice(i).join('.')];
    id ||= set.languageIds[languages[parts.at(-1)]] || set.file;
    return icons.images[id];
  }

  function paintIcons() {
    if (!icons) return;
    const selector = 'svg.octicon-file, svg.octicon-file-directory-fill, svg.octicon-file-directory-open-fill';
    for (const svg of document.querySelectorAll(selector)) {
      const row = svg.closest('[role="treeitem"], tr, .Box-row');
      if (!row) continue;
      const label = row.matches('[role="treeitem"]')
        ? row.querySelector('[class*="TreeView-item-content-text"]')
        : row.querySelector('a[href*="/blob/"], a[href*="/tree/"]');
      const name = label?.textContent.trim();
      if (!name) continue;
      const src = iconFor(name, !svg.classList.contains('octicon-file'), svg.classList.contains('octicon-file-directory-open-fill'));
      let img = svg.nextElementSibling?.matches('img.vsix-icon') ? svg.nextElementSibling : null;
      if (!src) {
        img?.remove();
        svg.style.display = '';
        continue;
      }
      if (!img) {
        img = document.createElement('img');
        img.className = 'vsix-icon';
        img.width = img.height = 16;
        img.alt = '';
        svg.after(img);
      }
      if (img.getAttribute('src') !== src) img.src = src;
      svg.style.display = 'none';
    }
  }

  function enforce() {
    const root = document.documentElement;
    const current = activeEff();
    const wanted = { 'data-color-mode': current, 'data-light-theme': 'light', 'data-dark-theme': 'dark' };
    for (const [key, value] of Object.entries(wanted)) {
      if (root.getAttribute(key) !== value) root.setAttribute(key, value);
    }
    const link = document.querySelector(`link[data-color-theme="${current}"]`);
    if (link?.dataset.href && !link.getAttribute('href') && !document.querySelector(`link[data-vsix-theme="${current}"]`)) {
      const own = document.createElement('link');
      own.rel = 'stylesheet';
      own.href = link.dataset.href;
      own.dataset.vsixTheme = current;
      root.append(own);
    }
    if (!style.isConnected) root.append(style);
  }

  function apply() {
    const eff = activeEff();
    const color = preview?.color !== undefined ? preview.color : GM_getValue(`color-${eff}`);
    const icon = preview?.icon !== undefined ? preview.icon : GM_getValue('icon');
    const stored = (color && GM_getValue(`data:${color}`)) || '';
    const css = typeof stored === 'string' ? stored : stored.base + (GM_getValue('full', true) ? stored.extra : '');
    const gistHeader = css && location.hostname === 'gist.github.com'
      ? '.Header{background-color:var(--bgColor-muted)!important}.Header .Header-link,.Header .Header-button{color:var(--fgColor-default)!important}'
      : '';
    style.textContent = `:root{color-scheme:${eff}}${css}${gistHeader}`;
    const data = icon && GM_getValue(`data:${icon}`);
    icons = data ? (data.dark ? data : { images: data.images, dark: data, light: data }) : null;
    enforce();
    document.querySelectorAll('img.vsix-icon').forEach(img => {
      img.previousElementSibling.style.display = '';
      img.remove();
    });
    paintIcons();
  }

  function migrate() {
    const items = GM_getValue('items', []);
    for (const item of items) {
      if (item.type !== 'color' || item.variant) continue;
      const stored = GM_getValue(`data:${item.id}`, '');
      const hex = String(stored.base ?? stored).match(/--bgColor-default:#([0-9a-f]{6})/i)?.[1];
      const light = hex && [0, 2, 4].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0) > 382;
      item.variant = light ? 'light' : 'dark';
      if (GM_getValue('color') === item.id) GM_setValue(slot(item), item.id);
    }
    GM_setValue('items', items);
    GM_deleteValue('color');
  }

  const element = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  function swatches(item) {
    const data = GM_getValue(`data:${item.id}`, '');
    const keys = ['bgColor-default', 'fgColor-default', 'fgColor-accent', 'fgColor-success', 'fgColor-danger'];
    const css = typeof data === 'string' ? data : `${data.base || ''}${data.extra || ''}`;
    const colors = data.swatch?.length >= keys.length ? data.swatch
      : keys.map(key => css.match(new RegExp(`--${key}:([^;!}]+)`))?.[1]);
    const [bg, ...dots] = colors
      .map((color, i) => ({ color, key: keys[i] }))
      .filter(({ color }) => color);
    const box = element('b', { className: 'vsix-swatches' });
    if (bg) box.style.background = bg.color;
    if (dots[0]) box.style.color = dots[0].color;
    box.append(...dots.map(({ color, key }) => {
      const dot = element('em');
      if (key) dot.dataset.key = key;
      dot.style.background = color;
      return dot;
    }));
    return box;
  }

  function iconSamples(item) {
    const data = GM_getValue(`data:${item.id}`);
    if (!data?.images) return null;
    const set = data.dark || data;
    const picks = ['license'];
    for (const map of ['fileExtensions', 'fileNames', 'languageIds']) {
      for (const key of ['markdown', 'html', 'css', 'py', 'go', 'json', 'rs']) {
        if (set[map]?.[key]) picks.push(set[map][key]);
      }
    }
    const seen = new Set();
    const srcs = [];
    for (const id of picks) {
      const src = id && data.images[id];
      if (!src || seen.has(src)) continue;
      seen.add(src);
      srcs.push(src);
      if (srcs.length === 4) break;
    }
    if (!srcs.length) return null;
    return element('b', { className: 'vsix-samples', title: 'Preview icons' }, ...srcs.map(src => element('img', { src, alt: '', loading: 'lazy' })));
  }

  // SVG icons from GitHub Octicons (MIT), copyright GitHub, Inc.
  const trashIcon = '<svg viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M11 1.75V3h2.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H5V1.75C5 .784 5.784 0 6.75 0h2.5C10.216 0 11 .784 11 1.75ZM4.496 6.675l.66 6.6a.25.25 0 0 0 .249.225h5.19a.25.25 0 0 0 .249-.225l.66-6.6a.75.75 0 0 1 1.492.149l-.66 6.6A1.748 1.748 0 0 1 10.595 15h-5.19a1.75 1.75 0 0 1-1.741-1.575l-.66-6.6a.75.75 0 1 1 1.492-.15ZM6.5 1.75V3h3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25Z"/></svg>';
  const downloadIcon = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 2v8M4.5 7 8 10.5 11.5 7M3 14h10"/></svg>';
  const externalLinkIcon = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M3.75 2h3.5a.75.75 0 0 1 0 1.5h-3.5a.25.25 0 0 0-.25.25v8.5c0 .138.112.25.25.25h8.5a.25.25 0 0 0 .25-.25v-3.5a.75.75 0 0 1 1.5 0v3.5A1.75 1.75 0 0 1 12.25 14h-8.5A1.75 1.75 0 0 1 2 12.25v-8.5C2 2.784 2.784 2 3.75 2Zm6.854-1h4.146a.25.25 0 0 1 .25.25v4.146a.25.25 0 0 1-.427.177L13.03 4.03 9.28 7.78a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042l3.75-3.75-1.543-1.543A.25.25 0 0 1 10.604 1Z"/></svg>';
  const syncIcon = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M1.705 8.005a.75.75 0 0 1 .834.656 5.5 5.5 0 0 0 9.592 2.97l-1.204-1.204a.25.25 0 0 1 .177-.427h3.646a.25.25 0 0 1 .25.25v3.646a.25.25 0 0 1-.427.177l-1.38-1.38A7.002 7.002 0 0 1 1.05 8.84a.75.75 0 0 1 .656-.834ZM8 2.5a5.487 5.487 0 0 0-4.131 1.869l1.204 1.204A.25.25 0 0 1 4.896 6H1.25A.25.25 0 0 1 1 5.75V2.104a.25.25 0 0 1 .427-.177l1.38 1.38A7.002 7.002 0 0 1 14.95 7.16a.75.75 0 0 1-1.49.178A5.5 5.5 0 0 0 8 2.5Z"/></svg>';
  const checkIcon = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"/></svg>';
  const pencilIcon = '<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M11.013 1.427a1.75 1.75 0 0 1 2.474 0l1.086 1.086a1.75 1.75 0 0 1 0 2.474l-8.61 8.61c-.21.21-.47.364-.756.445l-3.251.93a.75.75 0 0 1-.927-.928l.929-3.25c.081-.286.235-.547.445-.758l8.61-8.61Zm.176 4.823L9.75 4.81l-6.286 6.287a.25.25 0 0 0-.064.108l-.558 1.953l1.953-.558a.25.25 0 0 0 .108-.064Zm1.238-3.763a.25.25 0 0 0 0-.354L10.811 3.75l1.439 1.44l1.263-1.263a.25.25 0 0 0 0-.354Z"/></svg>';

  const kindMeta = {
    light: { label: 'Light', icon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 12a4 4 0 1 1 0-8 4 4 0 0 1 0 8Zm0-1.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Zm5.657-8.157a.75.75 0 0 1 0 1.061l-1.061 1.06a.749.749 0 0 1-1.275-.326.749.749 0 0 1 .215-.734l1.06-1.06a.75.75 0 0 1 1.06 0Zm-9.193 9.193a.75.75 0 0 1 0 1.06l-1.06 1.061a.75.75 0 0 1-1.061-1.06l1.06-1.061a.75.75 0 0 1 1.061 0ZM8 0a.75.75 0 0 1 .75.75v1.5a.75.75 0 0 1-1.5 0V.75A.75.75 0 0 1 8 0ZM3 8a.75.75 0 0 1-.75.75H.75a.75.75 0 0 1 0-1.5h1.5A.75.75 0 0 1 3 8Zm13 0a.75.75 0 0 1-.75.75h-1.5a.75.75 0 0 1 0-1.5h1.5A.75.75 0 0 1 16 8Zm-8 5a.75.75 0 0 1 .75.75v1.5a.75.75 0 0 1-1.5 0v-1.5A.75.75 0 0 1 8 13Zm3.536-1.464a.75.75 0 0 1 1.06 0l1.061 1.06a.75.75 0 0 1-1.06 1.061l-1.061-1.06a.75.75 0 0 1 0-1.061ZM2.343 2.343a.75.75 0 0 1 1.061 0l1.06 1.061a.751.751 0 0 1-.018 1.042.751.751 0 0 1-1.042.018l-1.06-1.06a.75.75 0 0 1 0-1.06Z"/></svg>' },
    dark: { label: 'Dark', icon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.598 1.591a.749.749 0 0 1 .785-.175 7.001 7.001 0 1 1-8.967 8.967.75.75 0 0 1 .961-.96 5.5 5.5 0 0 0 7.046-7.046.75.75 0 0 1 .175-.786Zm1.616 1.945a7 7 0 0 1-7.678 7.678 5.499 5.499 0 1 0 7.678-7.678Z"/></svg>' },
    icons: { label: 'Icons', icon: '<svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M1.5 3.25c0-.966.784-1.75 1.75-1.75h2.5c.966 0 1.75.784 1.75 1.75v2.5A1.75 1.75 0 0 1 5.75 7.5h-2.5A1.75 1.75 0 0 1 1.5 5.75Zm7 0c0-.966.784-1.75 1.75-1.75h2.5c.966 0 1.75.784 1.75 1.75v2.5a1.75 1.75 0 0 1-1.75 1.75h-2.5A1.75 1.75 0 0 1 8.5 5.75Zm-7 7c0-.966.784-1.75 1.75-1.75h2.5c.966 0 1.75.784 1.75 1.75v2.5a1.75 1.75 0 0 1-1.75 1.75h-2.5a1.75 1.75 0 0 1-1.75-1.75Zm7 0c0-.966.784-1.75 1.75-1.75h2.5c.966 0 1.75.784 1.75 1.75v2.5a1.75 1.75 0 0 1-1.75 1.75h-2.5a1.75 1.75 0 0 1-1.75-1.75ZM3.25 3a.25.25 0 0 0-.25.25v2.5c0 .138.112.25.25.25h2.5A.25.25 0 0 0 6 5.75v-2.5A.25.25 0 0 0 5.75 3Zm7 0a.25.25 0 0 0-.25.25v2.5c0 .138.112.25.25.25h2.5a.25.25 0 0 0 .25-.25v-2.5a.25.25 0 0 0-.25-.25Zm-7 7a.25.25 0 0 0-.25.25v2.5c0 .138.112.25.25.25h2.5a.25.25 0 0 0 .25-.25v-2.5a.25.25 0 0 0-.25-.25Zm7 0a.25.25 0 0 0-.25.25v2.5c0 .138.112.25.25.25h2.5a.25.25 0 0 0 .25-.25v-2.5a.25.25 0 0 0-.25-.25Z"/></svg>' },
  };

  function exportBackup(activeOnly = false) {
    const message = activeOnly
      ? 'Export only your active themes as a backup file? Other themes will be marked as removed.'
      : 'Export your themes and settings as a backup file?';
    if (!confirm(message)) return;
    const items = GM_getValue('items', []);
    const inUse = item => GM_getValue(slot(item)) === item.id;
    const icons = {};
    const clean = items.map(item => {
      const icon = item.source ? sourceIcon(item.source, item.icon) : undefined;
      if (icon) icons[owner(item.source)] = icon;
      const { icon: _, ...rest } = item;
      if (activeOnly && !inUse(item)) return { ...rest, removed: true };
      return rest;
    });
    const exportedAt = new Date();
    const backup = {
      app: 'github-vsix-themer',
      timestamp: exportedAt.toISOString(),
      items: clean,
      ...(Object.keys(icons).length ? { icons } : {}),
      data: Object.fromEntries(items.flatMap(i => {
        if (activeOnly && !inUse(i)) return [];
        const data = GM_getValue(`data:${i.id}`);
        return data === undefined ? [] : [[i.id, data]];
      })),
      settings: Object.fromEntries(['mode', 'full', 'icon', 'color-light', 'color-dark']
        .map(key => [key, GM_getValue(key)]).filter(([, value]) => value !== undefined)),
    };
    const p2 = n => String(n).padStart(2, '0');
    const fileStamp = `${exportedAt.getFullYear()}${p2(exportedAt.getMonth() + 1)}${p2(exportedAt.getDate())}${p2(exportedAt.getHours())}${p2(exportedAt.getMinutes())}${p2(exportedAt.getSeconds())}`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
    const link = element('a', { href: url, download: `github-vsix-themes-${fileStamp}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function restoreBackup(file, clean = false) {
    const backup = JSON.parse(await file.text());
    if (backup.app !== 'github-vsix-themer' || !Array.isArray(backup.items)) throw new Error('Not a themes backup file');
    const settingsKeys = ['mode', 'full', 'icon', 'color-light', 'color-dark'];
    const oldItems = GM_getValue('items', []);
    const items = clean ? new Map() : new Map(oldItems.map(i => [i.id, i]));
    const dataWrites = new Map();
    const iconWrites = new Map();

    for (const item of backup.items) {
      const data = backup.data?.[item.id];
      if (data !== undefined) dataWrites.set(item.id, data);
      else if (!clean) continue;
      const icon = item.icon || backup.icons?.[item.source ? owner(item.source) : ''];
      if (icon && item.source) iconWrites.set(owner(item.source), icon);
      const { icon: _, ...rest } = item;
      items.set(item.id, item.source ? rest : item);
    }

    if (clean) {
      const keepOwners = new Set([...items.values()].filter(i => i.source).map(i => owner(i.source)));
      for (const item of oldItems) {
        if (!dataWrites.has(item.id)) await GM_deleteValue(`data:${item.id}`);
        if (item.source && !keepOwners.has(owner(item.source))) await GM_deleteValue(iconKey(item.source));
      }
      for (const item of backup.items) {
        if (!dataWrites.has(item.id)) await GM_deleteValue(`data:${item.id}`);
      }
      for (const key of settingsKeys) {
        if (backup.settings?.[key] === undefined) await GM_deleteValue(key);
      }
      await GM_deleteValue('color');
      await GM_deleteValue('checks');
    }

    for (const [id, data] of dataWrites) await GM_setValue(`data:${id}`, data);
    for (const [key, icon] of iconWrites) await GM_setValue(iconKey(key), icon);
    const restoredItems = [...items.values()];
    await GM_setValue('items', restoredItems);
    for (const [key, value] of Object.entries(backup.settings || {})) await GM_setValue(key, value);

    // Some managers serve a stale in-memory value cache immediately after a
    // large write burst; read back and rewrite anything missing before the UI
    // re-renders, so a page reload is not required.
    for (const [id, data] of dataWrites) {
      if (GM_getValue(`data:${id}`) === undefined) await GM_setValue(`data:${id}`, data);
    }
    if (GM_getValue('items', []).length !== restoredItems.length) await GM_setValue('items', restoredItems);

    mode = GM_getValue('mode', 'auto');
  }

  const browse = { results: [], total: 0, queried: '', search: '', note: '', scrollTop: 0 };

  function openPanel() {
    if (document.getElementById('vsix-themer')) return;
    const host = element('div', { id: 'vsix-themer' });
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = /* html */`
      <style>
        dialog {
          width: min(760px, calc(100vw - 32px));
          padding: 0;
          border-radius: 12px;
          border: 1px solid var(--borderColor-default, #888);
          background: var(--bgColor-default, #fff);
          color: var(--fgColor-default, #222);
          box-shadow: 0 12px 32px #0006;
        }
        dialog::backdrop {
          background: #0006;
        }
        main {
          display: flex;
          flex-direction: column;
          box-sizing: border-box;
          height: min(730px, 85vh);
        }
        .vsix-header, .vsix-header-top, .vsix-install-form, .vsix-bar, .vsix-footer, .vsix-footer-main, .vsix-list > li, .vsix-nav {
          display: flex;
          gap: 10px;
          align-items: center;
        }
        .vsix-header {
          flex-direction: column;
          align-items: stretch;
          background: var(--bgColor-inset);
          padding: 20px 20px 0;
        }
        .vsix-header-top, .vsix-nav, .vsix-bar, .vsix-footer, .vsix-footer-main {
          flex-wrap: wrap;
        }
        .vsix-header-top {
          width: 100%;
        }
        [hidden] {
          display: none !important;
        }
        .vsix-header .vsix-title {
          flex: 1 1 140px;
          min-width: 0;
          font-size: var(--text-title-size-medium, 1.25rem);
        }
        .vsix-install-form, .vsix-bar {
          margin-top: 14px;
          padding: 0 20px;
        }
        .vsix-header .vsix-bar {
          margin-top: 0;
          padding: 0;
        }
        .vsix-header .vsix-nav[data-views] {
          margin-top: 0;
        }
        input {
          flex: 1;
          min-width: 0;
        }
        input, button, select {
          font: inherit;
          color: inherit;
          background: var(--bgColor-muted, #eee);
          border: 1px solid var(--borderColor-default, #888);
          border-radius: var(--borderRadius-medium,.375rem);
          padding: 7px 14px;
        }
        button.vsix-install {
          padding: 5px 14px;
        }
        .vsix-search, .vsix-link-field {
          flex: 1 1 220px;
          min-width: 0;
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 0 12px;
          border: 1px solid var(--borderColor-default, #888);
          border-radius: var(--borderRadius-medium,.375rem);
          background: var(--bgColor-default, #fff);
          color: var(--fgColor-muted, #666);
        }
        .vsix-search:focus-within, .vsix-link-field:focus-within {
          border-color: var(--borderColor-accent-emphasis, #0969da);
          box-shadow: 0 0 0 3px color-mix(in srgb, var(--borderColor-accent-emphasis, #0969da) 30%, transparent);
          color: var(--fgColor-default, #222);
        }
        .vsix-search input, .vsix-link-field input {
          width: 100%;
          min-width: 0;
          padding: 7px 0;
          border: 0;
          border-radius: 0;
          background: transparent;
          box-shadow: none;
          outline: none;
        }
        .vsix-search input::-webkit-search-cancel-button {
          display: none;
        }
        .vsix-search input::placeholder, .vsix-link-field input::placeholder {
          color: var(--fgColor-muted, #666);
        }
        .vsix-search svg, .vsix-link-field svg {
          flex: 0 0 auto;
        }
        .vsix-clear {
          padding: 0;
          color: var(--fgColor-muted, #666);
        }
        .vsix-clear:hover {
          color: var(--fgColor-default, #222);
        }
        .vsix-clear[hidden] {
          display: none;
        }
        button {
          -webkit-user-select: none;
          user-select: none;
        }
        button, select {
          cursor: pointer;
          white-space: nowrap;
        }
        .vsix-mode {
          position: relative;
          color: var(--fgColor-default, #666);
        }
        .vsix-mode-trigger {
          list-style: none;
          display: inline-flex;
          gap: 8px;
          align-items: center;
          padding: 5px 12px;
          border: 1px solid var(--borderColor-default, #888);
          border-radius: var(--borderRadius-medium,.375rem);
          background: var(--bgColor-muted, #eee);
          color: var(--fgColor-default, #222);
          cursor: pointer;
          user-select: none;
          white-space: nowrap;
        }
        .vsix-mode-trigger::-webkit-details-marker {
          display: none;
        }
        .vsix-mode[open] > .vsix-mode-trigger {
          background: var(--bgColor-accent-emphasis, #0969da);
          color: var(--button-primary-fgColor-rest, #fff);
          border-color: var(--bgColor-accent-emphasis, #0969da);
        }
        .vsix-mode-value {
          font-weight: 600;
        }
        .vsix-caret {
          opacity: .8;
          flex: 0 0 auto;
        }
        .vsix-menu {
          position: absolute;
          top: calc(100% + 8px);
          right: 0;
          z-index: 2;
          min-width: 240px;
          padding: 8px 0;
          margin: 0;
          border: 1px solid var(--borderColor-default, #888);
          border-radius: 12px;
          background: var(--overlay-bgColor, #fff);
          box-shadow: 0 8px 24px #0005;
        }
        .vsix-menu-item {
          width: 100%;
          box-sizing: border-box;
          display: flex;
          gap: 8px;
          align-items: flex-start;
          padding: 8px 16px;
          border: 0;
          border-radius: 0;
          background: none;
          text-align: left;
          font-size: var(--text-body-size-medium,.875rem);
          font-weight: var(--base-text-weight-normal,400);
        }
        .vsix-menu-item:hover {
          background: color-mix(in srgb, currentColor 8%, transparent);
        }
        .vsix-menu-link {
          color: inherit;
          text-decoration: none;
          align-items: center;
          justify-content: space-between;
        }
        .vsix-menu-meta {
          color: var(--fgColor-muted, #666);
        }
        .vsix-check {
          width: 16px;
          height: 16px;
          margin-top: 2px;
          flex: 0 0 16px;
          visibility: hidden;
        }
        .vsix-menu-item[aria-checked="true"] .vsix-check {
          visibility: visible;
        }
        .vsix-menu-text {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .vsix-menu-text small {
          color: var(--fgColor-muted, #666);
        }
        .vsix-menu-option {
          cursor: pointer;
          align-items: flex-start;
        }
        .vsix-menu-option input[type="checkbox"] {
          margin: 2px 0 0;
          flex: 0 0 auto;
        }
        .vsix-menu-sep {
          height: 1px;
          margin: 8px 0;
          background: var(--borderColor-muted, var(--borderColor-default, #888));
        }
        .vsix-mode-row {
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        .vsix-mode-group {
          display: inline-flex;
          gap: 4px;
          align-items: center;
        }
        .vsix-mode-icon {
          width: 28px;
          height: 28px;
          padding: 0;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border: 1px solid transparent;
          border-radius: var(--borderRadius-medium,.375rem);
          background: none;
          color: var(--fgColor-muted, #666);
        }
        .vsix-mode-icon:hover {
          background: color-mix(in srgb, currentColor 8%, transparent);
          color: var(--fgColor-default, #222);
        }
        .vsix-mode-icon[aria-pressed="true"] {
          background: var(--bgColor-accent-muted, #ddf4ff);
          color: var(--fgColor-accent, #0969da);
        }
        .vsix-mode-icon svg {
          display: block;
        }
        button[aria-pressed="true"] {
          background: var(--bgColor-accent-emphasis, #0969da);
          color: var(--button-primary-fgColor-rest, #fff);
        }
        .vsix-nav button {
          display: inline-flex;
          gap: 8px;
          align-items: center;
        }
        .vsix-nav[data-views] {
          gap: 0;
          border-bottom: 1px solid var(--borderColor-muted, var(--borderColor-default, #888));
        }
        .vsix-nav[data-views] button {
          padding: 8px 16px;
          background: none;
          border: 0;
          border-bottom: 2px solid transparent;
          border-radius: 6px 6px 0 0;
          margin-bottom: -1px;
          color: var(--fgColor-default, #222);
          font-size: var(--text-body-size-medium,.875rem);
        }
        .vsix-nav[data-views] button:hover {
          background: var(--bgColor-neutral-muted, #0001);
          border-bottom-color: var(--borderColor-neutral-muted, #8888);
        }
        .vsix-nav[data-views] button[aria-pressed="true"] {
          background: none;
          color: var(--fgColor-default, #222);
          font-weight: 600;
          border-bottom-color: var(--underlineNav-borderColor-active, #fd8c73);
        }
        .vsix-nav[data-views] .vsix-delete-toggle {
          flex: 0 0 32px;
          width: 32px;
          height: 32px;
          margin: 0 0 0 auto;
          padding: 0;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          border-bottom-color: transparent;
          border-radius: var(--borderRadius-medium,.375rem);
          color: var(--fgColor-muted, #666);
        }
        .vsix-nav[data-views] .vsix-delete-toggle:hover {
          color: var(--fgColor-default, #222);
          background: transparent;
          border-bottom-color: transparent;
        }
        .vsix-nav[data-views] .vsix-delete-toggle[aria-pressed="true"] {
          background: var(--bgColor-accent-emphasis, #0969da);
          color: var(--button-primary-fgColor-rest, #fff);
          border-color: var(--bgColor-accent-emphasis, #0969da);
        }
        .vsix-delete-toggle svg {
          display: block;
          width: 16px;
          height: 16px;
        }
        .vsix-choice-icon {
          display: inline-flex;
        }
        .vsix-count {
          font: inherit;
          font-size: var(--text-body-size-small,.75rem);
          font-weight: var(--base-text-weight-semibold,600);
          line-height: 1;
          min-width: 1.2em;
          padding: 2px 5px;
          border-radius: 999px;
          background: color-mix(in srgb, currentColor 14%, transparent);
          color: inherit;
          text-align: center;
        }
        .vsix-plain {
          background: none;
          border: 0;
          display: inline-flex;
          align-items: center;
          justify-content: center;
        }
        .vsix-plain svg {
          display: block;
        }
        .vsix-plain[data-close] {
          padding-left: 0;
          padding-right: 0;
        }
        .vsix-icon-trigger {
          width: 32px;
          height: 32px;
          padding: 0;
          color: var(--fgColor-muted, #666);
          cursor: pointer;
          list-style: none;
          border: 1px solid var(--borderColor-default, #888);
          border-radius: var(--borderRadius-medium,.375rem);
          background: var(--bgColor-muted, #eee);
        }
        .vsix-icon-trigger::-webkit-details-marker {
          display: none;
        }
        .vsix-settings[open] > .vsix-icon-trigger {
          background: var(--bgColor-accent-emphasis, #0969da);
          color: var(--button-primary-fgColor-rest, #fff);
          border-color: var(--bgColor-accent-emphasis, #0969da);
        }
        a {
          color: inherit;
          background: var(--bgColor-muted, #eee);
          border: 1px solid var(--borderColor-default, #888);
          border-radius: var(--borderRadius-medium,.375rem);
          padding: 7px 14px;
          text-decoration: none;
          white-space: nowrap;
          font: inherit;
        }
        main > a {
          align-self: flex-start;
          margin-top: 10px;
        }
        a[hidden] {
          display: none;
        }
        .vsix-kinds {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          flex: none;
        }
        .vsix-kind {
          font-style: normal;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          box-sizing: border-box;
          width: 22px;
          height: 20px;
          padding: 0;
          background-color: var(--bgColor-accent-muted,#ddf4ff);
          color: var(--fgColor-accent,#0969da);
          border: 1px solid var(--borderColor-default, #888);
          border-radius: var(--borderRadius-full, 624.938rem);
        }
        .vsix-kind svg {
          width: 13px;
          height: 13px;
          display: block;
        }
        .vsix-version {
          color: var(--fgColor-muted, #666);
          font-size: 12px;
          font-weight: 400;
          vertical-align: middle;
        }
        .vsix-swatches {
          display: flex;
          gap: 4px;
          align-items: center;
          min-width: 4.208rem;
          justify-content: space-evenly;
          padding: 6px 8px;
          border-radius: 999px;
          border: 1px solid color-mix(in srgb, currentColor 40%, transparent);
        }
        .vsix-swatches em {
          width: 12px;
          height: 12px;
          border-radius: 50%;
          border: 1px solid currentColor;
        }
        .vsix-samples {
          display: flex;
          gap: 6px;
          align-items: center;
        }
        .vsix-samples img {
          width: 16px;
          height: 16px;
          object-fit: contain;
          flex: 0 0 16px;
        }
        .vsix-list > li small {
          color: var(--fgColor-muted, #666);
          white-space: nowrap;
        }
        .vsix-list > li small svg {
          vertical-align: -2px;
        }
        .vsix-footer {
          margin-top: 14px;
          padding: 0 20px 20px;
          flex-direction: column;
          align-items: stretch;
        }
        .vsix-footer .vsix-footer-main {
          width: 100%;
        }
        .vsix-footer .vsix-remember-label {
          flex: 1 1 220px;
          display: flex;
          gap: 8px;
          align-items: center;
          min-width: 0;
        }
        .vsix-actions {
          display: flex;
          gap: 10px;
          align-items: center;
          flex-wrap: wrap;
        }
        .vsix-footer input[type="checkbox"],
        .vsix-footer input[type="file"] {
          flex: none;
        }
        .vsix-footer input[type="file"] {
          display: none;
        }
        .vsix-footer .vsix-bar,
        .vsix-footer .vsix-install-form {
          width: 100%;
          margin-top: 0;
          padding: 0;
        }
        .vsix-info {
          position: relative;
          display: inline-flex;
          align-items: center;
          flex: none;
          padding: 0;
          cursor: help;
        }
        .vsix-info svg {
          display: block;
        }
        .vsix-links {
          display: none;
          position: absolute;
          right: 0;
          z-index: 2;
          top: auto;
          bottom: calc(100% + 8px);
          min-width: 240px;
          margin: 0;
          padding: 10px 14px;
          border: 1px solid var(--borderColor-default, #888);
          border-radius: 12px;
          background: var(--overlay-bgColor, #fff);
          box-shadow: 0 8px 24px #0005;
          font-size: var(--text-body-size-small,.75rem);
          font-weight: var(--base-text-weight-normal,400);
          text-align: left;
          line-height: 1.6;
          white-space: nowrap;
          color: var(--fgColor-muted, #222);
        }
        .vsix-info:hover .vsix-links,
        .vsix-info:focus .vsix-links {
          display: block;
        }
        .vsix-links b {
          display: block;
          margin-bottom: 4px;
          color: var(--fgColor-default, #222);
          font-size: var(--text-body-size-medium);
        }
        .vsix-links span {
          display: block;
        }
        .vsix-list {
          list-style: none;
          padding: 0 20px;
          margin: 10px 0 0;
          flex: 1;
          min-height: 0;
          overflow: auto;
          overscroll-behavior: contain;
        }
        .vsix-list > li {
          padding: 2px 6px;
          min-height: 44px;
          border-bottom: 1px solid var(--borderColor-default, #888);
        }
        .vsix-list > li:nth-child(even) {
          background: color-mix(in srgb, currentColor 6%, transparent);
        }
        .vsix-list > li:hover {
          background: color-mix(in srgb, currentColor 12%, transparent);
        }
        .vsix-list > li.vsix-active {
          box-shadow: inset 3px 0 var(--bgColor-accent-emphasis, #0969da), 0 12px 15px -8px rgb(0 0 0 / 0.35);
          position: sticky;
          top: 0;
          z-index: 1;
          background: var(--overlay-bgColor, #fff);
        }
        .vsix-list > li.vsix-active:hover {
          background: color-mix(in srgb, currentColor 12%, var(--overlay-bgColor, #fff));
        }
        .vsix-pick, .vsix-pick[aria-pressed="true"] {
          flex: 1 1 160px;
          min-width: 0;
          display: flex;
          gap: 10px;
          align-items: center;
          text-align: left;
          background: none;
          border: 0;
          color: inherit;
        }
        .vsix-icon-action {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 34px;
          height: 34px;
          padding: 0;
          background: none;
          border: 0;
          color: inherit;
          text-decoration: none;
          line-height: 1;
          align-self: center;
          margin: 0;
          border-radius: 0;
          box-sizing: border-box;
          flex: 0 0 25px;
        }
        .vsix-link {
          flex: 0 0 25px;
        }
        .vsix-area-themes .vsix-remove {
          flex: 0 0 45px;
        }
        .vsix-remove:hover {
          color: var(--fgColor-danger, #d1242f);
        }
        .vsix-reinstall:hover {
          color: var(--fgColor-accent, #0969da);
        }
        .vsix-hide-delete .vsix-remove {
          display: none;
        }
        .vsix-removed-toggle {
          display: inline-flex;
          gap: 2px;
          align-items: center;
          padding: 2px 6px;
          font-size: var(--text-body-size-small,.75rem);
          color: var(--fgColor-muted, #666);
          white-space: nowrap;
          min-width: 3.3rem;
          justify-content: end;
        }
        .vsix-removed-toggle svg {
          width: 12px;
          height: 12px;
          display: block;
        }
        .vsix-removed-toggle:hover,
        .vsix-removed-toggle[aria-expanded="true"] {
          color: var(--fgColor-danger, #d1242f);
        }
        .vsix-list > li.vsix-subrow {
          min-height: 32px;
          padding-left: 28px;
          background: none;
          font-size: var(--text-body-size-small,.75rem);
          color: var(--fgColor-muted, #666);
        }
        .vsix-list > li.vsix-subrow:hover {
          background: color-mix(in srgb, currentColor 8%, transparent);
        }
        .vsix-list > li.vsix-subrow button {
          margin-left: auto;
          padding: 3px 10px;
          font-size: inherit;
        }
        .vsix-list > li.vsix-subrow small {
          margin-left: auto;
        }
        .vsix-list > li.vsix-subrow small + button {
          margin-left: 0;
        }
        .vsix-link:hover {
          color: var(--fgColor-accent, #0969da);
        }
        .vsix-bar[data-find] {
          display: flex;
        }
        .vsix-browse-link {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          justify-content: center;
          box-sizing: border-box;
        }
        .vsix-list > li .vsix-name {
          flex: 1 1 120px;
          min-width: 0;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          font-size: var(--text-body-size-medium);
          font-weight: var(--base-text-weight-normal);
        }
        .vsix-name-row {
          flex: 1 1 120px;
          min-width: 0;
          display: flex;
          align-items: center;
          gap: 6px;
        }
        .vsix-list > li .vsix-name-row .vsix-name {
          flex: 0 1 auto;
        }
        .vsix-name-row small {
          flex: none;
        }
        .vsix-pick-check {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 18px;
          height: 16px;
          flex: 0 0 18px;
          color: var(--fgColor-accent, #0969da);
          font-style: normal;
        }
        .vsix-pick-check svg {
          display: block;
        }
        .vsix-pick .vsix-item-size {
          flex: none;
          color: var(--fgColor-muted, #666);
          white-space: nowrap;
        }
        .vsix-logo {
          width: 24px;
          height: 24px;
          flex: 0 0 24px;
          border-radius: 4px;
          object-fit: contain;
        }
        i.vsix-logo {
          display: block;
          background: color-mix(in srgb, currentColor 10%, transparent);
        }
        .vsix-toast {
          position: fixed;
          left: 50%;
          bottom: 24px;
          transform: translateX(-50%);
          z-index: 1;
          display: flex;
          gap: 20px;
          align-items: center;
          width: max-content;
          max-width: min(520px, calc(100vw - 32px));
          box-sizing: border-box;
          padding: 12px 16px;
          border-radius: 8px;
          border: 1px solid var(--borderColor-default, #888);
          border-left: 4px solid var(--fgColor-success, #2da44e);
          background: var(--overlay-bgColor, #fff);
          box-shadow: 0 8px 24px #0006;
        }
        .vsix-toast.vsix-error {
          border-left-color: var(--fgColor-danger, #d1242f);
        }
        .vsix-toast[hidden] {
          display: none;
        }
        .vsix-toast p {
          margin: 0;
          white-space: pre-line;
          overflow-wrap: anywhere;
        }
        .vsix-toast .vsix-plain {
          padding-left: 0;
          padding-right: 0;
        }
        @media (max-width: 560px) {
          .vsix-header {
            padding: 14px 14px 0;
            align-items: stretch;
          }
          .vsix-header-top {
            position: relative;
            justify-content: center;
          }
          .vsix-header [data-close] {
            position: absolute;
            right: 0;
            top: 0;
          }
          .vsix-header .vsix-settings {
            position: absolute;
            right: 30px;
            top: 0;
          }
          .vsix-settings .vsix-menu {
            min-width: min(280px, calc(100vw - 56px));
          }
          .vsix-header .vsix-bar {
            flex-basis: 100%;
            margin-top: 0.5rem;
          }
          .vsix-header-top, .vsix-nav, .vsix-bar {
            flex-wrap: unset;
          }
          .vsix-nav[data-views] button {
            gap: 6px;
            padding-left: 10px;
            padding-right: 10px;
          }
          .vsix-nav[data-views] .vsix-delete-toggle {
            flex-basis: 28px;
            width: 28px;
            height: 28px;
          }
          .vsix-footer .vsix-install-form input[type="url"] {
            box-sizing: border-box;
          }
          .vsix-footer .vsix-remember-label {
            flex-basis: 100%;
          }
          .vsix-info {
            position: static;
          }
          .vsix-footer .vsix-install-form {
            position: relative;
          }
          .vsix-links {
            left: 0;
            right: auto;
            bottom: 100%;
            box-sizing: border-box;
            min-width: 0;
            width: max-content;
            max-width: 100%;
            white-space: normal;
            overflow-wrap: anywhere;
          }
          .vsix-list > li {
            flex-wrap: wrap;
          }
          .vsix-list > li.vsix-installed-entry > .vsix-name-row,
          .vsix-list > li.vsix-browse-entry > .vsix-name {
            flex-basis: calc(100% - 44px);
          }
          .vsix-list > li.vsix-installed-entry > .vsix-name-row > small {
            margin-left: auto;
          }
          .vsix-installed-entry > .vsix-removed-toggle,
          .vsix-installed-entry > .vsix-link,
          .vsix-browse-entry > .vsix-link {
            margin-left: auto;
          }
          .vsix-removed-toggle + .vsix-link,
          .vsix-update + .vsix-reinstall {
            margin-left: 0;
          }
          .vsix-bar[data-find] {
            flex-direction: column;
            align-items: stretch;
          }
          .vsix-check-updates, .vsix-browse-link {
            flex: 1;
          }
        }
      </style>
      <dialog aria-label="VSIX themes">
        <main>
          <header class="vsix-header">
            <div class="vsix-header-top">
              <b class="vsix-title">VSIX Themer</b>
              <details class="vsix-mode vsix-settings" data-settings>
                <summary class="vsix-plain vsix-icon-trigger" aria-label="Settings" aria-haspopup="menu">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0a8.2 8.2 0 0 1 .701.031C9.444.095 9.99.645 10.16 1.29l.288 1.107c.018.066.079.158.212.224.231.114.454.243.668.386.123.082.233.09.299.071l1.103-.303c.644-.176 1.392.021 1.82.63.27.385.506.792.704 1.218.315.675.111 1.422-.364 1.891l-.814.806c-.049.048-.098.147-.088.294.016.257.016.515 0 .772-.01.147.038.246.088.294l.814.806c.475.469.679 1.216.364 1.891a7.977 7.977 0 0 1-.704 1.217c-.428.61-1.176.807-1.82.63l-1.102-.302c-.067-.019-.177-.011-.3.071a5.909 5.909 0 0 1-.668.386c-.133.066-.194.158-.211.224l-.29 1.106c-.168.646-.715 1.196-1.458 1.26a8.006 8.006 0 0 1-1.402 0c-.743-.064-1.289-.614-1.458-1.26l-.289-1.106c-.018-.066-.079-.158-.212-.224a5.738 5.738 0 0 1-.668-.386c-.123-.082-.233-.09-.299-.071l-1.103.303c-.644.176-1.392-.021-1.82-.63a8.12 8.12 0 0 1-.704-1.218c-.315-.675-.111-1.422.363-1.891l.815-.806c.05-.048.098-.147.088-.294a6.214 6.214 0 0 1 0-.772c.01-.147-.038-.246-.088-.294l-.815-.806C.635 6.045.431 5.298.746 4.623a7.92 7.92 0 0 1 .704-1.217c.428-.61 1.176-.807 1.82-.63l1.102.302c.067.019.177.011.3-.071.214-.143.437-.272.668-.386.133-.066.194-.158.211-.224l.29-1.106C6.009.645 6.556.095 7.299.03 7.53.01 7.764 0 8 0Zm-.571 1.525c-.036.003-.108.036-.137.146l-.289 1.105c-.147.561-.549.967-.998 1.189-.173.086-.34.183-.5.29-.417.278-.97.423-1.529.27l-1.103-.303c-.109-.03-.175.016-.195.045-.22.312-.412.644-.573.99-.014.031-.021.11.059.19l.815.806c.411.406.562.957.53 1.456a4.709 4.709 0 0 0 0 .582c.032.499-.119 1.05-.53 1.456l-.815.806c-.081.08-.073.159-.059.19.162.346.353.677.573.989.02.03.085.076.195.046l1.102-.303c.56-.153 1.113-.008 1.53.27.161.107.328.204.501.29.447.222.85.629.997 1.189l.289 1.105c.029.109.101.143.137.146a6.6 6.6 0 0 0 1.142 0c.036-.003.108-.036.137-.146l.289-1.105c.147-.561.549-.967.998-1.189.173-.086.34-.183.5-.29.417-.278.97-.423 1.529-.27l1.103.303c.11.029.175-.016.195-.045.22-.313.411-.644.573-.99.014-.031.021-.11-.059-.19l-.815-.806c-.411-.406-.562-.957-.53-1.456a4.709 4.709 0 0 0 0-.582c-.032-.499.119-1.05.53-1.456l.815-.806c.081-.08.073-.159.059-.19a6.464 6.464 0 0 0-.573-.989c-.02-.03-.085-.076-.195-.046l-1.102.303c-.56.153-1.113.008-1.53-.27a4.44 4.44 0 0 0-.501-.29c-.447-.222-.85-.629-.997-1.189l-.289-1.105c-.029-.11-.101-.143-.137-.146a6.6 6.6 0 0 0-1.142 0ZM11 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM9.5 8a1.5 1.5 0 1 0-3.001.001A1.5 1.5 0 0 0 9.5 8Z"/></svg>
                </summary>
                <div class="vsix-menu" role="menu" aria-label="Settings">
                  <div class="vsix-menu-item vsix-mode-row">
                    <span class="vsix-menu-text">
                      <span>Appearance</span>
                    </span>
                    <div class="vsix-mode-group" role="group" aria-label="Appearance">
                      <button type="button" class="vsix-mode-icon" data-mode="auto" aria-pressed="false" aria-label="Sync with system" title="Sync with system">
                        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M14.25 1c.966 0 1.75.784 1.75 1.75v7.5A1.75 1.75 0 0 1 14.25 12h-3.727c.099 1.041.52 1.872 1.292 2.757A.752.752 0 0 1 11.25 16h-6.5a.75.75 0 0 1-.565-1.243c.772-.885 1.192-1.716 1.292-2.757H1.75A1.75 1.75 0 0 1 0 10.25v-7.5C0 1.784.784 1 1.75 1ZM1.75 2.5a.25.25 0 0 0-.25.25v7.5c0 .138.112.25.25.25h12.5a.25.25 0 0 0 .25-.25v-7.5a.25.25 0 0 0-.25-.25ZM9.018 12H6.982a5.72 5.72 0 0 1-.765 2.5h3.566a5.72 5.72 0 0 1-.765-2.5Z"/></svg>
                      </button>
                      <button type="button" class="vsix-mode-icon" data-mode="light" aria-pressed="false" aria-label="Light" title="Light">
                        ${kindMeta.light.icon}
                      </button>
                      <button type="button" class="vsix-mode-icon" data-mode="dark" aria-pressed="false" aria-label="Dark" title="Dark">
                        ${kindMeta.dark.icon}
                      </button>
                    </div>
                  </div>
                  <div class="vsix-menu-sep" role="separator"></div>
                  <label class="vsix-menu-item vsix-menu-option">
                    <input type="checkbox" data-full>
                    <span class="vsix-menu-text">
                      <span>Theme whole page</span>
                      <small>Also themes diffs, buttons, menus and status colors</small>
                    </span>
                  </label>
                  <div class="vsix-menu-sep" role="separator"></div>
                  <button type="button" class="vsix-menu-item" role="menuitem" data-export>Export backup</button>
                  <button type="button" class="vsix-menu-item" role="menuitem" data-export-active>Export active themes only</button>
                  <button type="button" class="vsix-menu-item" role="menuitem" data-restore>Merge Restore backup</button>
                  <button type="button" class="vsix-menu-item" role="menuitem" data-restore-clean>Full Restore backup</button>
                  <input type="file" accept=".json" data-restore-file hidden>
                  <div class="vsix-menu-sep" role="separator"></div>
                  <a class="vsix-menu-item vsix-menu-link" role="menuitem" href="https://github.com/ralphocdol/github-vsix-themer" target="_blank" rel="noopener">
                    <span>Source code</span>
                    ${version ? `<small class="vsix-menu-meta">v${version}</small>` : ''}
                  </a>
                </div>
              </details>
              <button class="vsix-plain" data-close aria-label="Close">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg>
              </button>
            </div>
            <div class="vsix-bar">
              <nav class="vsix-nav" data-tabs></nav>
              <label class="vsix-search">
                <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M10.68 11.74a6 6 0 0 1-7.922-8.982 6 6 0 0 1 8.982 7.922l3.04 3.04a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215ZM11.5 7a4.499 4.499 0 1 0-8.997 0A4.499 4.499 0 0 0 11.5 7Z"/></svg>
                <input type="search" aria-label="Search installed" placeholder="Search installed">
                <button type="button" class="vsix-plain vsix-clear" aria-label="Clear search" hidden>
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2.343 13.657A8 8 0 1 1 13.658 2.343 8 8 0 0 1 2.343 13.657ZM6.03 4.97a.751.751 0 0 0-1.042.018.751.751 0 0 0-.018 1.042L6.94 8 4.97 9.97a.749.749 0 0 0 .326 1.275.749.749 0 0 0 .734-.215L8 9.06l1.97 1.97a.749.749 0 0 0 1.275-.326.749.749 0 0 0-.215-.734L9.06 8l1.97-1.97a.749.749 0 0 0-.326-1.275.749.749 0 0 0-.734.215L8 6.94Z"></path></svg>
                </button>
              </label>
            </div>
            <nav class="vsix-nav" data-views></nav>
          </header>
          <ul class="vsix-list"></ul>
          <footer class="vsix-footer">
            <div class="vsix-bar" data-find hidden>
              <button class="vsix-check-updates" type="button" data-check hidden>Check for updates</button>
              <a class="vsix-browse-link" data-browse target="_blank" rel="noopener"><span>Browse registry</span>${externalLinkIcon}</a>
            </div>
            <form class="vsix-install-form" hidden>
              <span class="vsix-link-field">
                <input type="url" required aria-label="Theme link">
                <button type="button" class="vsix-plain vsix-info" aria-label="Supported links">
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M0 8a8 8 0 1 1 16 0A8 8 0 0 1 0 8Zm8-6.5a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13ZM6.5 7.75A.75.75 0 0 1 7.25 7h1a.75.75 0 0 1 .75.75v2.75h.25a.75.75 0 0 1 0 1.5h-2a.75.75 0 0 1 0-1.5h.25v-2h-.25a.75.75 0 0 1-.75-.75ZM8 6a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z"/></svg>
                  <span class="vsix-links"><b>Supported sources</b></span>
                </button>
              </span>
              <button type="submit">Install</button>
              <button type="button" data-upload>Upload</button>
              <input type="file" accept=".vsix" data-upload-file hidden>
            </form>

          </footer>
        </main>
        <div class="vsix-toast" role="alert" hidden>
          <p></p>
          <button type="button" class="vsix-plain" aria-label="Dismiss"><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"/></svg></button>
        </div>
      </dialog>
    `;
    const $ = selector => root.querySelector(selector);
    const dialog = $('dialog');
    const list = $('ul');
    const search = $('input[type="search"]');
    const clearSearch = $('.vsix-clear');
    search.value = browse.search;
    const syncSearch = () => { clearSearch.hidden = !search.value; };
    syncSearch();
    const links = $('.vsix-links');
    for (const host of connects) links.append(element('span', { textContent: host }));
    const menus = () => [...dialog.querySelectorAll('details.vsix-mode')];
    dialog.addEventListener('click', e => {
      for (const menu of menus()) if (menu.open && !menu.contains(e.target)) menu.open = false;
    });
    dialog.addEventListener('toggle', e => {
      const menu = e.target;
      if (!menu.open || !menu.matches?.('details.vsix-mode')) return;
      for (const other of menus()) if (other !== menu) other.open = false;
    }, true);
    dialog.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      const menu = menus().find(menu => menu.open);
      if (!menu) return;
      e.preventDefault();
      e.stopPropagation();
      menu.open = false;
      menu.querySelector('summary')?.focus();
    });
    let tab = GM_getValue('items', []).some(hasData) ? effective() : 'find';
    let hoverTimer;
    const endPreview = (restore) => {
      clearTimeout(hoverTimer);
      if (!preview) return;
      preview = null;
      if (restore) apply();
    };
    list.addEventListener('mouseleave', () => endPreview(true));

    const choices = (nav, options, current, pick, area) => {
      nav.className = `vsix-nav vsix-area-${area}`;
      nav.replaceChildren(...options.map(([value, text, count, icon]) =>
        element('button', { type: 'button', className: `vsix-view vsix-view-${value}`, ariaPressed: String(value === current), onclick: () => pick(value) },
          ...(icon == null ? [] : [element('span', { className: 'vsix-choice-icon', innerHTML: icon })]),
          text,
          ...(count == null ? [] : [element('span', { className: 'vsix-count', textContent: String(count) })]))));
    };

    const formatBytes = bytes => {
      if (bytes < 1024) return `${bytes} B`;
      const kb = bytes / 1024;
      if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
      const mb = kb / 1024;
      return `${mb >= 10 ? mb.toFixed(1) : mb.toFixed(2)} MB`;
    };

    const row = item => {
      const active = GM_getValue(slot(item)) === item.id;
      const check = element('i', { className: 'vsix-pick-check' });
      if (active) check.innerHTML = checkIcon;
      const iconData = item.type === 'icon' ? GM_getValue(`data:${item.id}`) : null;
      const bytes = iconData ? new TextEncoder().encode(JSON.stringify(iconData)).length : 0;
      const size = bytes ? element('small', { className: 'vsix-item-size', textContent: formatBytes(bytes), title: `${bytes.toLocaleString()} bytes` }) : null;
      const toggle = element('button', {
        type: 'button', className: 'vsix-pick', title: item.label, ariaPressed: String(active),
        onclick: () => {
          clearTimeout(hoverTimer);
          preview = null;
          if (active) GM_deleteValue(slot(item));
          else GM_setValue(slot(item), item.id);
          apply();
          render();
        },
      },
        element('span', { className: 'vsix-name', textContent: item.label }),
        ...(size ? [size] : []),
        check);
      const remove = element('button', {
        type: 'button', className: 'vsix-icon-action vsix-remove', title: `Remove ${item.label}`,
        ariaLabel: `Remove ${item.label}`, innerHTML: trashIcon,
        onclick: () => {
          if (!confirm(`Remove ${item.label}? Its stored data will be deleted.`)) return;
          endPreview(true);
          removeVariant(item);
          apply();
          render();
          const next = item.source?.startsWith('file:') ? 'Upload the .vsix again' : 'Reinstall';
          status(`Removed ${item.label}. ${next} to restore its data.`);
        },
      });
      return element('li', {
        className: active ? 'vsix-active' : '',
        onmouseenter: () => {
          clearTimeout(hoverTimer);
          hoverTimer = setTimeout(() => {
            preview = item.type === 'icon'
              ? { eff: effective(), icon: item.id }
              : { eff: item.variant, color: item.id };
            apply();
          }, 500);
        },
        onmouseleave: () => endPreview(true),
      }, toggle, ...(active ? [] : [remove]), ...(item.type === 'color' ? [swatches(item)] : item.type === 'icon' ? [iconSamples(item)].filter(Boolean) : []));
    };

    let lastSlot = effective();
    const busy = new Map();
    const updates = { pending: 0, manual: false, failed: false };
    let checkToken = 0;
    const paint = () => {
      root.querySelectorAll('[data-progress]').forEach(node => {
        if (busy.has(node.dataset.progress)) node.textContent = busy.get(node.dataset.progress);
      });
      root.querySelectorAll('[data-lock]').forEach(node => {
        if (busy.has(node.dataset.lock)) node.disabled = true;
      });
      const check = $('[data-check]');
      check.disabled = updates.pending > 0;
      check.textContent = updates.pending ? 'Checking…' : 'Check for updates';
    };

    const chips = kinds => ['light', 'dark', 'icons']
      .filter(k => kinds.includes(k))
      .map(k => element('em', {
        className: `vsix-kind vsix-kind-${k}`,
        role: 'img',
        title: kindMeta[k].label,
        ariaLabel: kindMeta[k].label,
        innerHTML: kindMeta[k].icon,
      }));
    const newest = new Map();
    let view = GM_getValue('items', []).length ? 'installed' : 'available';
    const themesUI = { deleteVisible: false };
    let timer;
    let latest = 0;
    let loading = false;
    let shown = '';
    const find = async (more = false) => {
      const ticket = ++latest;
      loading = true;
      if (!more) {
        browse.search = search.value;
        browse.queried = search.value;
        browse.results = [];
        browse.total = 0;
        browse.note = 'Searching…';
        browse.scrollTop = 0;
        render();
      }
      try {
        const data = await request(`${REGISTRY}/api/-/search?category=Themes&size=30&offset=${browse.results.length}&sortBy=${browse.queried ? 'relevance' : 'downloadCount'}&query=${encodeURIComponent(browse.queried)}`, 'json');
        if (ticket !== latest) return;
        const seen = new Set(browse.results.map(extensionPage));
        const added = data.extensions.filter(e => !seen.has(extensionPage(e)));
        browse.results = [...browse.results, ...added];
        browse.total = added.length ? data.totalSize : browse.results.length;
        browse.note = browse.results.length ? '' : 'No matches';
        loading = false;
        render();
        fill();
      } catch (e) {
        if (ticket !== latest) return;
        loading = false;
        if (more) return status(e.message);
        browse.note = e.message;
        render();
      }
    };

    const fill = () => {
      if (tab !== 'find' || view !== 'available' || loading || browse.results.length >= browse.total) return;
      if (list.scrollTop + list.clientHeight >= list.scrollHeight - 80) find(true);
    };

    const run = async (control, task) => {
      control.disabled = true;
      try {
        await task();
      } catch (e) {
        status(e.message);
        control.disabled = false;
      }
    };

    const install = async (link, activate) => {
      const key = owner(typeof link === 'string' ? new URL(link.trim()).href : `file:${link.name}`);
      if (busy.has(key)) return;
      const progress = text => {
        busy.set(key, text);
        paint();
      };
      try {
        progress('Installing…');
        await importVsix(link, activate, progress);
        apply();
      } finally {
        busy.delete(key);
        render();
      }
    };

    const iconImg = src => {
      if (!src) return element('i', { className: 'vsix-logo' });
      const img = element('img', { className: 'vsix-logo', alt: '', loading: 'lazy' });
      img.src = src;
      img.onerror = () => img.replaceWith(element('i', { className: 'vsix-logo' }));
      return img;
    };

    const openLink = (page, label) => {
      let host = '';
      try { host = new URL(page).hostname; } catch { /* ignore */ }
      const where = host ? ` on ${host}` : '';
      return element('a', {
        className: 'vsix-icon-action vsix-link', href: page, target: '_blank', rel: 'noopener',
        title: `Open ${label}${where}`, ariaLabel: `Open ${label}${where}`, innerHTML: externalLinkIcon,
      });
    };

    const entry = (label, downloads, author, title, page, icon, timestamp) => {
      const action = element('button', { type: 'button', className: 'vsix-install', textContent: 'Install' });
      action.dataset.progress = action.dataset.lock = owner(page);
      action.onclick = () => run(action, () => install(page));
      const count = element('small', { title: `${downloads.toLocaleString()} downloads by ${author}${timestamp ? `\nUpdated ${fullDate(timestamp)}` : ''}` });
      count.innerHTML = downloadIcon;
      count.append(new Intl.NumberFormat('en', { notation: 'compact' }).format(downloads).toLowerCase());
      return element('li', { className: 'vsix-browse-entry' },
        iconImg(icon),
        element('span', { className: 'vsix-name', textContent: label, title }),
        count,
        openLink(page, label),
        action);
    };

    const CHECK_TTL = 24 * 60 * 60 * 1000;
    const checkUpdate = (key, page, force) => {
      const store = GM_getValue('checks', {});
      const hit = store[key];
      if (!force) {
        if (newest.has(key)) return newest.get(key) === 'pending' ? null : newest.get(key);
        if (hit && (Date.now() - hit.at) < CHECK_TTL) {
          newest.set(key, hit.version || null);
          return newest.get(key);
        }
      }
      if (newest.get(key) === 'pending') return null;
      const token = checkToken;
      newest.set(key, 'pending');
      updates.pending++;
      paint();
      request(page.replace('/extension/', '/api/'), 'json')
        .then(async info => {
          if (token !== checkToken) return;
          const version = info.version || null;
          newest.set(key, version);
          GM_setValue('checks', { ...GM_getValue('checks', {}), [key]: { at: Date.now(), version } });
          let icon = info.files?.icon;
          if (icon) {
            try { icon = dataUri(new Uint8Array(await request(icon, 'arraybuffer')), icon); } catch { icon = undefined; }
          }
          if (token !== checkToken) return;
          if (icon) GM_setValue(`icon:${key}`, icon);
          const items = GM_getValue('items', []);
          let changed = false;
          for (const item of items) {
            if (item.source && owner(item.source) === key) {
              if (icon && item.icon) { delete item.icon; changed = true; }
              if (info.timestamp && item.timestamp !== info.timestamp) { item.timestamp = info.timestamp; changed = true; }
            }
          }
          if (changed) GM_setValue('items', items);
          render();
        })
        .catch(() => {
          if (token !== checkToken) return;
          newest.delete(key);
          GM_setValue('checks', { ...GM_getValue('checks', {}), [key]: { at: Date.now(), version: hit?.version || null } });
          if (updates.manual) updates.failed = true;
          status('Could not check some themes for updates');
        })
        .finally(() => {
          if (token !== checkToken) return;
          updates.pending--;
          paint();
          if (updates.pending || !updates.manual) return;
          updates.manual = false;
          if (updates.failed) return;
          let count = 0;
          for (const items of grouped().values()) {
            const { source, version } = items[0];
            const latest = source && newest.get(owner(source));
            if (latest && version && latest !== version) count++;
          }
          status(count ? `${count} update${count > 1 ? 's' : ''} available` : 'Up to date', true);
        });
      return null;
    };

    const expanded = new Set();
    const restoreVariant = item => {
      const items = GM_getValue('items', []);
      const index = items.findIndex(i => i.id === item.id);
      if (index >= 0) {
        const { removed: _, ...rest } = items[index];
        items[index] = rest;
        GM_setValue('items', items);
      }
      render();
      const next = item.source?.startsWith('file:') ? 'Upload the .vsix again' : 'Reinstall to download its data';
      status(`Restored ${item.label}. ${next}.`);
    };
    const undoVariant = item => {
      removeVariant(item);
      render();
      status(`Restoration of ${item.label} undone.`);
    };

    const installedEntry = ({ items, label }) => {
      const { source, id, version, icon, timestamp } = items[0];
      const [publisher, ...rest] = id.split(':')[0].split('.');
      const link = source || extensionPage({ namespace: publisher, name: rest.join('.') });
      const page = basePage(link);
      const local = source?.startsWith('file:');
      const latest = /^https?:\/\/[^/?#]+\/extension\//.test(page) ? checkUpdate(owner(link), page) : null;
      const control = (props, task) => {
        const node = element('button', { type: 'button', ...props });
        node.dataset.lock = owner(link);
        node.onclick = () => run(node, task);
        return node;
      };
      const uninstall = control({ className: 'vsix-icon-action vsix-remove', title: 'Uninstall', ariaLabel: `Uninstall ${label}` }, async () => {
        if (!confirm(`Uninstall ${label}?`)) return render();
        removeItems(items);
        apply();
        render();
        status(`Uninstalled ${label}`, true);
      });
      uninstall.innerHTML = trashIcon;
      const detail = element('small', { title: timestamp ? `Updated ${fullDate(timestamp)}` : '', textContent: version ? `v${version}` : '' });
      detail.dataset.progress = owner(link);
      const present = items.filter(hasData);
      const pending = items.filter(i => !hasData(i));
      const removedCount = pending.filter(i => i.removed).length;
      const key = owner(link);
      const open = expanded.has(key);
      const kinds = present.length
        ? [element('small', { className: 'vsix-kinds' }, ...chips(present.map(i => i.type === 'icon' ? 'icons' : i.variant)))]
        : [];
      const toggle = pending.length ? element('button', {
        type: 'button', className: 'vsix-removed-toggle',
        title: removedCount ? `${removedCount} removed` : `${pending.length} to reinstall`,
        ariaLabel: removedCount ? `${removedCount} removed` : `${pending.length} to reinstall`,
        ariaExpanded: String(open),
        innerHTML: `${removedCount || pending.length}${trashIcon}${open ? '▾' : '▸'}`,
        onclick: () => {
          if (open) expanded.delete(key);
          else expanded.add(key);
          render();
        },
      }) : null;
      const nameEl = element('span', { className: 'vsix-name', textContent: label, title: items.map(i => i.label).join('\n') });
      const main = element('li', { className: 'vsix-installed-entry'},
        iconImg(sourceIcon(source, icon)),
        element('span', { className: 'vsix-name-row' }, nameEl, detail),
        ...kinds,
        ...(toggle ? [toggle] : []),
        ...(local ? [] : [openLink(page, label)]),
        ...(latest && version && latest !== version
          ? [control({ className: 'vsix-update', textContent: `Update to ${latest}` }, () => install(page, false))]
          : []),
        ...(local ? [] : [control({ innerHTML: syncIcon, className: 'vsix-icon-action vsix-reinstall', title: 'Reinstall', ariaLabel: `Reinstall ${label}` }, () => install(link, false))]),
        uninstall);
      const subrows = open ? pending.map(item => element('li', { className: 'vsix-subrow' },
        element('span', { className: 'vsix-name', textContent: item.label }),
        ...(item.removed
          ? [element('button', { type: 'button', textContent: 'Restore', onclick: () => restoreVariant(item) })]
          : [element('small', { textContent: 'Reinstall to restore' }),
            element('button', { type: 'button', textContent: 'Undo', onclick: () => undoVariant(item) })]))) : [];
      return [main, ...subrows];
    };

    const grouped = () => {
      const groups = new Map();
      for (const item of GM_getValue('items', [])) {
        const key = item.source ? owner(item.source) : item.id.split(':')[0];
        groups.set(key, [...(groups.get(key) || []), item]);
      }
      return groups;
    };

    const sections = () => {
      const groups = grouped();
      const query = search.value.toLowerCase();
      const installed = [...groups.values()]
        .map(items => ({ items, label: items[0].extension || [...new Set(items.map(i => i.label))].join(', ') }))
        .filter(g => [g.label, ...g.items.map(i => i.label)].some(text => text.toLowerCase().includes(query)))
        .flatMap(installedEntry);
      const others = browse.results
        .filter(e => !ownedBy(extensionPage(e)).length)
        .map(e => entry(e.displayName || e.name, e.downloadCount || 0, e.namespace,
          e.description || e.name, extensionPage(e), e.files?.icon, e.timestamp));
      const message = textContent => [element('li', { textContent })];
      if (view === 'installed') return installed.length ? installed : message(query ? 'No matches' : 'Nothing installed');
      return browse.note ? message(browse.note) : others;
    };

    const render = () => {
      const host = registryHost();
      const browseLink = $('[data-browse]');
      browseLink.href = `${REGISTRY}/search?category=Themes`;
      search.placeholder = tab === 'find' ? `Search on ${host}` : 'Search installed themes';
      $('form input').placeholder = `Paste a supported .vsix link`;
      const finding = tab === 'find';
      $('[data-find]').hidden = !finding;
      $('form').hidden = !finding;
      $('[data-check]').hidden = !(finding && view === 'installed');
      const count = kind => GM_getValue('items', []).filter(hasData).filter(i => (i.type === 'icon' ? 'icon' : i.variant) === kind).length;
      const views = finding
        ? [['installed', 'Installed', grouped().size], ['available', 'Browse']]
        : [
            ['light', kindMeta.light.label, count('light'), kindMeta.light.icon],
            ['dark', kindMeta.dark.label, count('dark'), kindMeta.dark.icon],
            ['icon', kindMeta.icons.label, count('icon'), kindMeta.icons.icon],
        ];
      const area = finding ? 'library' : 'themes';
      const currentView = finding ? view : tab;
      choices($('[data-views]'), views, currentView, value => {
        if (finding) view = value;
        else tab = lastSlot = value;
        if (finding && view === 'available' && (search.value !== browse.queried || (!browse.results.length && !browse.note))) find();
        else {
          render();
          fill();
        }
      }, area);
      list.className = `vsix-list vsix-area-${area} vsix-view-${currentView}`;
      list.classList.toggle('vsix-hide-delete', !finding && !themesUI.deleteVisible);
      if (!finding) {
        const deleteToggle = element('button', {
          type: 'button',
          className: 'vsix-delete-toggle',
          ariaPressed: String(themesUI.deleteVisible),
          title: themesUI.deleteVisible ? 'Hide delete buttons' : 'Show delete buttons',
          ariaLabel: themesUI.deleteVisible ? 'Hide delete buttons' : 'Show delete buttons',
          innerHTML: pencilIcon,
          onclick: event => {
            themesUI.deleteVisible = !themesUI.deleteVisible;
            list.classList.toggle('vsix-hide-delete', !themesUI.deleteVisible);
            const button = event.currentTarget;
            const label = themesUI.deleteVisible ? 'Hide delete buttons' : 'Show delete buttons';
            button.setAttribute('aria-pressed', String(themesUI.deleteVisible));
            button.title = label;
            button.setAttribute('aria-label', label);
          },
        });
        $('[data-views]').append(deleteToggle);
      }
      $('[data-full]').checked = GM_getValue('full', true);
      const settingsMenu = $('[data-settings]');
      settingsMenu.querySelectorAll('[data-mode]').forEach(btn => {
        const on = btn.dataset.mode === mode;
        btn.setAttribute('aria-pressed', String(on));
        btn.onclick = () => {
          mode = btn.dataset.mode;
          GM_setValue('mode', mode);
          lastSlot = effective();
          if (tab !== 'find') tab = lastSlot;
          apply();
          render();
        };
      });
      choices($('[data-tabs]'), [['themes', 'Themes'], ['find', 'Library']], finding ? 'find' : 'themes', value => {
        if (tab === 'find') browse.search = search.value;
        tab = value === 'find' ? 'find' : lastSlot;
        search.value = tab === 'find' ? browse.search : '';
        syncSearch();
        clearTimeout(timer);
        if (tab === 'find') {
          if (search.value !== browse.queried || (!browse.results.length && !browse.note)) find();
          else {
            render();
            fill();
          }
        } else render();
      });
      if (tab === 'find') {
        if (shown === 'available') browse.scrollTop = list.scrollTop;
        const top = shown === view ? list.scrollTop : view === 'available' ? browse.scrollTop : 0;
        list.replaceChildren(...sections());
        list.scrollTop = top;
        shown = view;
        paint();
        return;
      }
      if (shown === 'available') browse.scrollTop = list.scrollTop;
      shown = '';
      const query = search.value.toLowerCase();
      const items = GM_getValue('items', [])
        .filter(hasData)
        .filter(i => (i.type === 'icon' ? 'icon' : i.variant) === tab && i.label.toLowerCase().includes(query));
      items.sort((a, b) => (GM_getValue(slot(b)) === b.id) - (GM_getValue(slot(a)) === a.id));
      const rows = items.map(row);
      list.replaceChildren(...(rows.length ? rows : [element('li', { textContent: query ? 'No matches' : 'Nothing installed' })]));
    };

    let hideToast;
    status = (text, ok = false) => {
      const toast = $('.vsix-toast');
      clearTimeout(hideToast);
      toast.hidden = !text;
      toast.classList.toggle('vsix-error', !ok);
      toast.querySelector('p').textContent = text;
      if (ok) hideToast = setTimeout(() => { toast.hidden = true; }, 3000);
    };
    $('.vsix-toast button').onclick = () => status('');
    list.onscroll = fill;
    search.oninput = () => {
      syncSearch();
      if (tab === 'find') browse.search = search.value;
      if (tab === 'find' && view === 'available') latest++;
      clearTimeout(timer);
      if (tab === 'find' && view === 'available') timer = setTimeout(() => find(), 400);
      else render();
    };
    clearSearch.onclick = () => {
      if (!search.value) return;
      search.value = '';
      search.oninput();
      search.focus();
    };
    $('[data-full]').onchange = event => {
      GM_setValue('full', event.target.checked);
      apply();
    };
    const picker = $('[data-restore-file]');
    let restoreMode = 'merge';
    $('[data-check]').onclick = () => {
      const store = GM_getValue('checks', {});
      for (const items of grouped().values()) {
        const source = items[0].source;
        if (source) delete store[owner(source)];
      }
      newest.clear();
      GM_setValue('checks', store);
      updates.manual = true;
      updates.failed = false;
      render();
      if (!updates.pending) {
        updates.manual = false;
        status('Nothing to check', true);
      }
    };
    const upload = $('[data-upload-file]');
    $('[data-upload]').onclick = () => upload.click();
    upload.onchange = async () => {
      const file = upload.files[0];
      upload.value = '';
      if (!file) return;
      const button = $('[data-upload]');
      button.disabled = true;
      try {
        await install(file);
      } catch (e) {
        status(e.message);
      }
      button.disabled = false;
    };
    $('[data-export]').onclick = () => exportBackup(false);
    $('[data-export-active]').onclick = () => exportBackup(true);
    $('[data-restore]').onclick = () => { restoreMode = 'merge'; picker.click(); };
    $('[data-restore-clean]').onclick = () => { restoreMode = 'clean'; picker.click(); };
    picker.onchange = async () => {
      const file = picker.files?.[0];
      picker.value = '';
      if (!file) return;
      const clean = restoreMode === 'clean';
      try {
        const message = clean
          ? 'Clean restore this backup? This removes your current themes/settings and restores from the file.'
          : 'Restore this backup? It merges into your current data and overwrites matching themes/settings.';
        if (!confirm(message)) return;
        clearTimeout(timer);
        clearTimeout(hoverTimer);
        latest++;
        checkToken++;
        preview = null;
        Object.assign(browse, { results: [], total: 0, queried: '', search: '', note: '', scrollTop: 0 });
        await restoreBackup(file, clean);
        mode = GM_getValue('mode', 'auto');
        migrate();
        apply();
        dialog.close();
        await new Promise(resolve => setTimeout(resolve, 60));
        openPanel();
        status(clean ? 'Restored from clean backup' : 'Restored', true);
      } catch (e) {
        status(e.message);
      }
    };
    $('[data-close]').onclick = () => dialog.close();
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
    const page = document.documentElement.style;
    const { overflow, scrollbarGutter } = page;
    dialog.onclose = () => {
      if (tab === 'find' && view === 'available') browse.scrollTop = list.scrollTop;
      endPreview(true);
      page.overflow = overflow;
      page.scrollbarGutter = scrollbarGutter;
      host.remove();
    };
    for (const type of ['keydown', 'keyup', 'keypress']) host.addEventListener(type, event => event.stopPropagation());
    $('form').onsubmit = async event => {
      event.preventDefault();
      const submit = $('form button[type="submit"]');
      const input = $('form input');
      submit.disabled = true;
      const link = input.value;
      input.value = '';
      try {
        submit.dataset.progress = submit.dataset.lock = owner(new URL(link.trim()).href);
        await install(link);
      } catch (e) {
        status(e.message);
        input.value ||= link;
      }
      delete submit.dataset.progress;
      delete submit.dataset.lock;
      submit.textContent = 'Install';
      submit.disabled = false;
    };
    document.body.append(host);
    render();
    dialog.showModal();
    page.scrollbarGutter = 'stable';
    page.overflow = 'hidden';
    if (tab === 'find') {
      if (search.value !== browse.queried || (!browse.results.length && !browse.note)) find();
      else fill();
    }
  }

  function addVersionPill(label) {
    if (!version || !label) return;
    const pill = document.createElement('span');
    pill.className = 'Label Label--secondary';
    pill.textContent = `v${version}`;
    pill.style.marginLeft = 'auto';
    pill.style.color = 'var(--fgColor-default)';
    pill.style.borderColor = 'var(--fgColor-default)';
    label.style.display = 'flex';
    label.style.alignItems = 'center';
    label.style.flex = '1';
    label.append(pill);
  }

  function dismissMenu(entry) {
    const popover = entry.closest('[popover]');
    if (popover) {
      try { popover.hidePopover(); } catch { /* popover already hidden */ }
    }
    const dialog = entry.closest('dialog, [role="dialog"]');
    const closeControl = dialog?.querySelector('button[aria-label^="Close" i], [data-close-dialog], button.js-details-target');
    if (closeControl) closeControl.click();
    else if (dialog?.tagName === 'DIALOG' && dialog.open && typeof dialog.close === 'function') dialog.close();
    const details = entry.closest('details[open]');
    details?.querySelector('summary')?.click();
    // Primer/React overlays close on Escape; dispatching from the item bubbles to their listener.
    if (entry.isConnected) {
      entry.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', code: 'Escape', bubbles: true, cancelable: true,
      }));
    }
  }

  function addGistEntry() {
    if (document.querySelector('[data-vsix-entry]')) return;
    const profile = [...document.querySelectorAll('[role="menu"] a.ActionListContent')]
      .find(a => a.textContent.trim() === 'Your GitHub profile')?.closest('li');
    if (!profile) return;
    const entry = profile.cloneNode(true);
    entry.dataset.vsixEntry = '';
    entry.removeAttribute('data-targets');
    const link = entry.querySelector('a');
    for (const name of ['id', 'href', 'data-analytics-event']) link.removeAttribute(name);
    link.tabIndex = -1;
    link.style.cursor = 'pointer';
    const label = link.querySelector('.ActionListItem-label');
    label.textContent = 'VSIX themes';
    addVersionPill(label);
    link.onclick = event => {
      event.preventDefault();
      dismissMenu(entry);
      openPanel();
    };
    profile.after(entry);
  }

  function addMenuEntry() {
    if (location.hostname === 'gist.github.com') return addGistEntry();
    if (document.querySelector('[data-vsix-entry]')) return;
    const link = document.querySelector('[role="dialog"] a[href="/settings/profile"], [role="dialog"] a[href="/settings"], dialog a[href="/settings/profile"], dialog a[href="/settings"]');
    const item = link?.closest('li');
    if (!item) return;
    const entry = item.cloneNode(true);
    entry.dataset.vsixEntry = '';
    for (const node of [entry, ...entry.querySelectorAll('*')]) {
      for (const name of ['id', 'href', 'aria-labelledby', 'aria-describedby', 'aria-keyshortcuts', 'data-hotkey']) node.removeAttribute(name);
    }
    const walker = document.createTreeWalker(entry, NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (walker.currentNode.textContent.trim()) texts.push(walker.currentNode);
    if (!texts.length) return;
    texts[0].textContent = 'VSIX themes';
    texts.slice(1).forEach(node => { node.textContent = ''; });
    addVersionPill(texts[0].parentElement);
    const svg = entry.querySelector('svg');
    if (svg) {
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.innerHTML = '<path d="M8 1a7 7 0 1 0 0 14c1 0 1.5-.6 1.5-1.4 0-1-.8-1.1-.8-1.9 0-.6.5-1 1.2-1H12a3 3 0 0 0 3-3C15 4 11.9 1 8 1ZM4 9a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm2-3.5a1 1 0 1 1 0-2 1 1 0 0 1 0 2Zm4 0a1 1 0 1 1 0-2 1 1 0 0 1 0 2Z" fill="none" stroke="currentColor" stroke-width="1.5"/>';
    }
    const target = entry.querySelector('a, button') || entry;
    target.tabIndex = 0;
    target.setAttribute('role', 'button');
    target.style.cursor = 'pointer';
    const activate = event => {
      event.preventDefault();
      dismissMenu(entry);
      openPanel();
    };
    target.addEventListener('click', activate);
    target.addEventListener('keydown', event => { if (event.key === 'Enter') activate(event); });
    const list = item.parentElement;
    const appearance = [...list.children].find(node => /\bAppearance\b/i.test(node.textContent || ''));
    if (appearance) appearance.after(entry);
    else list.append(entry);
  }

  GM_registerMenuCommand('VSIX Themes', openPanel);
  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      enforce();
      paintIcons();
      addMenuEntry();
    });
  }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  new MutationObserver(enforce).observe(document.documentElement, {
    attributeFilter: ['data-color-mode', 'data-light-theme', 'data-dark-theme'],
  });
  system.addEventListener('change', apply);
  migrate();
  apply();
})();