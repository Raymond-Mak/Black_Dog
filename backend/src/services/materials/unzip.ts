// =====================================================
// 跨平台 unzip helper
//  - Unix / macOS / 装了 unzip 的 Windows：直接调系统 unzip
//  - Windows（默认无 unzip）：回退用 PowerShell 的
//    [System.IO.Compression.ZipFile] + ZipFileExtensionsExtractToFile
//  - 用法：unzipFile(filePath, destDir, { glob?: "ppt/slides/*.xml" })
//    glob 只对系统 unzip 生效；PowerShell 路径会忽略 glob 解压全部
// =====================================================
import { execFileSync } from "child_process";

const isWindows = process.platform === "win32";

function isCommandAvailable(cmd: string, probe: "which" | "where"): boolean {
  try {
    execFileSync(probe, [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const hasUnzip = isWindows
  ? isCommandAvailable("unzip", "where")
  : isCommandAvailable("unzip", "which");

/** 双引号转义（用于 PowerShell 单引号字符串里的字面值） */
function psSingleQuote(s: string): string {
  // PowerShell 单引号字符串里，字面单引号要写成两个连续单引号
  return `'${String(s).replace(/'/g, "''")}'`;
}

/**
 * 解压 zip 文件到 destDir（自动跨平台）。
 * @param filePath 待解压文件路径（.pptx/.docx/.xlsx/.zip 等 zip 格式均可）
 * @param destDir  目标目录（需已存在或调用方负责创建）
 * @param opts.glob 可选，仅 unzip 路径生效，指定要解压的子集（如 "ppt/slides/*.xml"）
 */
export function unzipFile(
  filePath: string,
  destDir: string,
  opts: { glob?: string } = {},
): void {
  if (hasUnzip) {
    const args = ["-oq", filePath];
    if (opts.glob) {
      args.push(opts.glob);
    }
    args.push("-d", destDir);
    execFileSync("unzip", args, {
      stdio: ["ignore", "ignore", "ignore"],
      timeout: 60_000,
    });
    return;
  }

  if (isWindows) {
    // PowerShell + System.IO.Compression.FileSystem
    // 手动遍历 entries，逐个 ExtractToFile(overwrite=true)，保证目标已存在文件可覆盖
    const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$src = ${psSingleQuote(filePath)}
$dst = ${psSingleQuote(destDir)}
if (-not (Test-Path $dst)) { New-Item -ItemType Directory -Path $dst -Force | Out-Null }
$archive = [System.IO.Compression.ZipFile]::OpenRead($src)
try {
  foreach ($entry in $archive.Entries) {
    $rel = $entry.FullName -replace '/', '\\'
    $destPath = Join-Path $dst $rel
    # 跳过目录条目（以 / 或 \\ 结尾）
    if ($rel.EndsWith('\\') -or $rel -eq '') { continue }
    $parent = Split-Path $destPath -Parent
    if ($parent -and -not (Test-Path $parent)) {
      New-Item -ItemType Directory -Path $parent -Force | Out-Null
    }
    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destPath, $true)
  }
} finally {
  $archive.Dispose()
}
`.trim();
    execFileSync(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-Command", psScript],
      {
        stdio: ["ignore", "ignore", "ignore"],
        timeout: 120_000,
        windowsHide: true,
      },
    );
    return;
  }

  throw new Error(
    "No unzip tool available. On Linux/macOS install `unzip`; on Windows ensure PowerShell is available.",
  );
}

export function isUnzipAvailable(): boolean {
  return hasUnzip || isWindows;
}
