using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

class WinNotepadCtl {
  delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")]
  static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")]
  static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, string lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, StringBuilder lParam);
  [DllImport("user32.dll")]
  static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")]
  static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

  const uint WM_SETTEXT = 0x000C;
  const uint WM_GETTEXT = 0x000D;
  const uint WM_GETTEXTLENGTH = 0x000E;
  const uint WM_COMMAND = 0x0111;
  const uint WM_CLOSE = 0x0010;
  const int IDM_FILE_SAVE = 3;

  static IntPtr FindNotepadWindow(int pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      uint winPid;
      GetWindowThreadProcessId(hWnd, out winPid);
      if ((int)winPid == pid) {
        IntPtr edit = FindWindowEx(hWnd, IntPtr.Zero, "Edit", null);
        if (edit != IntPtr.Zero) {
          found = hWnd;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  static IntPtr WaitNotepadWindow(int pid, int timeoutMs) {
    var sw = Stopwatch.StartNew();
    while (sw.ElapsedMilliseconds < timeoutMs) {
      IntPtr h = FindNotepadWindow(pid);
      if (h != IntPtr.Zero) return h;
      Thread.Sleep(100);
    }
    return IntPtr.Zero;
  }

  static int Main(string[] args) {
    if (args.Length < 2) {
      Console.Error.WriteLine("Usage: win-notepad-ctl <inject|read|save-close> <pid> [text]");
      return 2;
    }
    string cmd = args[0].ToLowerInvariant();
    int pid = int.Parse(args[1]);
    IntPtr mainWnd = WaitNotepadWindow(pid, 15000);
    if (mainWnd == IntPtr.Zero) {
      Console.Error.WriteLine("No Notepad window with Edit control found for pid " + pid);
      return 1;
    }
    IntPtr editWnd = FindWindowEx(mainWnd, IntPtr.Zero, "Edit", null);
    if (editWnd == IntPtr.Zero) {
      Console.Error.WriteLine("Edit control missing");
      return 1;
    }
    if (cmd == "inject") {
      string text = args.Length >= 3 ? args[2] : "unsaved-draft";
      SendMessage(editWnd, WM_SETTEXT, IntPtr.Zero, text);
      // Mark edit control modified (EM_SETMODIFY = 0x00B9)
      SendMessage(editWnd, 0x00B9, (IntPtr)1, IntPtr.Zero);
      Console.WriteLine("INJECTED");
      return 0;
    }
    if (cmd == "read") {
      int len = (int)SendMessage(editWnd, WM_GETTEXTLENGTH, IntPtr.Zero, IntPtr.Zero);
      var sb = new StringBuilder(len + 4);
      SendMessage(editWnd, WM_GETTEXT, (IntPtr)(len + 2), sb);
      Console.Write(sb.ToString());
      return 0;
    }
    if (cmd == "save-close") {
      SendMessage(mainWnd, WM_COMMAND, (IntPtr)IDM_FILE_SAVE, IntPtr.Zero);
      Thread.Sleep(400);
      PostMessage(mainWnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
      Console.WriteLine("SAVED_AND_CLOSED");
      return 0;
    }
    return 2;
  }
}
