"""Offline emulator. No physical reader, no key files and no writable club."""
import importlib.util
import os
from pathlib import Path
import sys
import unittest
from cryptography.hazmat.primitives.ciphers import Cipher, algorithms, modes
from cryptography.hazmat.primitives.cmac import CMAC

spec = importlib.util.spec_from_file_location("season_sdm", Path(__file__).with_name("profile.py"))
sdm = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = sdm
spec.loader.exec_module(sdm)


def tap(p, m, count):
    """Mirror a read into the file bytes; no framework calls or logging."""
    def sign(key, data):
        m = CMAC(algorithms.AES(key))
        m.update(data)
        return m.finalize()
    uid_ctr = m.uid + count.to_bytes(3, "little")
    data = bytes([199]) + uid_ctr + os.urandom(5)
    cipher = Cipher(algorithms.AES(m.meta), modes.CBC(bytes(16))).encryptor()
    enc = cipher.update(data) + cipher.finalize()
    tag = sign(sign(m.read, bytes.fromhex("3CC300010080") + uid_ctr), b"")[1::2]
    file = bytearray(p.ndef)
    file[p.picc:p.picc+32] = enc.hex().upper().encode("ascii")
    file[p.mac:p.mac+16] = tag.hex().upper().encode("ascii")
    return file.hex()


class SupplierSimulator:
    def __init__(self, p, m):
        self.profile = p
        self.material = m
        self.memory = bytearray(256)
        self.versions = [0] * 5
        self.settings = None
        self.bound = None
        self.admin = False
        self.counter = 0

    def provision(self, job, unplug_at=None):
        """Recreate the supplier operations and recovery at a cut between commands."""
        p = self.profile
        sdm.require(job["job"] == p.job()["job"], "wrong job")
        for i, cmd in enumerate(job["operations"]):
            if i == unplug_at:
                self.admin = False
                raise InterruptedError()
            op = cmd["op"]
            if op == "identify":
                sdm.require(cmd["size"] == len(self.memory) and cmd["file"] == 2, "model")
            elif op == "bind_inventory":
                sdm.require(self.bound in (None,cmd["binding"]), "quarantine")
                self.bound = cmd["binding"]
            elif op == "authenticate_EV2First":
                self.admin = True
            elif op == "rotate_unique":
                sdm.require(self.admin and cmd["slots"][-1] == 0, "admin last")
                for k in cmd["slots"]:
                    if self.versions[k] == p.revision:
                        continue
                    sdm.require(self.versions[k] == 0, "quarantine")
                    self.versions[k] = cmd["keyVersion"]
                self.admin = False
            elif op == "write_ndef":
                sdm.require(self.admin and cmd["file"]==2, "rights")
                if self.settings is None:
                    start = cmd["offset"]
                    payload = bytes.fromhex(cmd["hex"])
                    self.memory[start:start+len(payload)] = payload
            elif op == "change_file_settings":
                sdm.require(self.admin and cmd["mode"] == "Full", "rights")
                if self.settings is None:
                    self.settings = cmd["data"]
            elif op == "verify_settings_and_key_versions":
                sdm.require(self.memory[:len(p.ndef)] == p.ndef and self.settings == p.settings.hex(), "verify")
            elif op == "read_NDEF_in_fresh_RF_session":
                reads=[]
                for _ in range(cmd["count"]):
                    self.counter += 1
                    reads.append(tap(p, self.material, self.counter))
                return {"reads": reads, "settings": self.settings, "job": job["job"], "chip":"NT4H2421Gx",
                        "fileBytes": 256, "versions": self.versions, "adminVerified": self.admin,
                        "permanentLocks": False}
            else:
                raise AssertionError("unrecognized operation")


class JobTest(unittest.TestCase):
    def setUp(self):
        self.p = sdm.Profile("https://passport.invalid", os.urandom(16).hex(), 7)
        self.m = sdm.Material(bytes(1) + os.urandom(6), os.urandom(16), os.urandom(16))

    def test_offsets_and_rights(self):
        p=self.p
        self.assertEqual(int.from_bytes(p.ndef[:2],"big"),len(p.ndef)-2)
        self.assertEqual(p.ndef[4],len(p.ndef)-6)
        self.assertEqual(p.ndef[2:4],bytes.fromhex("D101"))
        self.assertEqual(p.ndef[5:7],bytes.fromhex("5504"))
        self.assertEqual(p.settings[:6],bytes.fromhex("4000e0c1f121"))
        self.assertEqual(int.from_bytes(p.settings[6:9],"little"),p.picc)
        self.assertEqual(int.from_bytes(p.settings[9:12],"little"),p.mac)
        self.assertEqual(p.settings[9:12],p.settings[12:])
        self.assertTrue(p.ndef[p.picc:p.mac]==b"0"*32+b".")
        self.assertEqual(16,len(p.ndef)-p.mac)

    def test_resumption_each_cut(self):
        job=self.p.job()
        for index in range(len(job["operations"])):
            device = SupplierSimulator(self.p,self.m)
            with self.assertRaises(InterruptedError):
                device.provision(job,unplug_at=index)
            result=sdm.accept(self.p,self.m,device.provision(job))
            self.assertEqual(result["successiveAuthenticatedReads"],2)
            self.assertFalse(result["activated"])

    def test_no_domain_substitution(self):
        for invalid in ("http://demo.invalid", "https://1.2.3.4","https://demo.invalid/path",
                        "https://demo.invalid#fragment","https://example@demo.invalid",
                        "https://" + ("d"*50 + ".")*4+"invalid"):
            with self.assertRaises(sdm.Rejected):
                sdm.Profile(invalid,self.p.binding,1)

    def test_wrong_tag_wrong_binding_bad_rights_and_order(self):
        read=SupplierSimulator(self.p,self.m).provision(self.p.job())
        with self.assertRaises(sdm.Rejected):
            sdm.accept(self.p,sdm.Material(os.urandom(7),self.m.meta,self.m.read),read)
        for changed in [dict(reads=read["reads"][::-1]), dict(reads=read["reads"][:1]*2),
                        dict(versions=[1]*5),dict(settings=""),dict(adminVerified=False),
                        dict(permanentLocks=True),dict(job="other")]:
            with self.assertRaises(sdm.Rejected):
                sdm.accept(self.p,self.m,{**read,**changed})


if __name__=="__main__":
    unittest.main()
