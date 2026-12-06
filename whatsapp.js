const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion
} = require('@whiskeysockets/baileys');
const pino = require('pino');
const QRCode = require('qrcode');
const path = require('path');
const fs = require('fs');

const AUTH_FOLDER = path.join(__dirname, 'auth_info_baileys');
const FALLBACK_WA_VERSION = [2, 3000, 1057620564];

class WhatsAppManager {
  constructor() {
    this.sock = null;
    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr' | 'connected'
    this.qrCodeDataUrl = null;
    this.io = null;
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.isInitializing = false;
    this.connectionId = 0;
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

  clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  cleanupSocket() {
    if (this.sock) {
      try {
        this.sock.ev.removeAllListeners();
        this.sock.end(undefined);
      } catch (_) {}
      this.sock = null;
    }
  }

  async resolveWaVersion() {
    try {
      const waWeb = await fetchLatestWaWebVersion({});
      if (Array.isArray(waWeb?.version) && waWeb.version.length === 3 && waWeb.isLatest !== false) {
        return waWeb.version;
      }
    } catch (err) {
      console.warn('⚠️ Falha ao consultar versão do WhatsApp Web:', err.message);
    }

    try {
      const baileys = await fetchLatestBaileysVersion();
      if (Array.isArray(baileys?.version) && baileys.version.length === 3 && !baileys.error) {
        return baileys.version;
      }
    } catch (err) {
      console.warn('⚠️ Falha ao consultar versão do Baileys:', err.message);
    }

    return FALLBACK_WA_VERSION;
  }

  async reconnect() {
    this.reconnectAttempts = 0;
    return this.init();
  }

  async init() {
    if (this.isInitializing) return;
    this.isInitializing = true;
    this.clearReconnectTimer();

    const currentConnId = ++this.connectionId;

    try {
      this.cleanupSocket();
      this.status = 'connecting';
      this.qrCodeDataUrl = null;
      this.broadcastStatus();

      const { state, saveCreds } = await useMultiFileAuthState(AUTH_FOLDER);
      const version = await this.resolveWaVersion();
      console.log(`🔄 Conectando ao WhatsApp Web (versão ${version.join('.')})...`);

      if (currentConnId !== this.connectionId) return;

      const sock = makeWASocket({
        version,
        logger: pino({ level: 'silent' }),
        auth: state,
        connectTimeoutMs: 60000,
        keepAliveIntervalMs: 25000,
        defaultQueryTimeoutMs: 60000
      });

      this.sock = sock;

      sock.ev.on('creds.update', async () => {
        if (currentConnId !== this.connectionId) return;
        await saveCreds();
      });

      sock.ev.on('connection.update', async (update) => {
        if (currentConnId !== this.connectionId) return;

        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrCodeDataUrl = await QRCode.toDataURL(qr, { margin: 2, scale: 7 });
            this.status = 'qr';
            this.reconnectAttempts = 0;
            console.log('📌 Novo QR Code gerado para conexão WhatsApp!');
            this.broadcastStatus();
          } catch (err) {
            console.error('Erro ao converter QR Code:', err);
          }
        }

        if (connection === 'close') {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const errorMessage = lastDisconnect?.error?.message || 'Conexão encerrada';

          this.status = 'disconnected';
          this.qrCodeDataUrl = null;
          this.connectedUser = null;
          this.broadcastStatus();

          const shouldResetAuth =
            statusCode === DisconnectReason.loggedOut ||
            statusCode === DisconnectReason.badSession;
          const wasReplaced = statusCode === DisconnectReason.connectionReplaced;

          console.log(`⚠️ Conexão WhatsApp fechada. Código: ${statusCode} (${errorMessage}).`);

          if (shouldResetAuth) {
            console.log('🔒 Sessão inválida ou deslogada. Limpando credenciais para gerar novo QR Code...');
            this.cleanAuth();
            this.reconnectAttempts = 0;
            this.clearReconnectTimer();
            this.reconnectTimer = setTimeout(() => this.init(), 1500);
          } else if (wasReplaced) {
            console.log('ℹ️ Sessão substituída por outra conexão ativa. Clique em "Recarregar" no painel para assumir novamente.');
          } else {
            const delay = Math.min(3000 * Math.pow(1.5, this.reconnectAttempts), 15000);
            this.reconnectAttempts++;
            this.clearReconnectTimer();
            this.reconnectTimer = setTimeout(() => this.init(), delay);
          }
        } else if (connection === 'open') {
          this.status = 'connected';
          this.qrCodeDataUrl = null;
          this.reconnectAttempts = 0;
          this.connectedUser = sock.user || { name: 'WhatsApp Conectado' };
          console.log('✅ WhatsApp CONECTADO com sucesso como:', this.connectedUser.name || this.connectedUser.id);
          this.broadcastStatus();
        }
      });
    } catch (error) {
      console.error('Falha ao inicializar WhatsApp:', error);
      if (currentConnId === this.connectionId) {
        this.status = 'disconnected';
        this.broadcastStatus();
      }
    } finally {
      if (currentConnId === this.connectionId) {
        this.isInitializing = false;
      }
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
    this.clearReconnectTimer();
    this.connectionId++;
    this.isInitializing = false;

    try {
      if (this.sock) {
        this.sock.ev.removeAllListeners();
        await this.sock.logout().catch(() => {});
        this.sock.end(undefined);
        this.sock = null;
      }
    } catch (err) {
      console.error('Erro ao efetuar logout:', err);
    }
    this.cleanAuth();
    this.reconnectAttempts = 0;
    this.status = 'disconnected';
    this.qrCodeDataUrl = null;
    this.connectedUser = null;
    this.broadcastStatus();
    // Reinicia para gerar novo QR Code
    this.reconnectTimer = setTimeout(() => this.init(), 1000);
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
