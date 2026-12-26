import componentsConfig from '../config/components.config.js';
import appConfig from '../config/app.config.js';
import { VERSION as SP_API_VERSION } from '@sun-panel/micro-app';

const isDevServer = import.meta.env.DEV && !import.meta.env.PROD;
const isTestBuild = import.meta.env.PROD && import.meta.env.MODE === 'development';

const getMicroAppId = (config) => {
  if (isDevServer) return `${config.microAppId}-dev`;
  if (isTestBuild) return `${config.microAppId}-test`;
  return config.microAppId;
};

const microAppPackage = {
  appConfig: {
    ...appConfig,
    apiVersion: SP_API_VERSION,
    microAppId: getMicroAppId(appConfig),
    dev: isDevServer || isTestBuild,
  },
  components: componentsConfig,
};

export default microAppPackage;
