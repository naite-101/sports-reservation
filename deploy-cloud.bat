@echo off
chcp 65001 >nul
setlocal

rem 绕开微信开发者工具图形界面的部署（该界面在超时时会抛
rem TypeError: Cannot create property 'code' on string 'timeout'）。
rem 首次使用：打开微信开发者工具 -> 设置 -> 安全设置 -> 服务端口：开启。

set "CLI=C:\path\to\微信web开发者工具\cli.bat"
set "ENV=your-env-id"
set "FUNC=%~dp0cloudfunctions\cloud"
set "REMOTE_NPM=-r"

if not exist "%CLI%" (
  echo 找不到微信开发者工具 CLI：%CLI%
  echo 请修改本脚本里的 CLI 路径。
  goto end
)

echo 正在用命令行部署云函数 cloud 到环境 %ENV% ...
echo （若云端安装依赖卡住，把本脚本里的 REMOTE_NPM 改成空值，改用本地 node_modules 全量上传）
echo.

call "%CLI%" cloud functions deploy --env %ENV% --paths "%FUNC%" %REMOTE_NPM%
if errorlevel 1 goto fail

echo.
echo 部署完成。请到云开发控制台确认：云函数版本、超时时间、两个定时触发器。
goto end

:fail
echo.
echo 部署失败。若提示「工具的服务端口已关闭」，请在微信开发者工具里：
echo   设置 - 安全设置 - 服务端口：开启，然后重新双击本脚本。
echo 若提示其他错误，把这里的完整报错发我。

:end
echo.
pause
endlocal
