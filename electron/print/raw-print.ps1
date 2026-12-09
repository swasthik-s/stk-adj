param(
  [Parameter(Mandatory = $true)][string]$Printer,
  [Parameter(Mandatory = $true)][string]$Path,
  [switch]$DryRun
)

# Sends a byte stream to a Windows print queue with datatype RAW, so the spooler
# hands the bytes straight to the port monitor. No GDI rendering, no driver
# interpretation: the ZPL arrives exactly as written.
#
# Output on stdout is a single JSON line: { ok, bytes, win32, dryRun, error }.
# Exit code is 0 when the job was accepted, 1 otherwise.

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class StkRawPrinter
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public class DOC_INFO_1
    {
        public string pDocName;
        public string pOutputFile;
        public string pDatatype;
    }

    [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool OpenPrinter(string printer, out IntPtr handle, IntPtr defaults);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool ClosePrinter(IntPtr handle);

    [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int StartDocPrinter(IntPtr handle, int level, [In] DOC_INFO_1 info);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndDocPrinter(IntPtr handle);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool StartPagePrinter(IntPtr handle);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool EndPagePrinter(IntPtr handle);

    [DllImport("winspool.drv", SetLastError = true)]
    private static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);

    public static int Probe(string printer)
    {
        IntPtr handle;
        if (!OpenPrinter(printer, out handle, IntPtr.Zero)) return Marshal.GetLastWin32Error();
        ClosePrinter(handle);
        return 0;
    }

    public static int Send(string printer, byte[] data)
    {
        IntPtr handle;
        if (!OpenPrinter(printer, out handle, IntPtr.Zero)) return Marshal.GetLastWin32Error();

        try
        {
            DOC_INFO_1 info = new DOC_INFO_1();
            info.pDocName = "STK-ADJ ZPL";
            info.pOutputFile = null;
            info.pDatatype = "RAW";

            if (StartDocPrinter(handle, 1, info) == 0) return Marshal.GetLastWin32Error();
            if (!StartPagePrinter(handle)) return Marshal.GetLastWin32Error();

            int offset = 0;
            int written = 0;
            while (offset < data.Length)
            {
                int remaining = data.Length - offset;
                int chunk = remaining > 65536 ? 65536 : remaining;
                byte[] block = new byte[chunk];
                Array.Copy(data, offset, block, 0, chunk);
                if (!WritePrinter(handle, block, chunk, out written) || written != chunk)
                {
                    return Marshal.GetLastWin32Error();
                }
                offset += chunk;
            }

            if (!EndPagePrinter(handle)) return Marshal.GetLastWin32Error();
            if (!EndDocPrinter(handle)) return Marshal.GetLastWin32Error();
            return 0;
        }
        finally
        {
            ClosePrinter(handle);
        }
    }
}
'@

try {
  if ($DryRun) {
    $code = [StkRawPrinter]::Probe($Printer)
    @{ ok = ($code -eq 0); bytes = 0; win32 = $code; dryRun = $true } | ConvertTo-Json -Compress
    if ($code -ne 0) { exit 1 }
  }
  else {
    if (-not (Test-Path -LiteralPath $Path)) {
      @{ ok = $false; bytes = 0; win32 = 2; error = "Spool file not found: $Path" } | ConvertTo-Json -Compress
      exit 1
    }
    $bytes = [System.IO.File]::ReadAllBytes($Path)
    $code = [StkRawPrinter]::Send($Printer, $bytes)
    @{ ok = ($code -eq 0); bytes = $bytes.Length; win32 = $code; dryRun = $false } | ConvertTo-Json -Compress
    if ($code -ne 0) { exit 1 }
  }
}
catch {
  @{ ok = $false; bytes = 0; win32 = 0; error = $_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}
