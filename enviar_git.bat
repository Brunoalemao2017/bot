@echo off
title Enviar Bot para o GitHub
cd /d "%~dp0"

echo ========================================================
echo             ENVIANDO CODIGO PARA O GITHUB               
echo ========================================================
echo.
echo Repositorio: https://github.com/Brunoalemao2017/bot.git
echo.

git push -u origin main

echo.
echo ========================================================
if %errorlevel% equ 0 (
    echo [SUCESSO] Codigo enviado com sucesso para o GitHub!
) else (
    echo [ERRO] Ocorreu uma falha no envio.
)
echo ========================================================
echo.
pause
