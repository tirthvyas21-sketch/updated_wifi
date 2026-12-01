@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0backend"

echo ========================================================
echo       RoadSight Backend Dependencies Installer
echo ========================================================
echo.

set "PYTHON_CMD="

rem 1. Check py -3.11 (Recommended for PaddleOCR & YOLO)
py -3.11 --version >nul 2>nul
if %errorlevel% equ 0 (
    set "PYTHON_CMD=py -3.11"
    goto :found_python
)

rem 2. Check python in PATH
python --version >nul 2>nul
if %errorlevel% equ 0 (
    set "PYTHON_CMD=python"
    goto :found_python
)

rem 3. Check py generic launcher
py --version >nul 2>nul
if %errorlevel% equ 0 (
    set "PYTHON_CMD=py"
    goto :found_python
)

echo [ERROR] No working Python installation was found.
echo Please install Python 3.11 (x64) from:
echo   https://www.python.org/downloads/release/python-3119/
echo.
echo Important: Check "Add python.exe to PATH" during installation.
echo.
pause
exit /b 1

:found_python
echo Found Python: !PYTHON_CMD!
!PYTHON_CMD! --version
echo.

echo Upgrading pip...
!PYTHON_CMD! -m pip install --upgrade pip

echo.
echo Installing core dependencies: uvicorn, fastapi, ultralytics, opencv, numpy...
!PYTHON_CMD! -m pip install "fastapi>=0.110,<1" "uvicorn[standard]>=0.27,<1" "python-multipart>=0.0.9" "pillow>=10.0" "opencv-python-headless>=4.9,<5" "ultralytics>=8.3,<9" "numpy>=1.26,<3"

echo.
echo Installing PaddleOCR and dependencies from requirements.txt...
!PYTHON_CMD! -m pip install -r requirements.txt

echo.
echo Verifying installation...
!PYTHON_CMD! -c "import uvicorn, fastapi, ultralytics, cv2, PIL; print('[SUCCESS] Core packages verified successfully!')"
if %errorlevel% neq 0 (
    echo [WARNING] Verification had issues. Please review the messages above.
) else (
    echo.
    echo ========================================================
    echo   Installation Complete!
    echo   You can now start the backend by double-clicking:
    echo     start_backend.bat
    echo ========================================================
)

echo.
pause
