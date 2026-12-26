export const PROJECT_FILES = [
  'assets/icon.png',
  'backup-pre-5.0/game.json',
  'backup-pre-5.0/index.html',
  'backup-pre-5.0/src/haptics.js',
  'backup-pre-5.0/src/hud.js',
  'backup-pre-5.0/src/icons.js',
  'backup-pre-5.0/src/main.js',
  'backup-pre-5.0/src/scene.js',
  'backup-pre-5.0/src/scenes/BootScene.js',
  'backup-pre-5.0/src/scenes/HordeScene.js',
  'backup-pre-5.0/src/theme.js',
  'backup-pre-5.0/src/zombie-archetypes.js',
  'backup-pre-5.0/styles/main.css',
  'export.html',
  'game.html',
  'game.json',
  'index.html',
  'manifest.webmanifest',
  'src/ai-director.js',
  'src/animation.js',
  'src/audio.js',
  'src/collision.js',
  'src/decals.js',
  'src/game-config.js',
  'src/gamepad.js',
  'src/haptics.js',
  'src/hud.js',
  'src/icons.js',
  'src/main.js',
  'src/maps.js',
  'src/project-export.js',
  'src/scene.js',
  'src/scenes/BootScene.js',
  'src/scenes/HordeScene.js',
  'src/scenes/MainMenuScene.js',
  'src/single-file-export.js',
  'src/store.js',
  'src/textures.js',
  'src/theme.js',
  'src/ui/menu-utils.js',
  'src/ui/settings-panel.js',
  'src/weapon-models.js',
  'src/weather.js',
  'src/world/batch.js',
  'src/world/kit.js',
  'src/world/maps/ascension.js',
  'src/world/maps/dieRise.js',
  'src/world/maps/five.js',
  'src/world/maps/kino.js',
  'src/world/maps/moon.js',
  'src/world/maps/shadows.js',
  'src/world/skies.js',
  'src/zombie-archetypes.js',
  'styles/main.css',
  'sw.js',
  'tools/bundle.mjs',
  'tools/project-export.js',
  'vendor/LUCIDE-LICENSE.md',
  'vendor/symbols.js',
  'vendor/three/THREE-LICENSE.md',
  'vendor/three/three.core.min.js',
  'vendor/three/three.module.min.js'
];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function joinBytes(chunks) {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function writeTarString(header, offset, length, value) {
  const bytes = encoder.encode(String(value));
  if (bytes.length > length) throw new Error(`TAR path or field is too long: ${value}`);
  header.set(bytes, offset);
}

function tarOctal(value, length) {
  const encoded = Number(value).toString(8).padStart(length - 1, '0');
  if (encoded.length >= length) throw new Error('A file is too large for a TAR archive.');
  return `${encoded}\0`;
}

function buildTar(entries) {
  const chunks = [];
  for (const entry of entries) {
    const header = new Uint8Array(512);
    writeTarString(header, 0, 100, entry.path);
    writeTarString(header, 100, 8, tarOctal(0o644, 8));
    writeTarString(header, 108, 8, tarOctal(0, 8));
    writeTarString(header, 116, 8, tarOctal(0, 8));
    writeTarString(header, 124, 12, tarOctal(entry.bytes.length, 12));
    writeTarString(header, 136, 12, tarOctal(Math.floor(Date.now() / 1000), 12));
    header.fill(0x20, 148, 156);
    header[156] = 0x30;
    writeTarString(header, 257, 6, 'ustar\0');
    writeTarString(header, 263, 2, '00');
    let checksum = 0;
    for (const byte of header) checksum += byte;
    writeTarString(header, 148, 8, `${checksum.toString(8).padStart(6, '0')}\0 `);

    chunks.push(header);
    const paddedData = new Uint8Array(Math.ceil(entry.bytes.length / 512) * 512);
    paddedData.set(entry.bytes);
    chunks.push(paddedData);
  }
  chunks.push(new Uint8Array(1024));
  return joinBytes(chunks);
}

function readTarOctal(bytes, offset, length) {
  const text = decoder.decode(bytes.subarray(offset, offset + length)).replace(/\0.*$/, '').trim();
  return text ? Number.parseInt(text, 8) : 0;
}

function sameBytes(left, right) {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
  return true;
}

export function validateTar(tarBytes, expectedEntries) {
  const expectedPaths = expectedEntries.map((entry) => typeof entry === 'string' ? entry : entry.path);
  let offset = 0;
  const names = [];
  for (let index = 0; index < expectedPaths.length; index += 1) {
    if (offset + 512 > tarBytes.length) throw new Error(`TAR header ${index + 1} is truncated.`);
    const header = tarBytes.subarray(offset, offset + 512);
    const nameEnd = header.indexOf(0);
    const name = decoder.decode(header.subarray(0, nameEnd < 0 ? 100 : nameEnd));
    if (name !== expectedPaths[index]) throw new Error(`Unexpected TAR path: ${name}`);
    if (decoder.decode(header.subarray(257, 263)) !== 'ustar\0') throw new Error(`Invalid USTAR header for ${name}.`);

    const expectedChecksum = readTarOctal(header, 148, 8);
    let actualChecksum = 0;
    for (let byteIndex = 0; byteIndex < 512; byteIndex += 1) {
      actualChecksum += byteIndex >= 148 && byteIndex < 156 ? 0x20 : header[byteIndex];
    }
    if (actualChecksum !== expectedChecksum) throw new Error(`TAR header checksum failed for ${name}.`);

    const size = readTarOctal(header, 124, 12);
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBytes.length) throw new Error(`TAR data is truncated for ${name}.`);
    const expected = expectedEntries[index];
    if (expected && typeof expected === 'object' && !sameBytes(tarBytes.subarray(dataStart, dataEnd), expected.bytes)) {
      throw new Error(`TAR file data check failed for ${name}.`);
    }
    names.push(name);
    offset = dataStart + Math.ceil(size / 512) * 512;
  }

  if (tarBytes.length - offset < 1024) throw new Error('TAR end markers are missing.');
  for (let index = offset; index < tarBytes.length; index += 1) {
    if (tarBytes[index] !== 0) throw new Error('TAR has unexpected data after its final entry.');
  }
  if (!names.includes('index.html')) throw new Error('index.html is missing from the TAR root.');
  return names;
}

