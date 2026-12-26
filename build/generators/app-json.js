/**
 * app.json generator
 * Extracts metadata from config/app.config.js and config/components.config.js.
 */

import appConfig from '../../config/app.config.js';
import { writeFileSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const microAppEntryPath = require.resolve('@sun-panel/micro-app');
const microAppRoot = dirname(dirname(microAppEntryPath));
const SP_API_VERSION = JSON.parse(readFileSync(join(microAppRoot, 'package.json'), 'utf-8')).version;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const isTest = process.env.NODE_ENV === 'development';

function extractComponentsMeta() {
  const componentsConfigPath = join(__dirname, '../../config/components.config.js');
  const content = readFileSync(componentsConfigPath, 'utf-8');
  let code = content.replace(/import\s+.*?from\s+['"][\w\-/.@]+['"];\s*/g, '');
  code = code.replace(/export\s+default\s+/, '');
  code = code.replace(/component:\s*\w+/g, 'component: null');
  code = code.trim().replace(/;$/, '');
  return eval(`(${code})`);
}

function generateAppJson() {
  const { microAppId, ...restConfig } = appConfig;
  const components = extractComponentsMeta();
  const finalMicroId = isTest ? `${microAppId}-test` : microAppId;

  const appJson = {
    ...restConfig,
    appJsonVersion: restConfig.appJsonVersion || '1.1',
    microAppId: finalMicroId,
    debug: isTest ? true : restConfig.debug,
    apiVersion: SP_API_VERSION,
    components: {
      pages: {},
      widgets: {},
    },
  };

  if (components.pages) {
    for (const [name, page] of Object.entries(components.pages)) {
      const pageMeta = { ...page };
      delete pageMeta.component;
      appJson.components.pages[name] = pageMeta;
    }
  }

  if (components.widgets) {
    for (const [name, widget] of Object.entries(components.widgets)) {
      const widgetMeta = { ...widget };
      delete widgetMeta.component;
      appJson.components.widgets[name] = widgetMeta;
    }
  }

  const outputPath = join(__dirname, '../../app.json');
  writeFileSync(outputPath, JSON.stringify(appJson, null, 2), 'utf-8');
  console.log(`app.json generated: ${outputPath} (${finalMicroId}, apiVersion=${SP_API_VERSION})`);
  return appJson;
}

const appJson = generateAppJson();
export default appJson;
export { generateAppJson };
