!macro NSIS_HOOK_POSTINSTALL
  ; Clean stale flat ExplorerCommandHandler / legacy ArcPress verbs so ZetaZip SubCommands submenu renders reliably
  DeleteRegKey HKCU "Software\Classes\Directory\shell\ArcPress"
  DeleteRegKey HKCU "Software\Classes\*\shell\ArcPress"
  DeleteRegKey HKCU "Software\Classes\CLSID\{7A9A14D9-7E31-4B52-9C01-A2C8E4B70101}"
  DeleteRegValue HKCU "Software\Classes\Directory\shell\ZetaZip" "ExplorerCommandHandler"
  DeleteRegValue HKCU "Software\Classes\*\shell\ZetaZip" "ExplorerCommandHandler"

  ; Register ZetaZip Explorer context menu (HKCU, no UAC elevation needed)
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip" "MUIVerb" "ZetaZip"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip" "SubCommands" ""
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip" "MultiSelectModel" "Player"

  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\01Compress" "" "Add to archive..."
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\01Compress" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\01Compress" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\01Compress\command" "" '"$INSTDIR\zetazip.exe" --create "%1"'

  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\02CompressZip" "" "Compress to .zip"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\02CompressZip" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\02CompressZip" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\02CompressZip\command" "" '"$INSTDIR\zetazip.exe" --compress-zip "%1"'

  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\03Compress7z" "" "Compress to .7z"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\03Compress7z" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\03Compress7z" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\03Compress7z\command" "" '"$INSTDIR\zetazip.exe" --compress-7z "%1"'

  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\04CompressRar" "" "Compress to .rar"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\04CompressRar" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\04CompressRar" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\04CompressRar\command" "" '"$INSTDIR\zetazip.exe" --compress-rar "%1"'

  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\05CompressTarZst" "" "Compress to .tar.zst"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\05CompressTarZst" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\05CompressTarZst" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\05CompressTarZst\command" "" '"$INSTDIR\zetazip.exe" --compress-tar-zst "%1"'

  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\06Hash" "" "CRC SHA / Hash folder"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\06Hash" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\06Hash" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\Directory\shell\ZetaZip\shell\06Hash\command" "" '"$INSTDIR\zetazip.exe" --hash "%1"'

  ; Register File context menu
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip" "MUIVerb" "ZetaZip"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip" "SubCommands" ""
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip" "MultiSelectModel" "Player"

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\01Open" "" "Open archive"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\01Open" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\01Open\command" "" '"$INSTDIR\zetazip.exe" "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\02ExtractHere" "" "Extract Here"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\02ExtractHere" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\02ExtractHere" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\02ExtractHere\command" "" '"$INSTDIR\zetazip.exe" --extract-here "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\02ExtractSmart" "" "Extract Here (Smart / Separate)"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\02ExtractSmart" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\02ExtractSmart" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\02ExtractSmart\command" "" '"$INSTDIR\zetazip.exe" --extract-smart "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\03ExtractTo" "" "Extract files..."
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\03ExtractTo" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\03ExtractTo" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\03ExtractTo\command" "" '"$INSTDIR\zetazip.exe" --extract "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\04Compress" "" "Add to archive..."
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\04Compress" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\04Compress" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\04Compress\command" "" '"$INSTDIR\zetazip.exe" --create "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\05CompressZip" "" "Compress to .zip"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\05CompressZip" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\05CompressZip" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\05CompressZip\command" "" '"$INSTDIR\zetazip.exe" --compress-zip "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\06Compress7z" "" "Compress to .7z"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\06Compress7z" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\06Compress7z" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\06Compress7z\command" "" '"$INSTDIR\zetazip.exe" --compress-7z "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\07CompressRar" "" "Compress to .rar"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\07CompressRar" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\07CompressRar" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\07CompressRar\command" "" '"$INSTDIR\zetazip.exe" --compress-rar "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\08CompressTarZst" "" "Compress to .tar.zst"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\08CompressTarZst" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\08CompressTarZst" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\08CompressTarZst\command" "" '"$INSTDIR\zetazip.exe" --compress-tar-zst "%1"'

  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\09Hash" "" "CRC SHA / Hash"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\09Hash" "Icon" '"$INSTDIR\zetazip.exe",0'
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\09Hash" "MultiSelectModel" "Player"
  WriteRegStr HKCU "Software\Classes\*\shell\ZetaZip\shell\09Hash\command" "" '"$INSTDIR\zetazip.exe" --hash "%1"'

  ; Register COM CLSID for IExplorerCommand
  WriteRegStr HKCU "Software\Classes\CLSID\{8B4F2C10-9D42-4E61-A315-B4D9F2E80101}" "" "ZetaZip Shell Command"
  WriteRegStr HKCU "Software\Classes\CLSID\{8B4F2C10-9D42-4E61-A315-B4D9F2E80101}\InprocServer32" "" "$INSTDIR\zetazip_shell.dll"
  WriteRegStr HKCU "Software\Classes\CLSID\{8B4F2C10-9D42-4E61-A315-B4D9F2E80101}\InprocServer32" "ThreadingModel" "Apartment"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  DeleteRegKey HKCU "Software\Classes\Directory\shell\ZetaZip"
  DeleteRegKey HKCU "Software\Classes\*\shell\ZetaZip"
  DeleteRegKey HKCU "Software\Classes\CLSID\{8B4F2C10-9D42-4E61-A315-B4D9F2E80101}"
!macroend
