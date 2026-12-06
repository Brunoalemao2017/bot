const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'database.json');

const defaultData = {
  clients: [],
  charges: [],
  settings: {
    companyName: 'Minha Empresa',
    pixType: 'aleatoria',
    pixKey: '',
    pixOwner: '',
    sendActivationDefault: true,
    activationTemplate: `Olá, *{nome}*! 👋 Seja muito bem-vindo(a) à *{empresa}*!\n\nSeu *{produto}* foi ativo com sucesso! 🚀\n\n📅 *Data de ativação:* {data_ativacao}\n🗓️ *Data de vencimento:* {data_vencimento}\n\nQualquer dúvida ou suporte, estamos à disposição por aqui. Tenha uma excelente experiência! 😊`,
    defaultTemplate: `Olá, *{nome}*! Tudo bem?\n\nPassando para lembrar que o seu *{produto}* vence em *{data_vencimento}*, no valor de *R$ {valor}*.\n\n🔑 *Chave PIX:* {chave_pix}\n👤 *Titular:* {titular_pix}\n\nPara renovar seu acesso sem interrupção, realize o pagamento e envie o comprovante por aqui. Caso já tenha efetuado o pagamento, por favor desconsidere!\n\nMuito obrigado! 😊`,
    renewalTemplate: `Olá, *{nome}*! ✅ Pagamento confirmado com sucesso!\n\nSeu *{produto}* foi *RENOVADO* com sucesso! 🚀\n\n🗓️ *Novo vencimento:* {data_vencimento}\n💰 *Valor:* R$ {valor}\n\nMuito obrigado pela confiança e preferência! Qualquer dúvida, estamos sempre à disposição por aqui. Bom uso! 😊`
  }
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function initDb() {
  ensureDataDir();
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(defaultData, null, 2), 'utf-8');
  } else {
    try {
      const content = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(content);
      let changed = false;
      if (!parsed.clients) { parsed.clients = []; changed = true; }
      if (!parsed.charges) { parsed.charges = []; changed = true; }
      if (!parsed.settings) {
        parsed.settings = defaultData.settings;
        changed = true;
      } else {
        if (!parsed.settings.activationTemplate) {
          parsed.settings.activationTemplate = defaultData.settings.activationTemplate;
          changed = true;
        }
        if (!parsed.settings.renewalTemplate) {
          parsed.settings.renewalTemplate = defaultData.settings.renewalTemplate;
          changed = true;
        }
        if (parsed.settings.sendActivationDefault === undefined) {
          parsed.settings.sendActivationDefault = true;
          changed = true;
        }
      }
      if (changed) {
        fs.writeFileSync(DB_FILE, JSON.stringify(parsed, null, 2), 'utf-8');
      }
    } catch (e) {
      console.error('Erro ao ler database.json, recriando...', e);
      fs.writeFileSync(DB_FILE, JSON.stringify(defaultData, null, 2), 'utf-8');
    }
  }
}

function readDb() {
  initDb();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    return JSON.parse(raw);
  } catch (err) {
    console.error('Erro na leitura do banco:', err);
    return defaultData;
  }
}

function writeDb(data) {
  ensureDataDir();
  const tempFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tempFile, DB_FILE);
}

module.exports = {
  get: () => readDb(),
  save: (data) => writeDb(data),
  init: initDb
};
