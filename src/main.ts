import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { registerLocaleData } from '@angular/common';
import localeEs from '@angular/common/locales/es';
import localeEsExtra from '@angular/common/locales/extra/es';
registerLocaleData(localeEs, 'es', localeEsExtra);

document.addEventListener('animationstart', (event: AnimationEvent) => {
  if (!(event.target instanceof HTMLElement)) return;
  const aviso = event.target;
  if (event.animationName === 'aviso-salida') {
    aviso.style.setProperty('--aviso-altura', `${aviso.offsetHeight}px`);
  } else if (event.animationName === 'aviso-entrada') {
    requestAnimationFrame(() => {
      if (!aviso.isConnected || aviso.closest('.aviso-salida')) return;
      aviso.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        block: 'center',
        inline: 'nearest'
      });
    });
  }
});

// Cuando un chunk JS ya no existe en el servidor (tras un redespliegue),
// el navegador lanza "Failed to fetch dynamically imported module".
// En ese caso recargamos la página UNA sola vez para obtener la versión nueva.
window.addEventListener('error', (event) => {
  const msg: string = event.message ?? '';
  if (msg.includes('dynamically imported module') || msg.includes('Importing a module script failed')) {
    const reloaded = sessionStorage.getItem('__chunk_reload__');
    if (!reloaded) {
      sessionStorage.setItem('__chunk_reload__', '1');
      window.location.reload();
    }
  }
});

bootstrapApplication(App, appConfig)
  .catch((err) => console.error(err));
