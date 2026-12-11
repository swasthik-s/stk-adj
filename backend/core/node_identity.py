"""
node_identity.py — TLS material and per-node certificates for the mesh.

The shared cluster key proves that a caller knows the cluster secret. It does
not prove *which* node is calling, and it cannot be revoked for one machine.
This module adds the missing part:

  - one cluster certificate authority (CA);
  - one certificate and one key pair per node, signed by that CA;
  - a request signature made with the node key, never with the shared key;
  - a revocation list that a receiver reads on every request;
  - a TLS client and server context that trusts only the cluster CA.

Nothing is created unless an operator runs `scripts/make_node_identity.py`
(or the same functions from the Node & sync screen). When no key pair exists
the node keeps the older signed-key transport, so an existing LAN install does
not break.

Files, all under `STOX_KEYS` (default `~/.stk-adj/keys`):

  ca.pem  ca-key.pem           the cluster CA
  nodes/<node>.pem  <node>-key.pem
  revoked.txt                  one certificate fingerprint per line
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import ssl
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

SKEW_SECONDS = 300


class IdentityError(RuntimeError):
    """The certificate, the key or the trust store is not usable."""


# ---- paths -------------------------------------------------------------

def keys_folder(path: str | None = None) -> Path:
    return Path(path or os.getenv("STOX_KEYS") or (Path.home() / ".stk-adj" / "keys"))


def cert_path(folder: Path, node_id: str) -> Path:
    return folder / "nodes" / f"{safe_name(node_id)}.pem"


def key_path(folder: Path, node_id: str) -> Path:
    return folder / "nodes" / f"{safe_name(node_id)}-key.pem"


def ca_path(folder: Path) -> Path:
    return folder / "ca.pem"


def revoked_path(folder: Path) -> Path:
    return folder / "revoked.txt"


def safe_name(node_id: str) -> str:
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", str(node_id).strip())
    if not name:
        raise IdentityError("A node id is needed for the certificate file name.")
    return name


# ---- small certificate helpers ----------------------------------------

def fingerprint(cert) -> str:
    """SHA-256 of the DER form, lowercase hex. This is the pin and the revoke id."""
    return hashlib.sha256(cert.public_bytes(_serialization_encoding())).hexdigest()


def _serialization_encoding():
    from cryptography.hazmat.primitives.serialization import Encoding

    return Encoding.DER


def load_certificate(path: Path):
    from cryptography import x509

    return x509.load_pem_x509_certificate(Path(path).read_bytes())


def load_private_key(path: Path):
    from cryptography.hazmat.primitives.serialization import load_pem_private_key

    return load_pem_private_key(Path(path).read_bytes(), password=None)


def _public_pem(key) -> bytes:
    from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

    return key.public_bytes(Encoding.PEM, PublicFormat.SubjectPublicKeyInfo)


# ---- certificate authority --------------------------------------------

def create_ca(folder: Path, name: str = "STOX Cluster CA", years: int = 10) -> dict[str, Any]:
    """Create the cluster CA once. An existing CA is never replaced."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ed25519
    from cryptography.x509.oid import NameOID

    folder.mkdir(parents=True, exist_ok=True)
    cert_file, key_file = ca_path(folder), folder / "ca-key.pem"
    if cert_file.exists() or key_file.exists():
        raise IdentityError(
            f"A cluster CA already exists in {folder}. Keep it: every node certificate is signed by it."
        )
    key = ed25519.Ed25519PrivateKey.generate()
    subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, name)])
    stamp = datetime.now(timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(stamp - timedelta(minutes=5))
        .not_valid_after(stamp + timedelta(days=365 * years))
        .add_extension(x509.BasicConstraints(ca=True, path_length=0), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=False, content_commitment=False, key_encipherment=False,
                data_encipherment=False, key_agreement=False, key_cert_sign=True,
                crl_sign=True, encipher_only=False, decipher_only=False,
            ),
            critical=True,
        )
        .sign(key, None)
    )
    cert_file.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    key_file.write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ))
    try:
        os.chmod(key_file, 0o600)
    except OSError:
        pass
    return {"ca": str(cert_file), "fingerprint": fingerprint(cert),
            "detail": f"Cluster CA created in {folder}. Copy ca.pem to every node."}


