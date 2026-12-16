@echo off
rem SPDX-License-Identifier: MIT
rem SeriesTrace - CSV-Testdaten erzeugen (Windows, ohne Zusatzsoftware: nutzt die eingebaute PowerShell).
rem Aufruf:  testdaten_erzeugen.bat [Zielordner]
rem Ohne Zielordner entsteht der Ordner "SeriesTrace-Testdaten" neben dieser Datei.
rem Die Werte sind frei erfunden (Sinus mit Rauschen, Stufen, Zaehler, langsame Welle) und bei jedem Lauf gleich.
setlocal
set "ST_TARGET=%~1"
if not defined ST_TARGET set "ST_TARGET=%~dp0SeriesTrace-Testdaten"
set "ST_SELF=%~f0"

echo.
echo  SeriesTrace - CSV-Testdaten erzeugen
echo  Zielordner: %ST_TARGET%
echo.
echo   [1] Tagesdateien       365 Dateien, 10-s-Werte, 4 Kurven, ca. 140 MB
echo                          (Arbeitsspeicher-Modus, viele Dateien, fehlender Tag, Luecke)
echo   [2] Eine grosse Datei  26 Mio. Zeilen, 1-s-Werte, 4 Kurven, ca. 1,1 GB
echo                          (Arbeitsdatei, paralleles Einlesen, Export und Bericht)
echo   [3] Sehr grosse Datei  45 Mio. Zeilen, 1-s-Werte, 2 Kurven, ca. 1,3 GB
echo                          (mehr Werte je Kurve als je geladen werden: blockweise Berechnung)
echo   [4] Live-Datei         schreibt jede Sekunde eine Zeile (Live-Ansicht), Ende mit Strg+C
echo   [A] 1 bis 3 zusammen   ca. 2,6 GB, Dauer je nach Rechner einige Minuten
echo   [Q] Beenden
echo.
choice /c 1234AQ /n /m " Auswahl: "
set "ST_SEL=%errorlevel%"
if "%ST_SEL%"=="6" goto :eof

powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = [IO.File]::ReadAllText($env:ST_SELF); $m = [char]10 + '#PS' + 'START'; Invoke-Expression $s.Substring($s.IndexOf($m) + 1)"
echo.
pause
goto :eof

#PSSTART
# ---------------------------------------------------------------- PowerShell part (started by the lines above)
$ErrorActionPreference = 'Stop'
$target = $env:ST_TARGET
$sel = [int]$env:ST_SEL

# The values are generated in compiled C# code: a few minutes instead of hours for gigabytes of text.
$code = @'
// Test data generator for SeriesTrace (compiled by PowerShell's Add-Type; C# 5, no newer syntax).
// Signals (made-up, reproducible for a given seed):
//   Sinus_Rauschen  daily sine wave with noise, short spikes (events) and periods with a frozen value
//   Stufen          step values 0..4, changing every 15 minutes
//   Zaehler         rising counter, reset to 0 every 30 days
//   Langsam         slow yearly wave with little noise
using System;
using System.Globalization;
using System.IO;
using System.Text;

public class SeriesTraceTestData
{
    static readonly CultureInfo Inv = CultureInfo.InvariantCulture;
    static readonly string[] Names = { "Sinus_Rauschen", "Stufen", "Zaehler", "Langsam" };

    readonly Random rnd;
    readonly int cols;
    readonly DateTime start;
    readonly int step;
    double frozen = double.NaN, stepVal = 0, counter = double.NaN;

    public SeriesTraceTestData(int seed, int cols, DateTime start, int stepSeconds)
    {
        rnd = new Random(seed);
        this.cols = Math.Max(1, Math.Min(4, cols));
        this.start = start;
        step = stepSeconds;
    }

    public string Header()
    {
        var sb = new StringBuilder("Zeit");
        for (int k = 0; k < cols; k++) sb.Append(';').Append(Names[k]);
        return sb.ToString();
    }

    /// <summary>One line for value number i (lines must be requested in rising order).</summary>
    public string Line(long i)
    {
        double s = (double)i * step;                                  // seconds since start
        const double Day = 86400, Year = 365 * Day;
        var sb = new StringBuilder(64);
        sb.Append(start.AddSeconds(s).ToString("dd.MM.yyyy HH:mm:ss", Inv));

        // signal 1: sine + noise; spikes (> 120) for 30 s every ~3 days; frozen for 2 h every ~5 days
        double v1 = 50 + 20 * Math.Sin(2 * Math.PI * s / Day) + (rnd.NextDouble() - 0.5) * 6;
        if ((s + Day / 2) % (3 * Day + 3600) < 30) v1 = 120 + rnd.NextDouble() * 10;
        if ((s + 2 * Day) % (5 * Day + 7 * 3600) < 2 * 3600) { if (double.IsNaN(frozen)) frozen = Math.Round(v1, 2); v1 = frozen; }
        else frozen = double.NaN;
        sb.Append(';').Append(Math.Round(v1, 2).ToString("0.##", Inv));

        if (cols > 1)                                                   // signal 2: steps every 15 min
        {
            if (s % 900 < step) stepVal = rnd.Next(0, 5);
            sb.Append(';').Append(stepVal.ToString("0", Inv));
        }
        if (cols > 2)                                                   // signal 3: counter, reset every 30 days
        {
            if (double.IsNaN(counter)) counter = (s % (30 * Day)) / 120;   // file starts mid-way: typical level
            counter = (s % (30 * Day) < step) ? 0 : counter + rnd.NextDouble() * step / 60;
            sb.Append(';').Append(Math.Round(counter, 3).ToString("0.###", Inv));
        }
        if (cols > 3)                                                   // signal 4: slow yearly wave
        {
            double v4 = 10 + 8 * Math.Sin(2 * Math.PI * s / Year) + (rnd.NextDouble() - 0.5) * 0.4;
            sb.Append(';').Append(Math.Round(v4, 3).ToString("0.###", Inv));
        }
        return sb.ToString();
    }

