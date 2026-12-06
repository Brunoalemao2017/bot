// Global State
let currentTab = 'dashboard';
let currentChargesFilter = 'all';
let allCharges = [];
let allClients = [];
let appSettings = {};
let whatsappState = { status: 'disconnected', qr: null, user: null };
let currentPreviewMode = 'activation'; // 'activation' | 'due'
let activeRenewCharge = null;
let deferredInstallPrompt = null;
let swRegistration = null;
let lastRefreshAt = 0;
let isRefreshing = false;

// Socket.io
const socket = io();

socket.on('connect', () => {
  console.log('⚡ Conectado ao servidor Socket.io');
  refreshAllData(false);
});

socket.on('data_changed', () => {
  refreshAllData(false);
});

socket.on('whatsapp_status', (data) => {
  whatsappState = data;
  updateWhatsAppUI();
  updateTopPill();
});

socket.on('charge_updated', (updatedCharge) => {
  const index = allCharges.findIndex(c => c.id === updatedCharge.id);
  if (index !== -1) {
    allCharges[index] = updatedCharge;
  } else {
    allCharges.unshift(updatedCharge);
  }
  renderChargesTable();
  renderDashboardCharges();
  updateDashboardStats();
  showToast(`Plano de ${updatedCharge.clientName}: status ${updatedCharge.status.toUpperCase()}`, updatedCharge.status === 'enviada' ? 'success' : 'info');
});

// Init
document.addEventListener('DOMContentLoaded', () => {
  refreshAllData(false);

  // Atualiza automaticamente ao voltar para o PWA no iPhone/Android (sem precisar fechar e abrir)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (swRegistration) swRegistration.update().catch(() => {});
      refreshAllData(false);
    }
  });
  window.addEventListener('pageshow', () => refreshAllData(false));
  window.addEventListener('focus', () => refreshAllData(false));

  // PWA Service Worker Registration & Install Button
  initPwaInstall();

  if ('serviceWorker' in navigator) {
    let refreshingSw = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshingSw) return;
      refreshingSw = true;
      window.location.reload();
    });

    navigator.serviceWorker.register('/sw.js').then((reg) => {
      swRegistration = reg;
      reg.update().catch(() => {});
      console.log('📱 Service Worker PWA ativo:', reg.scope);
    }).catch((err) => {
      console.log('Falha ao registrar Service Worker:', err);
    });
  }

  // Listeners para atualizar preview em tempo real no modal de novo plano
  ['chargeClientName', 'chargeProduct', 'chargeAmount', 'chargeActivationDate', 'chargeScheduledDate'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('input', updateCombinedPreview);
  });
});

// Toast notification helper
function showToast(message, type = 'success') {
  const toast = document.getElementById('toastNotification');
  const msgEl = document.getElementById('toastMessage');
  const iconEl = document.getElementById('toastIcon');

  msgEl.innerText = message;
  if (type === 'success') {
    iconEl.innerHTML = '<i class="fa-solid fa-circle-check text-emerald-400"></i>';
  } else if (type === 'error') {
    iconEl.innerHTML = '<i class="fa-solid fa-triangle-exclamation text-rose-400"></i>';
  } else {
    iconEl.innerHTML = '<i class="fa-solid fa-circle-info text-sky-400"></i>';
  }

  toast.classList.remove('hidden');
  setTimeout(() => {
    toast.classList.add('hidden');
  }, 4000);
}

// Tab Switching (Mobile Navigation Bar)
function switchTab(tabId) {
  currentTab = tabId;
  const tabs = ['dashboard', 'charges', 'clients', 'whatsapp', 'settings'];

  const titles = {
    dashboard: 'Visão Geral',
    charges: 'Planos & Vencimentos',
    clients: 'Meus Clientes',
    whatsapp: 'Conexão WhatsApp',
    settings: 'Configurações'
  };

  const subTitleEl = document.getElementById('topSubTitle');
  if (subTitleEl) subTitleEl.innerText = titles[tabId] || 'Automação WhatsApp';

  tabs.forEach(t => {
    const content = document.getElementById(`tabContent-${t}`);
    const btn = document.getElementById(`tabBtn-${t}`);

    if (t === tabId) {
      if (content) content.classList.remove('hidden');
      if (btn) {
        btn.classList.add('text-emerald-600');
        btn.classList.remove('text-slate-400');
      }
    } else {
      if (content) content.classList.add('hidden');
      if (btn) {
        btn.classList.remove('text-emerald-600');
        btn.classList.add('text-slate-400');
      }
    }
  });

  if (tabId === 'charges') renderChargesTable();
  if (tabId === 'clients') renderClientsTable();
  if (tabId === 'dashboard') renderDashboardCharges();
}

// Data Fetching
async function refreshAllData(manual = false) {
  const now = Date.now();
  if (!manual && (isRefreshing || now - lastRefreshAt < 1200)) return;
  isRefreshing = true;
  lastRefreshAt = now;

  const icon = document.getElementById('refreshAppIcon');
  if (icon && manual) icon.classList.add('fa-spin');

  try {
    const tasks = [
      loadStatus(),
      loadCharges(),
      loadClients()
    ];
    if (manual || currentTab !== 'settings') {
      tasks.push(loadSettings());
    }
    await Promise.all(tasks);
    if (manual) showToast('Dados atualizados!');
  } finally {
    isRefreshing = false;
    if (icon) icon.classList.remove('fa-spin');
  }
}

