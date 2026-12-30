"""NC424-AES-1. Offline supplier job builder and verifier. No reader access or key generation."""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import stat
import sys
from urllib.parse import urlsplit


PROFILE = "NC424-AES-1"
CAPACITY = 256
LAST = 0xFFFFFF
HEX = re.compile("[a-f0-9]{32}")
HOST = re.compile(r"(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}")


class Rejected(ValueError):
    """Never include material or raw observations in diagnostics."""


def require(condition, field):
    if not condition:
        raise Rejected(field)


def exact_hex(value, size):
    require(isinstance(value, str) and re.fullmatch(f"[0-9a-fA-F]{{{size*2}}}", value), "encoding")
    return bytes.fromhex(value)


@dataclass(frozen=True)
class Profile:
    origin: str
    binding: str
    revision: int

    def __post_init__(self):
        address = urlsplit(self.origin)
        require(address.scheme == "https" and address.hostname is not None, "https")
        require(HOST.fullmatch(address.hostname) and self.origin == "https://" + address.hostname, "domain")
        require(HEX.fullmatch(self.binding), "binding")
        require(1 <= self.revision <= 255, "version")
        require(self.mac + 16 <= CAPACITY, "NDEF capacity")

    @property
    def prefix(self):
        return (self.origin[8:] + "/season/tap#n." + self.binding + ".").encode("ascii")

    @property
    def picc(self):
        # NLEN(2), D1, type length, payload length, U, URI identifier 04.
        return 7 + len(self.prefix)

    @property
    def mac(self):
        return self.picc + 32 + 1

    @property
    def ndef(self):
        uri = b"\x04" + self.prefix + b"0" * 32 + b"." + b"0" * 16
        record = b"\xd1\x01" + bytes([len(uri)]) + b"U" + uri
        return len(record).to_bytes(2, "big") + record

    @property
    def settings(self):
        # ChangeFileSettings command *data*, no APDU wrapper, TI, command count or MAC.
        le3 = lambda n: n.to_bytes(3, "little")
        return bytes.fromhex("40 00 E0 C1 F1 21") + le3(self.picc) + le3(self.mac) + le3(self.mac)

    def job(self):
        require(self.mac + 16 == len(self.ndef) <= CAPACITY, "layout")
        identity = hashlib.sha256(self.ndef + self.settings + bytes([self.revision])).hexdigest()
        return {
            "profile": PROFILE,
            "job": identity,
            "binding": self.binding,
            "product": "NTAG 424 DNA / NT4H2421Gx",
            "app": "D2760000850101",
            "file": 2,
            "isoFile": "E104",
            "size": CAPACITY,
            "version": self.revision,
            "rights": {"read": "free", "write": 0, "readWrite": 0, "change": 0,
                       "sdmMetaRead": 2, "sdmFileRead": 1, "sdmCtrRet": 1},
            "offsets": {"PICCData": self.picc, "SDMMACInput": self.mac, "SDMMAC": self.mac},
            "operations": [
                {"op": "identify", "expect": "NT4H2421Gx", "file": 2, "size": CAPACITY},
                {"op": "bind_inventory", "uniqueUID": True, "binding": self.binding},
                {"op": "authenticate_EV2First", "key": 0},
                {"op": "rotate_unique", "slots": [1, 2, 3, 4, 0], "keyVersion": self.revision},
                {"op": "authenticate_EV2First", "key": 0},
                {"op": "write_ndef", "file": 2, "offset": 0, "hex": "0000"},
                {"op": "write_ndef", "file": 2, "offset": 2, "hex": self.ndef[2:].hex()},
                {"op": "write_ndef", "file": 2, "offset": 0, "hex": self.ndef[:2].hex()},
                {"op": "change_file_settings", "file": 2, "mode": "Full", "data": self.settings.hex()},
                {"op": "verify_settings_and_key_versions", "requireAuthenticated": True},
                {"op": "read_NDEF_in_fresh_RF_session", "count": 2},
            ],
        }

    def report(self):
        return {"profile": PROFILE, "file": 2, "bytes": len(self.ndef), "capacity": CAPACITY,
                "PICCData": self.picc, "SDMMACInput": self.mac, "SDMMAC": self.mac,
                "version": self.revision, "activated": False}


