#!/bin/sh
# Bundle the game into a single self-contained dist/index.html.
set -e
cd "$(dirname "$0")"
mkdir -p dist
npx --yes esbuild src/main.js --bundle --minify --format=iife \
  --alias:three=./vendor/three.module.js \
  --alias:three/addons/controls/OrbitControls.js=./vendor/addons/controls/OrbitControls.js \
  --alias:three/addons/geometries/RoundedBoxGeometry.js=./vendor/addons/geometries/RoundedBoxGeometry.js \
  --alias:three/addons/environments/RoomEnvironment.js=./vendor/addons/environments/RoomEnvironment.js \
  --outfile=dist/bundle.js
node - <<'EOF'
import { readFileSync, writeFileSync } from 'fs';
let html = readFileSync('index.html', 'utf8');
const css = readFileSync('styles.css', 'utf8');
const js = readFileSync('dist/bundle.js', 'utf8');
html = html.replace(/  <link rel="stylesheet" href="styles.css">\n/, () => `  <style>\n${css}\n  </style>\n`);
html = html.replace(/  <script type="importmap">[\s\S]*?<\/script>\n/, '');
html = html.replace(/  <script type="module" src="src\/main.js"><\/script>/, () => `  <script>\n${js}\n  </script>`);
writeFileSync('dist/index.html', html);
console.log('dist/index.html written:', Math.round(html.length / 1024), 'KB');

// artifact variant: content only, no document wrapper
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));
const artifact = [
  '<title>CUBIT</title>',
  '<link rel="preconnect" href="https://fonts.googleapis.com">',
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
  '<link href="https://fonts.googleapis.com/css2?family=Outfit:wght@500;700;800&display=swap" rel="stylesheet">',
  `<style>\n${css}\n</style>`,
  body,
].join('\n');
writeFileSync('dist/artifact.html', artifact);
console.log('dist/artifact.html written:', Math.round(artifact.length / 1024), 'KB');
EOF
rm -f dist/bundle.js
