@echo off
cd /d "%~dp0"
title Dioleh - oleh Dieng - Pusat Oleh-Oleh Khas Dieng Launcher
color 33

echo ====================================================================
echo             DIOLEH - OLEH DIENG - PUSAT OLEH-OLEH KHAS DIENG
echo ====================================================================
echo.

:: 1. Cek instalasi Node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
    color 0C
    echo [ERROR] Node.js tidak ditemukan di komputer Anda!
    echo Silakan unduh dan instal Node.js terlebih dahulu di https://nodejs.org/
    echo.
    pause
    exit /b 1
)

:: 2. Cek file .env.local
if not exist ".env.local" (
    echo [INFO] File .env.local belum ditemukan.
    if exist ".env.local.example" (
        echo [INFO] Menyalin konfigurasi dari .env.local.example ke .env.local...
        copy ".env.local.example" ".env.local" >nul
        echo [OK] File .env.local berhasil dibuat!
    )
)

:: 3. Cek node_modules
if not exist "node_modules\next\" (
    echo [INFO] Paket Next.js / node_modules belum lengkap. Memulai proses instalasi paket...
    call npm install
    if %errorlevel% neq 0 (
        color 0C
        echo [ERROR] Gagal menginstal dependensi npm. Periksa koneksi internet Anda.
        pause
        exit /b 1
    )
    echo [OK] Instalasi dependensi selesai!
    echo.
)

:: 4. Bersihkan cache .next usang / webpack cache yang memicu error memori di Node 24
if exist ".next\BUILD_ID" (
    echo [INFO] Menghapus cache produksi .next agar server dev berjalan optimal...
    rmdir /s /q .next 2>nul
)
if exist ".next\cache\webpack" (
    echo [INFO] Membersihkan cache webpack...
    rmdir /s /q ".next\cache\webpack" 2>nul
)

:: Hindari menghentikan proses lain secara paksa jika port 3000 sedang digunakan
set "PORT_3000_PID="
for /f "tokens=5" %%a in ('netstat -a -n -o ^| findstr :3000 ^| findstr LISTENING') do set "PORT_3000_PID=%%a"
if defined PORT_3000_PID (
    color 0C
    echo [ERROR] Port 3000 sedang digunakan oleh proses PID %PORT_3000_PID%.
    echo Hentikan proses tersebut secara manual atau ubah port di package.json.
    pause
    exit /b 1
)

:: Atur batas memori Node.js agar terhindar dari ERR_MEMORY_ALLOCATION_FAILED
set "NODE_OPTIONS=--max-old-space-size=4096"

:: 5. Tampilkan Navigasi URL
echo ====================================================================
echo  Server berjalan di:
echo    - Beranda Toko        : http://localhost:3000
echo    - Katalog Produk      : http://localhost:3000/catalog
echo    - Pantau Pesanan      : http://localhost:3000/orders
echo    - Admin Dashboard     : http://localhost:3000/admin
echo ====================================================================
echo.
echo Membuka browser secara otomatis setelah server siap...

:: Buka browser secara otomatis di latar belakang (tunggu 5 detik agar server siap)
start /b cmd /c "timeout /t 5 /nobreak >nul & start http://localhost:3000"

:: 6. Jalankan server Next.js dengan Webpack Standard (lebih stabil di Windows & menghindari syntax error Node 24)
echo Menjalankan Next.js Dev Server (Standard Webpack) di port 3000...
echo Tekan Ctrl + C untuk menghentikan server kapan saja.
echo.

call npm run dev

pause
