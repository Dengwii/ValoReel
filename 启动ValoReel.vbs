Option Explicit

Dim WshShell, FSO, strPath, url, serverJs, logFile, profileDir
Dim nodeExe, browserExe, cmd, i, ready

Set WshShell = CreateObject("WScript.Shell")
Set FSO = CreateObject("Scripting.FileSystemObject")

strPath = FSO.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = strPath

url = "http://127.0.0.1:17420"
serverJs = FSO.BuildPath(strPath, "server.js")
logFile = FSO.BuildPath(strPath, "server.log")
profileDir = FSO.BuildPath(strPath, "app-profile")

Function IsServerReady(checkUrl)
    On Error Resume Next
    Dim req
    Set req = CreateObject("WinHttp.WinHttpRequest.5.1")
    req.SetTimeouts 300, 300, 300, 500
    req.Open "GET", checkUrl & "/api/discover", False
    req.Send
    If Err.Number = 0 And req.Status = 200 Then
        IsServerReady = True
    Else
        IsServerReady = False
    End If
    Err.Clear
    On Error GoTo 0
End Function

Function FindNodeExe()
    Dim pf, pf86, p
    pf = WshShell.ExpandEnvironmentStrings("%ProgramFiles%")
    pf86 = WshShell.ExpandEnvironmentStrings("%ProgramFiles(x86)%")
    p = pf & "\nodejs\node.exe"
    If FSO.FileExists(p) Then
        FindNodeExe = Chr(34) & p & Chr(34)
        Exit Function
    End If
    p = pf86 & "\nodejs\node.exe"
    If FSO.FileExists(p) Then
        FindNodeExe = Chr(34) & p & Chr(34)
        Exit Function
    End If
    FindNodeExe = "node"
End Function

Function FindBrowserExe()
    Dim pf, pf86, localApp, candidates, item
    pf = WshShell.ExpandEnvironmentStrings("%ProgramFiles%")
    pf86 = WshShell.ExpandEnvironmentStrings("%ProgramFiles(x86)%")
    localApp = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
    candidates = Array( _
        pf86 & "\Microsoft\Edge\Application\msedge.exe", _
        pf & "\Microsoft\Edge\Application\msedge.exe", _
        pf & "\Google\Chrome\Application\chrome.exe", _
        pf86 & "\Google\Chrome\Application\chrome.exe", _
        localApp & "\Google\Chrome\Application\chrome.exe" _
    )
    For Each item In candidates
        If FSO.FileExists(item) Then
            FindBrowserExe = item
            Exit Function
        End If
    Next
    FindBrowserExe = ""
End Function

If Not FSO.FileExists(serverJs) Then
    MsgBox "Cannot find server.js in: " & strPath, 16, "ValoReel"
    WScript.Quit 1
End If

ready = IsServerReady(url)
If Not ready Then
    nodeExe = FindNodeExe()
    cmd = "cmd.exe /c " & Chr(34) & nodeExe & " " & Chr(34) & serverJs & Chr(34) & " > " & Chr(34) & logFile & Chr(34) & " 2>&1" & Chr(34)
    WshShell.Run cmd, 0, False
    For i = 1 To 25
        WScript.Sleep 200
        If IsServerReady(url) Then
            ready = True
            Exit For
        End If
    Next
End If

If Not ready Then
    MsgBox "Failed to start ValoReel server. Please check Node.js and server.log in: " & strPath, 16, "ValoReel"
    WScript.Quit 1
End If

browserExe = FindBrowserExe()
If browserExe <> "" Then
    WshShell.Run Chr(34) & browserExe & Chr(34) & " --app=" & url & " --window-size=1400,900 --user-data-dir=" & Chr(34) & profileDir & Chr(34), 1, False
Else
    WshShell.Run url, 1, False
End If
