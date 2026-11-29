param(
  [string]$Title = 'Choose a workspace folder',
  [string]$StartAt = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms | Out-Null

# The shell's own folder picker (Shell.Application.BrowseForFolder) — the same dialog Explorer's dialogs use.
# A tiny topmost owner form keeps it in front of the browser instead of hidden behind it.
$owner = New-Object System.Windows.Forms.Form
$owner.Text = 'fpide'
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = 'None'
$owner.Opacity = 0
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.StartPosition = 'CenterScreen'
$owner.Show()
$owner.Activate()

try {
  $shell = New-Object -ComObject Shell.Application
  $browse = 0x00000001 -bor 0x00000010          # BIF_RETURNONLYFSDIRS + BIF_EDITBOX
  $folder = $shell.BrowseForFolder($owner.Handle.ToInt64(), $Title, $browse, $StartAt)
  if ($folder -ne $null) {
    $path = $folder.Self.Path
    if ($path) { Write-Output $path }
  }
} finally {
  $owner.Close()
  $owner.Dispose()
}