async function loadStatus() {
  try {
    const res = await fetch('/api/status', { cache: 'no-store' });
    const data = await res.json();
    whatsappState = data.whatsapp;
    updateWhatsAppUI();
    updateTopPill();
    updateDashboardStats(data.stats);
  } catch (err) {
    console.error('Erro ao carregar status:', err);
  }
}

async function loadCharges() {
  try {
    const res = await fetch('/api/charges', { cache: 'no-store' });
    allCharges = await res.json();
    renderChargesTable();
    renderDashboardCharges();
    updateDashboardStats();
  } catch (err) {
    console.error('Erro ao carregar cobranças:', err);
  }
}

async function loadClients() {
  try {
    const res = await fetch('/api/clients', { cache: 'no-store' });
    allClients = await res.json();
    renderClientsTable();
    populateClientSelect();
    updateDashboardStats();
  } catch (err) {
    console.error('Erro ao carregar clientes:', err);
  }
}

async function loadSettings() {
  try {
    const res = await fetch('/api/settings', { cache: 'no-store' });
    appSettings = await res.json();
    
    document.getElementById('settingCompanyName').value = appSettings.companyName || '';
    document.getElementById('settingPixType').value = appSettings.pixType || 'aleatoria';
    document.getElementById('settingPixKey').value = appSettings.pixKey || '';
    document.getElementById('settingPixOwner').value = appSettings.pixOwner || '';
    document.getElementById('settingActivationTemplate').value = appSettings.activationTemplate || '';
    document.getElementById('settingRenewalTemplate').value = appSettings.renewalTemplate || '';
    document.getElementById('settingSendActivationDefault').checked = appSettings.sendActivationDefault !== false;
    document.getElementById('settingDefaultTemplate').value = appSettings.defaultTemplate || '';

    updateCombinedPreview();
  } catch (err) {
    console.error('Erro ao carregar configurações:', err);
  }
}

// WhatsApp UI updates
function updateTopPill() {
  const pill = document.getElementById('waStatusPill');
  const alertBanner = document.getElementById('dashboardWaAlert');

  if (!pill) return;
  pill.className = "btn-active flex items-center space-x-1.5 px-2.5 py-1.5 rounded-full text-[11px] font-bold border transition-all cursor-pointer shrink-0 whitespace-nowrap";

  if (whatsappState.status === 'connected') {
    pill.classList.add('bg-emerald-50', 'text-emerald-700', 'border-emerald-200');
    pill.innerHTML = `<span class="w-2 h-2 rounded-full bg-emerald-500"></span><span>Conectado</span>`;
    if (alertBanner) alertBanner.classList.add('hidden');
  } else if (whatsappState.status === 'qr') {
    pill.classList.add('bg-amber-50', 'text-amber-700', 'border-amber-200');
    pill.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span><span>Ler QR</span>`;
    if (alertBanner) alertBanner.classList.remove('hidden');
  } else if (whatsappState.status === 'connecting') {
    pill.classList.add('bg-sky-50', 'text-sky-700', 'border-sky-200');
    pill.innerHTML = `<span class="w-2 h-2 rounded-full bg-sky-500 animate-pulse"></span><span>Conectando</span>`;
    if (alertBanner) alertBanner.classList.remove('hidden');
  } else {
    pill.classList.add('bg-rose-50', 'text-rose-700', 'border-rose-200');
    pill.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-500"></span><span>Desconectado</span>`;
    if (alertBanner) alertBanner.classList.remove('hidden');
  }
}

function updateWhatsAppUI() {
  const indicator = document.getElementById('waStatusIndicator');
  const desc = document.getElementById('waStatusDescription');
  const userDetail = document.getElementById('waUserDetail');
  const btnDisconnect = document.getElementById('btnDisconnectWa');
  const qrContainer = document.getElementById('qrCodeContainer');

  if (!indicator || !qrContainer) return;

  if (whatsappState.status === 'connected') {
    indicator.className = 'w-2.5 h-2.5 rounded-full bg-emerald-500';
    desc.innerText = 'Conectado e Ativo';
    desc.className = 'text-xs font-bold text-emerald-700';

    const userName = whatsappState.user?.name || whatsappState.user?.id || 'Aparelho Conectado';
    userDetail.innerText = `Sessão: ${userName}`;
    userDetail.classList.remove('hidden');
    btnDisconnect.classList.remove('hidden');

    qrContainer.innerHTML = `
      <div class="py-6 text-center space-y-2">
        <div class="w-12 h-12 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center text-2xl mx-auto shadow-inner">
          <i class="fa-solid fa-check"></i>
        </div>
        <h4 class="font-bold text-slate-800 text-sm">WhatsApp Ativo e Pronto</h4>
        <p class="text-[11px] text-slate-500">Mensagens e cobranças serão disparadas automaticamente.</p>
      </div>
    `;

  } else if (whatsappState.status === 'qr' && whatsappState.qr) {
    indicator.className = 'w-2.5 h-2.5 rounded-full bg-amber-500 animate-ping';
    desc.innerText = 'Aguardando Leitura do QR Code';
    desc.className = 'text-xs font-bold text-amber-700';
    userDetail.classList.add('hidden');
    btnDisconnect.classList.add('hidden');

    qrContainer.innerHTML = `
      <img src="${whatsappState.qr}" class="w-60 h-60 rounded-2xl shadow-md border border-slate-200 bg-white p-2" alt="QR Code WhatsApp">
      <p class="text-xs text-slate-600 font-semibold mt-3">Aponte a câmera do WhatsApp para conectar</p>
    `;

  } else if (whatsappState.status === 'connecting') {
    indicator.className = 'w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse';
    desc.innerText = 'Iniciando conexão...';
    desc.className = 'text-xs font-bold text-sky-700';
    userDetail.classList.add('hidden');
    btnDisconnect.classList.add('hidden');

    qrContainer.innerHTML = `
      <div class="py-8 text-center space-y-2">
        <i class="fa-solid fa-circle-notch fa-spin text-2xl text-emerald-600"></i>
        <p class="text-xs text-slate-500">Conectando ao WhatsApp...</p>
      </div>
    `;
  } else {
    indicator.className = 'w-2.5 h-2.5 rounded-full bg-rose-500';
    desc.innerText = 'Desconectado';
    desc.className = 'text-xs font-bold text-rose-700';
    userDetail.classList.add('hidden');
    btnDisconnect.classList.add('hidden');

    qrContainer.innerHTML = `
      <div class="py-6 text-center space-y-2">
        <i class="fa-solid fa-plug-circle-xmark text-3xl text-slate-400"></i>
        <p class="text-xs text-slate-500">Clique para reconectar:</p>
        <button onclick="reconnectWhatsApp()" class="btn-active px-4 py-2 bg-emerald-600 text-white rounded-xl text-xs font-bold shadow-sm">
          Gerar QR Code
        </button>
      </div>
    `;
  }
}