export function buildTarFromEntries(entries) {
  const tarBytes = buildTar(entries);
  validateTar(tarBytes, entries);
  return new Blob([tarBytes], { type: 'application/x-tar' });
}

export async function buildProjectTar(onProgress) {
  const entries = [];
  for (let i = 0; i < PROJECT_FILES.length; i += 1) {
    const path = PROJECT_FILES[i];
    onProgress?.(`PACKAGING ${i + 1}/${PROJECT_FILES.length} · ${path}`);
    const response = await fetch(`./${path}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    entries.push({ path, bytes: new Uint8Array(await response.arrayBuffer()) });
  }
  const blob = buildTarFromEntries(entries);
  const files = validateTar(new Uint8Array(await blob.arrayBuffer()), entries);
  return { blob, files };
}

function embeddedTarBlob() {
  const encoded = window.__QZ_PROJECT_TAR_B64__;
  if (!encoded) return null;
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: 'application/x-tar' });
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function downloadProjectFolder(onProgress) {
  try {
    let blob = embeddedTarBlob();
    let files;
    if (blob) {
      onProgress?.('VERIFYING EMBEDDED UNCOMPRESSED PROJECT…');
      files = validateTar(new Uint8Array(await blob.arrayBuffer()), PROJECT_FILES);
    } else {
      const archive = await buildProjectTar(onProgress);
      blob = archive.blob;
      files = archive.files;
    }
    saveBlob(blob, 'game-project.tar');
    onProgress?.(`DOWNLOAD STARTED · UNCOMPRESSED TAR VERIFIED · ${files.length} PROJECT FILES · ${(blob.size / 1024).toFixed(0)} KB`);
    return { ok: true, files, size: blob.size };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    onProgress?.(`PROJECT EXPORT FAILED · ${message}`);
    return { ok: false, files: [], size: 0, error: message };
  }
}
