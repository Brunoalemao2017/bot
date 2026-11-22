const db = require('./db');
const whatsapp = require('./whatsapp');

class Scheduler {
  constructor() {
    this.intervalId = null;
    this.io = null;
    this.isProcessing = false;
  }

  setSocketIO(io) {
    this.io = io;
  }

  start(intervalMs = 20000) {
    if (this.intervalId) clearInterval(this.intervalId);
    console.log(`⏱️ Agendador de cobranças iniciado (checagem a cada ${intervalMs / 1000}s).`);
    
    // Executa imediatamente e depois a cada intervalo
    this.checkAndSend();
    this.intervalId = setInterval(() => this.checkAndSend(), intervalMs);
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  async checkAndSend() {
    if (this.isProcessing) return;
    this.isProcessing = true;

    try {
      const data = db.get();
      const now = new Date();

      const pendingCharges = data.charges.filter(charge => {
        if (charge.status !== 'agendada') return false;
        const targetDate = new Date(charge.scheduledAt);
        return targetDate <= now;
      });

      if (pendingCharges.length === 0) {
        this.isProcessing = false;
        return;
      }

      console.log(`📋 Encontradas ${pendingCharges.length} cobrança(s) no momento exato para envio.`);

      if (whatsapp.status !== 'connected') {
        console.log('⚠️ WhatsApp desconectado. Aguardando reconexão para disparar cobranças agendadas...');
        this.isProcessing = false;
        return;
      }

      for (const charge of pendingCharges) {
        await this.dispatchCharge(charge, data);
        // Intervalo de segurança anti-ban entre mensagens (2 a 4 segundos)
        await new Promise(r => setTimeout(r, 2500));
      }

      db.save(data);
    } catch (err) {
      console.error('Erro no ciclo do agendador:', err);
    } finally {
      this.isProcessing = false;
    }
  }

  async dispatchCharge(charge, currentData = null) {
    const data = currentData || db.get();
    const targetCharge = data.charges.find(c => c.id === charge.id);
    if (!targetCharge) return;

    try {
      console.log(`🚀 Enviando cobrança #${targetCharge.id} para ${targetCharge.clientName} (${targetCharge.clientPhone})...`);
      await whatsapp.sendMessage(targetCharge.clientPhone, targetCharge.message);
      
      targetCharge.status = 'enviada';
      targetCharge.sentAt = new Date().toISOString();
      targetCharge.error = null;
      console.log(`✅ Cobrança #${targetCharge.id} enviada com sucesso!`);
    } catch (err) {
      console.error(`❌ Falha ao enviar cobrança #${targetCharge.id}:`, err.message);
      targetCharge.status = 'falha';
      targetCharge.error = err.message || 'Erro no envio da mensagem';
    }

    if (!currentData) {
      db.save(data);
    }

    if (this.io) {
      this.io.emit('charge_updated', targetCharge);
    }
  }
}

module.exports = new Scheduler();