async function reconnectWhatsApp() {
  showToast('Iniciando conexão WhatsApp...', 'info');
  try {
    await fetch('/api/whatsapp/reconnect', { method: 'POST' });
  } catch (e) {
    showToast('Erro ao reconectar', 'error');
  }
}

async function disconnectWhatsApp() {
  if (!confirm('Deseja realmente desconectar este WhatsApp?')) return;
  try {
    await fetch('/api/whatsapp/disconnect', { method: 'POST' });
    showToast('WhatsApp desconectado', 'info');
  } catch (e) {
    showToast('Erro ao desconectar', 'error');
  }
}

// Helpers Formatação
function formatCurrency(val) {
  return Number(val || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatSimpleDate(dateStr) {
  if (!dateStr) return '-';
  return dateStr.split('-').reverse().join('/');
}

function formatDateTime(isoString, timeStr) {
  if (!isoString) return '-';
  const d = new Date(isoString);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = timeStr || `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return `${day}/${month}/${year} às ${hours}`;
}

function formatPhone(phone) {
  const clean = (phone || '').replace(/\D/g, '');
  if (clean.length === 11) {
    return `(${clean.slice(0,2)}) ${clean.slice(2,7)}-${clean.slice(7)}`;
  }
  if (clean.length === 13 && clean.startsWith('55')) {
    return `(${clean.slice(2,4)}) ${clean.slice(4,9)}-${clean.slice(9)}`;
  }
  return phone;
}

function getStatusBadge(status) {
  if (status === 'agendada') {
    return `<span class="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
      <i class="fa-regular fa-clock text-[10px]"></i><span>Agendada</span>
    </span>`;
  }
  if (status === 'enviada') {
    return `<span class="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
      <i class="fa-solid fa-check text-[10px]"></i><span>Cobrança Enviada</span>
    </span>`;
  }
  if (status === 'falha') {
    return `<span class="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
      <i class="fa-solid fa-triangle-exclamation text-[10px]"></i><span>Falha</span>
    </span>`;
  }
  return `<span class="inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700">
    <span>${status}</span>
  </span>`;
}

// Stats Update
function updateDashboardStats(precomputedStats = null) {
  if (precomputedStats) {
    document.getElementById('statPending').innerText = precomputedStats.pending;
    document.getElementById('statSent').innerText = precomputedStats.sent;
    document.getElementById('statFailed').innerText = precomputedStats.failed;
    document.getElementById('statClients').innerText = precomputedStats.totalClients;
  } else {
    const pending = allCharges.filter(c => c.status === 'agendada').length;
    const sent = allCharges.filter(c => c.status === 'enviada').length;
    const failed = allCharges.filter(c => c.status === 'falha').length;
    document.getElementById('statPending').innerText = pending;
    document.getElementById('statSent').innerText = sent;
    document.getElementById('statFailed').innerText = failed;
    document.getElementById('statClients').innerText = allClients.length;
  }
}

// ================= RENDERIZAR CARDS DE PLANOS (MOBILE-FIRST) =================

function createChargeCardHTML(c) {
  return `
    <div class="bg-white rounded-3xl p-4 border border-slate-200/90 shadow-sm space-y-3">
      <!-- Topo: Nome do Cliente + Status -->
      <div class="flex items-start justify-between gap-2">
        <div>
          <h4 class="font-bold text-slate-900 text-base leading-tight">${c.clientName}</h4>
          <a href="https://wa.me/${c.clientPhone.replace(/\D/g, '')}" target="_blank" class="text-xs text-emerald-700 font-semibold flex items-center space-x-1 mt-0.5">
            <i class="fa-brands fa-whatsapp text-emerald-600"></i>
            <span>${formatPhone(c.clientPhone)}</span>
          </a>
        </div>
        <div class="shrink-0">${getStatusBadge(c.status)}</div>
      </div>

      <!-- Centro: Produto + Valor -->
      <div class="bg-slate-50 p-3 rounded-2xl flex items-center justify-between border border-slate-100">
        <div>
          <span class="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Plano</span>
          <p class="font-extrabold text-slate-800 text-sm leading-tight">${c.product}</p>
        </div>
        <div class="text-right">
          <span class="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Valor</span>
          <p class="font-black text-emerald-600 text-base leading-tight">${formatCurrency(c.amount)}</p>
        </div>
      </div>

      <!-- Datas e Badges -->
      <div class="flex items-center justify-between text-xs text-slate-500 pt-0.5">
        <div>
          <span class="text-slate-400 block text-[10px] uppercase font-bold">Vencimento:</span>
          <span class="font-bold text-slate-800">${formatDateTime(c.scheduledAt, c.scheduledTime)}</span>
        </div>
        <div class="text-right">
          ${c.activationSent ? 
            `<span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-100"><i class="fa-solid fa-rocket"></i><span>Ativação OK</span></span>` : 
            `<span class="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 text-slate-500"><span>Ativação Pendente</span></span>`
          }
        </div>
      </div>

      <!-- Linha de Botões de Ação para Celular -->
      <div class="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
        <!-- BOTÃO RENOVAR (DESTAQUE) -->
        <button onclick="openRenewModal('${c.id}')" class="btn-active flex-1 min-w-[110px] bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center space-x-1.5 shadow-sm shadow-emerald-200">
          <i class="fa-solid fa-arrows-rotate text-xs"></i>
          <span>Renovar</span>
        </button>

        <!-- DISPARAR COBRANÇA AGORA -->
        <button onclick="sendChargeNow('${c.id}')" title="Disparar Cobrança Agora" class="btn-active w-10 h-10 shrink-0 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 font-bold text-xs flex items-center justify-center">
          <i class="fa-solid fa-paper-plane text-xs"></i>
        </button>

        <!-- REENVIAR ATIVAÇÃO -->
        <button onclick="sendActivationNow('${c.id}')" title="Reenviar Aviso de Ativação" class="btn-active w-10 h-10 shrink-0 rounded-xl bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-xs flex items-center justify-center">
          <i class="fa-solid fa-rocket text-xs"></i>
        </button>

        <!-- VER MENSAGENS -->
        <button onclick="viewChargeMessage('${c.id}')" title="Ver Mensagens" class="btn-active w-10 h-10 shrink-0 rounded-xl bg-slate-100 text-slate-600 font-bold text-xs flex items-center justify-center">
          <i class="fa-solid fa-eye text-xs"></i>
        </button>

        <!-- EXCLUIR -->
        <button onclick="deleteCharge('${c.id}')" title="Excluir" class="btn-active w-10 h-10 shrink-0 rounded-xl bg-rose-50 text-rose-600 font-bold text-xs flex items-center justify-center">
          <i class="fa-solid fa-trash text-xs"></i>
        </button>
      </div>
    </div>
  `;
}

function renderDashboardCharges() {
  const container = document.getElementById('dashboardRecentChargesList');
  if (!container) return;

  const upcoming = allCharges
    .filter(c => c.status === 'agendada')
    .slice(0, 5);

  if (upcoming.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-3xl p-6 text-center text-slate-400 border border-slate-200 space-y-2">
        <i class="fa-solid fa-calendar-check text-2xl text-slate-300"></i>
        <p class="text-xs">Nenhum plano aguardando vencimento.</p>
        <button onclick="openNewChargeModal()" class="text-xs text-emerald-600 font-bold">Cadastrar primeiro plano</button>
      </div>
    `;
    return;
  }

  container.innerHTML = upcoming.map(createChargeCardHTML).join('');
}

function filterCharges(status) {
  currentChargesFilter = status;
  ['all', 'agendada', 'enviada', 'falha'].forEach(s => {
    const btn = document.getElementById(`filterBtn-${s}`);
    if (btn) {
      if (s === status) {
        btn.className = "charge-filter-btn btn-active px-3.5 py-1.5 rounded-full text-xs font-bold bg-slate-900 text-white whitespace-nowrap shadow-sm";
      } else {
        btn.className = "charge-filter-btn btn-active px-3.5 py-1.5 rounded-full text-xs font-bold bg-white text-slate-600 border border-slate-200 whitespace-nowrap";
      }
    }
  });
  renderChargesTable();
}

function renderChargesTable() {
  const container = document.getElementById('chargesCardsContainer');
  if (!container) return;

  const search = (document.getElementById('chargesSearchInput')?.value || '').toLowerCase().trim();

  let filtered = allCharges.filter(c => {
    if (currentChargesFilter !== 'all' && c.status !== currentChargesFilter) return false;
    if (search) {
      const matchName = c.clientName?.toLowerCase().includes(search);
      const matchProd = c.product?.toLowerCase().includes(search);
      const matchPhone = c.clientPhone?.toLowerCase().includes(search);
      if (!matchName && !matchProd && !matchPhone) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-3xl p-8 text-center text-slate-400 border border-slate-200">
        <i class="fa-solid fa-magnifying-glass text-2xl mb-2 text-slate-300"></i>
        <p class="text-xs font-medium">Nenhum plano encontrado.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(createChargeCardHTML).join('');
}

// ================= RENDERIZAR CLIENTES (CARDS NO CELULAR) =================

function renderClientsTable() {
  const container = document.getElementById('clientsCardsContainer');
  if (!container) return;

  const search = (document.getElementById('clientsSearchInput')?.value || '').toLowerCase().trim();

  let filtered = allClients.filter(c => {
    if (!search) return true;
    return c.name?.toLowerCase().includes(search) || c.phone?.toLowerCase().includes(search);
  });

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="bg-white rounded-3xl p-8 text-center text-slate-400 border border-slate-200">
        <i class="fa-solid fa-users text-2xl mb-2 text-slate-300"></i>
        <p class="text-xs">Nenhum cliente cadastrado.</p>
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(c => `
    <div class="bg-white rounded-3xl p-4 border border-slate-200 shadow-sm space-y-3">
      <div class="flex items-start justify-between">
        <div>
          <h4 class="font-bold text-slate-900 text-base leading-tight">${c.name}</h4>
          <a href="https://wa.me/${c.phone.replace(/\D/g, '')}" target="_blank" class="text-xs text-emerald-700 font-semibold flex items-center space-x-1 mt-0.5">
            <i class="fa-brands fa-whatsapp text-emerald-600"></i>
            <span>${formatPhone(c.phone)}</span>
          </a>
        </div>
        <span class="text-[10px] text-slate-400">${formatSimpleDate(c.createdAt)}</span>
      </div>

      ${c.notes ? `<p class="text-xs text-slate-500 bg-slate-50 p-2.5 rounded-xl border border-slate-100">${c.notes}</p>` : ''}

      <div class="pt-2 border-t border-slate-100 flex items-center justify-end space-x-2">
        <button onclick="createChargeForClient('${c.id}')" class="btn-active flex-1 py-2 px-3 bg-emerald-50 text-emerald-700 rounded-xl text-xs font-bold flex items-center justify-center space-x-1">
          <i class="fa-solid fa-rocket text-xs"></i>
          <span>Ativar Plano</span>
        </button>
        <button onclick="deleteClient('${c.id}')" class="btn-active p-2 rounded-xl bg-rose-50 text-rose-600 text-xs font-bold">
          <i class="fa-solid fa-trash"></i>
        </button>
      </div>
    </div>
  `).join('');
}

function populateClientSelect() {
  const select = document.getElementById('chargeClientSelect');
  if (!select) return;
  const previousValue = select.value;
  select.innerHTML = '<option value="">-- Ou cadastre um novo cliente abaixo --</option>' + 
    allClients.map(c => `<option value="${c.id}">${c.name} (${formatPhone(c.phone)})</option>`).join('');
  if (previousValue) select.value = previousValue;
}

function onSelectExistingClient(clientId) {
  if (!clientId) return;
  const client = allClients.find(c => c.id === clientId);
  if (client) {
    document.getElementById('chargeClientName').value = client.name;
    document.getElementById('chargeClientPhone').value = client.phone;
    updateCombinedPreview();
  }
}

function createChargeForClient(clientId) {
  openNewChargeModal();
  document.getElementById('chargeClientSelect').value = clientId;
  onSelectExistingClient(clientId);
}

// Modal Handlers (Novo Plano)
function openNewChargeModal() {
  document.getElementById('newChargeForm').reset();
  populateClientSelect();

  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  
  document.getElementById('chargeActivationDate').value = `${year}-${month}-${day}`;
  setQuickDueDate(30);

  document.getElementById('chargeScheduledTime').value = '09:00';
  document.getElementById('chargeSendActivation').checked = appSettings.sendActivationDefault !== false;

  switchPreviewMode('activation');
  document.getElementById('modalNewCharge').classList.remove('hidden');
}

function closeNewChargeModal() {
  document.getElementById('modalNewCharge').classList.add('hidden');
}

function setQuickDueDate(days) {
  const actInput = document.getElementById('chargeActivationDate');
  const baseDate = actInput && actInput.value ? new Date(actInput.value + 'T00:00:00') : new Date();
  baseDate.setDate(baseDate.getDate() + days);

  const year = baseDate.getFullYear();
  const month = String(baseDate.getMonth() + 1).padStart(2, '0');
  const day = String(baseDate.getDate()).padStart(2, '0');
  document.getElementById('chargeScheduledDate').value = `${year}-${month}-${day}`;
  updateCombinedPreview();
}

function switchPreviewMode(mode) {
  currentPreviewMode = mode;
  const btnAct = document.getElementById('btnPreviewActivation');
  const btnDue = document.getElementById('btnPreviewDue');

  if (mode === 'activation') {
    btnAct.className = "text-xs font-bold px-3 py-1 rounded-lg bg-indigo-600 text-white";
    btnDue.className = "text-xs font-bold px-3 py-1 rounded-lg bg-slate-100 text-slate-600";
  } else {
    btnDue.className = "text-xs font-bold px-3 py-1 rounded-lg bg-emerald-600 text-white";
    btnAct.className = "text-xs font-bold px-3 py-1 rounded-lg bg-slate-100 text-slate-600";
  }
  updateCombinedPreview();
}

function updateCombinedPreview() {
  const name = document.getElementById('chargeClientName')?.value.trim() || 'Nome do Cliente';
  const product = document.getElementById('chargeProduct')?.value.trim() || 'Plano IPTV';
  const amountVal = document.getElementById('chargeAmount')?.value || 0;
  const actDateVal = document.getElementById('chargeActivationDate')?.value;
  const dueDateVal = document.getElementById('chargeScheduledDate')?.value;

  const formattedAmount = Number(amountVal).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formattedActDate = actDateVal ? actDateVal.split('-').reverse().join('/') : 'DD/MM/AAAA';
  const formattedDueDate = dueDateVal ? dueDateVal.split('-').reverse().join('/') : 'DD/MM/AAAA';

  const previewBubble = document.getElementById('chargePreviewBubble');
  if (!previewBubble) return;

  if (currentPreviewMode === 'activation') {
    let template = appSettings.activationTemplate || `Olá, *{nome}*! 👋 Seja bem-vindo(a) à *{empresa}*!\n\nSeu *{produto}* foi ativo com sucesso! 🚀\n\n📅 Data de ativação: *{data_ativacao}*\n🗓️ Vencimento: *{data_vencimento}*`;

    let text = template
      .replace(/{nome}/g, name)
      .replace(/{produto}/g, product)
      .replace(/{valor}/g, formattedAmount)
      .replace(/{data_ativacao}/g, formattedActDate)
      .replace(/{data}/g, formattedActDate)
      .replace(/{data_vencimento}/g, formattedDueDate)
      .replace(/{vencimento}/g, formattedDueDate)
      .replace(/{chave_pix}/g, appSettings.pixKey || '')
      .replace(/{titular_pix}/g, appSettings.pixOwner || '')
      .replace(/{empresa}/g, appSettings.companyName || 'Nossa Empresa');

    previewBubble.innerText = text;
  } else {
    let template = appSettings.defaultTemplate || `Olá, *{nome}*! Tudo bem?\n\nPassando para lembrar que o seu *{produto}* vence em *{data_vencimento}*, no valor de *R$ {valor}*.\n\nChave PIX: {chave_pix}`;

    let text = template
      .replace(/{nome}/g, name)
      .replace(/{produto}/g, product)
      .replace(/{valor}/g, formattedAmount)
      .replace(/{data_vencimento}/g, formattedDueDate)
      .replace(/{data}/g, formattedDueDate)
      .replace(/{vencimento}/g, formattedDueDate)
      .replace(/{chave_pix}/g, appSettings.pixKey || '(Sua Chave Pix)')
      .replace(/{titular_pix}/g, appSettings.pixOwner || '(Titular Pix)')
      .replace(/{empresa}/g, appSettings.companyName || 'Nossa Empresa');

    previewBubble.innerText = text;
  }
}

// ================= RENOVAÇÃO MODAL & HANDLERS =================

function openRenewModal(chargeId) {
  const charge = allCharges.find(c => c.id === chargeId);
  if (!charge) return;

  activeRenewCharge = charge;
  document.getElementById('renewChargeId').value = charge.id;
  document.getElementById('renewClientName').innerText = charge.clientName;
  document.getElementById('renewProductName').innerText = charge.product;
  document.getElementById('renewPreviousDueDate').innerText = formatSimpleDate(charge.scheduledDate);
  document.getElementById('renewAmount').value = charge.amount;
  document.getElementById('renewScheduledTime').value = charge.scheduledTime || '09:00';
  document.getElementById('renewSendMessageCheckbox').checked = true;

  // Novo vencimento = data anterior + 30 dias (ou hoje + 30d se já passou)
  const prevDate = new Date(charge.scheduledDate + 'T00:00:00');
  const now = new Date();
  now.setHours(0,0,0,0);
  
  let base = prevDate >= now ? prevDate : now;
  base.setDate(base.getDate() + 30);

  const year = base.getFullYear();
  const month = String(base.getMonth() + 1).padStart(2, '0');
  const day = String(base.getDate()).padStart(2, '0');
  document.getElementById('renewNewScheduledDate').value = `${year}-${month}-${day}`;

  updateRenewPreview();
  document.getElementById('modalRenewCharge').classList.remove('hidden');
}

function closeRenewModal() {
  document.getElementById('modalRenewCharge').classList.add('hidden');
  activeRenewCharge = null;
}

function setQuickRenewDate(days) {
  if (!activeRenewCharge) return;
  const prevDate = new Date(activeRenewCharge.scheduledDate + 'T00:00:00');
  const now = new Date();
  now.setHours(0,0,0,0);

  let base = prevDate >= now ? prevDate : now;
  base.setDate(base.getDate() + days);

  const year = base.getFullYear();
  const month = String(base.getMonth() + 1).padStart(2, '0');
  const day = String(base.getDate()).padStart(2, '0');
  document.getElementById('renewNewScheduledDate').value = `${year}-${month}-${day}`;

  updateRenewPreview();
}

function updateRenewPreview() {
  if (!activeRenewCharge) return;

  const clientName = activeRenewCharge.clientName;
  const product = activeRenewCharge.product;
  const amountVal = document.getElementById('renewAmount')?.value || activeRenewCharge.amount;
  const newDateVal = document.getElementById('renewNewScheduledDate')?.value;

  const formattedAmount = Number(amountVal).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const formattedDate = newDateVal ? newDateVal.split('-').reverse().join('/') : 'DD/MM/AAAA';

  let template = appSettings.renewalTemplate || `Olá, *{nome}*! ✅ Pagamento confirmado com sucesso!\n\nSeu *{produto}* foi *RENOVADO* com sucesso! 🚀\n\n🗓️ *Novo vencimento:* {data_vencimento}\n💰 *Valor:* R$ {valor}\n\nMuito obrigado pela confiança! Bom uso! 😊`;

  let text = template
    .replace(/{nome}/g, clientName)
    .replace(/{produto}/g, product)
    .replace(/{valor}/g, formattedAmount)
    .replace(/{data_vencimento}/g, formattedDate)
    .replace(/{vencimento}/g, formattedDate)
    .replace(/{data}/g, formattedDate)
    .replace(/{chave_pix}/g, appSettings.pixKey || '')
    .replace(/{titular_pix}/g, appSettings.pixOwner || '')
    .replace(/{empresa}/g, appSettings.companyName || 'Nossa Empresa');

  const el = document.getElementById('renewMessagePreviewBubble');
  if (el) el.innerText = text;
}

async function submitRenewCharge(e) {
  e.preventDefault();
  const chargeId = document.getElementById('renewChargeId').value;
  const newScheduledDate = document.getElementById('renewNewScheduledDate').value;
  const newScheduledTime = document.getElementById('renewScheduledTime').value;
  const newAmount = document.getElementById('renewAmount').value;
  const sendRenewalMessage = document.getElementById('renewSendMessageCheckbox').checked;

  if (!chargeId || !newScheduledDate) {
    alert('Preencha a nova data de vencimento.');
    return;
  }

  try {
    showToast('Processando renovação...', 'info');
    const res = await fetch(`/api/charges/${chargeId}/renew`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newScheduledDate,
        newScheduledTime,
        newAmount,
        sendRenewalMessage
      })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Erro ao renovar plano');

    closeRenewModal();
    showToast(data.message || 'Plano renovado com sucesso!');
    await loadCharges();
  } catch (err) {
    alert('Erro: ' + err.message);
  }
}

// Modal Handlers (Cliente)
function openNewClientModal() {
  document.getElementById('newClientForm').reset();
  document.getElementById('modalNewClient').classList.remove('hidden');
}

function closeNewClientModal() {
  document.getElementById('modalNewClient').classList.add('hidden');
}

// Submits
async function submitNewCharge(e) {
  e.preventDefault();

  const clientId = document.getElementById('chargeClientSelect').value;
  const clientName = document.getElementById('chargeClientName').value.trim();
  const clientPhone = document.getElementById('chargeClientPhone').value.trim();
  const product = document.getElementById('chargeProduct').value.trim();
  const amount = parseFloat(document.getElementById('chargeAmount').value);
  const activationDate = document.getElementById('chargeActivationDate').value;
  const scheduledDate = document.getElementById('chargeScheduledDate').value;
  const scheduledTime = document.getElementById('chargeScheduledTime').value;
  const sendActivationNow = document.getElementById('chargeSendActivation').checked;

  if (!clientName || !clientPhone || !product || isNaN(amount) || !scheduledDate || !scheduledTime) {
    alert('Por favor, preencha todos os campos obrigatórios.');
    return;
  }

  try {
    const res = await fetch('/api/charges', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: clientId || null,
        clientName,
        clientPhone,
        product,
        amount,
        activationDate,
        scheduledDate,
        scheduledTime,
        sendActivationNow
      })
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Erro ao cadastrar plano');
    }

    const created = await res.json();
    closeNewChargeModal();

    if (created.activationSent) {
      showToast(`Plano ${product} cadastrado e ativação enviada no WhatsApp!`);
    } else {
      showToast(`Plano ${product} cadastrado com sucesso!`);
    }

    await loadCharges();
    await loadClients();
  } catch (err) {
    alert('Erro: ' + err.message);
  }
}

async function submitNewClient(e) {
  e.preventDefault();
  const name = document.getElementById('clientNameInput').value.trim();
  const phone = document.getElementById('clientPhoneInput').value.trim();
  const notes = document.getElementById('clientNotesInput').value.trim();

  try {
    const res = await fetch('/api/clients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, phone, notes })
    });

    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.error || 'Erro ao cadastrar cliente');
    }

    closeNewClientModal();
    showToast(`Cliente ${name} cadastrado!`);
    await loadClients();
  } catch (err) {
    alert('Erro: ' + err.message);
  }
}

