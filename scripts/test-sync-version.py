"""Exercise the version lifecycle hook without touching a real checkout."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parent.parent
FILES = ("src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock")
VERSION = "987.65.432"


class SyncVersionTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for name in (*FILES, "scripts/sync-version.sh"):
            dest = self.root / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / name, dest)
        self.git("init", "-q")
        self.git("add", ".")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                 "commit", "-qm", "fixture")

    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, text=True).strip()

    def hook(self):
        return subprocess.run(["bash", "scripts/sync-version.sh"], cwd=self.root,
                              env={**os.environ, "npm_package_version": VERSION},
                              capture_output=True, text=True)

    def test_normal_bump_and_repeat(self):
        expected = (
            re.sub(r'"version": "[^"]*"', f'"version": "{VERSION}"',
                   (self.root / FILES[0]).read_text()),
            re.sub(r'^version = ".*?"', f'version = "{VERSION}"',
                   (self.root / FILES[1]).read_text(), count=1, flags=re.M),
            re.sub(r'(name = "app"\nversion = )"[^"]*"', rf'\1"{VERSION}"',
                   (self.root / FILES[2]).read_text(), count=1),
        )
        result = self.hook()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(tuple((self.root / f).read_text() for f in FILES), expected)
        self.assertEqual(json.loads(expected[0])["version"], VERSION)
        self.assertEqual(set(self.git("diff", "--cached", "--name-only").splitlines()), set(FILES))
        self.assertEqual(self.git("log", "-1", "--format=%s"), "fixture")
        result = self.hook()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(tuple((self.root / f).read_text() for f in FILES), expected)

    def test_missing_lock_app_fails(self):
        path = self.root / FILES[2]
        path.write_text(path.read_text().replace('name = "app"\nversion =',
                                                'name = "not-app"\nversion =', 1))
        result = self.hook()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Cargo.lock", result.stderr)

    def test_missing_tauri_version_fails(self):
        path = self.root / FILES[0]
        path.write_text(re.sub(r'^  "version": "[^"]*",\n', "", path.read_text(),
                               count=1, flags=re.M))
        result = self.hook()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("tauri.conf.json", result.stderr)


if __name__ == "__main__":
    unittest.main()
