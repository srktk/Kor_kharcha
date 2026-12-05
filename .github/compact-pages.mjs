// Builds the published copy of the site in _site/: every file as it is, except index.html, whose own <script> and
// <style> blocks lose their spaces and comments (nothing renamed, the HTML left alone): the same as the Android app's copy.
// If anything goes wrong the page is published unchanged.
import { readFileSync, writeFileSync, cpSync, rmSync, readdirSync, mkdirSync } from 'node:fs';
import esbuild from 'esbuild';

const squeeze = (loader, code) => esbuild.transformSync(code, { loader, charset: 'utf8', legalComments: 'none', lineLimit: 800, ...(loader === 'css' ? { minify: true } : { minifyWhitespace: true }) }).code;
rmSync('_site', { recursive: true, force: true });
mkdirSync('_site');
for (const f of readdirSync('.')) if (!['.git', '.github', '_site', 'node_modules'].includes(f)) cpSync(f, '_site/' + f, { recursive: true });
const html = readFileSync('index.html', 'utf8');
try {
  const out = html
    .replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (m, open, code, close) => open + squeeze('css', code) + close)
    .replace(/(<script(?![^>]*\bsrc=)[^>]*>)([\s\S]*?)(<\/script>)/g, (m, open, code, close) => open + squeeze('js', code) + close);
  writeFileSync('_site/index.html', out);
  console.log(`index.html ${html.length} -> ${out.length} bytes`);
} catch (e) {
  console.error('compacting failed, publishing the page as it is:', e.message);
}
