import { Component, OnInit, inject } from '@angular/core';
import { IonApp, IonRouterOutlet, AlertController } from '@ionic/angular/standalone';
import { NavigationEnd, Router } from '@angular/router';
import { Platform } from '@ionic/angular';
import { App } from '@capacitor/app';
import { NotificationService } from './services/notification.service';
import { WidgetService } from './services/widget.service';
import { ThemeService } from './services/theme.service';
import { ProblemaAlmacenamiento, StorageService } from './services/storage.service';

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  imports: [IonApp, IonRouterOutlet],
})
export class AppComponent implements OnInit {
  private platform = inject(Platform);
  private router = inject(Router);
  private notificationService = inject(NotificationService);
  private widgetService = inject(WidgetService);
  private themeService = inject(ThemeService);
  private storage = inject(StorageService);
  private alertCtrl = inject(AlertController);
  private lastBack = 0;
  private problemasAvisados = new Set<ProblemaAlmacenamiento>();
  private readonly RUTA_GUARDADA = 'ultima_ruta';
  private rutaInicialProcesada = false;

  private readonly AVISOS: Record<ProblemaAlmacenamiento, { header: string; message: string }> = {
    corrupto: {
      header: 'No se pudieron leer los datos',
      message:
        'El archivo de datos del teléfono estaba dañado. Guardamos una copia del original y la app abrió sin datos. Importá tu último respaldo desde Ajustes.',
    },
    guardado: {
      header: 'No se pudo guardar',
      message:
        'El último cambio no quedó guardado en el teléfono, probablemente por falta de espacio. Exportá un respaldo desde Ajustes y liberá espacio antes de seguir.',
    },
  };

  private isOnHomeTab(): boolean {
    const url = this.router.url;
    return url === '/tabs/tab1' || url === '/tabs/tab1/' || url === '/tabs';
  }

  /** ¿La URL es la raíz de uno de los tabs? (no una página interna como estado de cuenta) */
  private esRutaDeTab(url: string): boolean {
    return /^\/tabs\/tab[1-5]\/?$/.test(url.split('?')[0].split('#')[0]);
  }

  /** ¿Hay un modal/alerta abierto? Entonces el "atrás" debe cerrarlo, no navegar. */
  private hayOverlayAbierto(): boolean {
    const overlays = document.querySelectorAll('ion-modal, ion-alert, ion-action-sheet, ion-popover, ion-loading');
    return Array.from(overlays).some((el) => !el.classList.contains('overlay-hidden'));
  }

  /** Recuerda el último tab visitado para volver ahí cuando Android reabre la app. */
  private guardarUltimaRuta(url: string): void {
    if (!this.esRutaDeTab(url)) return;
    try {
      localStorage.setItem(this.RUTA_GUARDADA, url);
    } catch {
      // Sin espacio no es crítico: solo se pierde el recuerdo del último tab.
    }
  }

  /**
   * Cuando Android recrea el proceso, el router arranca siempre en tab1.
   * Si el usuario había quedado en otro tab, lo restauramos para no perder
   * el contexto. Solo se restaura si el arranque fue en el tab de inicio,
   * así un enlace directo a una página interna no se pisa.
   */
  private restaurarUltimaRuta(urlInicial: string): void {
    const arrancoEnInicio = urlInicial === '/tabs/tab1' || urlInicial === '/tabs/tab1/' || urlInicial === '/tabs';
    if (!arrancoEnInicio) return;

    let guardada: string | null = null;
    try {
      guardada = localStorage.getItem(this.RUTA_GUARDADA);
    } catch {
      return;
    }
    if (!guardada || !this.esRutaDeTab(guardada) || guardada === urlInicial) return;
    void this.router.navigateByUrl(guardada, { replaceUrl: true });
  }

  ngOnInit() {
    this.themeService.aplicarGuardado();

    this.router.events.subscribe((evento) => {
      if (!(evento instanceof NavigationEnd)) return;
      if (!this.rutaInicialProcesada) {
        this.rutaInicialProcesada = true;
        this.restaurarUltimaRuta(evento.urlAfterRedirects);
        return;
      }
      this.guardarUltimaRuta(evento.urlAfterRedirects);
    });

    // Los fallos de lectura/escritura no pueden quedar solo en la consola:
    // el usuario tiene que enterarse antes de seguir cargando pagos.
    this.storage.problemas$.subscribe((problema) => {
      if (problema) void this.avisarProblema(problema);
    });

    this.platform.ready().then(() => {
      this.notificationService.checkAndSchedule();
      this.widgetService.actualizar();

      App.addListener('backButton', ({ canGoBack }) => {
        // Si hay un modal abierto, Ionic se encarga de cerrarlo.
        if (this.hayOverlayAbierto()) return;

        const enRaizDeTab = this.esRutaDeTab(this.router.url);

        // En una página interna (por ejemplo, estado de cuenta) Ionic ya hace
        // el pop del outlet al recibir el evento 'backbutton'. Si además
        // llamáramos a history.back() retrocederíamos dos páginas y
        // terminaríamos siempre en el tab de inicio.
        if (!enRaizDeTab) return;

        if (canGoBack) {
          // Volver a la página anterior del historial (otro tab o una ficha).
          window.history.back();
          return;
        }

        if (!this.isOnHomeTab()) {
          // Sin historial: ir al inicio sin dejar una entrada extra.
          void this.router.navigateByUrl('/tabs/tab1', { replaceUrl: true });
          return;
        }

        // Ya estás en el tab de inicio y no hay a dónde volver: doble toque para salir.
        const now = Date.now();
        if (now - this.lastBack < 2000) {
          void App.exitApp();
        } else {
          this.lastBack = now;
        }
      });

      App.addListener('appStateChange', ({ isActive }) => {
        if (isActive) {
          this.notificationService.checkAndSchedule();
          this.widgetService.actualizar();
        }
      });
    });
  }

  /** Muestra el aviso una sola vez por tipo de problema en toda la sesión. */
  private async avisarProblema(problema: ProblemaAlmacenamiento): Promise<void> {
    if (this.problemasAvisados.has(problema)) return;
    this.problemasAvisados.add(problema);

    const aviso = this.AVISOS[problema];
    const alerta = await this.alertCtrl.create({
      header: aviso.header,
      message: aviso.message,
      buttons: ['Entendido'],
    });
    await alerta.present();
  }
}
