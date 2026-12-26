// Browser-side single-file exporter.
//
// Runs the same rewrite as tools/bundle.mjs, but in the page: it fetches the
// modular source files, turns each into a Blob module URL and offers one
// self-contained HTML download that works offline with no server.

import { VERSION } from './game-config.js';
import { buildProjectTar } from './project-export.js';

const MODULES = [
  'vendor/three/three.core.min.js',
  'vendor/three/three.module.min.js',
  'vendor/symbols.js',
  'src/icons.js',
  'src/theme.js',
  'src/haptics.js',
  'src/hud.js',
  'src/game-config.js',
  'src/store.js',
  'src/ai-director.js',
  'src/audio.js',
  'src/gamepad.js',
  'src/animation.js',
  'src/collision.js',
  'src/decals.js',
  'src/weather.js',
  'src/textures.js',
  'src/weapon-models.js',
  'src/zombie-archetypes.js',
  'src/scene.js',
  'src/ui/menu-utils.js',
  'src/ui/settings-panel.js',
  'src/world/kit.js',
  'src/world/batch.js',
  'src/world/skies.js',
  'src/world/maps/kino.js',
  'src/world/maps/five.js',
  'src/world/maps/ascension.js',
  'src/world/maps/moon.js',
  'src/world/maps/shadows.js',
  'src/world/maps/dieRise.js',
  'src/maps.js',
  'src/scenes/BootScene.js',
  'src/scenes/HordeScene.js',
  'src/project-export.js',
  'src/single-file-export.js',
  'src/scenes/MainMenuScene.js',
  'src/main.js'
];

const IMPORT_SPECIFIER = /(from\s*|import\s*)(["'])([^"']+)\2/g;

function resolveModulePath(fromPath, specifier) {
  if (specifier === 'three') return 'vendor/three/three.module.min.js';
  if (!specifier.startsWith('.')) return null;
  const base = fromPath.split('/').slice(0, -1);
  for (const part of specifier.split('/')) {
    if (part === '.' || part === '') continue;
    if (part === '..') base.pop();
    else base.push(part);
  }
  return base.join('/');
}

function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function fetchText(path) {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.text();
}

async function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export async function buildSingleFileHtml(onProgress) {
  const paths = [...MODULES];
  const placeholders = new Map();
  paths.forEach((path, index) => placeholders.set(path, `__QZMOD_${index}__`));

  const files = [];
  for (let i = 0; i < paths.length; i += 1) {
    const path = paths[i];
    onProgress?.(`READING ${i + 1} / ${paths.length}`);
    let code = await fetchText(path);
    if (path.endsWith('.js')) {
      code = code.replace(IMPORT_SPECIFIER, (match, prefix, quote, specifier) => {
        const target = resolveModulePath(path, specifier);
        const id = target && placeholders.get(target);
        return id ? `${prefix}${quote}${id}${quote}` : match;
      });
    }
    files.push({ id: placeholders.get(path), code });
  }

  onProgress?.('ASSEMBLING');
  const css = await fetchText('styles/main.css');
  const iconBlob = await (await fetch('assets/icon.png')).blob();
  const iconData = await blobToBase64(iconBlob);
  onProgress?.('PACKAGING UNCOMPRESSED PROJECT FOLDER…');
  const projectArchive = await buildProjectTar(onProgress);
  const projectTarBase64 = await blobToBase64(projectArchive.blob);

  // Escape the payload for an inline script element.
  const payload = JSON.stringify({ modules: files, projectTarBase64 }).replace(/</g, '\\u003c');
  const safeCss = css.replace(/<\/style/gi, '<\\/style');

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
    <meta name="apple-mobile-web-app-title" content="Quantum Zombies">
    <meta name="mobile-web-app-capable" content="yes">
    <meta name="theme-color" content="#071016">
    <title>Quantum Zombies ${VERSION} — Project Quantum Umbra</title>
    <link rel="icon" href="data:image/png;base64,${iconData}">
    <link rel="apple-touch-icon" href="data:image/png;base64,${iconData}">
    <style>
${safeCss}
    </style>
  </head>
  <body>
    <div id="stage"></div>
    <div id="hud"></div>
    <div id="rotate-lock" role="status" aria-live="polite">
      <div class="rotate-lock-inner">
        <span class="rotate-lock-icon" aria-hidden="true"></span>
        <strong>ROTATE TO LANDSCAPE</strong>
        <small>Quantum Zombies plays in landscape. Turn your device sideways to continue.</small>
      </div>
    </div>
    <script id="quantum-zombies-bundle" type="application/json">${payload}</script>
    <script>
      (function bootSingleFileGame() {
        var payload = JSON.parse(document.getElementById('quantum-zombies-bundle').textContent);
        window.__QZ_PROJECT_TAR_B64__ = payload.projectTarBase64;
        var urls = {};
        var ids = Object.keys(urls);
        for (var i = 0; i < payload.modules.length; i += 1) {
          var module = payload.modules[i];
          var code = module.code;
          for (var j = 0; j < payload.modules.length; j += 1) {
            var earlier = payload.modules[j];
            if (!urls[earlier.id]) continue;
            code = code.split(earlier.id).join(urls[earlier.id]);
          }
          urls[module.id] = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        }
        var entry = payload.modules[payload.modules.length - 1];
        var script = document.createElement('script');
        script.type = 'module';
        script.src = urls[entry.id];
        document.body.appendChild(script);
      })();
    </script>
  </body>
</html>`;
}

export async function downloadSingleFileGame(onProgress) {
  try {
    const html = await buildSingleFileHtml(onProgress);
    const blob = new Blob([html], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `quantum-zombies-${VERSION}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    onProgress?.(`BROWSER DOWNLOAD STARTED · ${(blob.size / 1024).toFixed(0)} KB`);
    return true;
  } catch (error) {
    onProgress?.(`EXPORT UNAVAILABLE HERE · ${error.message}`);
    return false;
  }
}

void escapeHtml;
