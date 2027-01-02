"""Cover a missed hourly check using a private, single-repository GitHub App."""
import base64
import datetime as dt
import json
import os
import pathlib
import sys
import time
import urllib.error
import urllib.request

REPO = "ItemTraxxCo/ItemTraxx-App"
ROOT = "/repos/" + REPO
WORKFLOW = ROOT + "/actions/workflows/error-retention.yml"


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def api(path, token, payload=None, method=None):
    request = urllib.request.Request(
        "https://api.github.com" + path, method=method,
        data=None if payload is None else json.dumps(payload).encode(),
        headers={"Authorization": "Bearer " + token, "User-Agent": "ItemTraxx-Retention-Timer",
                 "Accept": "application/vnd.github+json", "Content-Type": "application/json",
                 "X-GitHub-Api-Version": "2022-11-28", "Cache-Control": "no-cache"})
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=12) as response:
        return json.loads(response.read() or b"{}")


def app_jwt():
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    def encode(data):
        return base64.urlsafe_b64encode(data).rstrip(b"=")

    config = json.loads((pathlib.Path(os.environ["CREDENTIALS_DIRECTORY"]) / "app").read_bytes())
    key = serialization.load_pem_private_key(config["pem"].encode(), password=None)
    now = int(time.time())
    claims = {"iat": now - 60, "exp": now + 180, "iss": str(config["app_id"])}
    message = encode(b'{"alg":"RS256","typ":"JWT"}') + b"." + encode(json.dumps(claims).encode())
    return (message + b"." + encode(key.sign(message, padding.PKCS1v15(), hashes.SHA256()))).decode()


def require(ok):
    if not ok:
        raise ValueError("Unexpected GitHub scope or response")


def covered(runs, now):
    # Allow GitHub five minutes from :21 before intervening. A late wake
    # checks the latest slot only. An existing failure already has its own pager.
    start = now.replace(minute=21, second=0, microsecond=0)
    if now < start:
        start -= dt.timedelta(hours=1)
    if now < start + dt.timedelta(minutes=5):
        return True
    for run in runs:
        if (run["head_branch"] != "main" or run["event"] not in ("schedule", "workflow_dispatch")
                or (run.get("head_repository") or {}).get("full_name") != REPO):
            continue
        if dt.datetime.fromisoformat(run["created_at"].replace("Z", "+00:00")) >= start:
            return True
    return False


def check(jwt, probe=False):
    install = api(ROOT + "/installation", jwt)
    require(install["account"]["login"] == "ItemTraxxCo" and install["repository_selection"] == "selected"
            and install["app_slug"] == "itemtraxx-retention-timer" and not install["suspended_at"]
            and install["permissions"] == {"actions": "write", "metadata": "read"})
    # Verify actual installation scope BEFORE allowing dispatch. Revoke
    # the short-lived token on every exit, including failed checks.
    path = "/app/installations/%d/access_tokens" % install["id"]
    token = api(path, jwt, {"permissions": {"actions": "read"}})["token"]
    try:
        repos = api("/installation/repositories?per_page=2", token)
        require(repos["total_count"] == 1 and repos["repositories"][0]["full_name"] == REPO)
        require(api(WORKFLOW, token)["state"] == "active")
        data = api(WORKFLOW + "/runs?branch=main&per_page=30&check=%d" % int(time.time()), token)
        require(isinstance(data["workflow_runs"], list) and len(data["workflow_runs"]) == min(data["total_count"], 30))
        if covered(data["workflow_runs"], dt.datetime.now(dt.timezone.utc)):
            print("Retention slot covered or in grace period")
        elif probe:
            print("Verified installation and workflow. Retention slot due")
        else:
            writer = api(path, jwt, {"permissions": {"actions": "write"},
                                     "repositories": ["ItemTraxx-App"]})["token"]
            try:
                api(WORKFLOW + "/dispatches", writer, {"ref": "main"})
                print("Dispatched missing retention slot on main")
            finally:
                api("/installation/token", writer, method="DELETE")
    finally:
        api("/installation/token", token, method="DELETE")


if __name__ == "__main__":
    try:
        require(sys.argv[1:] in (["--scheduled"], ["--probe"]))
        check(app_jwt(), sys.argv[1] == "--probe")
    except Exception as exc:
        print("Retention scheduling failed", type(exc).__name__, getattr(exc, "code", ""), file=sys.stderr)
        sys.exit(1)
