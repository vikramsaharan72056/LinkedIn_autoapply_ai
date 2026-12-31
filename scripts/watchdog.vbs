' Runs watchdog.ps1 without flashing a console window (scheduled task AutoApplyWatchdog).
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File ""D:\auto\autoapply-ai\scripts\watchdog.ps1""", 0, False
