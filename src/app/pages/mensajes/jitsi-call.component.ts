import { AfterViewInit, Component, ElementRef, OnDestroy, ViewChild, input, output, signal } from '@angular/core';
import { JitsiMeetingToken } from '../../services/messages.service';

interface JitsiApi {
  addListener(event: string, callback: () => void): void;
  dispose(): void;
}

declare global {
  interface Window {
    JitsiMeetExternalAPI?: new (domain: string, options: Record<string, unknown>) => JitsiApi;
  }
}

@Component({
  selector: 'app-jitsi-call',
  standalone: true,
  template: `
    <section class="call-overlay" role="dialog" aria-modal="true" aria-label="Videollamada SaludYA">
      <header class="call-toolbar"><div><strong>Videollamada de SaludYA</strong><small>La llamada es privada para los participantes de la cita.</small></div>
        <button type="button" (click)="closeCall()">Salir de la llamada</button>
      </header>
      @if(error()){<div class="call-error" role="alert">{{error()}}</div>}
      <div #meetingHost class="meeting-host"></div>
    </section>`,
  styles: [`
    :host{position:fixed;z-index:2000;inset:0}.call-overlay{height:100dvh;background:#0c1726;display:flex;flex-direction:column}.call-toolbar{height:58px;flex:none;padding:0 18px;display:flex;align-items:center;justify-content:space-between;gap:12px;background:#fff}.call-toolbar div{display:grid;gap:3px}.call-toolbar strong{font-size:12px;color:#193451}.call-toolbar small{font-size:9px;color:#75849a}.call-toolbar button{border:0;border-radius:9px;background:#e94e55;color:#fff;padding:9px 12px;font:inherit;font-size:10px;font-weight:700;cursor:pointer}.meeting-host{min-height:0;flex:1}.call-error{position:absolute;z-index:2;left:50%;top:76px;transform:translateX(-50%);max-width:90%;padding:10px 14px;border-radius:10px;background:#fff1f1;color:#a33;font-size:11px}@media(max-width:600px){.call-toolbar{padding:0 10px}.call-toolbar small{max-width:200px;line-height:1.3}.call-toolbar button{padding:8px;font-size:9px}}`],
})
export class JitsiCallComponent implements AfterViewInit, OnDestroy {
  readonly meeting = input.required<JitsiMeetingToken>();
  readonly close = output<void>();
  readonly error = signal('');
  @ViewChild('meetingHost', { static: true }) private host!: ElementRef<HTMLDivElement>;
  private api: JitsiApi | null = null;
  private closed = false;
  private destroyed = false;

  async ngAfterViewInit(): Promise<void> {
    try {
      await this.loadApi(this.meeting().appId);
      if (this.destroyed) return;
      const JitsiMeetExternalAPI = window.JitsiMeetExternalAPI;
      if (!JitsiMeetExternalAPI) throw new Error('No se pudo cargar Jitsi. Revisa tu conexión.');
      const { appId, room, token, displayName } = this.meeting();
      this.api = new JitsiMeetExternalAPI('8x8.vc', {
        roomName: `${appId}/${room}`,
        parentNode: this.host.nativeElement,
        width: '100%',
        height: '100%',
        jwt: token,
        userInfo: { displayName },
        configOverwrite: { prejoinConfig: { enabled: true } },
      });
      this.api.addListener('readyToClose', () => this.closeCall());
      this.api.addListener('videoConferenceLeft', () => this.closeCall());
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'No se pudo iniciar la videollamada.');
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.api?.dispose();
  }

  closeCall(): void {
    if (this.closed) return;
    this.closed = true;
    this.api?.dispose();
    this.api = null;
    this.close.emit();
  }

  private loadApi(appId: string): Promise<void> {
    if (window.JitsiMeetExternalAPI) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = `https://8x8.vc/${encodeURIComponent(appId)}/external_api.js`;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error('No se pudo cargar Jitsi. Revisa tu conexión.'));
      document.head.appendChild(script);
    });
  }
}
