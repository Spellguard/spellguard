// SPDX-License-Identifier: Apache-2.0
//
// Makes a package's tsc output loadable by Node's ESM loader.
//
// The workspace compiles with `moduleResolution: "bundler"`, so source files
// import siblings without an extension (`./attestation`) and tsc emits those
// specifiers unchanged. Bundlers resolve them; Node does not, so
// `import '@spellguard/client'` fails with ERR_MODULE_NOT_FOUND, and a
// TypeScript consumer on `moduleResolution: "nodenext"` gets every type as
// `any`. This rewrites each relative specifier in the emitted .js and .d.ts
// files to the file it names (`./attestation.js`, `./types/index.js`), and
// fails the build when a specifier names no emitted file.
//
// Usage, from a package directory after tsc: node <this file> dist

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';

const distDir = resolve(process.argv[2] ?? 'dist');
// The TypeScript scanner finds import and export specifiers and skips
// comments and strings, which a regex over the output would not.
const ts = createRequire(join(process.cwd(), 'package.json'))('typescript');

const isRelative = (spec) => spec.startsWith('./') || spec.startsWith('../');
const hasExtension = (spec) => /\.(?:m?js|cjs|json)$/.test(spec);

function exists(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function resolveSpecifier(fromFile, spec, declaration) {
  const base = resolve(dirname(fromFile), spec);
  const emitted = (stem) =>
    exists(`${stem}.js`) || (declaration && exists(`${stem}.d.ts`));
  if (emitted(base)) return `${spec}.js`;
  if (emitted(join(base, 'index')))
    return `${spec.replace(/\/$/, '')}/index.js`;
  return null;
}

function rewrite(file) {
  const declaration = file.endsWith('.d.ts');
  const text = readFileSync(file, 'utf8');
  const { importedFiles } = ts.preProcessFile(text, true, true);
  const edits = [];
  for (const ref of importedFiles) {
    if (!isRelative(ref.fileName) || hasExtension(ref.fileName)) continue;
    const next = resolveSpecifier(file, ref.fileName, declaration);
    if (!next) {
      throw new Error(`${file}: '${ref.fileName}' names no emitted file`);
    }
    // ref.pos is the scanner's offset near the literal (it points at the
    // opening quote); find the quoted specifier itself and replace only it.
    const at = text.indexOf(ref.fileName, ref.pos);
    const quote = text[at - 1];
    if (
      at < 0 ||
      (quote !== "'" && quote !== '"') ||
      text[at + ref.fileName.length] !== quote
    ) {
      throw new Error(
        `${file}: cannot locate specifier '${ref.fileName}' near offset ${ref.pos}`,
      );
    }
    edits.push({ pos: at, end: at + ref.fileName.length, next });
  }
  if (edits.length === 0) return 0;
  let out = text;
  for (const { pos, end, next } of edits.sort((a, b) => b.pos - a.pos)) {
    out = out.slice(0, pos) + next + out.slice(end);
  }
  writeFileSync(file, out);
  return edits.length;
}

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (path.endsWith('.js') || path.endsWith('.d.ts')) yield path;
  }
}

let files = 0;
let specifiers = 0;
for (const file of walk(distDir)) {
  const n = rewrite(file);
  if (n > 0) {
    files += 1;
    specifiers += n;
  }
}
console.log(
  `add-esm-extensions: ${specifiers} specifiers in ${files} files under ${distDir}`,
);
