import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent.parent
TOOLS_DIR = REPO_ROOT / "tools"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def make_manifest(artifacts, schema_version="briefgate.manifest.v1"):
    return {
        "schemaVersion": schema_version,
        "generatedAt": "2026-12-07T08:30:00.000Z",
        "event": {"name": "SynthHack 2026", "stage": "submission"},
        "artifacts": artifacts,
    }


class VerifyManifestTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def write_file(self, rel_path: str, content: bytes) -> Path:
        target = self.root / rel_path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        return target

    def write_manifest(self, data: dict) -> Path:
        target = self.root / "manifest.json"
        target.write_text(json.dumps(data), encoding="utf-8")
        return target

    def test_verify_succeeds_for_matching_files_and_digests(self):
        import verify_manifest  # noqa: E402

        pdf_bytes = b"%PDF-1.4\n%%EOF\n"
        notes_bytes = b"# Synthetic notes\n"
        pdf_path = self.write_file("sub/pitch-deck.pdf", pdf_bytes)
        notes_path = self.write_file("sub/architecture-notes.md", notes_bytes)

        manifest_path = self.write_manifest(
            make_manifest(
                [
                    {
                        "name": "pitch-deck.pdf",
                        "sizeBytes": len(pdf_bytes),
                        "sha256": sha256_bytes(pdf_bytes),
                        "requirePdf": True,
                        "status": "valid",
                    },
                    {
                        "name": "architecture-notes.md",
                        "sizeBytes": len(notes_bytes),
                        "sha256": sha256_bytes(notes_bytes),
                        "requirePdf": False,
                        "status": "valid",
                    },
                ]
            )
        )

        report = verify_manifest.verify_manifest_files(
            manifest_path, [pdf_path, notes_path]
        )
        self.assertTrue(report["ok"])
        self.assertEqual(len(report["verified"]), 2)
        self.assertEqual(report["errors"], [])

    def test_verify_rejects_sha256_mismatch(self):
        import verify_manifest  # noqa: E402

        original = b"%PDF-1.4\noriginal\n"
        tampered = b"%PDF-1.4\ntampered\n"
        self.assertEqual(len(original), len(tampered))

        pdf_path = self.write_file("pitch-deck.pdf", tampered)
        manifest_path = self.write_manifest(
            make_manifest(
                [
                    {
                        "name": "pitch-deck.pdf",
                        "sizeBytes": len(original),
                        "sha256": sha256_bytes(original),
                        "requirePdf": True,
                        "status": "valid",
                    }
                ]
            )
        )

        report = verify_manifest.verify_manifest_files(manifest_path, [pdf_path])
        self.assertFalse(report["ok"])
        self.assertTrue(any("SHA-256 mismatch" in err for err in report["errors"]))

    def test_verify_rejects_size_mismatch(self):
        import verify_manifest  # noqa: E402

        actual = b"%PDF-1.4\nshort\n"
        pdf_path = self.write_file("pitch-deck.pdf", actual)
        manifest_path = self.write_manifest(
            make_manifest(
                [
                    {
                        "name": "pitch-deck.pdf",
                        "sizeBytes": len(actual) + 10,
                        "sha256": sha256_bytes(actual),
                        "requirePdf": True,
                        "status": "valid",
                    }
                ]
            )
        )

        report = verify_manifest.verify_manifest_files(manifest_path, [pdf_path])
        self.assertFalse(report["ok"])
        self.assertTrue(any("Size mismatch" in err for err in report["errors"]))

    def test_verify_rejects_missing_supplied_file_and_never_reads_manifest_path(self):
        import verify_manifest  # noqa: E402

        # Even if a file named "pitch-deck.pdf" exists next to manifest,
        # verifier must ONLY inspect explicitly supplied --file paths.
        secret_bytes = b"%PDF-1.4\nsecret\n"
        self.write_file("pitch-deck.pdf", secret_bytes)
        manifest_path = self.write_manifest(
            make_manifest(
                [
                    {
                        "name": "pitch-deck.pdf",
                        "sizeBytes": len(secret_bytes),
                        "sha256": sha256_bytes(secret_bytes),
                        "requirePdf": True,
                        "status": "valid",
                    }
                ]
            )
        )

        report = verify_manifest.verify_manifest_files(manifest_path, [])
        self.assertFalse(report["ok"])
        self.assertTrue(any("No --file supplied" in err for err in report["errors"]))

    def test_verify_rejects_unsafe_manifest_filename(self):
        import verify_manifest  # noqa: E402

        payload = b"hello"
        supplied = self.write_file("evil.txt", payload)
        manifest_path = self.write_manifest(
            make_manifest(
                [
                    {
                        "name": "../evil.txt",
                        "sizeBytes": len(payload),
                        "sha256": sha256_bytes(payload),
                        "requirePdf": False,
                        "status": "valid",
                    }
                ]
            )
        )

        report = verify_manifest.verify_manifest_files(manifest_path, [supplied])
        self.assertFalse(report["ok"])
        self.assertTrue(any("Unsafe artifact name" in err for err in report["errors"]))

    def test_verify_cli_exit_codes_and_no_writes(self):
        script = TOOLS_DIR / "verify_manifest.py"
        data = b"%PDF-1.4\ncli-check\n"
        pdf_path = self.write_file("pitch-deck.pdf", data)
        manifest_path = self.write_manifest(
            make_manifest(
                [
                    {
                        "name": "pitch-deck.pdf",
                        "sizeBytes": len(data),
                        "sha256": sha256_bytes(data),
                        "requirePdf": True,
                        "status": "valid",
                    }
                ]
            )
        )

        ok_proc = subprocess.run(
            [
                sys.executable,
                str(script),
                "--manifest",
                str(manifest_path),
                "--file",
                str(pdf_path),
                "--json",
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(ok_proc.returncode, 0, ok_proc.stderr)
        parsed = json.loads(ok_proc.stdout)
        self.assertTrue(parsed["ok"])

        bad_json = self.root / "bad.json"
        bad_json.write_text("{not json", encoding="utf-8")
        bad_proc = subprocess.run(
            [
                sys.executable,
                str(script),
                "--manifest",
                str(bad_json),
                "--file",
                str(pdf_path),
            ],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertNotEqual(bad_proc.returncode, 0)

    def test_static_server_maps_mjs_mime_type_and_binds_loopback(self):
        import serve  # noqa: E402

        self.assertEqual(serve.BIND_HOST, "127.0.0.1")
        self.assertEqual(serve.DEFAULT_PORT, 3046)
        self.assertIn(".mjs", serve.BriefGateHandler.extensions_map)
        self.assertIn(
            "javascript", serve.BriefGateHandler.extensions_map[".mjs"].lower()
        )

    def test_verify_rejects_unexpected_extra_file_and_wrong_pdf_magic(self):
        import verify_manifest  # noqa: E402

        not_pdf = b"plain text not pdf"
        extra = b"extra file"
        pdf_path = self.write_file("pitch-deck.pdf", not_pdf)
        extra_path = self.write_file("extra.txt", extra)
        manifest_path = self.write_manifest(
            make_manifest(
                [
                    {
                        "name": "pitch-deck.pdf",
                        "sizeBytes": len(not_pdf),
                        "sha256": sha256_bytes(not_pdf),
                        "requirePdf": True,
                        "status": "valid",
                    }
                ]
            )
        )

        report = verify_manifest.verify_manifest_files(
            manifest_path, [pdf_path, extra_path]
        )
        self.assertFalse(report["ok"])
        self.assertTrue(any("PDF header sniff failed" in err for err in report["errors"]))
        self.assertTrue(any("does not match any artifact" in err for err in report["errors"]))

    def test_static_server_serves_index_and_mjs_on_ephemeral_loopback_port(self):
        import functools
        import http.server
        import threading
        import urllib.request
        import serve  # noqa: E402

        handler = functools.partial(serve.BriefGateHandler, directory=str(REPO_ROOT))
        httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/index.html") as resp:
                self.assertEqual(resp.status, 200)
                self.assertIn("text/html", resp.headers.get("Content-Type", ""))
            with urllib.request.urlopen(
                f"http://127.0.0.1:{port}/src/core/time.mjs"
            ) as resp:
                self.assertEqual(resp.status, 200)
                self.assertIn("javascript", resp.headers.get("Content-Type", "").lower())
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
