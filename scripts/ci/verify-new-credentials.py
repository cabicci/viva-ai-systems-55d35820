"""GitHub Actions only. Never publish detector output, fixtures, or reports."""

from contextlib import contextmanager
import hashlib
import os
from pathlib import Path
import re
import subprocess
import tempfile


ARCHIVE = "gitleaks_8.30.1_linux_x64.tar.gz"
URL = "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/" + ARCHIVE
DIGEST = "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb"
BLOCK = 42
SOURCE = Path.cwd()
ENV = {"PATH": "/usr/bin:/bin", "GIT_CONFIG_NOSYSTEM": "1", "GIT_TERMINAL_PROMPT": "0",
       "GIT_AUTHOR_NAME": "CI", "GIT_COMMITTER_NAME": "CI",
       "GIT_AUTHOR_EMAIL": "ci@example.invalid", "GIT_COMMITTER_EMAIL": "ci@example.invalid"}


@contextmanager
def stage(label):
    try:
        yield
    except Exception:
        raise SystemExit(f"::error::{label} failed.") from None


def require(condition):
    if not condition:
        raise RuntimeError("Incomplete verification")


def run(repo, *args, check=True):
    return subprocess.run(args, cwd=repo, env=ENV, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=check)


def git(repo, *args):
    return run(repo, "git", *args).stdout.decode("ascii").strip()


class MissingBase(RuntimeError):
    pass


def revisions(repo, base, head, expected=None):
    # A shallow boundary on the excluded side is safe, one in the range is not.
    shallow = repo / ".git/shallow"
    for depth in (0, 32, 128, 512, 2048, 8192):
        if depth:
            require(repo == SOURCE and shallow.exists())
            git(repo, "fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head",
                f"--deepen={depth}", "origin", os.environ["GITHUB_SHA"])
        status = run(repo, "git", "rev-parse", "--verify", "--quiet",
                     base + "^{commit}", check=False).returncode
        if status == 1:
            if repo != SOURCE or not shallow.exists():
                raise MissingBase
            continue
        require(status == 0)
        span = f"{base}..{head}"
        ids = git(repo, "rev-list", span).splitlines()
        if shallow.exists() and set(ids).intersection(shallow.read_text().splitlines()):
            continue
        if run(repo, "git", "merge-base", base, head, check=False).returncode:
            continue
        with stage("Revision count verification"):
            require(ids and len(set(ids)) == len(ids) == int(git(repo, "rev-list", "--count", span)))
            require(expected is None or len(ids) == expected)
        return ids
    raise RuntimeError("Incomplete history")


def event_range():
    event = os.environ["GITHUB_EVENT_NAME"]
    base, head, result = (os.environ[key] for key in ("BASE_SHA", "TIP_SHA", "GITHUB_SHA"))
    for sha in (base, head, result):
        require(re.fullmatch("[0-9a-f]{40}", sha) and sha != "0" * 40)
    require(git(SOURCE, "rev-parse", "HEAD") == result)
    count = None
    if event == "pull_request":
        # The event's base can predate the merge GitHub actually checked out.
        base, second = git(SOURCE, "rev-parse", "HEAD^1", "HEAD^2").splitlines()
        require(second == head)
        with stage("Pull request count validation"):
            raw_count = os.environ.get("PR_COUNT", "")
            require(re.fullmatch("[1-9][0-9]*", raw_count))
            count = int(raw_count)
    else:
        require(event == "push" and result == head)
    ids = revisions(SOURCE, base, head, count)
    if event == "push":
        git(SOURCE, "merge-base", "--is-ancestor", base, head)
    return base, ids, result


def install(root):
    # No workspace config, credential helpers or GitHub event environment in the scanner.
    run(root, "curl", "-q", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
        "--retry", "2", "--max-time", "90", "-o", ARCHIVE, URL)
    require(hashlib.sha256((root / ARCHIVE).read_bytes()).hexdigest() == DIGEST)
    run(root, "tar", "-xzf", ARCHIVE, "--no-same-owner", "gitleaks")
    (root / "rules.toml").write_text("[extend]\nuseDefault = true\n")
    (root / "empty.ignore").touch()


