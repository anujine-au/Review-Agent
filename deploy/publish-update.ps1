# Review Agent — UI шинэчлэлийг commit, push хийж, серверт гаргаж, (сонголтоор) Eco-гийн хуулбарыг шинэчилнэ.
#   deploy\publish-update.cmd                                  1-2-р алхам
#   deploy\publish-update.cmd -EcoPath C:\...\continuous_audit_agent_eco   + 3-р алхам
#   deploy\publish-update.cmd -SkipServer                                          серверийг алгасах
#   deploy\publish-update.cmd -Remotes github,gitlab                        өөр remote руу push (анхдагч: github)
param(
  [string]$ServerUser = 'user01',
  [string]$Server = '192.168.1.89',
  [string]$ServerRepo = '/home/user01/git/review-agent.git',
  [string]$EcoPath = '',
  [string[]]$Remotes = @('github'),
  [switch]$SkipPush,
  [switch]$SkipServer
)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$ra = Split-Path -Parent $PSScriptRoot
Set-Location $ra
function Step($t) { Write-Host "`n== $t" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { Write-Host "Алдаа: $what" -ForegroundColor Red; exit 1 } }

Step '1/3 Commit, push'
$branch = (git branch --show-current).Trim(); Check 'git branch'
if ($branch -ne 'main') { Write-Host "Одоо '$branch' branch дээр байна — main руу шилжээд дахин ажиллуулна уу." -ForegroundColor Red; exit 1 }
$files = @('web/index.html', 'server/export.js', 'server/docs_prep.js', 'server/docs_annot.js', 'deploy/sync_to_eco.py', 'deploy/publish-update.ps1', 'deploy/publish-update.cmd')
git add -- $files; Check 'git add'
git diff --cached --quiet
if ($LASTEXITCODE -eq 0) { Write-Host 'Commit хийх өөрчлөлт алга — өмнө нь commit хийсэн байна.' }
else {
  git commit -q -m 'Тайлангийн хуудсыг эмхэлсэн: «Таны ээлж» карт, нэг мөрт толгой, «⋯» цэс; R4 «Санал» → «Нэмэлт»' `
    -m 'Толгойд код, хувилбар, салбар, илгээгч, огноо нэг мөрөнд; том үсгийн гарчгийг өгүүлбэрийн хэлбэрт. Хувилбарын түүх, цуцлах, устгах «⋯» цэсэнд. Шийдвэрлэх эрхтэй хүнд «Таны ээлж» карт (ахиц, R3/R4 бөөнөөр, эхний шийдээгүй санал руу). Verdict картын улаан хүрээг хасч, зэрэглэлийн зураас; захирлын шийдэх асуудал нээлттэй жагсаалт. R4-ийн нэр вэб, экспорт, Docs-д «Нэмэлт». deploy/sync_to_eco.py — Eco-гийн хуулбар, SOURCE.json-ийг шинэчилнэ.' `
    -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`nClaude-Session: https://claude.ai/code/session_01Q6nbhzsDBZWhJTP2UbRAmm"
  Check 'git commit'
}
if (-not $SkipPush) { foreach ($r in $Remotes) { Write-Host "push → $r"; git push $r main; Check "git push $r" } }

if ($SkipServer) { Write-Host "`nСерверийг алгаслаа." }
else {
  Step "2/3 Сервер ($ServerUser@$Server): push → $ServerRepo, дараа нь update.sh"
  git push "$ServerUser@${Server}:$ServerRepo" main; Check 'серверийн repo руу push'
  ssh "$ServerUser@$Server" 'cd ~/review-agent && ./update.sh'
  if ($LASTEXITCODE -eq 2) { Write-Host 'Сервер дээр review ажиллаж байна — дууссаны дараа дахин ажиллуулна уу.' -ForegroundColor Yellow; exit 2 }
  Check 'update.sh (сервер дээр: journalctl --user -u review-agent -n 50)'
}

if ($EcoPath) {
  Step "3/3 Eco-гийн хуулбар: $EcoPath"
  $py = (Get-Command python -ErrorAction SilentlyContinue); if (-not $py) { $py = Get-Command py -ErrorAction Stop }
  & $py.Source "$ra\deploy\sync_to_eco.py" $ra $EcoPath; Check 'sync_to_eco.py'
} else {
  Write-Host "`n3/3 Eco: энэ компьютер дээр eco repo алга бол eco-гийн компьютер дээр:"
  Write-Host "   git -C <Review Agent> pull; python <Review Agent>\deploy\sync_to_eco.py <Review Agent> <eco repo>"
}
Write-Host "`nДууслаа." -ForegroundColor Green
