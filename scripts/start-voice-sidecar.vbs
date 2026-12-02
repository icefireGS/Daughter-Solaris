Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = "D:\Daughter-Solaris\services\voice-sidecar"
Set env = shell.Environment("Process")
env("SOLARIS_VOICE_STYLE") = "solaris"
env("SOLARIS_BRAIN_URL") = "http://127.0.0.1:7788"
env("SOLARIS_VOICE_PORT") = "7790"
env("SOLARIS_VOICE_LOG") = "1"
shell.Run """D:\Daughter-Solaris\services\voice-sidecar\.venv\Scripts\pythonw.exe"" server.py", 0, False
