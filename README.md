# 🤖 Bot de Planos & Cobrança Automática no WhatsApp (IPTV / Mensalidades)

Sistema inteligente com **PWA para iPhone / Android**, ativação de planos, disparo de confirmação com datas, agendamento de cobrança PIX no vencimento e botão de renovação com 1 clique.

---

## 🚀 Como Iniciar

Dê dois cliques no arquivo:
👉 **`iniciar.bat`**

O painel será aberto no computador: **`http://localhost:3000`**

---

## 📱 Como instalar no iPhone como Aplicativo (PWA):

1. Conecte o seu iPhone no **mesmo Wi-Fi** do computador.
2. Abra o **Safari** no iPhone e acesse o endereço da sua rede local (exemplo: `http://192.168.100.2:3000`).
   *(O endereço exato aparece no topo do painel no botão "Usar no iPhone").*
3. No Safari, toque no botão de **Compartilhar** (ícone do quadrado com seta para cima ⎋ na barra inferior).
4. Role para baixo e selecione **"Adicionar à Tela de Início"** (+).
5. Toque em **"Adicionar"** no canto superior direito.
6. **Pronto!** O ícone do app aparecerá na tela do seu iPhone e abrirá em tela cheia como um aplicativo nativo da App Store!

---

## 🎯 Fluxo do Sistema:
1. **Ativação**: Cadastre o cliente e o plano (ex: IPTV) -> Ele recebe as boas-vindas com a data de início e próximo vencimento.
2. **Cobrança no Vencimento**: O bot dispara a cobrança com chave PIX na data agendada.
3. **Renovação com 1 Clique**: Quando o cliente pagar, clique em **`🔄 Renovar`** -> O bot envia o comprovante de renovação com o novo vencimento e já agenda a próxima cobrança!
