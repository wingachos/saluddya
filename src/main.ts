import { registerLocaleData } from '@angular/common';
import localeEs from '@angular/common/locales/es';
import localeEsPe from '@angular/common/locales/es-PE';
import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

registerLocaleData(localeEs, 'es');
registerLocaleData(localeEsPe, 'es-PE');

bootstrapApplication(App, appConfig)
  .catch((err) => console.error(err));
