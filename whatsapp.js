const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');
const path = require('path');
const fs = require('fs');

const AUTH_FOLDER = path.join(__dirname, 'auth_info_baileys');

class WhatsAppManager {
  constructor() {
    this.sock = null;
    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr' | 'connected'
    this.qrCodeDataUrl = null;
    this.io = null;
    this.reconnectAttempts = 0;
    this.connectedUser = null;
  }

  setSocketIO(io) {
    this.io = io;
  }

  broadcastStatus() {
    if (this.io) {
      this.io.emit('whatsapp_status', {
        status: this.status,
        qr: this.qrCodeDataUrl,
        user: this.connectedUser
      });
    }
  }

  getStatus() {
    return {
      status: this.status,
      qr: this.qrCodeDataUrl,
      user: this.connectedUser
    };
  }

  async init() {
    try {
      this.status = 'connecting';
      this.broadcastStatus();

      const { state, saveCreds } = await useMultiFileAuthState(AUTH_FOLDER);
      const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: [2, 3000, 1015901307] }));

      this.sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        auth: state,
        printQRInTerminal: true,
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
        defaultQueryTimeoutMs: 60000
      });

      this.sock.ev.on('creds.update', saveCreds);

      this.sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrCodeDataUrl = await QRCode.toDataURL(qr, { margin: 2, scale: 7 });
            this.status = 'qr';
            console.log('📌 Novo QR Code gerado para conexão WhatsApp!');
            this.broadcastStatus();
          } catch (err) {
            console.error('Erro ao converter QR Code:', err);
          }
        }

        if (connection === 'close') {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
          
          this.status = 'disconnected';
          this.qrCodeDataUrl = null;
          this.connectedUser = null;
          this.broadcastStatus();
          console.log(`⚠️ Conexão WhatsApp fechada. Código: ${statusCode}. Reconectar? ${shouldReconnect}`);

          if (shouldReconnect) {
            const delay = Math.min(3000 * Math.pow(1.5, this.reconnectAttempts), 15000);
            this.reconnectAttempts++;
            setTimeout(() => this.init(), delay);
          } else {
            console.log('🔒 Usuário deslogado do WhatsApp. Limpando credenciais...');
            this.cleanAuth();
          }
        } else if (connection === 'open') {
          this.status = 'connected';
          this.qrCodeDataUrl = null;
          this.reconnectAttempts = 0;
          this.connectedUser = this.sock.user || { name: 'WhatsApp Conectado' };
          console.log('✅ WhatsApp CONECTADO com sucesso como:', this.connectedUser.name || this.connectedUser.id);
          this.broadcastStatus();
        }
      });

    } catch (error) {
      console.error('Falha ao inicializar WhatsApp:', error);
      this.status = 'disconnected';
      this.broadcastStatus();
    }
  }

  cleanAuth() {
    try {
      if (fs.existsSync(AUTH_FOLDER)) {
        fs.rmSync(AUTH_FOLDER, { recursive: true, force: true });
      }
    } catch (e) {
      console.error('Erro ao limpar pasta de auth:', e);
    }
  }

  async logout() {
    try {
      if (this.sock) {
        await this.sock.logout().catch(() => {});
        this.sock.end(undefined);
        this.sock = null;
      }
    } catch (err) {
      console.error('Erro ao efetuar logout:', err);
    }
    this.cleanAuth();
    this.status = 'disconnected';
    this.qrCodeDataUrl = null;
    this.connectedUser = null;
    this.broadcastStatus();
    // Reinicia para gerar novo QR Code
    setTimeout(() => this.init(), 1000);
  }

  normalizeNumber(phone) {
    let clean = phone.replace(/\D/g, '');
    
    // Se não começar com DDI 55 (Brasil) e tiver 10 ou 11 dígitos, adicionar 55
    if (!clean.startsWith('55') && (clean.length === 10 || clean.length === 11)) {
      clean = '55' + clean;
    }
    return clean;
  }

  async sendMessage(phone, messageText) {
    if (this.status !== 'connected' || !this.sock) {
      throw new Error('WhatsApp não está conectado. Conecte pelo painel antes de enviar.');
    }

    const cleanNumber = this.normalizeNumber(phone);
    if (cleanNumber.length < 10) {
      throw new Error(`Número de telefone inválido: ${phone}`);
    }

    let targetJid = `${cleanNumber}@s.whatsapp.net`;

    // Verifica se o número existe no WhatsApp para obter o JID exato (resolve 8 ou 9 dígitos no Brasil)
    try {
      const [result] = await this.sock.onWhatsApp(cleanNumber);
      if (result && result.exists && result.jid) {
        targetJid = result.jid;
      }
    } catch (e) {
      // Se a verificação falhar, tenta enviar direto com o targetJid padrão
    }

    const sent = await this.sock.sendMessage(targetJid, { text: messageText });
    return sent;
  }
}

module.exports = new WhatsAppManager();
