@echo off
setlocal
cd /d "%~dp0"
title Push Karika Dieng ke GitHub
color 0B

set "EXPECTED_REMOTE=https://github.com/Amirul-Hasan99/KARIKA-DIENG-UI"

echo ====================================================================
echo             PUSH KARIKA DIENG KE GITHUB REPOSITORY
echo ====================================================================
echo Target Repo: %EXPECTED_REMOTE%
echo.

where git >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Git tidak ditemukan.
    goto :failed
)

for /f "delims=" %%B in ('git branch --show-current') do set "CURRENT_BRANCH=%%B"
if /i not "%CURRENT_BRANCH%"=="main" (
    echo [ERROR] Branch aktif adalah "%CURRENT_BRANCH%", bukan main. Push dibatalkan.
    goto :failed
)

for /f "delims=" %%R in ('git remote get-url origin 2^>nul') do set "CURRENT_REMOTE=%%R"
if /i not "%CURRENT_REMOTE%"=="%EXPECTED_REMOTE%" if /i not "%CURRENT_REMOTE%"=="%EXPECTED_REMOTE%.git" (
    echo [ERROR] Remote origin tidak sesuai target. Tidak ada perubahan remote yang dilakukan.
    echo Remote saat ini: %CURRENT_REMOTE%
    goto :failed
)

echo Perubahan lokal saat ini:
git status --short
echo.
set "CONFIRM="
set /p "CONFIRM=Periksa daftar di atas. Ketik PUSH untuk staging, commit, dan push: "
if /i not "%CONFIRM%"=="PUSH" (
    echo Push dibatalkan. Tidak ada file yang di-stage.
    goto :end
)

git add -A
if errorlevel 1 goto :failed
git diff --cached --check
if errorlevel 1 (
    echo [ERROR] Pemeriksaan whitespace gagal. Push dibatalkan.
    goto :failed
)

echo.
echo File yang akan di-commit:
git diff --cached --stat
echo.
set "COMMIT_MSG="
set /p "COMMIT_MSG=Pesan commit (Enter memakai pesan default): "
if "%COMMIT_MSG%"=="" set "COMMIT_MSG=Prepare Karika Dieng for production"

git commit -m "%COMMIT_MSG%"
if errorlevel 1 goto :failed

git push -u origin main
if errorlevel 1 goto :failed

echo.
echo [SUKSES] Push selesai. Vercel dapat memulai deployment otomatis.
goto :end

:failed
echo.
echo [GAGAL] Push tidak selesai. Periksa pesan Git di atas; tidak ada force push yang dilakukan.

:end
echo.
pause
endlocal
