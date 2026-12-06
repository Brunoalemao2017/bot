const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const os = require('os');
const { v4: uuidv4 } = require('crypto').webcrypto ? { v4: () => require('crypto').randomUUID() } : { v4: () => Date.now().toString() };

const db = require('./db');
const whatsapp = require('./whatsapp');
const scheduler = require('./scheduler');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Inicializa banco de dados
db.init();

// Conecta o socket.io com os módulos de WhatsApp e Scheduler
whatsapp.setSocketIO(io);
scheduler.setSocketIO(io);

// Inicia WhatsApp e Agendador
whatsapp.init();
scheduler.start(15000); // Checa a cada 15 segundos

io.on('connection', (socket) => {
  socket.emit('whatsapp_status', whatsapp.getStatus());
});

// Helper para formatar data DD/MM/AAAA
function formatDateStr(dateStr) {
  if (!dateStr) return '';
  return dateStr.split('-').reverse().join('/');
}

// Helper para formatar moeda R$
function formatCurrencyStr(amount) {
  return Number(amount || 0).toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

// Helper para compilar mensagem de cobrança no vencimento
function compileMessage(template, { name, product, amount, date, settings }) {
  let msg = template || settings.defaultTemplate || '';
  const formattedAmount = formatCurrencyStr(amount);
  const formattedDate = formatDateStr(date);

  msg = msg.replace(/{nome}/g, name || 'Cliente');
  msg = msg.replace(/{produto}/g, product || 'Produto/Serviço');
  msg = msg.replace(/{valor}/g, formattedAmount);
  msg = msg.replace(/{data}/g, formattedDate);
  msg = msg.replace(/{data_vencimento}/g, formattedDate);
  msg = msg.replace(/{vencimento}/g, formattedDate);
  msg = msg.replace(/{chave_pix}/g, settings.pixKey || '(Não informada)');
  msg = msg.replace(/{tipo_pix}/g, settings.pixType || '');
  msg = msg.replace(/{titular_pix}/g, settings.pixOwner || '');
  msg = msg.replace(/{empresa}/g, settings.companyName || '');

  return msg;
}

// Helper para compilar mensagem de ativação / boas-vindas do produto
function compileActivationMessage(template, { name, product, amount, activationDate, dueDate, settings }) {
  let msg = template || settings.activationTemplate || '';
  const formattedAmount = formatCurrencyStr(amount);
  const formattedActDate = formatDateStr(activationDate);
  const formattedDueDate = formatDateStr(dueDate);

  msg = msg.replace(/{nome}/g, name || 'Cliente');
  msg = msg.replace(/{produto}/g, product || 'Produto/Serviço');
  msg = msg.replace(/{valor}/g, formattedAmount);
  msg = msg.replace(/{data_ativacao}/g, formattedActDate);
  msg = msg.replace(/{data}/g, formattedActDate);
  msg = msg.replace(/{data_vencimento}/g, formattedDueDate);
  msg = msg.replace(/{vencimento}/g, formattedDueDate);
  msg = msg.replace(/{chave_pix}/g, settings.pixKey || '');
  msg = msg.replace(/{titular_pix}/g, settings.pixOwner || '');
  msg = msg.replace(/{empresa}/g, settings.companyName || 'Nossa Empresa');

  return msg;
}

// Helper para compilar mensagem de confirmação de renovação
function compileRenewalMessage(template, { name, product, amount, dueDate, settings }) {
  let msg = template || settings.renewalTemplate || '';
  const formattedAmount = formatCurrencyStr(amount);
  const formattedDueDate = formatDateStr(dueDate);

  msg = msg.replace(/{nome}/g, name || 'Cliente');
  msg = msg.replace(/{produto}/g, product || 'Produto/Serviço');
  msg = msg.replace(/{valor}/g, formattedAmount);
  msg = msg.replace(/{data_vencimento}/g, formattedDueDate);
  msg = msg.replace(/{vencimento}/g, formattedDueDate);
  msg = msg.replace(/{data}/g, formattedDueDate);
  msg = msg.replace(/{chave_pix}/g, settings.pixKey || '');
  msg = msg.replace(/{titular_pix}/g, settings.pixOwner || '');
  msg = msg.replace(/{empresa}/g, settings.companyName || 'Nossa Empresa');

  return msg;
}

// ================= ROTAS DE STATUS E WHATSAPP =================

app.get('/api/status', (req, res) => {
  const data = db.get();
  const totalClients = data.clients.length;
  const totalCharges = data.charges.length;
  const pending = data.charges.filter(c => c.status === 'agendada').length;
  const sent = data.charges.filter(c => c.status === 'enviada').length;
  const failed = data.charges.filter(c => c.status === 'falha').length;

  res.json({
    whatsapp: whatsapp.getStatus(),
    stats: { totalClients, totalCharges, pending, sent, failed }
  });
});

app.post('/api/whatsapp/disconnect', async (req, res) => {
  try {
    await whatsapp.logout();
    res.json({ success: true, message: 'WhatsApp desconectado com sucesso.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/whatsapp/reconnect', async (req, res) => {
  try {
    await whatsapp.reconnect();
    res.json({ success: true, message: 'Tentando reconectar WhatsApp...' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ================= ROTAS DE CLIENTES =================

app.get('/api/clients', (req, res) => {
  const data = db.get();
  res.json(data.clients);
});

app.post('/api/clients', async (req, res) => {
  const { name, phone, email, notes } = req.body;
  if (!name || !phone) {
    return res.status(400).json({ error: 'Nome e telefone são obrigatórios.' });
  }

  const data = db.get();
  const newClient = {
    id: uuidv4(),
    name: name.trim(),
    phone: phone.trim(),
    email: (email || '').trim(),
    notes: (notes || '').trim(),
    createdAt: new Date().toISOString()
  };

  data.clients.unshift(newClient);
  db.save(data);
  io.emit('data_changed');

  res.status(201).json(newClient);
});

app.put('/api/clients/:id', (req, res) => {
  const { id } = req.params;
  const { name, phone, email, notes } = req.body;
  const data = db.get();

  const client = data.clients.find(c => c.id === id);
  if (!client) {
    return res.status(404).json({ error: 'Cliente não encontrado.' });
  }

  if (name) client.name = name.trim();
  if (phone) client.phone = phone.trim();
  if (email !== undefined) client.email = email.trim();
  if (notes !== undefined) client.notes = notes.trim();

  db.save(data);
  io.emit('data_changed');
  res.json(client);
});

app.delete('/api/clients/:id', (req, res) => {
  const { id } = req.params;
  const data = db.get();
  data.clients = data.clients.filter(c => c.id !== id);
  db.save(data);
  io.emit('data_changed');
  res.json({ success: true });
});

// ================= ROTAS DE COBRANÇAS / ATIVAÇÃO E RENOVAÇÃO =================

app.get('/api/charges', (req, res) => {
  const data = db.get();
  res.json(data.charges);
});

app.post('/api/charges', async (req, res) => {
  const {
    clientId,
    clientName,
    clientPhone,
    product,
    amount,
    activationDate,
    scheduledDate,
    scheduledTime,
    customMessage,
    customActivationMessage,
    sendActivationNow
  } = req.body;

  if (!product || !amount || !scheduledDate || !scheduledTime) {
    return res.status(400).json({ error: 'Produto/Plano, valor, data de vencimento e horário são obrigatórios.' });
  }

  const data = db.get();
  let client = null;

  if (clientId) {
    client = data.clients.find(c => c.id === clientId);
  }

  let finalName = client ? client.name : (clientName || '').trim();
  let finalPhone = client ? client.phone : (clientPhone || '').trim();

  if (!finalName || !finalPhone) {
    return res.status(400).json({ error: 'Informe os dados do cliente (Nome e Telefone).' });
  }

  // Salva cliente automaticamente se for novo
  if (!client && finalName && finalPhone) {
    const existing = data.clients.find(c => c.phone.replace(/\D/g, '') === finalPhone.replace(/\D/g, ''));
    if (!existing) {
      client = {
        id: uuidv4(),
        name: finalName,
        phone: finalPhone,
        email: '',
        notes: `Cadastrado ao ativar: ${product.trim()}`,
        createdAt: new Date().toISOString()
      };
      data.clients.unshift(client);
    } else {
      client = existing;
    }
  }

  const effectiveActivationDate = activationDate || new Date().toISOString().split('T')[0];

  // 1. Mensagem de Ativação do Produto
  const activationMessage = compileActivationMessage(customActivationMessage, {
    name: finalName,
    product,
    amount,
    activationDate: effectiveActivationDate,
    dueDate: scheduledDate,
    settings: data.settings
  });

  // 2. Mensagem de Cobrança no Vencimento
  const message = compileMessage(customMessage, {
    name: finalName,
    product,
    amount,
    date: scheduledDate,
    settings: data.settings
  });

  const scheduledAt = new Date(`${scheduledDate}T${scheduledTime}:00`).toISOString();

  let activationSent = false;
  let activationError = null;

  const shouldSendActivation = sendActivationNow !== undefined ? !!sendActivationNow : !!data.settings.sendActivationDefault;
  if (shouldSendActivation) {
    if (whatsapp.status === 'connected') {
      try {
        console.log(`🚀 Enviando aviso de ativação do ${product} para ${finalName} (${finalPhone})...`);
        await whatsapp.sendMessage(finalPhone, activationMessage);
        activationSent = true;
        console.log(`✅ Aviso de ativação do ${product} enviado com sucesso para ${finalName}!`);
      } catch (err) {
        console.error(`❌ Erro ao enviar aviso de ativação:`, err.message);
        activationError = err.message;
      }
    } else {
      activationError = 'WhatsApp não está conectado no momento do cadastro.';
      console.log(`⚠️ WhatsApp desconectado. Aviso de ativação não pôde ser enviado agora.`);
    }
  }

  const newCharge = {
    id: uuidv4(),
    clientId: client ? client.id : null,
    clientName: finalName,
    clientPhone: finalPhone,
    product: product.trim(),
    amount: parseFloat(amount),
    activationDate: effectiveActivationDate,
    scheduledDate,
    scheduledTime,
    scheduledAt,
    activationMessage,
    activationSent,
    activationError,
    activationSentAt: activationSent ? new Date().toISOString() : null,
    message,
    status: 'agendada',
    sentAt: null,
    error: null,
    renewals: [],
    createdAt: new Date().toISOString()
  };

  data.charges.unshift(newCharge);
  db.save(data);
  io.emit('data_changed');

  scheduler.checkAndSend();

  res.status(201).json(newCharge);
});

// ================= RENOVAÇÃO DE PLANO =================

app.post('/api/charges/:id/renew', async (req, res) => {
  const { id } = req.params;
  const {
    newScheduledDate,
    newScheduledTime,
    newAmount,
    sendRenewalMessage,
    customRenewalMessage
  } = req.body;

  if (!newScheduledDate) {
    return res.status(400).json({ error: 'A nova data de vencimento é obrigatória.' });
  }

  const data = db.get();
  const charge = data.charges.find(c => c.id === id);
  if (!charge) {
    return res.status(404).json({ error: 'Plano/Cobrança não encontrado.' });
  }

  const finalAmount = newAmount !== undefined && !isNaN(parseFloat(newAmount)) ? parseFloat(newAmount) : charge.amount;
  const finalTime = newScheduledTime || charge.scheduledTime || '09:00';
  const previousDueDate = charge.scheduledDate;

  // 1. Compila mensagem de renovação
  const renewalMessage = compileRenewalMessage(customRenewalMessage, {
    name: charge.clientName,
    product: charge.product,
    amount: finalAmount,
    dueDate: newScheduledDate,
    settings: data.settings
  });

  let messageSent = false;
  let messageError = null;

  // Se o envio estiver marcado e o WhatsApp conectado, envia agora
  const shouldSend = sendRenewalMessage !== false;
  if (shouldSend) {
    if (whatsapp.status === 'connected') {
      try {
        console.log(`🔄 Enviando aviso de RENOVAÇÃO do ${charge.product} para ${charge.clientName} (${charge.clientPhone})...`);
        await whatsapp.sendMessage(charge.clientPhone, renewalMessage);
        messageSent = true;
        console.log(`✅ Confirmação de RENOVAÇÃO enviada com sucesso para ${charge.clientName}!`);
      } catch (err) {
        console.error(`❌ Erro ao enviar confirmação de renovação:`, err.message);
        messageError = err.message;
      }
    } else {
      messageError = 'WhatsApp desconectado. A renovação foi salva, mas a mensagem não pôde ser enviada.';
    }
  }

  // 2. Atualiza a cobrança para a nova data de vencimento
  charge.amount = finalAmount;
  charge.previousDueDate = previousDueDate;
  charge.scheduledDate = newScheduledDate;
  charge.scheduledTime = finalTime;
  charge.scheduledAt = new Date(`${newScheduledDate}T${finalTime}:00`).toISOString();
  charge.status = 'agendada'; // Reagenda a cobrança automática para o novo vencimento!
  charge.sentAt = null;
  charge.error = null;
  charge.lastRenewedAt = new Date().toISOString();

  // Recompila a mensagem de cobrança do próximo vencimento
  charge.message = compileMessage(null, {
    name: charge.clientName,
    product: charge.product,
    amount: finalAmount,
    date: newScheduledDate,
    settings: data.settings
  });

  if (!charge.renewals) charge.renewals = [];
  charge.renewals.push({
    renewedAt: new Date().toISOString(),
    previousDueDate,
    newDueDate: newScheduledDate,
    amount: finalAmount,
    messageSent,
    messageError
  });

  db.save(data);

  if (io) {
    io.emit('charge_updated', charge);
  }

  res.json({
    success: true,
    message: messageSent ? 'Plano renovado e mensagem de confirmação enviada no WhatsApp!' : 'Plano renovado com sucesso!',
    charge,
    messageSent,
    messageError
  });
});

// Reenviar aviso de ativação
app.post('/api/charges/:id/send-activation', async (req, res) => {
  const { id } = req.params;
  const data = db.get();
  const charge = data.charges.find(c => c.id === id);
  if (!charge) {
    return res.status(404).json({ error: 'Cobrança/Plano não encontrado.' });
  }

  if (whatsapp.status !== 'connected') {
    return res.status(400).json({ error: 'WhatsApp não está conectado. Conecte pelo painel.' });
  }

  try {
    const text = charge.activationMessage || compileActivationMessage(null, {
      name: charge.clientName,
      product: charge.product,
      amount: charge.amount,
      activationDate: charge.activationDate || charge.createdAt.split('T')[0],
      dueDate: charge.scheduledDate,
      settings: data.settings
    });

    console.log(`🚀 Reenviando aviso de ativação para ${charge.clientName} (${charge.clientPhone})...`);
    await whatsapp.sendMessage(charge.clientPhone, text);

    charge.activationSent = true;
    charge.activationSentAt = new Date().toISOString();
    charge.activationError = null;
    db.save(data);
    io.emit('data_changed');

    res.json({ success: true, message: 'Aviso de ativação enviado com sucesso!' });
  } catch (err) {
    charge.activationError = err.message;
    db.save(data);
    res.status(500).json({ error: err.message });
  }
});

// Disparo manual imediato da cobrança
app.post('/api/charges/:id/send-now', async (req, res) => {
  const { id } = req.params;
  const data = db.get();
  const charge = data.charges.find(c => c.id === id);
  if (!charge) {
    return res.status(404).json({ error: 'Cobrança não encontrada.' });
  }

  if (whatsapp.status !== 'connected') {
    return res.status(400).json({ error: 'WhatsApp não está conectado. Escaneie o QR Code antes de enviar.' });
  }

  try {
    await scheduler.dispatchCharge(charge);
    res.json({ success: true, charge });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/charges/:id', (req, res) => {
  const { id } = req.params;
  const { product, amount, scheduledDate, scheduledTime, message, status } = req.body;
  const data = db.get();

  const charge = data.charges.find(c => c.id === id);
  if (!charge) {
    return res.status(404).json({ error: 'Cobrança não encontrada.' });
  }

  if (product) charge.product = product.trim();
  if (amount) charge.amount = parseFloat(amount);
  if (scheduledDate) charge.scheduledDate = scheduledDate;
  if (scheduledTime) charge.scheduledTime = scheduledTime;
  if (scheduledDate && scheduledTime) {
    charge.scheduledAt = new Date(`${scheduledDate}T${scheduledTime}:00`).toISOString();
  }
  if (message) charge.message = message;
  if (status) charge.status = status;

  db.save(data);
  io.emit('data_changed');
  res.json(charge);
});

app.delete('/api/charges/:id', (req, res) => {
  const { id } = req.params;
  const data = db.get();
  data.charges = data.charges.filter(c => c.id !== id);
  db.save(data);
  io.emit('data_changed');
  res.json({ success: true });
});

// ================= ROTAS DE CONFIGURAÇÃO E PREVIEW =================

app.get('/api/settings', (req, res) => {
  const data = db.get();
  res.json(data.settings);
});

app.post('/api/settings', (req, res) => {
  const {
    companyName,
    pixType,
    pixKey,
    pixOwner,
    defaultTemplate,
    activationTemplate,
    renewalTemplate,
    sendActivationDefault
  } = req.body;

  const data = db.get();

  data.settings = {
    companyName: companyName || data.settings.companyName,
    pixType: pixType || data.settings.pixType,
    pixKey: pixKey !== undefined ? pixKey : data.settings.pixKey,
    pixOwner: pixOwner !== undefined ? pixOwner : data.settings.pixOwner,
    defaultTemplate: defaultTemplate || data.settings.defaultTemplate,
    activationTemplate: activationTemplate || data.settings.activationTemplate,
    renewalTemplate: renewalTemplate || data.settings.renewalTemplate,
    sendActivationDefault: sendActivationDefault !== undefined ? !!sendActivationDefault : data.settings.sendActivationDefault
  };

  db.save(data);
  res.json(data.settings);
});

app.get('/api/backup', (req, res) => {
  const data = db.get();
  const filename = `backup-bot-cobranca-${new Date().toISOString().slice(0, 10)}.json`;
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.send(JSON.stringify(data, null, 2));
});

app.post('/api/restore', (req, res) => {
  const incoming = req.body;
  if (!incoming || !Array.isArray(incoming.clients) || !Array.isArray(incoming.charges)) {
    return res.status(400).json({ error: 'Arquivo de backup inválido. Deve conter clients e charges.' });
  }

  const current = db.get();
  const restored = {
    clients: incoming.clients,
    charges: incoming.charges,
    settings: {
      ...current.settings,
      ...(incoming.settings || {})
    }
  };

  db.save(restored);
  io.emit('data_changed');
  res.json({
    success: true,
    clients: restored.clients.length,
    charges: restored.charges.length
  });
});

app.post('/api/preview-renewal', (req, res) => {
  const { template, name, product, amount, dueDate } = req.body;
  const data = db.get();
  const preview = compileRenewalMessage(template, {
    name,
    product,
    amount,
    dueDate,
    settings: data.settings
  });
  res.json({ preview });
});

app.post('/api/preview-activation', (req, res) => {
  const { template, name, product, amount, activationDate, dueDate } = req.body;
  const data = db.get();
  const preview = compileActivationMessage(template, {
    name,
    product,
    amount,
    activationDate,
    dueDate,
    settings: data.settings
  });
  res.json({ preview });
});

app.post('/api/preview-message', (req, res) => {
  const { template, name, product, amount, date } = req.body;
  const data = db.get();
  const preview = compileMessage(template, {
    name,
    product,
    amount,
    date,
    settings: data.settings
  });
  res.json({ preview });
});

function getLocalIp() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const name of Object.keys(interfaces)) {
    const lowerName = name.toLowerCase();
    if (lowerName.includes('radmin') || lowerName.includes('vethernet') || lowerName.includes('virtual') || lowerName.includes('vpn') || lowerName.includes('loopback') || lowerName.includes('switch')) {
      continue;
    }
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        if (!iface.address.startsWith('169.254')) {
          candidates.push(iface.address);
        }
      }
    }
  }

  // Prioriza faixa residencial 192.168.x ou 10.x
  const homeIp = candidates.find(ip => ip.startsWith('192.168.') || ip.startsWith('10.'));
  return homeIp || candidates[0] || 'localhost';
}

app.get('/api/network-info', (req, res) => {
  const ip = getLocalIp();
  res.json({
    localIp: ip,
    port: PORT,
    mobileUrl: `http://${ip}:${PORT}`
  });
});

server.listen(PORT, '0.0.0.0', () => {
  const localIp = getLocalIp();
  console.log(`====================================================`);
  console.log(`🚀 BOT DE COBRANÇA & PAINEL WEB RODANDO COM SUCESSO!`);
  console.log(`🌐 No computador:  http://localhost:${PORT}`);
  console.log(`📱 No iPhone/celular: http://${localIp}:${PORT}`);
  console.log(`====================================================`);
});
