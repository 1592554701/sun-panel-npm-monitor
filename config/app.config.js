/**
 * Sun-Panel V2 Micro-App Configuration
 * Nginx Proxy Manager Monitor
 */

export default {
  appJsonVersion: '1.1',
  author: 'nixx',
  microAppId: 'nixx-npm-monitor',
  version: '1.2.1',
  entry: 'main.js',
  icon: 'icon.svg',
  debug: false,

  appInfo: {
    appName: '$t:APP_NAME',
    description: '$t:DESCRIPTION',
    networkDescription: '$t:NETWORK_DESCRIPTION',
  },

  locales: {
    'zh-CN': 'zh-CN.json',
    'en-US': 'en-US.json',
  },

  defaultLocale: 'zh-CN',

  permissions: [
    'network',
    'dataNode',
  ],

  networkDomains: [],

  dataNodes: {
    npmConfig: {
      scope: 'user',
      isPublic: false,
    },
    npmAuth: {
      scope: 'user',
      isPublic: false,
    },
    npmPrefs: {
      scope: 'user',
      isPublic: false,
    },
  },
};