async function sendActivationNow(chargeId) {
  if (whatsappState.status !== 'connected') {
    alert('WhatsApp não está conectado!');
    switchTab('whatsapp');
    return;
  }

  const charge = allCharges.find(c => c.id === chargeId);
  if (!confirm(`Reenviar aviso de ativação do ${charge?.product} para ${charge?.clientName}?`)) return;

  try {
    showToast('Enviando aviso de ativação...', 'info');
    const res = await fetch(`/api/charges/${chargeId}/send-activation`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Falha no envio');
    showToast('Ativação enviada com sucesso!');
    await loadCharges();
  } catch (err) {
    alert('Erro: ' + err.message);
  }
}

async function sendChargeNow(chargeId) {
  if (whatsappState.status !== 'connected') {
    alert('WhatsApp não está conectado!');
    switchTab('whatsapp');
    return;
  }

  const charge = allCharges.find(c => c.id === chargeId);
  if (!confirm(`Disparar cobrança agora para ${charge?.clientName}?`)) return;

  try {
    showToast('Enviando cobrança...', 'info');
    const res = await fetch(`/api/charges/${chargeId}/send-now`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Falha no envio');
    showToast('Cobrança enviada com sucesso!');
    await loadCharges();
  } catch (err) {
    alert('Erro: ' + err.message);
  }
}

function viewChargeMessage(chargeId) {
  const charge = allCharges.find(c => c.id === chargeId);
  if (!charge) return;

  document.getElementById('viewMsgClient').innerText = charge.clientName;
  document.getElementById('viewMsgPhone').innerText = formatPhone(charge.clientPhone);
  document.getElementById('viewMsgStatus').innerHTML = getStatusBadge(charge.status);
  document.getElementById('viewActivationMsgText').innerText = charge.activationMessage || '(Aviso de ativação não gerado)';
  document.getElementById('viewMsgText').innerText = charge.message;

  const errorRow = document.getElementById('viewMsgErrorRow');
  const errorText = document.getElementById('viewMsgError');
  if (charge.error) {
    errorText.innerText = charge.error;
    errorRow.classList.remove('hidden');
  } else {
    errorRow.classList.add('hidden');
  }

  document.getElementById('modalViewMessage').classList.remove('hidden');
}

function closeViewMessageModal() {
  document.getElementById('modalViewMessage').classList.add('hidden');
}

async function deleteCharge(chargeId) {
  if (!confirm('Deseja realmente remover este plano?')) return;
  try {
    await fetch(`/api/charges/${chargeId}`, { method: 'DELETE' });
    showToast('Removido com sucesso');
    await loadCharges();
  } catch (err) {
    alert('Erro ao excluir: ' + err.message);
  }
}

async function deleteClient(clientId) {
  if (!confirm('Deseja realmente remover este cliente?')) return;
  try {
    await fetch(`/api/clients/${clientId}`, { method: 'DELETE' });
    showToast('Cliente removido');
    await loadClients();
  } catch (err) {
    alert('Erro ao excluir: ' + err.message);
  }
}

// Settings
async function saveSettings(e) {
  e.preventDefault();
  const companyName = document.getElementById('settingCompanyName').value.trim();
  const pixType = document.getElementById('settingPixType').value;
  const pixKey = document.getElementById('settingPixKey').value.trim();
  const pixOwner = document.getElementById('settingPixOwner').value.trim();
  const defaultTemplate = document.getElementById('settingDefaultTemplate').value;
  const activationTemplate = document.getElementById('settingActivationTemplate').value;
  const renewalTemplate = document.getElementById('settingRenewalTemplate').value;
  const sendActivationDefault = document.getElementById('settingSendActivationDefault').checked;

  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        companyName,
        pixType,
        pixKey,
        pixOwner,
        defaultTemplate,
        activationTemplate,
        renewalTemplate,
        sendActivationDefault
      })
    });
    appSettings = await res.json();
    showToast('Configurações salvas!');
    updateCombinedPreview();
  } catch (err) {
    alert('Erro ao salvar');
  }
}