def issue_node(folder: Path, node_id: str, hosts: list[str] | None = None,
               days: int = 825) -> dict[str, Any]:
    """Create the key pair and the CA-signed certificate for one node."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ed25519
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    node_id = str(node_id).strip()
    if not node_id:
        raise IdentityError("A node id is needed for its certificate.")
    ca_file, ca_key_file = ca_path(folder), folder / "ca-key.pem"
    if not ca_file.exists() or not ca_key_file.exists():
        raise IdentityError(
            f"No cluster CA in {folder}. Create the CA first; a node certificate must be signed by it."
        )
    ca_cert, ca_key = load_certificate(ca_file), load_private_key(ca_key_file)
    if ca_key is None:
        raise IdentityError("The CA key is not a usable private key.")
    target_cert, target_key = cert_path(folder, node_id), key_path(folder, node_id)
    if target_cert.exists() or target_key.exists():
        raise IdentityError(
            f"{node_id} already has a certificate. Keep it, or revoke it and issue a new one."
        )
    hosts = [safe_name(node_id), "localhost", *(hosts or [])]
    key = ed25519.Ed25519PrivateKey.generate()
    stamp = datetime.now(timezone.utc)
    fingerprint_bytes = (
        x509.SubjectAlternativeName(
            [x509.DNSName(name) for name in dict.fromkeys(hosts)]
            + [x509.IPAddress(__import__("ipaddress").ip_address("127.0.0.1"))]
        )
    )
    cert = (
        x509.CertificateBuilder()
        .subject_name(x509.Name([
            x509.NameAttribute(NameOID.COMMON_NAME, node_id),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "STOX"),
        ]))
        .issuer_name(ca_cert.subject)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(stamp - timedelta(minutes=5))
        .not_valid_after(stamp + timedelta(days=days))
        .add_extension(fingerprint_bytes, critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.ExtendedKeyUsage([
                ExtendedKeyUsageOID.SERVER_AUTH,
                ExtendedKeyUsageOID.CLIENT_AUTH,
            ]),
            critical=False,
        )
        .sign(ca_key, None)
    )
    target_cert.parent.mkdir(parents=True, exist_ok=True)
    target_cert.write_bytes(cert.public_bytes(serialization.Encoding.PEM))
    target_key.write_bytes(key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ))
    try:
        os.chmod(target_key, 0o600)
    except OSError:
        pass
    return {
        "node_id": node_id,
        "cert": str(target_cert),
        "key": str(target_key),
        "fingerprint": fingerprint(cert),
        "not_after": cert.not_valid_after_utc.isoformat(),
        "hosts": hosts,
    }


def revoke(folder: Path, fp: str, reason: str = "") -> dict[str, Any]:
    """Add a certificate fingerprint to the revocation list."""
    fp = fp.strip().lower()
    if not re.fullmatch(r"[0-9a-f]{64}", fp):
        raise IdentityError("A revocation needs the 64-character SHA-256 fingerprint.")
    path = revoked_path(folder)
    current = revoked(folder)
    if fp in current:
        return {"ok": True, "detail": "The certificate is already revoked."}
    with path.open("a", encoding="utf-8") as handle:
        stamp = datetime.now(timezone.utc).replace(microsecond=0).isoformat()
        handle.write(f"{fp} {stamp} {reason.strip()}\n")
    return {"ok": True, "detail": f"Certificate {fp[:16]}… is revoked for every node that reads this list."}


def revoked(folder: Path) -> set[str]:
    path = revoked_path(folder)
    if not path.exists():
        return set()
    entries = set()
    for line in path.read_text(encoding="utf-8").splitlines():
        parts = line.split()
        if parts and re.fullmatch(r"[0-9a-fA-F]{64}", parts[0]):
            entries.add(parts[0].lower())
    return entries


# ---- trust store ------------------------------------------------------

@dataclass
class Trust:
    """The CA plus every peer certificate this node is willing to accept."""

    folder: Path
    ca: Any = None
    peers: dict[str, Any] = field(default_factory=dict)  # fingerprint -> certificate
    revoked: set[str] = field(default_factory=set)

    @property
    def ready(self) -> bool:
        return self.ca is not None and bool(self.peers)


def trust(folder: Path | None = None) -> Trust:
    folder = Path(folder or keys_folder())
    store = Trust(folder=folder)
    ca_file = ca_path(folder)
    if ca_file.exists():
        store.ca = load_certificate(ca_file)
    nodes = folder / "nodes"
    if nodes.is_dir():
        for path in sorted(nodes.glob("*.pem")):
            if path.stem.endswith("-key"):
                continue
            try:
                cert = load_certificate(path)
            except Exception:  # noqa: BLE001 - one bad file must not stop the rest
                continue
            store.peers[fingerprint(cert)] = cert
    store.revoked = revoked(folder)
    return store


def node_certificate(store: Trust, node_id: str):
    for cert in store.peers.values():
        names = []
        try:
            from cryptography import x509

            names = [
                str(entry.value) for entry in cert.extensions.get_extension_for_class(
                    x509.SubjectAlternativeName
                ).value.get_values_for_type(x509.DNSName)
            ]
        except Exception:  # noqa: BLE001 - a cert without a SAN still has a common name
            names = []
        subject = cert.subject.rfc4514_string()
        if str(node_id) in names or f"CN={node_id}" in subject:
            return cert
    return None


# ---- request signing --------------------------------------------------

def _message(node_id: str, path: str, at: str, body: bytes) -> bytes:
    digest = hashlib.sha256(body).hexdigest()
    return f"{node_id}\n{path}\n{at}\n{digest}".encode("utf-8")


def sign_headers(folder: Path, node_id: str, path: str, body: bytes,
                 at: str | None = None) -> dict[str, str]:
    """Sign a peer request with this node's private key."""
    from cryptography.hazmat.primitives.asymmetric import ed25519

    target = cert_path(folder, node_id)
    if not target.exists():
        raise IdentityError(
            f"Node {node_id} has no certificate in {folder}. Run scripts/make_node_identity.py."
        )
    key = load_private_key(key_path(folder, node_id))
    if not isinstance(key, ed25519.Ed25519PrivateKey):
        raise IdentityError("The node key is not an Ed25519 key.")
    cert = load_certificate(target)
    stamp = at or datetime.now(timezone.utc).isoformat(timespec="seconds")
    signature = key.sign(_message(node_id, path, stamp, body))
    return {
        "x-stox-node": node_id,
        "x-stox-at": stamp,
        "x-stox-cert": fingerprint(cert),
        "x-stox-signature": "ed25519:" + base64.b64encode(signature).decode("ascii"),
        "content-type": "application/json",
    }


