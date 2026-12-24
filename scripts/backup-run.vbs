' Silent backup runner. ASCII only: non-ASCII comments broke Set on some hosts.
Option Explicit
Dim shell
Set shell = CreateObject("WScript.Shell")
WScript.Quit shell.Run("""" & shell.ExpandEnvironmentStrings("%USERPROFILE%") & "\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"" ""D:\Daughter-Solaris\scripts\backup-upload.mjs""", 0, True)
