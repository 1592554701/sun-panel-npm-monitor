/**
 * Locales compiler
 * Compiles locales/*.js to dist/locales/*.json.
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import vm from 'vm';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

export function compileLocales() {
  const localesDir = join(__dirname, '../../locales');
  const outputDir = join(__dirname, '../../dist/locales');

  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }
  if (!existsSync(localesDir)) {
    console.warn('locales directory not found:', localesDir);
    return;
  }

  const files = readdirSync(localesDir).filter((file) => file.endsWith('.js'));
  files.forEach((file) => {
    const locale = file.replace('.js', '');
    const sourcePath = join(localesDir, file);
    const content = readFileSync(sourcePath, 'utf-8');
    const cleanContent = content
      .replace(/^\uFEFF/, '')
      .replace(/export\s+default\s+/, '')
      .trim()
      .replace(/;$/, '')
      .trim();
    const translations = vm.runInNewContext('(' + cleanContent + ')');
    const outputPath = join(outputDir, `${locale}.json`);
    writeFileSync(outputPath, JSON.stringify(translations, null, 2), 'utf-8');
    console.log(`Compiled ${file} -> dist/locales/${locale}.json`);
  });
}
