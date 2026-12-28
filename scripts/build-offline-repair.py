"""Pack the committed application into the standalone repair CMD for offline use."""
import base64
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import zipfile


def git(*args):
    return subprocess.check_output(['git', *args], cwd=Path(__file__).resolve().parents[1])


commit = git('rev-parse', 'HEAD').decode().strip()
source = git('show', commit + ':Fix-Update-Inishmore.cmd').decode('ascii').replace('\r\n', '\n')
# No runtime binaries, database or credentials in the portable patch. Read
# the committed blobs so local line endings and working tree edits don't leak in.
files = ['Start-Inishmore.cmd', 'scripts/Launcher-Git.ps1', 'app']
data = io.BytesIO()
table = []
with zipfile.ZipFile(data, 'w', compression=zipfile.ZIP_DEFLATED) as archive:
    for row in git('ls-tree', '-r', commit, '--', *files).decode('ascii').splitlines():
        meta, name = row.split('\t')
        mode, kind, oid = meta.split()
        if mode != '100644' or kind != 'blob' or '..' in name or name.startswith('/'):
            raise ValueError(name)
        content = git('cat-file', 'blob', oid)
        archive.writestr(name, content)
        table.append(dict(Name=name, Length=len(content), GitId=oid))
    archive.writestr('manifest.json', json.dumps(table))

payload = data.getvalue()
# Use the same install, rollback, version, path, mutex and database guards
# as online repair. Supply a pinned local archive instead of calling GitHub.
source = source.replace('& ([ScriptBlock]::Create($parts[1]))',
    "$body=$parts[1] -split '(?m)^::PAYLOAD\\r?$',2; & ([ScriptBlock]::Create($body[0])) $body[1]")
source = source.replace('::POWERSHELL\n', '::POWERSHELL\nparam([string]$Payload)\n')
start = source.index('# HTTPS supplies')
end = source.index('# Compare exact bytes')
reader = r"""function Get-CurrentRelease {
    $bytes = [Convert]::FromBase64String($Payload)
    if ((Get-Hex $sha.ComputeHash($bytes)) -ne 'ZIP_HASH') { throw 'The offline update is damaged. No files replaced.' }
    $zip = [IO.Compression.ZipArchive]::new([IO.MemoryStream]::new($bytes),[IO.Compression.ZipArchiveMode]::Read)
    $resources.Download = $zip
    $reader = [IO.StreamReader]::new($zip.GetEntry('manifest.json').Open())
    try { $entries = $reader.ReadToEnd() | ConvertFrom-Json } finally { $reader.Dispose() }
    $table = @{}
    foreach ($item in $entries) { $table[$item.Name] = $item }
    return @{Id='COMMIT_ID';Files=$table}
}

"""
source = source[:start] + reader.replace('ZIP_HASH', hashlib.sha256(payload).hexdigest()).replace('COMMIT_ID', commit) + source[end:]
start = source.index('function Get-RepairFiles')
end = source.index('function Install-Verified')
source = source[:start] + """function Get-RepairFiles {
    foreach ($change in $changes) {
        $spec = $change.Spec
        if ($staged.ContainsKey($spec.Name)) { continue }
        $file = [IO.Path]::Combine($workspace,[Guid]::NewGuid().ToString('N'))
        Copy-Entry $resources.Download.GetEntry($spec.Name) $file
        if (!(Test-ReleaseFile $file $spec)) { throw "Invalid offline file $($spec.Name)" }
        $staged[$spec.Name] = $file
    }
}

""" + source[end:]
source = source.replace('Checking GitHub for the current release...', 'Checking the included app and launcher. Runtime files stay unchanged.')
source = source.replace('Fix-Update-Inishmore.cmd', 'Inishmore-Offline-Update.cmd')
source = source.replace('Update and repair', 'Offline app update')
encoded = base64.b64encode(payload).decode('ascii')
body = source.rstrip() + '\n::PAYLOAD\n' + '\n'.join((encoded[i:i+768] for i in range(0,len(encoded),768))) + '\n'
Path(sys.argv[1]).write_bytes(body.replace('\n', '\r\n').encode('ascii'))
