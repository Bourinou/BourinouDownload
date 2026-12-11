' BourinouDownload : lance l'icone de la zone de notification (tray.ps1), sans aucune fenetre.
Dim fso, dir, extra
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
extra = ""
If WScript.Arguments.Count > 0 Then extra = " " & WScript.Arguments(0) ' -Silencieux : pas de bulle au demarrage de Windows
CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -File """ & dir & "\tray.ps1""" & extra, 0, False