def snapshot(repo, tree, *parents):
    args = [arg for parent in parents for arg in ("-p", parent)]
    return git(repo, "commit-tree", tree, *args, "-m", "Verification")


def isolated_repo(root, name, source):
    # Borrow objects only. Neither the original worktree nor its Git config is copied.
    repo = root / name
    git(root, "init", "-q", name)
    (repo / ".git/objects/info/alternates").write_text(str(source / ".git/objects") + "\n")
    shallow = source / ".git/shallow"
    if shallow.exists():
        (repo / ".git/shallow").write_bytes(shallow.read_bytes())
    return repo


def scan(repo, base, ids, result):
    root = repo.parent
    # A one-parent snapshot gives exactly base -> merged/pushed tree, even for a multi-commit push.
    net = snapshot(repo, git(repo, "rev-parse", result + "^{tree}"), base)
    git(repo, "update-ref", "HEAD", net)
    codes = []
    for sha in [*ids, net]:
        code = run(repo, root / "gitleaks", "git", "--no-banner", "--no-color",
                   "--redact=100", f"--exit-code={BLOCK}", "--ignore-gitleaks-allow",
                   "--config", root / "rules.toml", "--gitleaks-ignore-path", root / "empty.ignore",
                   f"--log-opts=--no-walk --diff-merges=first-parent --no-ext-diff --no-textconv {sha}",
                   ".", check=False).returncode
        require(code in (0, BLOCK))
        codes.append(code)
    with stage("Scan count verification"):
        require(len(codes) == len(ids) + 1)
    return codes


def self_check(root):
    source = root / "fixtures"
    git(root, "init", "-q", source.name)
    path = source / "entry.txt"

    def change(text, *parents):
        path.write_text(text + "\n")
        git(source, "add", "entry.txt")
        return snapshot(source, git(source, "write-tree"), *parents)

    base = change("base", change("earlier"))
    clean = change("ordinary text", base)
    marker = "gh" + "p_" + os.urandom(18).hex() + " # gitleaks:allow"
    added = change(marker, base)
    removed = change("base", added)
    merged = change(marker, clean, removed)
    (source / ".git/shallow").write_text(base + "\n")
    (source / ".gitleaks.toml").write_text("invalid local config")
    (source / ".gitleaksignore").write_text("".join(
        f"{sha}:entry.txt:github-pat:1\n" for sha in (added, merged)))
    repo = isolated_repo(root, "fixture-scan", source)
    with stage("Clean fixture"):
        require(scan(repo, base, revisions(repo, base, clean, 1), clean) == [0, 0])
    with stage("Addition and removal fixture with ignored exclusions"):
        require(scan(repo, base, revisions(repo, base, removed, 2), removed) == [0, BLOCK, 0])
    with stage("Merge and net change fixture"):
        require(scan(repo, base, [merged], merged) == [BLOCK, BLOCK])
    try:
        revisions(repo, "f" * 40, clean)
    except MissingBase:
        return
    raise SystemExit("::error::Missing base fixture failed.")


def main():
    require(os.environ.get("GITHUB_ACTIONS") == "true")
    base, ids, result = event_range()
    with tempfile.TemporaryDirectory(dir=os.environ["RUNNER_TEMP"]) as folder:
        root = Path(folder)
        ENV["HOME"] = str(root)
        with stage("Detector download and integrity verification"):
            install(root)
        # History retrieval and the pinned download are complete. Disable Git transports.
        ENV.update(GIT_ALLOW_PROTOCOL="", GIT_NO_LAZY_FETCH="1")
        with stage("Synthetic fixture setup"):
            self_check(root)
        print("Synthetic checks passed: clean, removal, merge, exclusions, missing base.")
        repo = isolated_repo(root, "changes", SOURCE)
        codes = scan(repo, base, ids, result)
        print(f"Checked {len(ids)} revisions and 1 net change.")
        if BLOCK in codes:
            print("::error::New credential check blocked a change.")
            raise SystemExit(BLOCK)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        raise SystemExit("::error::Credential check incomplete. No detector output published.") from None
