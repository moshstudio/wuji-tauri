/* eslint-disable perfectionist/sort-imports */
import 'reflect-metadata';
import { createPinia } from 'pinia';
import { Dialog, ImagePreview, Lazyload, Notify, Sticky, Toast } from 'vant';

import { createApp } from 'vue';

import App from './App.vue';
import { router } from './router';

import HorizontalScrollDirective from './utils/directives/horizontalScroll';
import HoverDelay from './utils/directives/hoverDelay';
import RememberScrollDirective from './utils/directives/rememberScroll';
import TooltipDirective from './utils/directives/tooltip';

import 'vant/es/toast/style';
import 'vant/es/dialog/style';
import 'vant/es/notify/style';
import 'vant/es/sticky/style';
import 'vant/es/image-preview/style';
import '@vant/touch-emulator';
import '@/styles/index.css';
import '@/styles/interaction.less';
import '@tinymomentum/liquid-glass-vue/dist/liquid-glass-vue.css';

createApp(App)
  .use(createPinia())
  .use(Lazyload)
  .use(Toast)
  .use(Dialog)
  .use(Notify)
  .use(Sticky)
  .use(ImagePreview)
  .use(router)
  .directive('remember-scroll', RememberScrollDirective)
  .directive('horizontal-scroll', HorizontalScrollDirective)
  .directive('hover-delay', HoverDelay)
  .directive('tooltip', TooltipDirective)
  .mount('#app');
