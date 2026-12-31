"""setup_https.py 做的证书，用 openssl 核对。"""
import shutil
import subprocess
import sys

import pytest


@pytest.fixture
def certificate(repository, tmp_path):
    openssl = shutil.which("openssl")
    if not openssl:
        pytest.skip("没有 openssl")
    sys.path.insert(0, str(repository / "windows/scripts"))
    try:
        import setup_https
    finally:
        sys.path.pop(0)
    ca, cert, key = setup_https.create_certificates("my-pc", ["192.168.1"])
    (tmp_path / "cert.pem").write_text(cert)
    (tmp_path / "key.pem").write_text(key)
    (tmp_path / "ca.crt").write_bytes(ca)
    run = lambda *a: subprocess.run([openssl, *a], cwd=tmp_path, capture_output=True, text=True)
    form = "PEM" if b"BEGIN" in ca else "DER"
    assert run("x509", "-inform", form, "-in", "ca.crt", "-out", "ca.pem").returncode == 0
    return run


def test_certificate_is_trusted_by_its_root(certificate):
    for name in (["-verify_hostname", "my-pc.local"], ["-verify_ip", "192.168.1.20"]):
        r = certificate("verify", "-CAfile", "ca.pem", *name, "cert.pem")
        assert r.returncode == 0, r.stderr


def test_certificate_does_not_cover_other_sites(certificate):
    assert certificate("verify", "-CAfile", "ca.pem", "-verify_hostname", "example.com", "cert.pem").returncode != 0


def test_private_key_matches(certificate):
    assert certificate("x509", "-in", "cert.pem", "-noout", "-pubkey").stdout == certificate("pkey", "-in", "key.pem", "-pubout").stdout