function insertVariable(variable) {
  const textarea = document.getElementById('settingDefaultTemplate');
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const text = textarea.value;
  textarea.value = text.substring(0, start) + variable + text.substring(end);
  textarea.focus();
}

function insertVariableActivation(variable) {
  const textarea = document.getElementById('settingActivationTemplate');
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const text = textarea.value;
  textarea.value = text.substring(0, start) + variable + text.substring(end);
  textarea.focus();
}

function insertVariableRenewal(variable) {
  const textarea = document.getElementById('settingRenewalTemplate');
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const text = textarea.value;
  textarea.value = text.substring(0, start) + variable + text.substring(end);
  textarea.focus();
}

// ================= PWA INSTALL HANDLERS =================

function isPwaInstalled() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function updateInstallButtonVisibility() {
  const btn = document.getElementById('btnInstallPwa');
  const banner = document.getElementById('pwaInstallBanner');
  const installed = isPwaInstalled();

  if (btn) {
    if (installed) {
      btn.classList.add('hidden');
      btn.classList.remove('sm:flex');
    } else {
      btn.classList.add('hidden', 'sm:flex');
    }
  }

  if (banner) {
    if (installed) {
      banner.classList.add('hidden');
    } else {
      banner.classList.remove('hidden');
    }
  }
}

