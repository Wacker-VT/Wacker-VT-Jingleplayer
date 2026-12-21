@echo off
setlocal
cd /d "%~dp0"
echo ============================================
echo  Wacker-VT Jingle Player - Build
echo ============================================
where node >nul 2>nul
if errorlevel 1 (
  echo FEHLER: Node.js wurde nicht gefunden. Bitte Node.js LTS installieren: https://nodejs.org
  pause
  exit /b 1
)
where npm >nul 2>nul
if errorlevel 1 (
  echo FEHLER: npm wurde nicht gefunden.
  pause
  exit /b 1
)
echo.
echo [1/4] Pakete installieren ...
call npm install
if errorlevel 1 (
  echo FEHLER bei npm install.
  pause
  exit /b 1
)
echo.
echo [2/4] ASIO-Kern bauen (.NET) ...
if not exist "audio-core\publish" mkdir "audio-core\publish"
where dotnet >nul 2>nul
if errorlevel 1 (
  echo HINWEIS: .NET SDK 8 wurde nicht gefunden. Der Player wird OHNE ASIO gebaut.
  echo          Fuer ASIO bitte das .NET SDK 8 installieren: https://dotnet.microsoft.com/download/dotnet/8.0
  goto :skipcore
)
call dotnet publish "audio-core\WvtAudioCore.csproj" -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o "audio-core\publish"
if errorlevel 1 (
  echo.
  echo HINWEIS: Der ASIO-Kern konnte nicht gebaut werden. Meldungen oben bitte an Claude schicken.
  echo          Der Player wird OHNE ASIO gebaut.
)
:skipcore
echo ok> "audio-core\publish\keep.txt"
echo.
echo [3/4] Tests ...
call npm test
if errorlevel 1 echo HINWEIS: Tests melden Fehler - Build wird trotzdem fortgesetzt.
echo.
echo [4/4] Programm bauen ...
call npm run licenses
rem Ein noch laufender Player (auch aus dem Ordner dist) sperrt die EXE (Fehler EBUSY): beenden und alten Zwischenordner loeschen
taskkill /f /im "Wacker-VT Jingle Player.exe" >nul 2>nul
taskkill /f /im "WvtAudioCore.exe" >nul 2>nul
timeout /t 2 /nobreak >nul
if exist "dist\win-unpacked" rmdir /s /q "dist\win-unpacked"
if exist "dist\win-unpacked" (
  echo FEHLER: Der Ordner dist\win-unpacked ist noch gesperrt. Bitte den Player und alle Explorer-Fenster in diesem Ordner schliessen und neu starten.
  pause
  exit /b 1
)
call npm run dist
if errorlevel 1 (
  echo.
  echo Erster Versuch fehlgeschlagen, zweiter Versuch ohne Code-Signatur ...
  set CSC_IDENTITY_AUTO_DISCOVERY=false
  call npx electron-builder --win portable -c.win.signAndEditExecutable=false
  if errorlevel 1 (
    echo.
    echo FEHLER: Build fehlgeschlagen. Bitte die Meldungen oben kopieren und an Claude schicken.
    pause
    exit /b 1
  )
)
echo.
call npm run release
if errorlevel 1 echo HINWEIS: Release-Ordner konnte nicht angelegt werden.
echo.
if exist "audio-core\publish\WvtAudioCore.exe" (echo Fertig, mit ASIO-Kern. Die EXE liegt in "dist", EXE + Handbuch + Pruefsumme in "release".) else (echo Fertig, ohne ASIO-Kern. Die EXE liegt in "dist", EXE + Handbuch + Pruefsumme in "release".)
echo.
choice /c JN /n /m "Platz sparen: node_modules und Zwischenordner jetzt loeschen? Die EXE im Ordner dist bleibt. (J/N) "
if errorlevel 2 goto :end
echo Raeume auf ...
if exist "node_modules" rmdir /s /q "node_modules"
if exist "audio-core\obj" rmdir /s /q "audio-core\obj"
if exist "audio-core\bin" rmdir /s /q "audio-core\bin"
if exist "audio-core\publish" rmdir /s /q "audio-core\publish"
echo Aufgeraeumt. Beim naechsten Build werden die Pakete neu geladen.
:end
pause
