import { AfterViewChecked, Component, ElementRef, ViewChild, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ChatMessage, MessageBubbleComponent } from '../message-bubble.component';
import { ConversationItem } from './conversation-list.component';

@Component({
  selector: 'app-chat-window',
  standalone: true,
  imports: [DatePipe, MessageBubbleComponent],
  template: `
    @if(conversation();as c){<section class="chat-pane">
      <header class="chat-head">
        <button class="back-mobile" type="button" (click)="back.emit()" aria-label="Volver a conversaciones">←</button>
        <span class="avatar" [style.background]="c.color">{{c.initials}}</span>
        <div class="participant"><strong>{{c.participantName}}</strong><small>{{c.specialty}}</small></div>
        @if(c.status!=='cancelada'){
          <button class="call-button" type="button" [disabled]="callLoading()||c.modality!=='virtual'||c.status==='no-asistio'" [attr.title]="c.status==='no-asistio'?'La cita fue marcada como inasistencia':c.modality!=='virtual'?'Las llamadas están disponibles para citas virtuales':null" (click)="startCall.emit()">{{callLoading()?'Conectando…':(c.status==='no-asistio'?'Cita finalizada':c.modality==='virtual'?'Videollamar':'Solo citas virtuales')}}</button>
        }
      </header>
      <div class="chat-scroll" #scrollArea>
        <div class="message-note">Esta conversación está asociada a una cita. Evita compartir información urgente por este medio.</div>
        @if(loading()){<div class="empty-chat"><strong>Cargando mensajes…</strong></div>}
        @else if(messages().length){<div class="day-divider"><span>{{messages()[0].date|date:'fullDate'}}</span></div>@for(m of messages();track m.id){<app-message-bubble [message]="m"/>}}
        @else{<div class="empty-chat"><span>✦</span><strong>Inicia la conversación</strong><p>Escribe un mensaje para {{c.participantName}} sobre esta cita.</p></div>}
      </div>
      <form class="composer" (submit)="submit($event)">
        <button class="tool emoji" type="button" (click)="insertEmoji()" aria-label="Insertar emoji">☺</button>
        <textarea [value]="draft()" (input)="draftChange.emit($any($event.target).value)" (keydown)="keyDown($event)" placeholder="Escribe un mensaje..." rows="1" maxlength="4000" aria-label="Escribe un mensaje" [disabled]="loading()||sending()"></textarea>
        <button class="send" type="submit" [disabled]="!draft().trim()||loading()||sending()" aria-label="Enviar mensaje">{{sending()?'…':'➤'}}</button>
      </form><p class="composer-hint">Enter para enviar · Shift + Enter para nueva línea</p>
    </section>}@else{<section class="chat-placeholder"><div class="placeholder-icon">✉</div><h2>Selecciona una conversación</h2><p>Elige una de tus citas para escribir a la otra persona.</p></section>}`,
  styles: [`
    .chat-pane{height:100%;min-width:0;display:flex;flex-direction:column;background:#f7f9fc;position:relative}.chat-head{min-height:67px;padding:10px 19px;display:flex;align-items:center;gap:11px;background:white;border-bottom:1px solid #e8eef6;flex:none}.avatar{width:39px;height:39px;flex:none;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:11px;font-weight:700}.participant{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1}.participant strong{font-size:12px;color:#233954}.participant small{font-size:9px;color:#8290a4}.call-button{border:0;border-radius:9px;background:#087bfa;color:#fff;padding:9px 12px;font:inherit;font-size:10px;font-weight:700;cursor:pointer}.call-button:disabled{opacity:.6;cursor:wait}.chat-scroll{padding:18px 22px;overflow:auto;flex:1;min-height:0}.message-note{margin:0 auto 16px;width:max-content;max-width:100%;padding:7px 10px;border:1px solid #e0eafa;border-radius:9px;background:#fff;color:#8795a8;text-align:center;font-size:9px}.day-divider{text-align:center;margin:12px 0 18px}.day-divider span{background:#eaf0f8;padding:5px 10px;border-radius:8px;color:#8290a4;font-size:9px;text-transform:capitalize}.empty-chat,.chat-placeholder{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;color:#8492a5;padding:24px}.empty-chat span,.placeholder-icon{width:48px;height:48px;border-radius:17px;background:#eaf3ff;color:#3883dd;display:grid;place-items:center;font-size:24px;margin-bottom:10px}.empty-chat strong,.chat-placeholder h2{font-size:13px;color:#4e6079;margin:0}.empty-chat p,.chat-placeholder p{font-size:10px;line-height:1.5;max-width:240px}.chat-placeholder{background:#f7f9fc}.chat-placeholder h2{font-size:15px}.composer{display:flex;align-items:flex-end;gap:7px;padding:12px 16px 6px;background:white;border-top:1px solid #e7edf5}.composer textarea{resize:none;max-height:100px;min-height:39px;flex:1;border:1px solid #e6edf5;border-radius:12px;padding:10px 12px;font:inherit;font-size:11px;line-height:1.4;outline:none;color:#273c58;background:#f9fbfd}.composer textarea:focus{border-color:#9bc5f5;box-shadow:0 0 0 3px #087bfa16}.composer textarea:disabled{opacity:.6}.tool,.send{width:36px;height:36px;flex:none;border:0;border-radius:11px;background:transparent;color:#8594a8;font-size:19px;cursor:pointer}.tool:hover{background:#eff6ff;color:#087bfa}.send{background:#087bfa;color:white}.send:hover:not(:disabled){background:#0765d2}.send:disabled{opacity:.45;cursor:not-allowed}.composer-hint{text-align:right;padding:0 17px 8px;margin:0;background:white;color:#a0adbd;font-size:8px}.back-mobile{display:none;border:0;background:none;color:#2975c8;font-size:23px;cursor:pointer}@media(max-width:700px){.chat-pane{height:100%;min-height:480px}.back-mobile{display:block}.chat-head{padding:8px 12px}.chat-scroll{padding:14px}.call-button{padding:8px;font-size:9px}.chat-placeholder{display:none}}`],
})
export class ChatWindowComponent implements AfterViewChecked {
  readonly conversation = input<ConversationItem | null>(null);
  readonly messages = input<ChatMessage[]>([]);
  readonly draft = input('');
  readonly draftChange = output<string>();
  readonly send = output<void>();
  readonly back = output<void>();
  readonly startCall = output<void>();
  readonly callLoading = input(false);
  readonly loading = input(false);
  readonly sending = input(false);
  readonly detailsOpen = signal(false);
  @ViewChild('scrollArea') private scrollArea?: ElementRef<HTMLElement>;
  private lastLength = -1;

  ngAfterViewChecked(): void {
    const length = this.messages().length;
    if (this.scrollArea && length !== this.lastLength) {
      this.scrollArea.nativeElement.scrollTop = this.scrollArea.nativeElement.scrollHeight;
      this.lastLength = length;
    }
  }

  submit(event: Event): void { event.preventDefault(); this.send.emit(); }
  keyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); this.send.emit(); }
  }
  insertEmoji(): void { this.draftChange.emit(this.draft() + '🙂'); }
}
