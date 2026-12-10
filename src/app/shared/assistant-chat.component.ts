import { Component, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

type AssistantLink = { label: string; path: string };
type AssistantMessage = { id: number; author: 'assistant' | 'user'; text: string; links?: AssistantLink[] };

@Component({
  selector: 'app-assistant-chat',
  standalone: true,
  template: `
    <button class="assistant-launcher" type="button" (click)="toggle()" [attr.aria-expanded]="open()" aria-label="Abrir asistencia SaludYA">
      <span aria-hidden="true">✦</span><span>Ayuda</span>
    </button>

    @if (open()) {
      <section class="assistant-panel" role="dialog" aria-modal="false" aria-labelledby="assistant-title">
        <header class="assistant-header">
          <div class="assistant-avatar" aria-hidden="true">✦</div>
          <div><h2 id="assistant-title">Asistencia SaludYA</h2><p>Guía automática de la plataforma</p></div>
          <button class="assistant-close" type="button" (click)="toggle()" aria-label="Cerrar asistencia">×</button>
        </header>

        <div class="assistant-thread" #thread role="log" aria-live="polite" aria-relevant="additions text">
          @for (message of messages(); track message.id) {
            <article class="assistant-message" [class.from-user]="message.author==='user'">
              <p>{{ message.text }}</p>
              @if (message.links?.length) {
                <div class="assistant-links">
                  @for (link of message.links; track link.path) {
                    <button type="button" (click)="go(link.path)">{{ link.label }} <span aria-hidden="true">→</span></button>
                  }
                </div>
              }
            </article>
          }
          @if (messages().length === 1) {
            <div class="assistant-suggestions" aria-label="Temas frecuentes">
              <button type="button" (click)="ask('Quiero reservar una cita')">Reservar cita</button>
              <button type="button" (click)="ask('Quiero ver mis citas')">Mis citas</button>
              <button type="button" (click)="ask('Cómo funcionan las llamadas')">Videollamadas</button>
            </div>
          }
        </div>

        <form class="assistant-composer" (submit)="submit($event)">
          <label class="visually-hidden" for="assistant-input">Escribe tu consulta</label>
          <input id="assistant-input" type="text" [value]="draft()" (input)="draft.set($any($event.target).value)" placeholder="¿En qué te ayudo?" maxlength="500" autocomplete="off">
          <button type="submit" [disabled]="!draft().trim()" aria-label="Enviar mensaje">Enviar</button>
        </form>
        <p class="assistant-footnote">No reemplaza la orientación de un profesional de salud.</p>
      </section>
    }
  `,
  styles: [`
    :host{position:fixed;z-index:1400;right:22px;bottom:22px;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:#173451}
    .assistant-launcher{display:flex;align-items:center;gap:8px;margin-left:auto;border:0;border-radius:999px;padding:12px 17px;background:#087bfa;color:#fff;font:inherit;font-size:12px;font-weight:750;box-shadow:0 8px 24px #0b4b8b35;cursor:pointer}
    .assistant-launcher span:first-child{font-size:17px}.assistant-panel{position:absolute;right:0;bottom:58px;display:flex;flex-direction:column;width:min(360px,calc(100vw - 28px));height:min(500px,calc(100dvh - 110px));overflow:hidden;border:1px solid #dfe8f2;border-radius:18px;background:#fff;box-shadow:0 18px 55px #193b602e}
    .assistant-header{display:flex;align-items:center;gap:10px;padding:13px 14px;border-bottom:1px solid #edf1f6;background:#fff}.assistant-avatar{width:35px;height:35px;flex:none;display:grid;place-items:center;border-radius:12px;background:#eaf4ff;color:#087bfa;font-size:19px}.assistant-header h2{margin:0;color:#183653;font-size:12px}.assistant-header p{margin:3px 0 0;color:#8391a3;font-size:9px}.assistant-close{width:29px;height:29px;margin-left:auto;border:0;border-radius:8px;background:#f2f5f8;color:#687b91;font-size:20px;cursor:pointer}
    .assistant-thread{display:flex;flex:1;flex-direction:column;align-items:flex-start;gap:10px;overflow:auto;padding:14px;background:#f7f9fc}.assistant-message{max-width:88%;padding:10px 11px;border:1px solid #e5edf6;border-radius:12px 12px 12px 4px;background:#fff}.assistant-message.from-user{align-self:flex-end;border-color:#087bfa;background:#087bfa;color:#fff;border-radius:12px 12px 4px 12px}.assistant-message p{margin:0;color:#465d76;font-size:10px;line-height:1.55;white-space:pre-line}.assistant-message.from-user p{color:#fff}.assistant-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:9px}.assistant-links button,.assistant-suggestions button{border:1px solid #cfe2f8;border-radius:8px;padding:7px 9px;background:#f3f8ff;color:#176fc5;font:inherit;font-size:9px;font-weight:700;cursor:pointer}.assistant-links button span{margin-left:4px}.assistant-suggestions{display:flex;flex-wrap:wrap;gap:6px}.assistant-suggestions button{background:#fff}.assistant-composer{display:flex;gap:8px;padding:10px;border-top:1px solid #edf1f6;background:#fff}.assistant-composer input{min-width:0;flex:1;border:1px solid #e0e8f1;border-radius:10px;padding:10px;color:#294461;font:inherit;font-size:10px;outline:none}.assistant-composer input:focus{border-color:#8ab9ed;box-shadow:0 0 0 2px #087bfa16}.assistant-composer button{border:0;border-radius:9px;padding:0 12px;background:#087bfa;color:white;font:inherit;font-size:10px;font-weight:750;cursor:pointer}.assistant-composer button:disabled{opacity:.45;cursor:not-allowed}.assistant-footnote{margin:0;padding:0 10px 9px;background:#fff;color:#94a0ae;font-size:8px;text-align:center}.visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    @media(max-width:600px){:host{right:13px;bottom:13px}.assistant-panel{right:0;bottom:56px;height:min(470px,calc(100dvh - 90px))}.assistant-launcher{padding:11px 14px}}
  `],
})
export class AssistantChatComponent {
  private readonly router = inject(Router);
  private readonly auth = inject(AuthService);
  readonly open = signal(false);
  readonly draft = signal('');
  readonly messages = signal<AssistantMessage[]>([
    { id: 1, author: 'assistant', text: '¡Hola! Puedo orientarte para usar SaludYA. Cuéntame qué necesitas; no puedo diagnosticar ni modificar una cita por ti.' },
  ]);
  @ViewChild('thread') private thread?: ElementRef<HTMLDivElement>;
  private nextId = 2;

  toggle(): void { this.open.update((value) => !value); }

  ask(text: string): void {
    this.addMessage('user', text);
    const reply = this.respond(text);
    this.addMessage('assistant', reply.text, reply.links);
  }

  submit(event: Event): void {
    event.preventDefault();
    const text = this.draft().trim();
    if (!text) return;
    this.draft.set('');
    this.ask(text);
  }

  go(path: string): void {
    this.open.set(false);
    void this.router.navigateByUrl(path);
  }

  private addMessage(author: AssistantMessage['author'], text: string, links?: AssistantLink[]): void {
    this.messages.update((messages) => [...messages, { id: this.nextId++, author, text, links }]);
    setTimeout(() => {
      const thread = this.thread?.nativeElement;
      if (thread) thread.scrollTop = thread.scrollHeight;
    });
  }

  private respond(raw: string): { text: string; links?: AssistantLink[] } {
    const text = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
    const role = this.auth.currentUser()?.role;
    const appointmentsPath = role === 'doctor' ? '/doctor/citas' : role === 'admin' ? '/admin' : '/mis-citas';
    if (/urgencia|emergencia|no puedo respirar|dolor (de |en el )pecho|sangrado abundante/.test(text)) {
      return { text: 'Si puede ser una emergencia, llama al número local de emergencias o acude al servicio de urgencias más cercano ahora. Este asistente no supervisa emergencias ni puede evaluar síntomas.' };
    }
    if (/diagnost|sintoma|me duele|medicamento|medicina|dosis|tratamiento|resultado de|analisis clinico/.test(text)) {
      const medicalLinks: AssistantLink[] = role === 'patient' || role === 'doctor'
        ? [{ label: 'Abrir mensajes', path: '/mensajes' }, { label: 'Buscar atención', path: '/medicos' }]
        : [{ label: 'Buscar médicos', path: '/medicos' }];
      return { text: 'No puedo diagnosticar, interpretar resultados ni recomendar medicamentos o dosis. Para orientación clínica, contacta con un profesional de salud; si es urgente, acude a emergencias.', links: medicalLinks };
    }
    if (/llamad|videollamad|jitsi|entrar a la consulta/.test(text)) {
      return { text: 'Las llamadas están disponibles para los participantes de citas virtuales y presenciales, desde 15 minutos antes de la hora reservada hasta una hora después de su duración. No se permiten en citas canceladas o marcadas como inasistencia. Abre la conversación vinculada a la cita para iniciar la llamada.', links: role === 'patient' || role === 'doctor' ? [{ label: 'Abrir mensajes', path: '/mensajes' }] : [{ label: 'Ver citas', path: appointmentsPath }] };
    }
    if (/cancel|reprogram|cambiar (la )?fecha|mover (la )?cita/.test(text)) {
      return { text: 'Puedes revisar las opciones disponibles desde el detalle de la cita. Los cambios dependen del estado de la cita y de los horarios libres; el sistema valida el horario antes de guardar. No haré cambios sin que los confirmes en la plataforma.', links: [{ label: 'Ver mis citas', path: appointmentsPath }] };
    }
    if (/reserv|agendar|nueva cita|buscar (un )?medic/.test(text)) {
      return { text: 'Para reservar, busca un profesional, revisa sus horarios y modalidad disponibles y confirma desde la plataforma. La reserva solo se guarda cuando el sistema acepta el horario.', links: role === 'admin' ? [{ label: 'Ver administración', path: '/admin' }] : [{ label: 'Buscar médicos', path: '/medicos' }, { label: 'Especialidades', path: '/especialidades' }] };
    }
    if (/pago|pagar|cobro|precio|reembolso/.test(text)) {
      return { text: 'Los precios se muestran en el perfil del profesional antes de reservar. Para consultar una cita existente o su estado, revisa la agenda; este asistente no puede ver ni procesar pagos o reembolsos.', links: [{ label: 'Ver citas', path: appointmentsPath }, ...(role === 'admin' ? [{ label: 'Administración', path: '/admin' }] : [{ label: 'Buscar médicos', path: '/medicos' }])] };
    }
    if (/mensaje|chat|contactar|hablar con/.test(text)) {
      if (role === 'patient' || role === 'doctor') return { text: 'Los mensajes están vinculados a una cita y solo los participantes pueden verlos. Abre Mensajes y selecciona la conversación correspondiente.', links: [{ label: 'Abrir mensajes', path: '/mensajes' }] };
      return { text: 'El panel administrativo no tiene acceso a las conversaciones privadas entre pacientes y profesionales. Puedes revisar la administración de la plataforma.', links: [{ label: 'Administración', path: '/admin' }] };
    }
    if (/perfil|telefono|correo|email|datos personales/.test(text)) {
      return { text: 'Puedes revisar y actualizar los datos disponibles de tu cuenta desde Mi perfil.', links: [{ label: 'Abrir mi perfil', path: '/perfil' }] };
    }
    if (/hola|buenos dias|buenas tardes|buenas noches|ayuda|que puedes/.test(text)) {
      return { text: 'Puedo orientarte sobre reservas, citas, videollamadas, mensajes y perfil. No puedo ver datos privados de una cita, validar pagos ni realizar cambios por ti.' };
    }
    return { text: 'No tengo información suficiente para responder con seguridad. Puedo ayudarte con reservas, citas, videollamadas, mensajes o perfil. También puedes reformular tu consulta.' };
  }
}
