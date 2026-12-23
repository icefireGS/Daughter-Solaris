Option Explicit
Dim shell, launcher, guard, proc, processes, quote
Set shell = CreateObject("WScript.Shell")
launcher = "D:\Daughter-Solaris\scripts\windows\start-solaris-antigravity.cmd"
quote = Chr(34)
' Also detect a supervisor that was started manually or before this guard existed.
Set processes = GetObject("winmgmts:\\.\root\cimv2").ExecQuery("SELECT CommandLine FROM Win32_Process WHERE Name='cmd.exe'")
For Each proc In processes
  If Not IsNull(proc.CommandLine) Then
    If InStr(1, proc.CommandLine, launcher, vbTextCompare) > 0 Then WScript.Quit 0
  End If
Next
' cmd holds the file handle for the lifetime of the loop, including restart delays.
guard = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\DaughterSolaris-supervisor.lock")
shell.Run "%ComSpec% /d /c call " & quote & launcher & quote & " 9>" & quote & guard & quote, 0, False