    /// <summary>Write a file with the values first .. first+rows-1 of a series that begins at origin
    /// (several files then continue each other). gapFrom/gapLen: lines of this file left out; gapLen = 0: none.</summary>
    public static void Write(string path, int seed, int cols, DateTime origin, int stepSeconds, long first, long rows,
                             long gapFrom, long gapLen)
    {
        var g = new SeriesTraceTestData(seed, cols, origin, stepSeconds);
        bool big = rows >= 1000000;
        long tick = Math.Max(1, rows / 100);
        using (var w = new StreamWriter(path, false, new UTF8Encoding(false), 1 << 20))
        {
            w.NewLine = "\r\n";
            w.WriteLine(g.Header());
            for (long i = 0; i < rows; i++)
            {
                string line = g.Line(first + i);                                // always computed: same values with or without gap
                if (gapLen > 0 && i >= gapFrom && i < gapFrom + gapLen) continue;
                w.WriteLine(line);
                if (big && i % tick == 0) Console.Write("\r    {0} %   ", i / tick);
            }
        }
        if (big) Console.WriteLine("\r    100 %   ");
    }
}
'@
Add-Type -TypeDefinition $code -Language CSharp

$origin = New-Object DateTime 2026, 1, 1
function Prepare-Folder($name) {
    $d = Join-Path $target $name
    New-Item -ItemType Directory -Force -Path $d | Out-Null
    return $d
}

# [1] one file per day; 15.03. is missing, 20.07. has a 2-hour gap
function Make-DailyFiles {
    $d = Prepare-Folder '1_tagesdateien'
    Write-Host "  [1] Tagesdateien -> $d"
    for ($k = 0; $k -lt 365; $k++) {
        if ($k -eq 73) { continue }
        $gapFrom = 0; $gapLen = 0
        if ($k -eq 200) { $gapFrom = 3000; $gapLen = 720 }
        $f = Join-Path $d ($origin.AddDays($k).ToString('yyyy-MM-dd') + '.csv')
        [SeriesTraceTestData]::Write($f, $k + 1, 4, $origin, 10, [long]$k * 8640, 8640, $gapFrom, $gapLen)
        if ($k % 30 -eq 0) { Write-Host ("    {0} von 365 Tagen" -f ($k + 1)) }
    }
}

# [2] one large file (above the default limit of 1 GB: work file); 1-hour gap after about 4 months
function Make-LargeFile {
    $d = Prepare-Folder '2_eine_grosse_datei'
    $f = Join-Path $d 'gross.csv'
    Write-Host "  [2] Eine grosse Datei -> $f"
    [SeriesTraceTestData]::Write($f, 42, 4, $origin, 1, 0, 26000000, 10000000, 3600)
}

# [3] more values per curve (45 million) than the window ever loads at once (at most 40 million)
function Make-VeryLargeFile {
    $d = Prepare-Folder '3_sehr_grosse_datei'
    $f = Join-Path $d 'sehr_gross.csv'
    Write-Host "  [3] Sehr grosse Datei -> $f"
    [SeriesTraceTestData]::Write($f, 7, 2, $origin, 1, 0, 45000000, 0, 0)
}

# [4] live file: the last hour at once, then one new line per second
function Make-LiveFile {
    $d = Prepare-Folder '4_live'
    $f = Join-Path $d 'live.csv'
    $now = Get-Date
    $start = $now.Date.AddHours($now.Hour - 1)
    $g = New-Object SeriesTraceTestData 99, 4, $start, 1
    $enc = New-Object System.Text.UTF8Encoding $false
    $i = [long]0
    $sb = New-Object System.Text.StringBuilder
    [void]$sb.Append($g.Header()).Append("`r`n")
    while ($start.AddSeconds($i) -le (Get-Date)) { [void]$sb.Append($g.Line($i)).Append("`r`n"); $i++ }
    [IO.File]::WriteAllText($f, $sb.ToString(), $enc)
    Write-Host "  [4] Live-Datei -> $f"
    Write-Host "      In SeriesTrace den Ordner 4_live oeffnen und Live einschalten. Beenden mit Strg+C."
    while ($true) {
        Start-Sleep -Milliseconds 250
        $lines = New-Object System.Text.StringBuilder
        while ($start.AddSeconds($i) -le (Get-Date)) { [void]$lines.Append($g.Line($i)).Append("`r`n"); $i++ }
        if ($lines.Length) { [IO.File]::AppendAllText($f, $lines.ToString(), $enc) }
    }
}

New-Item -ItemType Directory -Force -Path $target | Out-Null
$watch = [Diagnostics.Stopwatch]::StartNew()
switch ($sel) {
    1 { Make-DailyFiles }
    2 { Make-LargeFile }
    3 { Make-VeryLargeFile }
    4 { Make-LiveFile }
    5 { Make-DailyFiles; Make-LargeFile; Make-VeryLargeFile }
}
Write-Host ("  Fertig nach {0:N0} s. Ordner: {1}" -f $watch.Elapsed.TotalSeconds, $target)