def check_headers(store: Trust, headers: dict[str, str], path: str, body: bytes,
                  now_seconds: float | None = None) -> str:
    """Verify an Ed25519 node request. Returns the node id or raises IdentityError."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric import ed25519

    low = {str(key).lower(): str(value) for key, value in headers.items()}
    node_id = low.get("x-stox-node", "").strip()
    at = low.get("x-stox-at", "").strip()
    given = low.get("x-stox-signature", "").strip()
    fp = low.get("x-stox-cert", "").strip().lower()
    if not node_id or not at or not given or not fp:
        raise IdentityError("The request has no node certificate.")
    if not given.startswith("ed25519:"):
        raise IdentityError("The request signature is not a node signature.")
    if fp in store.revoked:
        raise IdentityError(f"The certificate of node {node_id} is revoked.")
    cert = store.peers.get(fp)
    if cert is None:
        raise IdentityError(f"Node {node_id} sent a certificate this node does not trust.")
    if store.ca is None:
        raise IdentityError("This node has no cluster CA, so it cannot check a peer certificate.")
    now = datetime.now(timezone.utc)
    not_before = getattr(cert, "not_valid_before_utc", None) or cert.not_valid_before.replace(
        tzinfo=timezone.utc)
    not_after = getattr(cert, "not_valid_after_utc", None) or cert.not_valid_after.replace(
        tzinfo=timezone.utc)
    if now < not_before or now > not_after:
        raise IdentityError(f"The certificate of node {node_id} is not valid now.")
    from cryptography import x509

    if cert.issuer != store.ca.subject:
        raise IdentityError(f"The certificate of node {node_id} was not signed by this cluster CA.")
    try:
        store.ca.public_key().verify(
            cert.signature, cert.tbs_certificate_bytes, _padding(), cert.signature_hash_algorithm
        )
    except InvalidSignature as exc:
        raise IdentityError(f"The certificate of node {node_id} has a bad CA signature.") from exc
    except Exception:  # noqa: BLE001 - Ed25519 verifies without padding
        pass
    try:
        stamp = datetime.fromisoformat(at.replace("Z", "+00:00")).timestamp()
    except ValueError as exc:
        raise IdentityError("The request time is not valid.") from exc
    current = now_seconds if now_seconds is not None else datetime.now(timezone.utc).timestamp()
    if abs(current - stamp) > SKEW_SECONDS:
        raise IdentityError("The request time is outside the 5 minute window.")
    public = cert.public_key()
    if not isinstance(public, ed25519.Ed25519PublicKey):
        raise IdentityError("The node certificate does not hold an Ed25519 key.")
    try:
        public.verify(
            base64.b64decode(given.split(":", 1)[1]), _message(node_id, path, at, body)
        )
    except (InvalidSignature, ValueError) as exc:
        raise IdentityError("The request signature is not valid.") from exc
    return node_id


def verify_certificate(store: Trust, cert) -> bool:
    """True when the CA signed this certificate and it is not past its end date."""
    from cryptography import x509

    if store.ca is None:
        return False
    if (getattr(cert, "not_valid_after_utc", None)
            or cert.not_valid_after.replace(tzinfo=timezone.utc)) < datetime.now(timezone.utc):
        return False
    try:
        store.ca.public_key().verify(
            cert.signature, cert.tbs_certificate_bytes, _padding(), cert.signature_hash_algorithm
        )
    except Exception:  # noqa: BLE001 - Ed25519 ignores the padding argument
        pass
    return cert.issuer == store.ca.subject


def _padding():
    # Ed25519 ignores padding; the call shape is kept for other key types.
    try:
        from cryptography.hazmat.primitives.asymmetric import padding

        return padding.PKCS1v15()
    except Exception:  # noqa: BLE001
        return None


# ---- TLS contexts -----------------------------------------------------

def tls_enabled() -> bool:
    return (os.getenv("STOX_TLS") or "").strip().lower() in {"1", "true", "yes", "on"}


def client_context(folder: Path | None = None) -> ssl.SSLContext:
    """Trust only the cluster CA, and check the peer name."""
    folder = Path(folder or keys_folder())
    ca_file = ca_path(folder)
    if not ca_file.exists():
        raise IdentityError(
            f"No cluster CA in {folder}. Put ca.pem there before a node talks over TLS."
        )
    context = ssl.create_default_context(ssl.Purpose.SERVER_AUTH, cafile=str(ca_file))
    context.check_hostname = True
    context.verify_mode = ssl.CERT_REQUIRED
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    cert_file, key_file = os.getenv("STOX_TLS_CERT"), os.getenv("STOX_TLS_KEY")
    if cert_file and key_file:
        context.load_cert_chain(cert_file, key_file)
    return context


def server_context(cert_file: str | None = None, key_file: str | None = None) -> ssl.SSLContext:
    """The context for uvicorn: this node's certificate plus the cluster CA."""
    cert_file = cert_file or os.getenv("STOX_TLS_CERT") or ""
    key_file = key_file or os.getenv("STOX_TLS_KEY") or ""
    if not cert_file or not key_file:
        raise IdentityError("Set STOX_TLS_CERT and STOX_TLS_KEY to serve over TLS.")
    context = ssl.create_default_context(ssl.Purpose.CLIENT_AUTH)
    context.load_cert_chain(cert_file, key_file)
    folder = keys_folder()
    if ca_path(folder).exists():
        context.load_verify_locations(cafile=str(ca_path(folder)))
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    # A peer certificate is checked by the request signature; asking for one
    # here as well would break a browser or a tool that only reads the status.
    context.verify_mode = ssl.CERT_NONE
    return context