@dataclass(frozen=True, repr=False)
class Material:
    uid: bytes
    meta: bytes
    read: bytes


def field_material(root, profile):
    path = root / (profile.binding + ".sdm")
    for item in [root, path]:
        require(item.is_absolute() and not item.is_symlink(), "mount")
        require(stat.S_IMODE(item.stat().st_mode) & ~0o500 == 0, "permissions")
    require(path.is_file() and path.stat().st_size <= 512, "mount")
    fields = path.read_text(encoding="ascii").strip().split(" ")
    require(len(fields) == 7 and fields[:4] == [PROFILE, "FIELD", profile.binding, str(profile.revision)], "binding")
    m = Material(exact_hex(fields[4], 7), exact_hex(fields[5], 16), exact_hex(fields[6], 16))
    require(m.uid[0] == 0x04, "manufacturer")
    require(m.meta != m.read and all(len(set(k)) >= 8 and k != bytes(range(16)) for k in [m.meta,m.read]), "field keys")
    return m


def verify_observation(profile, material, raw):
    from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
    from cryptography.hazmat.primitives.cmac import CMAC

    def cmac(key, body):
        m = CMAC(algorithms.AES(key))
        m.update(body)
        return m.finalize()

    ndef = exact_hex(raw, len(profile.ndef))
    require(ndef[:profile.picc] == profile.ndef[:profile.picc] and ndef[profile.mac-1] == ord("."), "wrong binding")
    picc = exact_hex(ndef[profile.picc:profile.picc+32].decode("ascii"), 16)
    signed = exact_hex(ndef[profile.mac:].decode("ascii"), 8)
    cipher = Cipher(algorithms.AES(material.meta), modes.CBC(bytes(16))).decryptor()
    data = cipher.update(picc) + cipher.finalize()
    session = cmac(material.read, bytes.fromhex("3CC300010080") + data[1:11])
    require(hmac.compare_digest(cmac(session, b"")[1::2], signed), "SDMMAC")
    require(hmac.compare_digest(data[:8], b"\xc7" + material.uid), "identity")
    return int.from_bytes(data[8:11], "little")


def accept(profile, material, response):
    require(response.get("job") == profile.job()["job"], "job")
    require(response.get("chip") == "NT4H2421Gx" and response.get("fileBytes") == 256, "capacity")
    require(response.get("versions") == [profile.revision]*5, "key versions")
    require(response.get("settings") == profile.settings.hex(), "access rights or offsets")
    require(response.get("adminVerified") is True and response.get("permanentLocks") is False, "access")
    reads = response.get("reads")
    require(isinstance(reads, list) and len(reads)==2, "two fresh reads")
    a, b = [verify_observation(profile, material, raw) for raw in reads]
    require(0 < a and b == a + 1 and b < LAST-2, "sequence")
    return {**profile.report(), "successiveAuthenticatedReads": 2, "status": "ready_for_owner_test"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--origin", default=os.getenv("SEASON_STATION_ORIGIN"), required=not os.getenv("SEASON_STATION_ORIGIN"))
    parser.add_argument("--binding", required=True)
    parser.add_argument("--version", type=int, required=True)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="Validate and measure, write nothing (default).")
    mode.add_argument("--supplier-job", type=Path, help="New owner-only job file. Contains no key values.")
    mode.add_argument("--check", type=Path, metavar="MOUNT", help="Read two supplier observations from a private pipe.")
    args = parser.parse_args()
    profile = Profile(args.origin, args.binding, args.version)
    result = {**profile.report(), "status": "dry-run"}
    if args.supplier_job:
        with open(os.open(args.supplier_job, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w") as stream:
            json.dump(profile.job(), stream, indent=2)
        result["status"] = "job_prepared"
    if args.check:
        require(not sys.stdin.isatty(), "private pipe")
        response = json.loads(sys.stdin.buffer.read(8193))
        require(isinstance(response, dict), "response")
        result = accept(profile, field_material(args.check, profile), response)
    print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    try:
        main()
    except (OSError, TypeError, ImportError, ValueError):
        sys.exit("Profile or proof rejected. Check offline instructions. Point is not active.")
