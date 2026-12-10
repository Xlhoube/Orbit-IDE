@echo off
setlocal
cd /d "%~dp0"

echo ============================================
echo   Orbit IDE - Atualizar e Gerar Executavel
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERRO] Node.js nao encontrado. Instale o Node.js 20+ em https://nodejs.org
  pause
  exit /b 1
)

echo [1/3] Atualizando dependencias do projeto...
call npm install --legacy-peer-deps
if errorlevel 1 (
  echo [ERRO] Falha no npm install.
  pause
  exit /b 1
)

echo [2/3] Verificando Electron e Electron Builder...
call npm install -D electron electron-builder --legacy-peer-deps
if errorlevel 1 (
  echo [ERRO] Falha ao instalar electron-builder.
  pause
  exit /b 1
)

echo [3/3] Compilando aplicacao e gerando .exe...
call npm run desktop:dist
if errorlevel 1 (
  echo [ERRO] Falha ao gerar o executavel.
  pause
  exit /b 1
)

echo.
echo ============================================
echo   Concluido! Executavel gerado em: release\
echo ============================================
if exist "release" start "" "release"
pause
