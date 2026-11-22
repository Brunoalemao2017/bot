@echo off
title Bot de Cobranca WhatsApp - Painel de Controle
cd /d "%~dp0"

echo ========================================================
echo       INICIANDO BOT DE COBRANCA E PAINEL WHATSAPP       
echo ========================================================
echo.

if not exist node_modules (
    echo [INFO] Instalando dependencias necessarias...
    npm install
)

echo [INFO] Abrindo o painel no seu navegador...
start http://localhost:3000

echo.
echo ========================================================
echo Servidor iniciado em: http://localhost:3000
echo Nao feche esta janela para manter o bot ativo.
echo ========================================================
echo.

npm start
pause
