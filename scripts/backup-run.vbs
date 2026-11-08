' 静默跑备份：不弹窗、不闪蓝。
Set shell = CreateObject("WScript.Shell")
shell.Run """C:\Users\USER\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"" ""D:\Daughter-Solaris\scripts\backup-upload.mjs""", 0, False
