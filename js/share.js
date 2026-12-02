// Compartilhamento da tela do computador do professor com as telas de projeção (WebRTC).
// O servidor só repassa os "combinados" da conexão; a imagem vai direto do professor para cada tela.

// Servidores públicos de apoio (STUN) para a conexão funcionar também pela internet.
// Em redes muito fechadas (hotel, empresa) pode ser preciso um servidor TURN.
const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };

export const shareSupported = () => !!(window.isSecureContext && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);

/** Lado do professor: captura a tela e envia para cada tela de projeção conectada. */
export class ShareSender {
  constructor(socket, { onState }) {
    this.socket = socket;
    this.onState = onState;
    this.pcs = new Map(); // id da tela -> RTCPeerConnection
    this.stream = null;
    socket.on('share:viewer', ({ viewerId }) => { if (this.stream) this.addViewer(viewerId); });
    socket.on('share:viewer-left', ({ viewerId }) => this.closeViewer(viewerId));
    socket.on('share:ended', () => this.stop(false));
    socket.on('rtc:signal', async ({ from, data }) => {
      const pc = this.pcs.get(from);
      if (!pc || !data) return;
      try {
        if (data.sdp) await pc.setRemoteDescription(data.sdp);
        else if (data.candidate) await pc.addIceCandidate(data.candidate);
      } catch { /* conexão daquela tela falhou; ela tenta de novo */ }
    });
  }

  get active() { return !!this.stream; }

  async start() {
    this.stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 30, max: 30 }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: true,
      selfBrowserSurface: 'exclude', // não oferece a própria aba do painel (evita o efeito "espelho")
      systemAudio: 'include',
      surfaceSwitching: 'include',
    });
    const [video] = this.stream.getVideoTracks();
    if (video) {
      video.contentHint = 'detail'; // prioriza nitidez de texto
      video.addEventListener('ended', () => this.stop(true)); // botão "Parar compartilhamento" do navegador
    }
    await new Promise((resolve, reject) => {
      this.socket.emit('share:start', {}, (r) => (r && r.ok ? resolve() : reject(new Error((r && r.error) || 'Não foi possível iniciar.'))));
    });
    this.onState(true, this.stream);
  }

  async addViewer(viewerId) {
    this.closeViewer(viewerId);
    const pc = new RTCPeerConnection(ICE);
    this.pcs.set(viewerId, pc);
    for (const track of this.stream.getTracks()) pc.addTrack(track, this.stream);
    pc.onicecandidate = (e) => { if (e.candidate) this.socket.emit('rtc:signal', { to: viewerId, data: { candidate: e.candidate } }); };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') this.closeViewer(viewerId); };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.socket.emit('rtc:signal', { to: viewerId, data: { sdp: pc.localDescription } });
  }

  closeViewer(viewerId) {
    const pc = this.pcs.get(viewerId);
    if (pc) { pc.close(); this.pcs.delete(viewerId); }
  }

  stop(notify = true) {
    if (!this.stream) return;
    this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null;
    for (const id of [...this.pcs.keys()]) this.closeViewer(id);
    if (notify) this.socket.emit('share:stop', {});
    this.onState(false, null);
  }
}

/** Lado da tela de projeção: recebe a imagem do professor. */
export class ShareViewer {
  constructor(socket, video) {
    this.socket = socket;
    this.video = video;
    this.pc = null;
    this.sender = null;
    this.pending = [];
    socket.on('rtc:signal', ({ from, data }) => this.onSignal(from, data).catch(() => {}));
  }

  join() { this.socket.emit('share:join'); }

  async onSignal(from, data) {
    if (!data) return;
    if (data.sdp && data.sdp.type === 'offer') {
      this.close();
      this.sender = from;
      const pc = new RTCPeerConnection(ICE);
      this.pc = pc;
      pc.ontrack = (e) => {
        if (this.video.srcObject !== e.streams[0]) {
          this.video.srcObject = e.streams[0];
          this.onStream?.(e.streams[0]);
        }
      };
      pc.onicecandidate = (e) => { if (e.candidate) this.socket.emit('rtc:signal', { to: from, data: { candidate: e.candidate } }); };
      await pc.setRemoteDescription(data.sdp);
      for (const c of this.pending.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      this.socket.emit('rtc:signal', { to: from, data: { sdp: pc.localDescription } });
    } else if (data.candidate) {
      if (this.pc && this.pc.remoteDescription && from === this.sender) await this.pc.addIceCandidate(data.candidate);
      else this.pending.push(data.candidate);
    }
  }

  close() {
    if (this.pc) this.pc.close();
    this.pc = null;
    this.sender = null;
    this.pending = [];
    this.video.srcObject = null;
  }
}
