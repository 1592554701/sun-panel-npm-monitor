import { NpmMonitorWidget } from '../src/components/widgets/NpmMonitorWidget.js';
import { NpmConfigPage } from '../src/components/pages/NpmConfigPage.js';
import { NpmDetailPage } from '../src/components/pages/NpmDetailPage.js';

export default {
  pages: {
    'npm-config-page': {
      component: NpmConfigPage,
      type: 'config',
      background: '#ffffff',
      backgroundDark: '#141923',
      headerTextColor: '#111827',
      headerTextColorDark: '#f3f4f6',
      width: 480,
      height: 560,
      resize: true,
      move: true,
    },
    'npm-detail-page': {
      component: NpmDetailPage,
      type: 'main',
      background: '#f8fafc',
      backgroundDark: '#0f141e',
      headerTextColor: '#0f172a',
      headerTextColorDark: '#f8fafc',
      width: 920,
      height: 660,
      showFullscreenBtn: true,
      resize: true,
      move: true,
    },
  },
  widgets: {
    'npm-monitor-widget': {
      component: NpmMonitorWidget,
      configComponentName: 'npm-config-page',
      size: ['1x1', '1x2', '2x1', '2x2', '2x4', '4x4', '1xfull'],
      background: '',
      isModifyBackground: false,
      widgetName: '$t:WIDGET_NAME',
      widgetDescription: '$t:WIDGET_DESCRIPTION',
      sort: 10,
    },
  },
};
