@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0backend"

echo ========================================================
echo       RoadSight Automated Traffic Safety System
echo ========================================================
echo.

set "PYTHON_CMD="

rem 1. Check if py -3.11 is available (Recommended for PaddleOCR)
py -3.11 --version >nul 2>nul
if %errorlevel% equ 0 (
    set "PYTHON_CMD=py -3.11"
    goto :found_python
)

rem 2. Check if python is in PATH and works
python --version >nul 2>nul
if %errorlevel% equ 0 (
    set "PYTHON_CMD=python"
    goto :found_python
)

rem 3. Check if py launcher works
py --version >nul 2>nul
if %errorlevel% equ 0 (
    set "PYTHON_CMD=py"
    goto :found_python
)

echo [ERROR] No working Python installation was found.
echo Please install Python 3.11 from https://www.python.org/
echo Check the box "Add Python to PATH" during installation.
echo.
pause
exit /b 1

:found_python
echo Using Python runtime: !PYTHON_CMD!
!PYTHON_CMD! --version
echo.

rem Check if uvicorn is installed in this Python environment
!PYTHON_CMD! -c "import uvicorn" >nul 2>nul
if %errorlevel% neq 0 (
    echo ========================================================
    echo [NOTICE] 'uvicorn' is not yet installed in this Python.
    echo Automatically installing required backend packages now...
    echo (This is only required once on first startup)
    echo ========================================================
    echo.
    echo Installing uvicorn, fastapi, and core packages...
    !PYTHON_CMD! -m pip install "uvicorn[standard]>=0.27" "fastapi>=0.110" "python-multipart>=0.0.9" "pillow>=10.0" "opencv-python-headless>=4.9" "ultralytics>=8.3" "numpy>=1.26"
    echo.
    echo Installing requirements from requirements.txt...
    !PYTHON_CMD! -m pip install -r requirements.txt
    echo.
    !PYTHON_CMD! -c "import uvicorn" >nul 2>nul
    if !errorlevel! neq 0 (
        echo.
        echo [ERROR] Installation failed or uvicorn could not be loaded.
        echo Please run install_backend.bat or run:
        echo   !PYTHON_CMD! -m pip install -r "%~dp0backend\requirements.txt"
        echo.
        pause
        exit /b 1
    )
    echo [OK] Dependencies installed successfully!
    echo.
)

set "ENABLE_OCR=1"
set "PLATE_MODEL=models/license_plate.pt"

echo Starting FastAPI server at:
echo   - Local:   http://127.0.0.1:8000
echo   - Network: http://0.0.0.0:8000 (accessible from XIAO ESP32-S3)
echo.
echo Press Ctrl+C in this terminal to stop the backend.
echo --------------------------------------------------------

!PYTHON_CMD! -m uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

if errorlevel 1 (
    echo.
    echo [ERROR] Backend stopped or encountered an error.
    echo Review the error log above.
    pause
)