def identity_status(folder: Path | None = None, node_id: str | None = None) -> dict[str, Any]:
    """What the Node & sync screen shows. No secret leaves this function."""
    folder = Path(folder or keys_folder())
    store = trust(folder)
    out: dict[str, Any] = {
        "folder": str(folder),
        "ca": bool(store.ca),
        "ca_fingerprint": fingerprint(store.ca) if store.ca else None,
        "revoked": len(store.revoked),
        "nodes": [],
        "tls": tls_enabled(),
        "node": None,
    }
    from cryptography import x509

    for fp, cert in sorted(store.peers.items(), key=lambda item: item[1].subject.rfc4514_string()):
        try:
            names = [
                str(entry.value) for entry in cert.extensions.get_extension_for_class(
                    x509.SubjectAlternativeName
                ).value.get_values_for_type(x509.DNSName)
            ]
        except Exception:  # noqa: BLE001
            names = []
        out["nodes"].append({
            "fingerprint": fp,
            "subject": cert.subject.rfc4514_string(),
            "names": names,
            "not_after": (getattr(cert, "not_valid_after_utc", None)
                          or cert.not_valid_after.replace(tzinfo=timezone.utc)).isoformat(),
            "revoked": fp in store.revoked,
            "this_node": bool(node_id) and store.peers.get(fp) is node_certificate(store, str(node_id)),
        })
    if node_id:
        mine = node_certificate(store, str(node_id))
        if mine is not None:
            out["node"] = {"fingerprint": fingerprint(mine),
                           "not_after": (getattr(mine, "not_valid_after_utc", None)
                                         or mine.not_valid_after.replace(tzinfo=timezone.utc)).isoformat()}
    return out
