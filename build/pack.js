/**
 * Pack script
 * Packages app.json, dist/, and public/ into packages/<microAppId>-<version>.zip.
 */

import AdmZip from 'adm-zip';
import { readFileSync, readdirSync, statSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = join(__dirname, '..');

function addDirectoryToZip(zip, dirPath, zipPath, excludedFiles = []) {
  const items = readdirSync(dirPath);
  items.forEach((item) => {
    const itemPath = join(dirPath, item);
    const itemZipPath = zipPath ? `${zipPath}/${item}` : item;
    const stat = statSync(itemPath);
    if (stat.isDirectory()) {
      addDirectoryToZip(zip, itemPath, itemZipPath, excludedFiles);
    } else if (item.endsWith('.map')) {
      excludedFiles.push(itemZipPath.replace(/\\/g, '/'));
    } else {
      zip.addFile(itemZipPath.replace(/\\/g, '/'), readFileSync(itemPath));
    }
  });
}

function pack() {
  const { microAppId, version } = JSON.parse(readFileSync(join(projectRoot, 'app.json'), 'utf-8'));
  const packagesDir = join(projectRoot, 'packages');
  if (!existsSync(packagesDir)) {
    mkdirSync(packagesDir, { recursive: true });
  }
  const zipFileName = `${microAppId}-${version}.zip`;
  const zipPath = join(packagesDir, zipFileName);

  const zip = new AdmZip();
  const excludedFiles = [];

  zip.addFile('app.json', readFileSync(join(projectRoot, 'app.json')));

  const distDir = join(projectRoot, 'dist');
  if (existsSync(distDir)) {
    addDirectoryToZip(zip, distDir, '', excludedFiles);
  }

  const publicDir = join(projectRoot, 'public');
  if (existsSync(publicDir)) {
    const publicItems = readdirSync(publicDir);
    publicItems.forEach((item) => {
      const itemPath = join(publicDir, item);
      const stat = statSync(itemPath);
      if (stat.isFile() && !item.endsWith('.map')) {
        zip.addFile(item, readFileSync(itemPath));
      } else if (stat.isDirectory()) {
        addDirectoryToZip(zip, itemPath, item, excludedFiles);
      }
    });
  }

  zip.writeZip(zipPath);
  console.log(`Package created: ${zipPath}`);
  console.log(`Entries: ${zip.getEntries().map((e) => e.entryName).join(', ')}`);
}

pack();
