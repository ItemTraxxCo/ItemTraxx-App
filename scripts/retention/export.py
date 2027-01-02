#!/usr/bin/python3
"""Hourly recovery. Never log credentials, diagnostic text or server errors."""
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys
import urllib.request

def require(ok):
    if not ok:
        raise ValueError("verification failed")

def invoke(args, data, env):
    p = subprocess.run(args, input=data, env=env, capture_output=True, timeout=60)
    require(p.returncode == 0)
    return p.stdout

def sql(cfg, query):
    db = dict(cfg["db"], PATH="/usr/bin:/bin", PGTZ="UTC", PGSSLMODE="verify-full",
              PGCONNECT_TIMEOUT="15", PGSSLROOTCERT=os.environ["CREDENTIALS_DIRECTORY"] + "/ca")
    return invoke(["/usr/bin/psql", "-XqAtw", "-v", "ON_ERROR_STOP=1"], query.encode(), db).strip()

def validate(data):
    fingerprints = []
    for line in data.splitlines():
        record = json.loads(line)
        doc = json.loads(record["document"])
        require(doc["id"] == record["row_id"])
        kind = record["kind"]
        require(kind in ("async_jobs", "client_error_reports", "email_delivery_logs"))
        if kind == "async_jobs":
            require(doc["status"] in ("failed", "completed") and doc["last_error"] is not None)
            require(set(doc) == {"id", "status", "last_error", "updated_at", "completed_at"})
        else:
            require(kind != "email_delivery_logs" or doc["status"] == "failed")
            require(hashlib.sha256((kind + ":" + record["document"]).encode()).hexdigest() == record["fingerprint"])
        require(re.fullmatch("[0-9a-f]{64}", record["fingerprint"]))
        fingerprints.append(record["fingerprint"])
    require(len(fingerprints) <= 100 and len(set(fingerprints)) == len(fingerprints))
    return sorted(fingerprints)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None

def upload(cfg, data):
    home = os.environ["RUNTIME_DIRECTORY"]
    gpg = ["/usr/bin/gpg", "--no-options", "--batch", "--no-tty", "--homedir", home, "--no-auto-key-locate"]
    env = {"PATH": "/usr/bin:/bin", "HOME": home}
    invoke(gpg + ["--import"], cfg["public"].encode(), env)
    keys = invoke(gpg + ["--with-colons", "--list-keys"], b"", env)
    require([line.split(":")[9] for line in keys.decode().splitlines() if line.startswith("fpr:")] == [cfg["recipient"]])
    sealed = invoke(gpg + ["--trust-model", "always", "--recipient", cfg["recipient"], "--encrypt"], data, env)
    require(96 <= len(sealed) <= 8388608)
    checksum = hashlib.sha256(sealed).hexdigest()
    request = urllib.request.Request(cfg["destination"], data=sealed, method="PUT", headers={
        "User-Agent": "ItemTraxx-Retention/1.0", "Content-Type": "application/pgp-encrypted", "Authorization": "Bearer " + cfg["upload"],
        "X-Content-SHA256": checksum})
    require(request.type == "https" and request.selector == "/retention-recovery")
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=45) as response:
        require(response.status == 200 and json.load(response) == {
            "verified": True, "digest": checksum, "bytes": len(sealed)})
    return checksum

def main():
    cfg = json.loads((pathlib.Path(os.environ["CREDENTIALS_DIRECTORY"]) / "config").read_bytes())
    if sys.argv[1:] == ["--probe"]:
        require(sql(cfg, "select current_user = 'itx_retention_export' and not has_function_privilege(current_user,'retention_internal.cleanup()','execute') and not has_table_privilege(current_user,'public.client_error_reports','delete');") == b"t")
        print("Export service credentials verified")
        return
    if sys.argv[1:] == ["--self-test"]:
        upload(cfg, b'{"type":"retention-encryption-test","records":0}\n')
        print("Encrypted test object verified. No receipts issued.")
        return
    require(sys.argv[1:] == ["--scheduled"])
    rows = sql(cfg, "select row_to_json(d) from retention_internal.due() d order by kind,row_id limit 101;")
    fingerprints = validate(rows)
    digest = "'" + upload(cfg, rows + b"\n") + "'" if fingerprints else "null"
    values = ",".join("'" + f + "'" for f in fingerprints)
    result = sql(cfg, "select retention_internal.attest_batch(array[" + values + "]::text[], " + digest + ");")
    require(result == str(len(fingerprints)).encode())
    print("Verified recovery rows", len(fingerprints))

if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit("Recovery verification failed. No new batch confirmed.")