function initPwaInstall() {
  updateInstallButtonVisibility();

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallButtonVisibility();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    updateInstallButtonVisibility();
    closeInstallPwaModal();
    showToast('Aplicativo instalado com sucesso!');
  });
}

async function installPwa() {
  if (deferredInstallPrompt) {
    try {
      deferredInstallPrompt.prompt();
      const { outcome } = await deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        deferredInstallPrompt = null;
        updateInstallButtonVisibility();
      }
      return;
    } catch (err) {
      console.error('Erro ao acionar instalação PWA:', err);
    }
  }

  const hintBox = document.getElementById('installPwaHintBox');
  if (hintBox) {
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIos) {
      hintBox.innerText = 'No iPhone, toque no botão Compartilhar do Safari (quadrado com seta para cima) e escolha "Adicionar à Tela de Início".';
    } else if (window.location.protocol !== 'https:' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
      hintBox.innerText = 'Para instalação automática em 1 clique, acesse pelo endereço HTTPS (ShardWeb) ou siga os passos do menu do navegador abaixo.';
    } else {
      hintBox.innerText = 'Adicione este painel na tela inicial do seu celular ou computador para abrir em tela cheia como um aplicativo.';
    }
  }

  document.getElementById('modalInstallPwa')?.classList.remove('hidden');
}

function closeInstallPwaModal() {
  document.getElementById('modalInstallPwa')?.classList.add('hidden');
}

// ================= BACKUP & RESTAURAÇÃO =================

function downloadBackup() {
  window.location.href = '/api/backup';
}

function triggerRestoreBackup() {
  const input = document.getElementById('restoreBackupInput');
  if (input) {
    input.value = '';
    input.click();
  }
}

async function handleRestoreBackupFile(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!confirm(`Restaurar backup com ${parsed.clients?.length || 0} cliente(s) e ${parsed.charges?.length || 0} plano(s)?`)) {
      return;
    }

    const res = await fetch('/api/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Falha ao restaurar backup');

    await refreshAllData(false);
    showToast(`Backup restaurado (${data.clients} clientes, ${data.charges} planos)!`);
  } catch (err) {
    alert('Erro ao restaurar backup: ' + err.message);
  }
}
