; Cập nhật: luôn hiện cửa sổ tiến trình, kể cả khi app gọi bộ cài ở chế độ im lặng
!include "nsProcess.nsh"
!include "getProcessInfo.nsh"
Var pid

!ifndef BUILD_UNINSTALLER
  !macro customInit
    ${if} ${Silent}
    ${andIf} ${isForceRun}
      SetSilent normal
    ${endIf}
  !macroend
!endif

!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    ${ifNot} ${Silent}
      FindWindow $0 "#32770" "" $hwndparent
      FindWindow $0 "#32770" "" $hwndparent $0
      GetDlgItem $0 $0 1000
      ${if} ${isUpdated}
        SendMessage $0 ${WM_SETTEXT} 0 "STR:Đang cập nhật, app sẽ tự mở lại..."
        ; Báo cho app biết cửa sổ này đã hiện, lúc đó app mới đóng
        FileOpen $0 "$EXEDIR\da-hien.txt" w
        FileWrite $0 "1"
        FileClose $0
      ${else}
        SendMessage $0 ${WM_SETTEXT} 0 "STR:Đang cài đặt, vui lòng chờ một chút..."
      ${endIf}
    ${endIf}
  !endif
  ; Hỏi nhanh xem app đã đóng chưa, chờ tối đa 8 giây; còn chạy thì dùng cách đầy đủ của bộ cài
  StrCpy $R1 0
  ${do}
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R0
    ${if} $R0 != 0
      ${exitDo}
    ${endIf}
    IntOp $R1 $R1 + 1
    Sleep 100
  ${loopUntil} $R1 > 80
  ${if} $R0 == 0
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
  ${endIf}
!macroend
